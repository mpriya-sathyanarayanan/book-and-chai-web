import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, isHidden, loadSite, PRIYA, savedWrites, setOffline, submit, text, VARUN, writesTo } from "./site";

const FORM = "#add-book-form";
const validBook = {
  "new-member-id": PRIYA.id,
  "new-owner-email": PRIYA.email,
  "new-title": "Atomic Habits",
  "new-author": "James Clear",
  "new-tier": "pass-along",
  "new-city": "Yokohama",
  "new-owner": PRIYA.name,
  "new-note": "Paperback, good condition"
};

describe("Add Book form (submitNewBook)", () => {
  beforeEach(loadSite);

  it("saves only the book and its private owner record: no member, ID or email reservation", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    expect(collectionsWritten()).toEqual(["book_contacts", "books", "events"]);
    expect(writesTo("events")[0].data).toMatchObject({ type: "listed" });
    expect(writesTo("members")).toHaveLength(0);
    expect(writesTo("member_directory")).toHaveLength(0);
    expect(writesTo("member_emails")).toHaveLength(0);
    expect(writesTo("meta")).toHaveLength(0);
    // The only email is the note to the circle inbox (EmailJS), never to a member.
    expect(fake.emails.map((e) => e.params.to_email)).toEqual(["circle@example.com"]);
    expect(fake.emails[0].params.subject).toContain("New book:");
  });

  it("stores the book as Available with the owner's display name only", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    const [w] = writesTo("books");
    expect(w.op).toBe("set");
    expect(w.data).toMatchObject({
      title: "Atomic Habits",
      author: "James Clear",
      tier: "pass-along",
      status: "Available",
      owner: PRIYA.name,
      lastEvent: "listed"
    });
    expect(Object.keys(w.data)).not.toContain("ownerEmail");
    expect(Object.keys(w.data)).not.toContain("ownerMemberId");
    expect(Object.keys(w.data)).not.toContain("borrowerEmail");
    expect(JSON.stringify(w.data)).not.toContain(PRIYA.email);
  });

  it("keeps the owner's email and Member ID in the private book_contacts record", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    const bookId = writesTo("books")[0].path.split("/").pop();
    const [c] = writesTo("book_contacts");
    expect(c.path.split("/").pop()).toBe(bookId);
    expect(c.data).toMatchObject({ ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email });
  });

  it("records a verified member session before saving", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    expect(writesTo("member_sessions")[0]).toMatchObject({
      path: expect.stringContaining("member_sessions/anon-test"),
      data: { memberId: PRIYA.id, email: PRIYA.email }
    });
  });

  it("shows the share panel with the book's link after saving", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    expect(isHidden("add-shared-box")).toBe(false);
    const id = writesTo("books")[0].path.split("/").pop();
    expect((document.getElementById("add-share-url") as HTMLInputElement).value).toContain(`?book=${id}`);
  });

  it("refuses an unknown Member ID, saves nothing and offers Join", async () => {
    fill({ ...validBook, "new-member-id": "BC-NOPE-999" });
    await submit("submitNewBook", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/Member not found/);
    expect(document.querySelector('#add-id-error [data-i18n="inline_join_link"]')?.classList.contains("hidden")).toBe(false);
  });

  it("refuses an email that doesn't match the Member ID", async () => {
    fill({ ...validBook, "new-owner-email": "someone-else@example.com" });
    await submit("submitNewBook", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/does not match/);
  });

  it("refuses a badly formatted Member ID without saving", async () => {
    fill({ ...validBook, "new-member-id": "PRIYA" });
    await submit("submitNewBook", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/Member not found/);
  });

  it("shows an error and no share panel when the save fails", async () => {
    fill(validBook);
    fake.failWrite = () => Object.assign(new Error("denied"), { code: "permission-denied" });
    await submit("submitNewBook", FORM);

    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("book_contacts")).toHaveLength(0);
    expect(isHidden("add-id-error")).toBe(false);
    expect(isHidden("add-shared-box")).toBe(true);
  });

  it("tells the visitor they're offline and saves nothing", async () => {
    fill(validBook);
    setOffline();
    await submit("submitNewBook", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/offline/);
  });
});

describe("Add Book: a second copy is fine, the same member's twice is not", () => {
  beforeEach(loadSite);

  it("lets another member list their own copy of a book already on the shelf", async () => {
    fill({ "new-member-id": VARUN.id, "new-owner-email": VARUN.email, "new-owner": VARUN.name, "new-title": "The Psychology of Money", "new-author": "Morgan Housel", "new-city": "Tokyo" });
    await submit("submitNewBook", "#add-book-form");
    expect(writesTo("books")).toHaveLength(1);
  });

  it("refuses the same book from the member who already lists it", async () => {
    fill({ "new-member-id": PRIYA.id, "new-owner-email": PRIYA.email, "new-owner": PRIYA.name, "new-title": "The Psychology of Money: Timeless lessons", "new-author": "Housel", "new-city": "Tokyo" });
    await submit("submitNewBook", "#add-book-form");
    expect(writesTo("books")).toHaveLength(0);
    expect(text("add-id-error-text")).toContain("already listed");
  });
});
