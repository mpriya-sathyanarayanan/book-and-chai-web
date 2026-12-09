// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The shelf: filters, paging and the book cards.

import { coverCache, coverKeyFor, loadCovers, wireCoverImages } from "./covers";
import { favButton, isFavorite } from "./favorites";
import { t } from "./i18n";
import { currentMember, memberData } from "./member";
import { highlightSharedBook, sharedBookId, sharedBookShown, sharedHighlightUntil } from "./share";
import { myRequestOn, onWaitlistFor } from "./myrequests";
import { canMessageOwner } from "./chat";
import { appState } from "./state";
import { BOOKSHELF_PATH } from "./siteRoutes";
import { findCopies } from "./bookMatch";
import { activityHtml, escapeHtml, fillTemplate } from "./util";

export let activeTierFilter = "all";

export const COVER_PALETTES = [
  "bg-gradient-to-br from-[#233934] via-[#2F5241] to-[#16241F]",
  "bg-gradient-to-br from-[#8C3F27] via-[#B55D3D] to-[#4A2013]",
  "bg-gradient-to-br from-[#243247] via-[#344966] to-[#151D29]",
  "bg-gradient-to-br from-[#6E3B3B] via-[#8F4F4A] to-[#3D1F1F]"
];

// Covers without an Open Library picture use the tier colour, matching
// the Pass Along (indigo) and Lend (terracotta) labels. The stored coverBg
// value is no longer used for display.
const COVER_PASS = "bg-gradient-to-br from-[#2C3D66] via-[#1E2A4A] to-[#121A2E]";
const COVER_LEND = "bg-gradient-to-br from-[#C56A45] via-[#B4532F] to-[#6E2E18]";

// The organizer's test books are stored as "[TEST] Title" (so the admin page
// can find and remove them), but the site shows just "Title": it reads
// naturally and the cover lookup finds the real book's cover. storedTitle
// keeps the saved title for writes the rules compare with it.
const TEST_TITLE_PREFIX = /^\[TEST\]\s*/;
export function withShownTitle(book) {
  if (typeof book.title !== "string" || !TEST_TITLE_PREFIX.test(book.title)) return book;
  return { ...book, storedTitle: book.title, title: book.title.replace(TEST_TITLE_PREFIX, "") };
}

export function bookById(id) {
  return appState.books.find((b) => String(b.id) === String(id));
}

// All / Pass Along / Lend chips (everyone). Pass Along or Lend shows only
// that kind (tap again for both); All shows the whole shelf again, also
// leaving My books / Favourites.
export function setTierFilter(tier) {
  activeTierFilter = tier !== "all" && activeTierFilter === tier ? "all" : tier;
  if (tier === "all" && activeScope !== "all") {
    activeScope = "all";
    markScopeButtons();
  }
  shelfPage = 1;
  document.querySelectorAll(".tier-btn").forEach((btn) => {
    const on = btn.dataset.tier === activeTierFilter;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  renderBooks();
}

// My books / Favourites (members, row above): tap to show only those, tap
// again for every book. Works together with the kind chips, search and status.
export let activeScope = "all";
function markScopeButtons() {
  document.querySelectorAll(".scope-btn").forEach((btn) => {
    const on = btn.dataset.scope === activeScope;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}
export function setShelfScope(scope) {
  activeScope = scope !== "all" && activeScope === scope ? "all" : scope;
  shelfPage = 1;
  markScopeButtons();
  renderBooks();
}

export function resetFilters() {
  setShelfScope("all");
  setTierFilter("all");
  const searchEl = document.getElementById("search-input");
  const statusEl = document.getElementById("status-filter");
  if (searchEl) searchEl.value = "";
  if (statusEl) statusEl.value = "all";
  renderBooks();
}

// ---------- Shelf paging ----------
// 6 books a page, with numbered pages under the shelf (‹ 1 2 3 … 17 ›).
const SHELF_PAGE = 6;
let shelfPage = 1;

// Search, status and tier changes start again from the first page.
export function onShelfFilterChange() {
  shelfPage = 1;
  renderBooks();
}

export function goToShelfPage(n) {
  shelfPage = n;
  renderBooks();
  document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// The page numbers to show: always the first and last, the current page and
// its neighbours, and "…" for the gaps (1 … 4 5 6 … 17).
function shelfPageList(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const keep = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => keep.add(n));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((n) => keep.add(n));
  const nums = [...keep].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => {
    if (i && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

// Page numbers for a list (the shelf, or a My page tab): which list the
// buttons belong to goes in data-page-list, the page in data-page.
export function pagerHtml(list, current, total, count, perPage) {
  const arrow = (n, label, glyph) =>
    `<button type="button" class="shelf-page shelf-page-arrow" data-page-list="${list}" data-page="${n}" aria-label="${escapeHtml(label)}"${n < 1 || n > total ? " disabled" : ""}>${glyph}</button>`;
  const nums = shelfPageList(current, total)
    .map((n) =>
      n === "…"
        ? `<span class="shelf-page-gap" aria-hidden="true">…</span>`
        : `<button type="button" class="shelf-page${n === current ? " is-current" : ""}" data-page-list="${list}" data-page="${n}"${n === current ? ' aria-current="page"' : ""} aria-label="${escapeHtml(fillTemplate(t("shelf_page_label"), { n: String(n) }))}">${n}</button>`
    )
    .join("");
  const from = (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, count);
  return `<nav class="shelf-pager" aria-label="${escapeHtml(t("shelf_pages_label"))}">${arrow(current - 1, t("shelf_prev"), "‹")}${nums}${arrow(current + 1, t("shelf_next"), "›")}</nav>
    <p class="shelf-range">${escapeHtml(fillTemplate(t("shelf_range"), { from: String(from), to: String(to), total: String(count) }))}</p>`;
}

function shelfPagerHtml(total, count) {
  return pagerHtml("shelf", shelfPage, total, count, SHELF_PAGE);
}

export function isMyBook(book) {
  return Boolean(currentMember && book && memberData.bookIds.has(String(book.id)));
}

// Another member's copy of this book that can be requested right now (for
// someone about to join, or already on, this copy's waitlist).
export function otherAvailableCopy(book) {
  if (!book) return null;
  return (
    findCopies(appState.books, book.title, book.author).find(
      (b) => String(b.id) !== String(book.id) && b.status === "Available" && !isMyBook(b)
    ) || null
  );
}

function myBookBadge() {
  return `<span class="my-book-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>${escapeHtml(t("card_my_book"))}</span>`;
}

function bookCoverHtml(book) {
  const isPassAlong = book.tier === "pass-along";
  const coverClass = isPassAlong ? COVER_PASS : COVER_LEND;
  const coverKey = coverKeyFor(book);
  const coverUrl = coverCache[coverKey]?.u || "";
  const coverImg = coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="" loading="lazy" decoding="async" />` : "";
  return `<div class="book-cover ${coverClass} select-none" data-cover-key="${escapeHtml(coverKey)}" aria-hidden="true">
    <span class="text-[7px] uppercase tracking-wider opacity-75 line-clamp-1">${escapeHtml(t(isPassAlong ? "filter_pass" : "filter_lend"))}</span>
    <span class="text-[10px] font-semibold leading-tight line-clamp-4">${escapeHtml(book.title)}</span>
    ${coverImg}
  </div>`;
}

function renderShelfPreview() {
  const section = document.getElementById("shelf-preview");
  const list = document.getElementById("shelf-preview-books");
  if (!section || !list) return;
  const books = currentMember ? [] : appState.books.filter((book) => book.status === "Available").slice(0, 3);
  section.classList.toggle("hidden", books.length === 0);
  list.innerHTML = books.map((book) => `
    <a href="${BOOKSHELF_PATH}?book=${encodeURIComponent(book.id)}&amp;from=preview" class="book-card hover:border-ink">
      <div class="flex items-center gap-4">
        ${bookCoverHtml(book)}
        <div class="min-w-0">
          <h3 class="book-title">${escapeHtml(book.title)}</h3>
          <p class="mt-1 text-xs text-sepia">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)}</p>
          <p class="mt-2 text-xs text-ink"><span class="status-dot" style="background:var(--bc-teal)"></span>${escapeHtml(t("status_available_label"))}</p>
        </div>
      </div>
    </a>`).join("");
  if (books.length && !document.getElementById("home-page")?.classList.contains("hidden")) {
    wireCoverImages(list);
    loadCovers(books);
  }
}

export function renderBooks() {
  renderShelfPreview();
  const listEl = document.getElementById("books-list");
  const emptyEl = document.getElementById("empty-state");
  if (!listEl || !emptyEl) return;

  const searchQuery = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("status-filter")?.value || "all";

  const filtered = appState.books.filter((book) => {
    const matchesScope =
      activeScope === "all" || (activeScope === "mine" ? isMyBook(book) : activeScope === "starred" ? isFavorite(book.id) : true);
    const matchesTier = activeTierFilter === "all" || book.tier === activeTierFilter;
    const matchesStatus = statusFilter === "all" || book.status === statusFilter;
    const matchesSearch =
      !searchQuery ||
      (book.title || "").toLowerCase().includes(searchQuery) ||
      (book.author || "").toLowerCase().includes(searchQuery) ||
      (book.owner || "").toLowerCase().includes(searchQuery) ||
      (book.city || "").toLowerCase().includes(searchQuery);
    return matchesScope && matchesTier && matchesStatus && matchesSearch;
  });

  const emptyTitle = emptyEl.querySelector("[data-i18n='empty_title']");
  // Why nothing shows: the shelf is empty, I have none (my books /
  // favourites), or there are some but the filters leave none.
  const mineCount = activeScope === "mine" ? appState.books.filter((b) => isMyBook(b)).length
    : activeScope === "starred" ? appState.books.filter((b) => isFavorite(b.id)).length
    : appState.books.length;
  const emptyKey =
    activeScope === "mine" ? (mineCount ? "my_books_no_match" : "my_books_empty")
    : activeScope === "starred" ? (mineCount ? "starred_no_match" : "starred_empty")
    : mineCount ? "empty_no_match" : "empty_title";
  if (emptyTitle) emptyTitle.textContent = t(emptyKey);
  if (filtered.length === 0) {
    listEl.innerHTML = "";
    emptyEl.classList.remove("hidden");
    // No books: no page numbers either (they belonged to the previous view).
    const pager = document.getElementById("shelf-more");
    if (pager) {
      pager.classList.add("hidden");
      pager.innerHTML = "";
    }
    return;
  }

  emptyEl.classList.add("hidden");

  const totalPages = Math.ceil(filtered.length / SHELF_PAGE);
  // A book opened from a shared link must be on the page shown.
  if (sharedBookId && !sharedBookShown) {
    const idx = filtered.findIndex((b) => String(b.id) === sharedBookId);
    if (idx >= 0) shelfPage = Math.floor(idx / SHELF_PAGE) + 1;
  }
  // Books removed meanwhile: stay within the pages there are.
  shelfPage = Math.min(Math.max(1, shelfPage), totalPages);
  const visible = filtered.slice((shelfPage - 1) * SHELF_PAGE, shelfPage * SHELF_PAGE);
  const pagerEl = document.getElementById("shelf-more");
  if (pagerEl) {
    pagerEl.classList.toggle("hidden", totalPages <= 1);
    pagerEl.innerHTML = totalPages > 1 ? shelfPagerHtml(totalPages, filtered.length) : "";
  }

  listEl.innerHTML = visible
    .map((book) => {
      const isPassAlong = book.tier === "pass-along";
      const isAvailable = book.status === "Available";
      const isRequested = book.status === "Requested";

      const stampHtml = isPassAlong
        ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
        : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;

      const dotColor = isAvailable ? "var(--bc-teal)" : isRequested ? "var(--bc-rust)" : "#9aa0ae";
      const statusText = isAvailable
        ? t("status_available_label")
        : isRequested
        ? t("status_requested_label")
        : t("status_borrowed_label");

      const safeId = escapeHtml(book.id);
      // Logged out: the member actions look disabled; tapping one asks to log in.
      const locked = !currentMember;
      const lockAttrs = locked ? ` aria-disabled="true" data-tip="${escapeHtml(t("login_to_use"))}"` : "";
      const lockIcon = locked
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lock-icon" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`
        : "";
      const lockCls = locked ? " is-locked" : "";
      // A logged-in member's own books (or Pass Along books they hold): a
      // "My book" badge, and My page instead of Request / Waitlist.
      const isMine = isMyBook(book);
      const primaryAction = isMine
        ? `<button data-book-action="mine" data-book-id="${safeId}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("card_manage_mine"))}</button>`
        : myRequestOn(book) === "live"
        ? `<button type="button" disabled data-book-id="${safeId}" class="book-btn-secondary is-waiting" data-tip="${escapeHtml(t("action_requested_tip"))}" title="${escapeHtml(t("action_requested_tip"))}">${escapeHtml(t("action_requested"))}</button>`
        : myRequestOn(book) === "with_me"
        ? `<button type="button" disabled data-book-id="${safeId}" class="book-btn-secondary is-waiting" data-tip="${escapeHtml(t("action_with_you_tip"))}" title="${escapeHtml(t("action_with_you_tip"))}">${escapeHtml(t("action_with_you"))}</button>`
        : isAvailable
        ? `<button data-book-action="request" data-book-id="${safeId}" class="book-btn-primary${lockCls} cursor-pointer"${lockAttrs}>${lockIcon}${escapeHtml(t("action_request"))}</button>`
        : onWaitlistFor(book)
        ? `<button type="button" disabled data-book-id="${safeId}" class="book-btn-secondary is-waiting" data-tip="${escapeHtml(t("action_on_waitlist_tip"))}" title="${escapeHtml(t("action_on_waitlist_tip"))}">${escapeHtml(t("action_on_waitlist"))}</button>`
        : `<button data-book-action="request" data-book-id="${safeId}" class="book-btn-secondary${lockCls} cursor-pointer"${lockAttrs}>${lockIcon}${escapeHtml(t("action_waitlist"))}</button>`;

      const isShared = String(book.id) === sharedBookId && Date.now() < sharedHighlightUntil;
      // A Pass Along book passed to a reader: dimmed, no Waitlist / share /
      // Message owner, until the reader passes it on (it's Available again).
      // The reader themself sees "With you"; once it's theirs, Manage in My page.
      const passedAlong = isPassAlong && book.status === "Borrowed" && !isMine;
      const withMe = passedAlong && myRequestOn(book) === "with_me";
      const actionsHtml = passedAlong
        ? `<p class="book-passed-note">${escapeHtml(t(withMe ? "card_passed_with_you" : "card_passed_note"))}</p>`
        : `${primaryAction}
            <button data-book-action="share" data-book-id="${safeId}" class="book-btn-share cursor-pointer" title="${escapeHtml(t("share_card_btn"))}" aria-label="${escapeHtml(t("share_card_btn"))}: ${escapeHtml(book.title)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/></svg>
            </button>
            ${canMessageOwner(book)
              ? `<button data-book-action="chat" data-book-id="${safeId}" class="book-btn-link cursor-pointer">${escapeHtml(t("chat_message_owner"))}</button>`
              : ""}`;

      return `
        <article data-book-card="${safeId}" class="book-card${isShared ? " is-shared" : ""}${isMine ? " is-mine" : ""}${passedAlong && !withMe ? " is-passed" : ""}">
          <div class="flex items-start gap-4">
            ${bookCoverHtml(book)}
            <div class="min-w-0 flex-1">
              ${stampHtml}${isMine ? myBookBadge() : ""}
              <h3 class="book-title mt-2">${escapeHtml(book.title)}</h3>
              <p class="text-xs text-sepia mt-1">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)}</p>
              <p class="text-xs mt-2.5 text-ink"><span class="status-dot" style="background:${dotColor}"></span>${escapeHtml(statusText)}</p>
              <p class="text-xs text-sepia mt-1">${escapeHtml(book.city)} · ${escapeHtml(t("card_shared_by"))} <span class="text-ink">${escapeHtml(book.owner)}</span></p>
            </div>
            ${currentMember && !isMine ? favButton(book) : ""}
          </div>
          ${book.note ? `<p class="book-note">“${escapeHtml(book.note)}”</p>` : ""}
          <p class="text-[11px] text-sepia mt-2.5 mb-4">${activityHtml(book)}</p>
          <div class="book-actions">
            ${actionsHtml}
          </div>
        </article>
      `;
    })
    .join("");
  wireCoverImages(listEl);
  loadCovers(visible);
  highlightSharedBook();
}
