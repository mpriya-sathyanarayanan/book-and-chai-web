import { beforeEach, describe, expect, it } from "vitest";
import { fill, loadSite, PRIYA, settle, submit } from "./site";
import { fake, pathOf, putDoc } from "./fakes";

const cards = () => [...document.querySelectorAll("#books-list [data-book-card]")].map((el) => (el as HTMLElement).dataset.bookCard);
const mineBtn = () => document.querySelector('.scope-tab[data-scope="mine"]') as HTMLElement;

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id, "login-email": who.email });
  await submit("submitLogin", "#login-form");
  (window as any).closeModal("my-page-modal");
}

describe("My books filter on the bookshelf", () => {
  beforeEach(loadSite);

  it("is only for logged-in members", () => {
    expect(document.body.classList.contains("is-member")).toBe(false);
    expect(mineBtn().closest(".scope-tabs")?.classList.contains("member-only")).toBe(true);
  });

  it("shows only my own books, and goes back to All after Log out", async () => {
    await logIn(PRIYA);
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    (window as any).setShelfScope("mine");
    expect(cards()).toEqual(["lend-1"]);
    expect(mineBtn().classList.contains("is-active")).toBe(true);

    await (window as any).logoutMember();
    await settle();
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    expect(document.querySelector('.scope-tab[data-scope="all"]')?.classList.contains("is-active")).toBe(true);
  });

  it("says so when I have no books on the shelf", async () => {
    // Priya's only book has gone from the shelf.
    fake.store.delete(pathOf("books", "lend-1"));
    fake.store.delete(pathOf("book_contacts", "lend-1"));
    await logIn(PRIYA);
    (window as any).setShelfScope("mine");
    expect(cards()).toEqual([]);
    expect(document.getElementById("empty-state")?.textContent).toContain("You haven't listed any books yet.");
  });

  it("Favourites tab shows only the books I starred", async () => {
    await logIn(PRIYA);
    (window as any).setShelfScope("fav");
    expect(cards()).toEqual([]);
    expect(document.getElementById("empty-state")?.textContent).toContain("No favourites yet.");
    putDoc(pathOf("favorites", `${PRIYA.id}_pass-1`), { memberId: PRIYA.id, bookId: "pass-1", createdAt: 5 });
    await settle();
    expect(cards()).toEqual(["pass-1"]);
  });
});

describe("Pass Along and Lend toggles", () => {
  beforeEach(loadSite);
  const kindBtn = (k: string) => document.querySelector(`.kind-btn[data-kind="${k}"]`) as HTMLElement;

  it("show both kinds when neither is on, and one kind when one is on", () => {
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    (window as any).toggleKindFilter("lend");
    expect(cards()).toEqual(["lend-1"]);
    expect(kindBtn("lend").getAttribute("aria-pressed")).toBe("true");
    (window as any).toggleKindFilter("pass-along");
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    (window as any).toggleKindFilter("lend");
    expect(cards()).toEqual(["pass-1"]);
    (window as any).resetFilters();
    expect(kindBtn("pass-along").getAttribute("aria-pressed")).toBe("false");
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
  });
});
