import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, isHidden, loadSite, PRIYA, setOffline, submit, text, writesTo } from "./site";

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

  it("saves only the book: it never creates a member, ID or email reservation", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    expect(collectionsWritten()).toEqual(["books"]);
    expect(writesTo("members")).toHaveLength(0);
    expect(writesTo("member_directory")).toHaveLength(0);
    expect(writesTo("member_emails")).toHaveLength(0);
    expect(writesTo("meta")).toHaveLength(0);
    expect(fake.emails).toHaveLength(0);
  });

  it("stores the book as Available, owned by the member, with no borrower email", async () => {
    fill(validBook);
    await submit("submitNewBook", FORM);

    const [w] = writesTo("books");
    expect(w.op).toBe("set");
    expect(w.data).toMatchObject({
      title: "Atomic Habits",
      author: "James Clear",
      tier: "pass-along",
      status: "Available",
      ownerMemberId: PRIYA.id,
      ownerEmail: PRIYA.email,
      borrowerEmail: "",
      lastEvent: "listed"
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

    expect(fake.writes).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/Member not found/);
    expect(document.querySelector('#add-id-error [data-i18n="inline_join_link"]')?.classList.contains("hidden")).toBe(false);
  });

  it("refuses an email that doesn't match the Member ID", async () => {
    fill({ ...validBook, "new-owner-email": "someone-else@example.com" });
    await submit("submitNewBook", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/does not match/);
  });

  it("refuses a badly formatted Member ID without saving", async () => {
    fill({ ...validBook, "new-member-id": "PRIYA" });
    await submit("submitNewBook", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/Member not found/);
  });

  it("shows an error and no share panel when the save fails", async () => {
    fill(validBook);
    fake.failWrite = () => Object.assign(new Error("denied"), { code: "permission-denied" });
    await submit("submitNewBook", FORM);

    expect(writesTo("books")).toHaveLength(0);
    expect(isHidden("add-id-error")).toBe(false);
    expect(isHidden("add-shared-box")).toBe(true);
  });

  it("tells the visitor they're offline and saves nothing", async () => {
    fill(validBook);
    setOffline();
    await submit("submitNewBook", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(text("add-id-error-text")).toMatch(/offline/);
  });
});
