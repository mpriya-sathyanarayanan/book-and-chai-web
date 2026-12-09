// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Sharing a book: copy its link from a card, the share panel after adding a
// book, and highlighting a book opened from a shared link.

import { t } from "./i18n";
import { renderBooks } from "./shelf";
import { appState } from "./state";
import { BOOKSHELF_PATH } from "./siteRoutes";
import { showToast } from "./ui";
import { copyText, fillTemplate } from "./util";

// ---------- Share a book from its card ----------
// Copies the book's link and confirms with a message; no system share sheet.
export function shareBookFromCard(bookId) {
  const book = appState.books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  copyBookLink(bookShareUrl(book.id));
}

async function copyBookLink(url) {
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = url;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
  }
  showToast(t("share_card_copied_title"), t("share_card_copied_msg"));
}

// ---------- sharing ----------
// Link to one book: opens the shelf and highlights it (see highlightSharedBook).
function bookShareUrl(bookId) {
  const url = new URL(BOOKSHELF_PATH, window.location.origin);
  url.searchParams.set("book", bookId);
  return url.toString();
}

export function showSharePanel(bookId, title) {
  const url = bookShareUrl(bookId);
  const text = fillTemplate(t("share_text"), { title });
  document.getElementById("add-book-form").classList.add("hidden");
  document.getElementById("add-shared-box").classList.remove("hidden");
  document.getElementById("add-shared-title").textContent = fillTemplate(t("share_published"), { title });
  document.getElementById("add-share-url").value = url;

  const nativeBtn = document.getElementById("share-native-btn");
  nativeBtn.classList.toggle("hidden", typeof navigator.share !== "function");
  nativeBtn.onclick = () => navigator.share({ title: "Book & Chai", text, url }).catch(() => {});
  document.getElementById("share-copy-btn").onclick = () => copyText(url);
}

export function hideSharePanel() {
  document.getElementById("add-shared-box")?.classList.add("hidden");
  document.getElementById("add-book-form")?.classList.remove("hidden");
}

// Someone opened a shared link (?book=ID): once the shelf loads, scroll to
// that book, highlight it, and welcome them with a Join link.
const bookLinkParams = new URLSearchParams(window.location.search);
export const sharedBookId = bookLinkParams.get("book");
export let sharedBookShown = false;
export let sharedHighlightUntil = 0; // kept through shelf refreshes until this time
export function highlightSharedBook() {
  if (!sharedBookId) return;
  const book = appState.books.find((b) => String(b.id) === sharedBookId);
  if (!book) return;
  if (sharedBookShown) {
    renderSharedBanner(book);
    return;
  }
  const card = [...document.querySelectorAll("[data-book-card]")].find((el) => el.dataset.bookCard === sharedBookId);
  if (!card) return;
  sharedBookShown = true;
  renderSharedBanner(book);
  sharedHighlightUntil = Date.now() + 6000;
  card.classList.add("is-shared");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => renderBooks(), 6100); // re-render without the highlight
}

function renderSharedBanner(book) {
  if (bookLinkParams.get("from") === "preview") return;
  document.getElementById("shared-banner-text").textContent = fillTemplate(t("share_banner"), { title: book.title, owner: book.owner });
  document.getElementById("shared-banner").classList.remove("hidden");
}
