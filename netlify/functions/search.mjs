/**
 * Secure student API (Netlify Function).
 * - list mode (?all=1&page=1): paginated full dataset for the UI
 * - search mode (?q=...): filtered lookup (optional, when not using client filter)
 */

import fs from "fs";
import path from "path";

const MAX_SEARCH_RESULTS = 50;
const PAGE_SIZE_DEFAULT = 500;
const PAGE_SIZE_MAX = 500;
const MAX_QUERY_LENGTH = 80;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 120;

let cachedRecords = null;
const rateLimitMap = new Map();

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  };
}

/** Find private JSON without import.meta (works when Netlify bundles as CJS) */
function resolveDataFile() {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "private", "all_students.json"),
    path.join(cwd, "..", "private", "all_students.json"),
    path.join(cwd, "..", "..", "private", "all_students.json"),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) return filePath;
  }
  throw new Error("Student data file not found");
}

function getClientIp(event) {
  return (
    event.headers["x-nf-client-connection-ip"] ||
    event.headers["client-ip"] ||
    event.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);

  if (!entry || now - entry.start > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(ip, { start: now, count: 1 });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count += 1;
  return true;
}

function sanitizeInput(value) {
  if (value == null) return "";
  const str = String(value).trim().slice(0, MAX_QUERY_LENGTH);
  return str.replace(/[<>"'`\\]/g, "");
}

function parsePage(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function parseLimit(value) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return PAGE_SIZE_DEFAULT;
  return Math.min(n, PAGE_SIZE_MAX);
}

/**
 * Parse one raw record from your JSON array.
 * Change field names here if your JSON structure differs.
 */
function parseRecord(raw) {
  try {
    const studentInfo = Array.isArray(raw[0]) && raw[0][0] ? raw[0][0] : {};
    const fees = Array.isArray(raw[1]) ? raw[1] : [];

    const payable = fees.reduce((s, f) => s + (Number(f.StudentPayable) || 0), 0);
    const paid = fees.reduce((s, f) => s + (Number(f.StudentPaid) || 0), 0);
    const years = [...new Set(fees.map((f) => f.year).filter(Boolean))].join(", ");

    return {
      StudentId: studentInfo.StudentId || null,
      Name: studentInfo.studentname || "",
      RollNo: studentInfo.rollNo || "",
      Course: studentInfo.coourseName || "",
      Institute: studentInfo.instituteName || "",
      Semester: studentInfo.semester || "",
      Division: studentInfo.division || "",
      Category: (fees[0] && fees[0].category) || studentInfo.admissioncategory || "",
      Status: studentInfo.status || "",
      Years: years,
      Payable: payable,
      Paid: paid,
      Dues: payable - paid,
      Fees: fees.map(sanitizeFeeRow),
    };
  } catch {
    return null;
  }
}

function sanitizeFeeRow(f) {
  return {
    year: f.year || "",
    feestructurename: f.feestructurename || "",
    category: f.category || "",
    StudentPayable: Number(f.StudentPayable) || 0,
    StudentPaid: Number(f.StudentPaid) || 0,
    regFlag: f.regFlag || "",
    lockstatus: f.lockstatus || "",
  };
}

function loadAllRecords() {
  if (cachedRecords) return cachedRecords;

  const text = fs.readFileSync(resolveDataFile(), "utf8");
  let arr;
  try {
    arr = JSON.parse(text);
  } catch {
    throw new Error("Invalid student data file");
  }

  if (!Array.isArray(arr)) arr = [];

  cachedRecords = arr
    .filter((x) => Array.isArray(x))
    .map(parseRecord)
    .filter(Boolean);

  return cachedRecords;
}

function recordMatches(record, params) {
  const { q, roll, name, department, year, status } = params;

  if (roll && !String(record.RollNo || "").toLowerCase().includes(roll)) return false;
  if (name && !String(record.Name || "").toLowerCase().includes(name)) return false;

  if (department) {
    const deptHay = `${record.Course} ${record.Institute}`.toLowerCase();
    if (!deptHay.includes(department)) return false;
  }

  if (q) {
    const hay = [
      record.StudentId,
      record.Name,
      record.RollNo,
      record.Course,
      record.Institute,
      record.Semester,
      record.Division,
      record.Years,
    ]
      .join(" ")
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }

  if (year && !(record.Years || "").includes(year)) return false;
  if (status && (record.Status || "") !== status) return false;

  return true;
}

function filterRecords(all, params) {
  if (!params.q && !params.roll && !params.name && !params.department && !params.year && !params.status) {
    return all;
  }
  return all.filter((r) => recordMatches(r, params));
}

/** Paginated list — used to load all records into the browser safely */
function handleListAll(query) {
  const all = loadAllRecords();
  const page = parsePage(query.page);
  const limit = parseLimit(query.limit);
  const start = (page - 1) * limit;
  const slice = all.slice(start, start + limit);
  const totalPages = Math.ceil(all.length / limit) || 1;

  return jsonResponse(200, {
    ok: true,
    mode: "list",
    results: slice,
    count: slice.length,
    total: all.length,
    page,
    totalPages,
    hasMore: page < totalPages,
  });
}

function handleSearch(query) {
  const params = {
    q: sanitizeInput(query.q || query.search || "").toLowerCase(),
    roll: sanitizeInput(query.roll || "").toLowerCase(),
    name: sanitizeInput(query.name || "").toLowerCase(),
    department: sanitizeInput(query.department || "").toLowerCase(),
    year: sanitizeInput(query.year || ""),
    status: sanitizeInput(query.status || ""),
  };

  const all = loadAllRecords();
  const filtered = filterRecords(all, params);
  const results = filtered.slice(0, MAX_SEARCH_RESULTS);

  return jsonResponse(200, {
    ok: true,
    mode: "search",
    results,
    count: results.length,
    total: filtered.length,
    limited: filtered.length > MAX_SEARCH_RESULTS,
    maxResults: MAX_SEARCH_RESULTS,
  });
}

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: JSON_HEADERS, body: "" };
  }

  if (event.httpMethod !== "GET") {
    return jsonResponse(405, { ok: false, error: "Method not allowed" });
  }

  const ip = getClientIp(event);
  if (!checkRateLimit(ip)) {
    return jsonResponse(429, {
      ok: false,
      error: "Too many requests. Please wait a minute and try again.",
    });
  }

  try {
    const query = event.queryStringParameters || {};

    // Load entire dataset in pages: /.netlify/functions/search?all=1&page=1
    if (query.all === "1" || query.mode === "list") {
      return handleListAll(query);
    }

    return handleSearch(query);
  } catch (err) {
    console.error("[search] error:", err.message);
    return jsonResponse(500, {
      ok: false,
      error: "Request failed. Please try again later.",
    });
  }
}
