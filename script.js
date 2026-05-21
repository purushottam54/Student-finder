/**
 * Frontend — loads all records via secure API (paginated), then filters in the browser.
 */

let items = [];
const pageSize = 100;
const API_PAGE_SIZE = 500;
let currentPage = 1;
let searchTimer = null;
let isLoading = false;
let allDataLoaded = false;

const API_URL = "/.netlify/functions/search";

function fmtCurrency(n) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n || 0);
}

function makeFeeDetails(fees) {
  if (!fees || !fees.length) {
    return '<div class="text-gray-500 p-4">NO_DATA_FOUND</div>';
  }

  return `
    <div class="details-panel">
      <div class="mb-2 text-cyan-400">FINANCIAL_RECORDS:</div>
      <table class="details-table">
        <thead>
          <tr>
            <th>YEAR</th>
            <th>STRUCTURE</th>
            <th>CATEGORY</th>
            <th>PAYABLE</th>
            <th>PAID</th>
            <th>FLAGS</th>
          </tr>
        </thead>
        <tbody>
          ${fees
            .map(
              (f) => `
                <tr>
                  <td class="text-cyan-400">${f.year || "N/A"}</td>
                  <td class="text-xs max-w-32 truncate" title="${f.feestructurename || ""}">
                    ${f.feestructurename || "N/A"}
                  </td>
                  <td>${f.category || "N/A"}</td>
                  <td class="currency text-right">${fmtCurrency(f.StudentPayable || 0)}</td>
                  <td class="currency text-right">${fmtCurrency(f.StudentPaid || 0)}</td>
                  <td class="text-xs">${f.regFlag || "N/A"}/${f.lockstatus || "N/A"}</td>
                </tr>
              `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderStats(filtered) {
  const total = filtered.length;
  const totalPayable = filtered.reduce((s, x) => s + x.Payable, 0);
  const totalPaid = filtered.reduce((s, x) => s + x.Paid, 0);
  const totalDue = totalPayable - totalPaid;

  document.getElementById("stats").innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Records Found</div>
      <div class="stat-value">${total.toLocaleString()}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Total Payable</div>
      <div class="stat-value currency">${fmtCurrency(totalPayable)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Total Paid</div>
      <div class="stat-value currency">${fmtCurrency(totalPaid)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Outstanding</div>
      <div class="stat-value currency">${fmtCurrency(totalDue)}</div>
    </div>
  `;
}

function showEmptyState(message) {
  document.getElementById("tbody").innerHTML = `
    <tr class="grid-row">
      <td class="grid-cell text-center text-cyan-400" colspan="13">${message}</td>
    </tr>
  `;
}

function filterItems(list) {
  const q = document.getElementById("search").value.trim().toLowerCase();
  const yearFilter = document.getElementById("yearFilter").value;
  const statusFilter = document.getElementById("statusFilter").value;

  return list.filter((x) => {
    const searchText = [x.StudentId, x.Name, x.RollNo, x.Course, x.Institute, x.Semester, x.Division, x.Years]
      .join(" ")
      .toLowerCase();
    const matchesSearch = !q || searchText.includes(q);
    const matchesYear = !yearFilter || (x.Years || "").includes(yearFilter);
    const matchesStatus = !statusFilter || (x.Status || "") === statusFilter;
    return matchesSearch && matchesYear && matchesStatus;
  });
}

function renderTable(filtered) {
  const tbody = document.getElementById("tbody");
  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize;
  const pageItems = filtered.slice(start, end);

  if (pageItems.length === 0) {
    showEmptyState("NO MATCHING RECORDS FOUND.");
    renderStats(filtered);
    document.getElementById("pagination").innerHTML = "";
    return;
  }

  tbody.innerHTML = pageItems
    .map(
      (x) => `
        <tr class="grid-row">
          <td class="grid-cell student-id">${x.StudentId || "NULL"}</td>
          <td class="grid-cell">${x.Name || "UNKNOWN"}</td>
          <td class="grid-cell">${x.RollNo || "N/A"}</td>
          <td class="grid-cell">${x.Course || "N/A"}</td>
          <td class="grid-cell text-xs">${x.Institute || "N/A"}</td>
          <td class="grid-cell">${x.Semester || "N/A"}</td>
          <td class="grid-cell">${x.Division || "N/A"}</td>
          <td class="grid-cell text-cyan-400">${x.Years || "N/A"}</td>
          <td class="grid-cell currency text-right">${fmtCurrency(x.Payable)}</td>
          <td class="grid-cell currency text-right">${fmtCurrency(x.Paid)}</td>
          <td class="grid-cell">
            <span class="status-badge ${x.Status === "PURSUING" ? "status-pursuing" : "status-passed"}">
              ${x.Category || "N/A"}
            </span>
          </td>
          <td class="grid-cell">
            <span class="status-badge ${x.Status === "PURSUING" ? "status-pursuing" : "status-passed"}">
              ${x.Status || "UNKNOWN"}
            </span>
          </td>
          <td class="grid-cell">
            <details>
              <summary class="text-cyan-400 hover:text-white cursor-pointer text-xs">DECRYPT</summary>
              ${makeFeeDetails(x.Fees)}
            </details>
          </td>
        </tr>
      `
    )
    .join("");

  renderStats(filtered);
  renderPagination(filtered.length);
}

function renderPagination(total) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const container = document.getElementById("pagination");

  container.innerHTML = `
    <button ${currentPage <= 1 ? "disabled" : ""} onclick="changePage(${currentPage - 1})"
            class="hacker-button ${currentPage <= 1 ? "opacity-30" : ""}">&lt;&lt; PREV</button>
    <div class="page-info">PAGE ${currentPage} OF ${totalPages}</div>
    <button ${currentPage >= totalPages ? "disabled" : ""} onclick="changePage(${currentPage + 1})"
            class="hacker-button ${currentPage >= totalPages ? "opacity-30" : ""}">NEXT &gt;&gt;</button>
  `;
}

function changePage(p) {
  const filtered = filterItems(items);
  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  if (p < 1 || p > totalPages) return;
  currentPage = p;
  renderTable(filtered);
}

window.changePage = changePage;

function populateFilters(list) {
  const years = new Set();
  list.forEach((x) =>
    (x.Years || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((y) => years.add(y))
  );

  const sel = document.getElementById("yearFilter");
  const keepFirst = sel.options[0];
  sel.innerHTML = "";
  sel.appendChild(keepFirst);

  [...years].sort().forEach((y) => {
    const opt = document.createElement("option");
    opt.value = y;
    opt.textContent = y;
    sel.appendChild(opt);
  });
}

function applyFilters() {
  if (!allDataLoaded) return;
  currentPage = 1;
  renderTable(filterItems(items));
}

function scheduleFilter() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFilters, 300);
}

/** Fetch every page from the API and merge into items[] */
async function loadAllRecords() {
  if (isLoading) return;
  isLoading = true;
  allDataLoaded = false;
  items = [];

  showEmptyState("LOADING ALL RECORDS FROM SECURE DATABASE...");
  renderStats([]);

  try {
    console.log("%c[SYSTEM] Loading all student records...", "color: #00ff41; background: #000");

    let page = 1;
    let totalPages = 1;

    while (page <= totalPages) {
      showEmptyState(`LOADING RECORDS... PAGE ${page} OF ${totalPages}`);

      const params = new URLSearchParams({
        all: "1",
        page: String(page),
        limit: String(API_PAGE_SIZE),
      });

      const res = await fetch(`${API_URL}?${params}`, { cache: "no-store" });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      if (Array.isArray(data.results)) {
        items = items.concat(data.results);
      }

      totalPages = data.totalPages || 1;
      page += 1;
    }

    allDataLoaded = true;
    populateFilters(items);
    currentPage = 1;
    renderTable(items);

    console.log(
      `%c[SYSTEM] Loaded ${items.length.toLocaleString()} records.`,
      "color: #00ff41; background: #000"
    );
  } catch (err) {
    console.error("%c[ERROR] Failed to load data:", err, "color: #ff4444; background: #000");
    showEmptyState("CONNECTION ERROR. Restart: netlify dev — then refresh this page.");
    renderStats([]);
    document.getElementById("pagination").innerHTML = "";
  } finally {
    isLoading = false;
  }
}

document.getElementById("exportCsv").addEventListener("click", () => {
  const filtered = filterItems(items);
  if (filtered.length === 0) return;

  const headers = [
    "StudentId",
    "Name",
    "RollNo",
    "Course",
    "Institute",
    "Semester",
    "Division",
    "Years",
    "Payable",
    "Paid",
    "Category",
    "Status",
  ];
  const csv = [
    headers.join(","),
    ...filtered.map((row) =>
      headers.map((h) => `"${(row[h] || "").toString().replace(/"/g, '""')}"`).join(",")
    ),
  ].join("\n");

  const blob = new Blob([csv], { type: "text/csv" });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "extracted_data.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
});

function init() {
  document.getElementById("search").addEventListener("input", scheduleFilter);

  document.getElementById("yearFilter").addEventListener("change", () => {
    currentPage = 1;
    applyFilters();
  });

  document.getElementById("statusFilter").addEventListener("change", () => {
    currentPage = 1;
    applyFilters();
  });

  loadAllRecords();
}

init();
