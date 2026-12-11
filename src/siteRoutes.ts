export const BOOKSHELF_PATH = "/bookshelf";
export const MY_PAGE_PATH = "/mypage";
// Community Guidelines, Privacy and Terms of use: one page each.
const LEGAL_PAGES = { "/guidelines": "page-guidelines", "/privacy": "page-privacy", "/terms": "page-terms" };
// My page used to be at /my-page: old links and bookmarks move to /mypage.
const OLD_MY_PAGE_PATH = "/my-page";

export function showSiteRoute() {
  // Old shared links and bookmarks still open the bookshelf.
  if (location.pathname === "/" || location.pathname === "/index.html") {
    if (location.hash === "#catalog" || new URLSearchParams(location.search).has("book")) {
      history.replaceState(null, "", BOOKSHELF_PATH + location.search);
    }
  }

  if (location.pathname === OLD_MY_PAGE_PATH || location.pathname === `${OLD_MY_PAGE_PATH}/`) {
    history.replaceState(null, "", MY_PAGE_PATH + location.search);
  }

  const onMyPage = location.pathname === MY_PAGE_PATH;
  const onBookshelf = location.pathname === BOOKSHELF_PATH;
  document.getElementById("my-page")?.classList.toggle("hidden", !onMyPage);
  document.getElementById("catalog")?.classList.toggle("hidden", !onBookshelf);
  const legalId = LEGAL_PAGES[location.pathname] || "";
  for (const id of Object.values(LEGAL_PAGES)) document.getElementById(id)?.classList.toggle("hidden", id !== legalId);
  document.getElementById("home-page")?.classList.toggle("hidden", onMyPage || onBookshelf || Boolean(legalId));
  document.body.classList.toggle("on-my-page", onMyPage);
  for (const [id, active] of [["member-nav-btn", onMyPage], ["bookshelf-nav-btn", onBookshelf]] as const) {
    const item = document.getElementById(id);
    if (active) item?.setAttribute("aria-current", "page");
    else item?.removeAttribute("aria-current");
  }
}
