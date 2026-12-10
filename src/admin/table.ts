// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: the tabs, search, the table for each tab, and CSV export.
import { store, showToast, fmtDate, esc, emailStatusBadge } from "./context";
import { borrowerEmailFor, lastActivityCell, flaggedForFollowUp, hasNoActiveOwner, rowsFor } from "./records";

let activeTab = "members";

export const getActiveTab = () => activeTab;

// ---------- Search ----------
// The search box matches any value in a record (Member ID, email, name,
// title, status, note, date as 2026-12-07...), not the field names. Every
// word typed must appear. While searching, each tab shows "matches/total",
// and an empty tab points to the tabs that do have matches.
export const SEARCH_TABS = [
  ["members", "count-members", "Members"],
  ["books", "count-books", "Books"],
  ["requests", "count-requests", "Requests"],
  ["confirmations", "count-confirmations", "Status Updates"],
  ["deletions", "count-deletions", "Deleted Books"],
  ["deletedMembers", "count-deleted-members", "Deleted Members"]
];
export const searchTerms = () =>
  (document.getElementById("admin-search").value || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
export const rowTextCache = new WeakMap();
export function rowText(row) {
  if (rowTextCache.has(row)) return rowTextCache.get(row);
  const parts = [];
  const walk = (v) => {
    if (v == null || v === "") return;
    if (typeof v === "object") {
      if (typeof v.toDate === "function") return parts.push(v.toDate().toISOString().slice(0, 10));
      return Object.values(v).forEach(walk);
    }
    // Millisecond times (e.g. 1796280526079) also match as a date.
    if (typeof v === "number" && v > 1e12 && v < 1e13) parts.push(new Date(v).toISOString().slice(0, 10));
    parts.push(String(v));
  };
  walk(row);
  const text = parts.join(" \u0001 ").toLowerCase();
  rowTextCache.set(row, text);
  return text;
}
export const rowMatches = (row, terms) => terms.every((t) => rowText(row).includes(t));

export function updateTabCounts() {
  const terms = searchTerms();
  const elsewhere = [];
  for (const [tab, countId, label] of SEARCH_TABS) {
    const rows = rowsFor(tab);
    const el = document.getElementById(countId);
    if (!terms.length) {
      el.textContent = rows.length;
      el.classList.remove("has-match", "no-match");
      continue;
    }
    const n = rows.filter((r) => rowMatches(r, terms)).length;
    el.textContent = `${n}/${rows.length}`;
    el.classList.toggle("has-match", n > 0);
    el.classList.toggle("no-match", n === 0);
    if (n && tab !== activeTab) elsewhere.push([tab, label, n]);
  }
  const empty = document.getElementById("table-empty");
  if (!terms.length) {
    empty.textContent = "No records in this view yet.";
  } else if (elsewhere.length) {
    empty.innerHTML = `No match in this tab. Found in: ${elsewhere
      .map(([tab, label, n]) => `<button type="button" class="search-jump" data-jump-tab="${tab}">${esc(label)} (${n})</button>`)
      .join(" ")}`;
  } else {
    empty.textContent = "No match in any tab.";
  }
}
document.getElementById("table-empty").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-jump-tab]");
  if (btn) switchTab(btn.dataset.jumpTab);
});

export function renderTable() {
  const terms = searchTerms();
  updateTabCounts();
  const head = document.getElementById("table-head");
  const body = document.getElementById("table-body");
  const empty = document.getElementById("table-empty");

  const filterRows = (rows) => {
    if (!terms.length) return rows;
    return rows.filter((r) => rowMatches(r, terms));
  };

  if (activeTab === "members") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Member ID</th>
        <th class="py-3 px-4">Name</th>
        <th class="py-3 px-4">Email</th>
        <th class="py-3 px-4">Phone</th>
        <th class="py-3 px-4">City</th>
        <th class="py-3 px-4">Vouch / Book Idea</th>
        <th class="py-3 px-4">Welcome Email</th>
        <th class="py-3 px-4">Joined</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(store.members);
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((m) => `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4 font-semibold text-[#1e2a4a] whitespace-nowrap">${esc(m.memberId || m.id)}</td>
        <td class="py-3 px-4 font-medium">${esc(m.name)}</td>
        <td class="py-3 px-4">
          ${m.isTest === true && m.email
            ? `<button type="button" data-test-user-email="${esc(m.id)}" aria-label="Copy email for ${esc(m.name)}" class="whitespace-nowrap text-[#1e2a4a] hover:underline cursor-pointer">Copy test email</button>`
            : esc(m.email)}
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${esc(m.phone || (m.isTest === true ? "0000000000" : ""))}</td>
        <td class="py-3 px-4">${esc(m.city || (m.isTest === true ? "Japan" : ""))}</td>
        <td class="py-3 px-4 max-w-xs">
          <div>${esc(m.vouch)}</div>
          ${m.bookIdea ? `<div class="text-[11px] text-[#5f6577] mt-0.5">Books: ${esc(m.bookIdea)}</div>` : ""}
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(m.welcomeEmailSent, m.welcomeEmailError)}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(m.createdAt)}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button data-edit="member" data-id="${esc(m.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
          <button data-delete-member="${esc(m.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
        </td>
      </tr>
    `).join("");
  } else if (activeTab === "books") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Book</th>
        <th class="py-3 px-4">Tier</th>
        <th class="py-3 px-4">Owner</th>
        <th class="py-3 px-4">City</th>
        <th class="py-3 px-4">Status</th>
        <th class="py-3 px-4">Borrower Email</th>
        <th class="py-3 px-4">Last Activity</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(store.books);
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((b) => `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4">
          <div class="font-medium text-[#121a2e]">${esc(b.title)}</div>
          <div class="text-[11px] text-[#5f6577]">by ${esc(b.author)}</div>
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${b.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
        <td class="py-3 px-4">
          <div>${esc(b.owner)} <span class="text-[11px] text-[#5f6577]">(${esc(b.ownerMemberId || "")})</span>
            ${b.tier === "pass-along" && b.status === "Borrowed" && b.handoverRequestId ? `<span class="ml-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#e0a526]/15 text-[#8a5a00] border border-[#e0a526]/40" title="Handed over, but the reader hasn't opened the site since, so the book is still listed under the previous holder. It moves to the reader as soon as they sign in; their waitlist alerts already go to the reader.">Passed to reader · not yet picked up</span>` : ""}
            ${hasNoActiveOwner(b) ? `<span class="ml-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#b4532f]/10 text-[#b4532f] border border-[#b4532f]/30" title="This owner is no longer a member, so nobody can update this book from the site. Change its status here or delete it.">Owner removed</span>` : ""}</div>
          <div class="text-[11px] text-[#5f6577]">${esc(b.ownerEmail)}</div>
        </td>
        <td class="py-3 px-4">${esc(b.city)}</td>
        <td class="py-3 px-4 whitespace-nowrap">
          <select data-book-id="${esc(b.id)}" class="book-status-select px-2.5 py-1 rounded-lg border border-[#e4e6ee] bg-[#ffffff] text-xs">
            <option value="Available" ${b.status === "Available" ? "selected" : ""}>Available</option>
            <option value="Requested" ${b.status === "Requested" ? "selected" : ""}>Requested</option>
            <option value="Borrowed" ${b.status === "Borrowed" ? "selected" : ""}>Borrowed</option>
          </select>
        </td>
        <td class="py-3 px-4 text-[#5f6577]">${esc(borrowerEmailFor(b) || "—")}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${lastActivityCell(b)}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button data-edit="book" data-id="${esc(b.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
          <button data-delete-book="${esc(b.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
        </td>
      </tr>
    `).join("");
  } else if (activeTab === "requests") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Type</th>
        <th class="py-3 px-4">Book</th>
        <th class="py-3 px-4">Requester</th>
        <th class="py-3 px-4">Handoff & Station</th>
        <th class="py-3 px-4">Owner</th>
        <th class="py-3 px-4">Request Email</th>
        <th class="py-3 px-4">Requested At</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(store.requests);
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((r) => `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4 whitespace-nowrap font-medium text-[#1e2a4a]">${esc(r.type || "Request")}${r.cancelledAt ? `<div class="text-[11px] font-normal text-[#b4532f]">${r.type === "Waitlist" ? "Left waitlist" : "Cancelled"} ${esc(fmtDate(r.cancelledAt))}</div>` : ""}</td>
        <td class="py-3 px-4 font-medium">${esc(r.bookTitle)}</td>
        <td class="py-3 px-4">
          <div>${esc(r.requesterName)}</div>
          <div class="text-[11px] text-[#5f6577]">${esc(r.requesterContact)}</div>
        </td>
        <td class="py-3 px-4">
          <div>${esc(r.handoff)}</div>
          <div class="text-[11px] text-[#5f6577]">${esc(r.station)}</div>
        </td>
        <td class="py-3 px-4">
          <div>${esc(r.owner)}</div>
          <div class="text-[11px] text-[#5f6577]">${esc(r.ownerEmail)}</div>
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(r.requestEmailSent, r.requestEmailError)}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(r.createdAt)}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button data-edit="request" data-id="${esc(r.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
          <button data-delete-request="${esc(r.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
        </td>
      </tr>
    `).join("");
  } else if (activeTab === "confirmations") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Book</th>
        <th class="py-3 px-4">New Status</th>
        <th class="py-3 px-4">Verified By</th>
        <th class="py-3 px-4">Member ID</th>
        <th class="py-3 px-4">Recipient Email</th>
        <th class="py-3 px-4">Follow Up</th>
        <th class="py-3 px-4">Confirmed At</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(rowsFor("confirmations"));
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((c) => {
      const followUpCell = !flaggedForFollowUp(c)
        ? `<span class="text-[#5f6577]">—</span>`
        : c.followUpResolved
        ? `<span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#1e2a4a]/10 text-[#1e2a4a] border border-[#1e2a4a]/25" title="Resolved ${esc(fmtDate(c.resolvedAt))}">Resolved</span>`
        : `<span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#b4532f]/12 text-[#b4532f] border border-[#b4532f]/30">Follow up</span>
           <button data-resolve-followup="${esc(c.id)}" class="ml-1.5 text-[11px] text-[#1e2a4a] hover:underline cursor-pointer">Resolve</button>`;
      return `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4 font-medium">${esc(c.bookTitle)}</td>
        <td class="py-3 px-4 whitespace-nowrap font-semibold text-[#1e2a4a]">${esc(c.newStatus)}</td>
        <td class="py-3 px-4">${esc(c.verifiedByEmail)}</td>
        <td class="py-3 px-4 whitespace-nowrap">${esc(c.memberId)}</td>
        <td class="py-3 px-4 text-[#5f6577]">${esc(c.recipientEmail || "—")}</td>
        <td class="py-3 px-4 whitespace-nowrap">${followUpCell}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(c.confirmedAt)}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button data-edit="confirmation" data-id="${esc(c.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
          <button data-delete-confirmation="${esc(c.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
        </td>
      </tr>`;
    }).join("");
  } else if (activeTab === "deletions") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Book</th>
        <th class="py-3 px-4">Tier</th>
        <th class="py-3 px-4">Owner</th>
        <th class="py-3 px-4">Last Status</th>
        <th class="py-3 px-4">Deleted At</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(rowsFor("deletions"));
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((d) => `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4">
          <div class="font-medium text-[#121a2e]">${esc(d.title)}</div>
          <div class="text-[11px] text-[#5f6577]">by ${esc(d.author || "—")}</div>
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${d.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
        <td class="py-3 px-4">
          <div>${esc(d.owner || "—")} <span class="text-[11px] text-[#5f6577]">(${esc(d.ownerMemberId || "")})</span></div>
          <div class="text-[11px] text-[#5f6577]">${esc(d.ownerEmail || "")}</div>
        </td>
        <td class="py-3 px-4 whitespace-nowrap">${esc(d.lastStatus || "—")}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(d.deletedAtServer || d.deletedAt)}
          <div class="text-[11px]">${d.deletedVia === "My page" ? "By the owner on My page" : esc(d.deletedVia || "")}</div></td>
        <td class="py-3 px-4 text-right whitespace-nowrap"><button data-undo-book="${esc(d.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Undo</button></td>
      </tr>
    `).join("");
  } else if (activeTab === "deletedMembers") {
    head.innerHTML = `
      <tr>
        <th class="py-3 px-4">Member ID</th>
        <th class="py-3 px-4">Name</th>
        <th class="py-3 px-4">Email</th>
        <th class="py-3 px-4">City</th>
        <th class="py-3 px-4">Joined</th>
        <th class="py-3 px-4">Deleted At</th>
        <th class="py-3 px-4 text-right">Actions</th>
      </tr>`;
    const rows = filterRows(rowsFor("deletedMembers"));
    empty.classList.toggle("hidden", rows.length > 0);
    body.innerHTML = rows.map((d) => `
      <tr class="hover:bg-[#f6f7fa]/70">
        <td class="py-3 px-4 font-semibold text-[#1e2a4a] whitespace-nowrap">${esc(d.memberId)}</td>
        <td class="py-3 px-4 font-medium">${esc(d.name || "—")}</td>
        <td class="py-3 px-4">${esc(d.email || "—")}</td>
        <td class="py-3 px-4">${esc(d.city || "—")}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${d.joinedAt ? fmtDate(d.joinedAt) : "—"}</td>
        <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(d.deletedAt)}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap"><button data-undo-member="${esc(d.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Undo</button></td>
      </tr>
    `).join("");
  }
}

export const TAB_DESCRIPTIONS = {
  members: "Everyone currently in the circle. Deleting a member removes their ID and lets their email join again.",
  books: "Books on the public shelf. Change a book's status or remove a listing. Books with no activity for 60+ days are marked Inactive.",
  requests: "Borrow requests and waitlist entries sent by members.",
  confirmations: "Status updates from members: handoffs, returns and check-in flags that need follow-up.",
  deletions: "Books removed from the shelf by the organizer, newest first.",
  deletedMembers: "Members removed by the organizer, newest first. Their email can be used to join again."
};

export function switchTab(tab) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  activeTab = tab;
  const wrap = document.getElementById("followup-filter-wrap");
  wrap.classList.toggle("hidden", tab !== "confirmations");
  wrap.classList.toggle("flex", tab === "confirmations");
  const inactiveWrap = document.getElementById("inactive-filter-wrap");
  inactiveWrap.classList.toggle("hidden", tab !== "books");
  inactiveWrap.classList.toggle("flex", tab === "books");
  document.getElementById("tab-description").textContent = TAB_DESCRIPTIONS[tab] || "";
  renderTable();
}

document.getElementById("kpi-followups-btn").addEventListener("click", () => {
  document.getElementById("followup-filter").checked = true;
  switchTab("confirmations");
  document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
});
document.getElementById("followup-filter").addEventListener("change", renderTable);
document.getElementById("inactive-filter").addEventListener("change", renderTable);
document.getElementById("kpi-books-inactive").addEventListener("click", () => {
  document.getElementById("admin-search").value = "";
  document.getElementById("inactive-filter").checked = true;
  switchTab("books");
  document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
});
document.getElementById("kpi-books-orphaned").addEventListener("click", () => {
  document.getElementById("admin-search").value = "";
  document.getElementById("inactive-filter").checked = false;
  switchTab("books");
  document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
});

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.getElementById("admin-search").addEventListener("input", renderTable);
document.getElementById("admin-search").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.target.value = ""; renderTable(); }
});

function csvCell(value) {
  const text = String(value ?? "");
  // CSV quotes escape delimiters, while the apostrophe marks formulas as text.
  const formula = typeof value !== "number" &&
    (/^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text));
  return `"${(formula ? "'" + text : text).replace(/"/g, '""')}"`;
}

export function serializeCsv(rows) {
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  return [
    headers.map(csvCell).join(","),
    ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(","))
  ].join("\n");
}

document.getElementById("export-csv-btn").addEventListener("click", () => {
  const rows = rowsFor(activeTab);
  if (!rows.length) {
    showToast("Nothing to export in this tab.");
    return;
  }
  const csv = serializeCsv(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `book-and-chai-${activeTab}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});
