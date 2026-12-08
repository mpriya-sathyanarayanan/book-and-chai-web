import { beforeEach, describe, expect, it } from "vitest";
import { fill, loadSite, PRIYA, settle, submit } from "./site";
import { fake, pathOf } from "./fakes";

const cards = () => [...document.querySelectorAll("#books-list [data-book-card]")].map((el) => (el as HTMLElement).dataset.bookCard);
const mineBtn = () => document.querySelector('.scope-btn[data-scope="mine"]') as HTMLElement;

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
    expect(mineBtn().closest(".scope-row")?.classList.contains("member-only")).toBe(true);
    // Search, All / Pass Along / Lend and Status are for everyone.
    expect(document.querySelector('.tier-btn[data-tier="all"]')?.closest(".member-only")).toBeNull();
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
    expect(mineBtn().classList.contains("is-active")).toBe(false);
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

  it("combines with Pass Along / Lend: a chip narrows the books, tapping it again shows both", async () => {
    await logIn(PRIYA);
    (window as any).setTierFilter("pass-along");
    expect(cards()).toEqual(["pass-1"]);
    expect(document.querySelector('.tier-btn[data-tier="pass-along"]')?.getAttribute("aria-pressed")).toBe("true");
    (window as any).setShelfScope("mine"); // My books + Pass Along: Priya has only a Lend book
    expect(cards()).toEqual([]);
    expect(document.getElementById("empty-state")?.textContent).toContain("None of your books match these filters.");
    (window as any).setTierFilter("pass-along"); // off again
    expect(cards()).toEqual(["lend-1"]);
    expect(document.querySelector('.tier-btn[data-tier="pass-along"]')?.classList.contains("is-active")).toBe(false);
    (window as any).setShelfScope("mine"); // tapping My books again: every book
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    (window as any).setShelfScope("starred");
    (window as any).setTierFilter("all"); // All leaves Favourites too
    expect(document.querySelector('.scope-btn[data-scope="starred"]')?.classList.contains("is-active")).toBe(false);
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
  });

  it("says why nothing shows: no favourites yet, or none match the filters", async () => {
    await logIn(PRIYA);
    const empty = () => document.getElementById("empty-state")?.textContent || "";
    (window as any).setShelfScope("starred");
    expect(empty()).toContain("No favourites yet");
    (window as any).setShelfScope("starred"); // off: every book
    document.querySelector('[data-book-action="fav"][data-book-id="pass-1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    (window as any).setShelfScope("starred");
    expect(cards()).toEqual(["pass-1"]);
    (window as any).setTierFilter("lend"); // the favourite is a Pass Along book
    expect(cards()).toEqual([]);
    expect(empty()).toContain("None of your favourites match these filters.");
    (window as any).setTierFilter("all");
    (window as any).setTierFilter("lend");
    expect(empty()).not.toContain("No books on the shelf yet");
  });

  it("a Pass Along book passed to a reader shows dimmed, with a note and no Waitlist, share or Message owner", async () => {
    const { putDoc } = await import("./fakes");
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() });
    await logIn(PRIYA);
    (window as any).resetFilters(); // the shelf's filters carry over between tests
    const card = document.querySelector('[data-book-card="pass-1"]')!;
    expect(card.classList.contains("is-passed")).toBe(true);
    expect(card.textContent).toContain("Passed along to a reader");
    expect(card.querySelector('[data-book-action="request"]')).toBeNull();
    expect(card.querySelector('[data-book-action="share"]')).toBeNull();
    expect(card.querySelector('[data-book-action="chat"]')).toBeNull();
    // A Lend book that's lent out still offers the waitlist.
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Available", lastEvent: "available" });
    await settle();
    expect(document.querySelector('[data-book-card="pass-1"]')?.classList.contains("is-passed")).toBe(false);
  });
});
