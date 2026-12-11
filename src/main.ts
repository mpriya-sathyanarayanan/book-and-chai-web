// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Entry point: loads every module, exposes the handlers that index.html
// calls (onclick="..."), and starts the page.

import { initChat, openChatAbout } from "./chat";
import { submitNewBook } from "./addbook";
import { submitContactForm } from "./contact";
import { toggleFavorite } from "./favorites";
import { initCloudSync } from "./firebase";
import { openProgressModal } from "./history";
import { currentLang, setLanguage } from "./i18n";
import { copyIssuedId, renderJoinPopup, submitInviteRequest, useIssuedIdToAddBook } from "./join";
import {
  loginWithIssuedId,
  logoutMember,
  onMemberNavClick,
  onShelfAddClick,
  renderMemberNav,
  showLockPopover,
  submitLogin
} from "./login";
import { closeMyPage, myPages, onMyPageAction, onNotifFilter, onNotifSearch, openMyPage, renderMyPage, setMyTab, syncMyPageRoute } from "./mypage";
import { openRequestModal, submitBookRequest, updateRequestStationField } from "./requests";
import { hideSharePanel, shareBookFromCard } from "./share";
import { goToShelfPage, onShelfFilterChange, renderBooks, resetFilters, setShelfScope, setTierFilter } from "./shelf";
import { appState } from "./state";
import { BOOKSHELF_PATH } from "./siteRoutes";
import {
  ALL_MODAL_IDS,
  closeModal,
  handleDialogKeydown,
  openMailGuideFromRequest,
  openModal,
  switchFromRequestToInviteModal,
  switchToInviteModal
} from "./ui";
import { showYouTubeLink } from "./video";

window.setLanguage = setLanguage;
window.openModal = openModal;
window.closeModal = closeModal;
window.switchToInviteModal = switchToInviteModal;
window.switchFromRequestToInviteModal = switchFromRequestToInviteModal;
window.setTierFilter = setTierFilter;
window.resetFilters = resetFilters;
window.setShelfScope = setShelfScope;
window.renderBooks = renderBooks;
window.onShelfFilterChange = onShelfFilterChange;
window.openRequestModal = openRequestModal;
window.updateRequestStationField = updateRequestStationField;
window.submitBookRequest = submitBookRequest;
window.submitInviteRequest = submitInviteRequest;
window.copyIssuedId = copyIssuedId;
window.useIssuedIdToAddBook = useIssuedIdToAddBook;
window.loginWithIssuedId = loginWithIssuedId;
window.onShelfAddClick = onShelfAddClick;
window.submitNewBook = submitNewBook;
window.submitContactForm = submitContactForm;
window.submitLogin = submitLogin;
window.logoutMember = logoutMember;
window.onMemberNavClick = onMemberNavClick;
window.openMyPage = openMyPage;
window.closeMyPage = closeMyPage;
window.addEventListener("popstate", syncMyPageRoute);
window.addEventListener("hashchange", syncMyPageRoute);
window.openProgressModal = openProgressModal;

window.addEventListener("keydown", handleDialogKeydown);
window.addEventListener("click", (e) => {
  const shelfLink = e.target instanceof Element && e.target.closest(`a[href="${BOOKSHELF_PATH}"]`);
  if (shelfLink && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    if (location.pathname !== BOOKSHELF_PATH) history.pushState(null, "", BOOKSHELF_PATH);
    syncMyPageRoute();
    if (e.detail === 0) document.getElementById("catalog-title")?.focus();
    else window.scrollTo(0, 0);
  }
  ALL_MODAL_IDS.forEach((id) => {
    const modal = document.getElementById(id);
    if (modal && e.target === modal) closeModal(id);
  });

});

window.addEventListener("DOMContentLoaded", () => {
  document.getElementById("req-mail-guide")?.addEventListener("click", openMailGuideFromRequest);
  initChat(renderMyPage);
  appState.memberChecked = false;
  syncMyPageRoute();
  document.getElementById("share-add-another")?.addEventListener("click", hideSharePanel);
  document.getElementById("shelf-more")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    goToShelfPage(Number(btn.dataset.page));
  });
  // Refresh relative times ("5 minutes ago") once a minute.
  setInterval(() => {
    renderBooks();
    renderMyPage();
  }, 60000);
  document.getElementById("books-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-book-action]");
    if (!btn) return;
    if (btn.classList.contains("is-locked")) {
      showLockPopover(btn);
      return;
    }
    if (btn.dataset.bookAction === "request") openRequestModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "chat") openChatAbout(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "share") shareBookFromCard(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "progress") openProgressModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "mine") openMyPage("books", btn.dataset.bookId);
    else if (btn.dataset.bookAction === "fav") toggleFavorite(btn.dataset.bookId);
  });
  document.getElementById("my-page")?.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-my-tab]");
    if (tabBtn) setMyTab(tabBtn.dataset.myTab);
    const notifFilterBtn = e.target.closest("[data-notif-filter]");
    if (notifFilterBtn) onNotifFilter(notifFilterBtn.dataset.notifFilter);
    const actionBtn = e.target.closest("[data-my-action]");
    if (actionBtn) onMyPageAction(actionBtn.dataset.myAction, actionBtn.dataset.bookId, actionBtn.dataset.requestId);
    // Page numbers under My books, My requests and Favourites.
    const pageBtn = e.target.closest("[data-page-list]");
    if (pageBtn && !pageBtn.disabled && pageBtn.dataset.pageList in myPages) {
      myPages[pageBtn.dataset.pageList] = Number(pageBtn.dataset.page);
      renderMyPage();
      document.querySelector("#my-page .my-tabs")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  });
  document.getElementById("my-page")?.addEventListener("input", (e) => {
    if (e.target.id === "notif-search") onNotifSearch(e.target.value);
  });
  document.getElementById("my-page")?.addEventListener("toggle", (e) => {
    const card = e.target;
    if (!(card instanceof HTMLDetailsElement) || !card.isConnected) return;
    const { requestId, myBook } = card.dataset;
    if (requestId) {
      if (card.open) appState.expandedRequestIds.add(requestId);
      else appState.expandedRequestIds.delete(requestId);
    } else if (myBook) {
      if (card.open) appState.collapsedBookIds.delete(myBook);
      else appState.collapsedBookIds.add(myBook);
    }
  }, true);
  renderMemberNav();
  showYouTubeLink();
  const yearEl = document.getElementById("footer-year");
  if (yearEl) yearEl.textContent = `© ${new Date().getFullYear()}`;
  setLanguage(currentLang);
  initCloudSync().finally(() => {
    appState.memberChecked = true;
    syncMyPageRoute();
    renderJoinPopup();
  });
});
