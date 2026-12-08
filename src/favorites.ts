// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { t } from "./i18n";
import { currentMember, memberData } from "./member";
import { loginExpired, renderMyPage } from "./mypage";
import { renderBooks } from "./shelf";
import { showToast } from "./ui";
import { escapeHtml, saveErrorText, withTimeout } from "./util";

// ---------- Favourites ----------
// Logged-in members star books on the shelf; the shelf's Starred filter
// shows them. Stored per member and book in favorites/{memberId}_{bookId}.
export function isFavorite(bookId) {
  return Boolean(currentMember && memberData.favorites.has(String(bookId)));
}

function favoriteRef(bookId) {
  return doc(db, "artifacts", appId, "public", "data", "favorites", `${currentMember.id}_${bookId}`);
}

export async function toggleFavorite(bookId) {
  if (!currentMember || !db) return;
  const id = String(bookId);
  const was = memberData.favorites.has(id);
  // Show the change at once; the live list confirms it (or puts it back).
  if (was) memberData.favorites.delete(id);
  else memberData.favorites.set(id, Date.now());
  renderBooks();
  renderMyPage();
  try {
    if (was) await withTimeout(deleteDoc(favoriteRef(id)));
    else await withTimeout(setDoc(favoriteRef(id), { memberId: currentMember.id, bookId: id, createdAt: serverTimestamp() }));
    showToast(t(was ? "fav_removed_title" : "fav_added_title"), t(was ? "fav_removed_msg" : "fav_added_msg"));
  } catch (err) {
    console.error("Favourite save error:", err?.code, err?.message, err);
    if (was) memberData.favorites.set(id, Date.now());
    else memberData.favorites.delete(id);
    renderBooks();
    renderMyPage();
    if (err?.code === "permission-denied" && (await loginExpired())) return;
    showToast(t("fav_error_title"), saveErrorText(err));
  }
}

export function favButton(book) {
  const on = isFavorite(book.id);
  const label = t(on ? "fav_remove" : "fav_add");
  return `<button type="button" data-book-action="fav" data-book-id="${escapeHtml(book.id)}" class="book-fav${on ? " is-on" : ""} cursor-pointer" aria-pressed="${on}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}: ${escapeHtml(book.title)}">
      <svg viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.36l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"/></svg>
    </button>`;
}
