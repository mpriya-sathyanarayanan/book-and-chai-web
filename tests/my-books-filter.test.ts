import { beforeEach, describe, expect, it } from "vitest";
import { fill, loadSite, PRIYA, settle, submit } from "./site";
import { fake, pathOf } from "./fakes";

const cards = () => [...document.querySelectorAll("#books-list [data-book-card]")].map((el) => (el as HTMLElement).dataset.bookCard);
const mineBtn = () => document.querySelector('.tier-btn[data-tier="mine"]') as HTMLElement;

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
    expect(mineBtn().classList.contains("member-only")).toBe(true);
  });

  it("shows only my own books, and goes back to All after Log out", async () => {
    await logIn(PRIYA);
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    (window as any).setTierFilter("mine");
    expect(cards()).toEqual(["lend-1"]);
    expect(mineBtn().classList.contains("is-active")).toBe(true);

    await (window as any).logoutMember();
    await settle();
    expect(cards()).toEqual(expect.arrayContaining(["lend-1", "pass-1"]));
    expect(document.querySelector('.tier-btn[data-tier="all"]')?.classList.contains("is-active")).toBe(true);
  });

  it("says so when I have no books on the shelf", async () => {
    // Priya's only book has gone from the shelf.
    fake.store.delete(pathOf("books", "lend-1"));
    fake.store.delete(pathOf("book_contacts", "lend-1"));
    await logIn(PRIYA);
    (window as any).setTierFilter("mine");
    expect(cards()).toEqual([]);
    expect(document.getElementById("empty-state")?.textContent).toContain("You haven't listed any books yet.");
  });
});
