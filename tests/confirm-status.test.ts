import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, loadSite, PRIYA, savedWrites, setOffline, submit, text, VARUN, writesTo } from "./site";
import { pathOf, putDoc } from "./fakes";

const FORM = 'form[onsubmit^="submitConfirmStatus"]';
const as = (who: { id: string; email: string }, bookId: string, action: string, recipient = "") => ({
  "confirm-book-id": bookId,
  "confirm-action": action,
  "confirm-email": who.email,
  "confirm-member-id": who.id,
  "confirm-recipient-email": recipient
});

describe("Confirm Status form (submitConfirmStatus)", () => {
  beforeEach(loadSite);

  it("lets the owner of a Lend book mark it Borrowed", async () => {
    fill(as(PRIYA, "lend-1", "mark-borrowed", "reader@example.com"));
    await submit("submitConfirmStatus", FORM);

    expect(collectionsWritten()).toEqual(["books", "confirmations", "events"]);
    expect(writesTo("books")[0].data).toMatchObject({ status: "Borrowed", lastEvent: "borrowed" });
    expect(writesTo("events")[0]).toMatchObject({ path: expect.stringContaining("/books/lend-1/events/"), data: { type: "handed_over" } });
    // The status update is the organizer's record: no owner Member ID on it.
    expect(Object.keys(writesTo("confirmations")[0].data)).not.toContain("ownerMemberId");
    expect(Object.keys(writesTo("books")[0].data)).not.toContain("borrowerEmail");
  });

  it("keeps the borrower's email only in the private status update", async () => {
    fill(as(PRIYA, "lend-1", "mark-borrowed", "reader@example.com"));
    await submit("submitConfirmStatus", FORM);

    expect(JSON.stringify(writesTo("books")[0].data)).not.toContain("reader@example.com");
    expect(writesTo("confirmations")[0].data).toMatchObject({ recipientEmail: "reader@example.com", newStatus: "Borrowed" });
  });

  it("says it's done in the page's language", async () => {
    (window as any).setLanguage("ja");
    try {
      fill(as(PRIYA, "lend-1", "mark-borrowed"));
      await submit("submitConfirmStatus", FORM);
      expect(text("toast-container")).toContain("ステータスを更新しました");
      expect(text("toast-container")).not.toContain("Status Updated");
    } finally {
      (window as any).setLanguage("en");
    }
  });

  it("doesn't let a member who isn't the owner record a borrower's email", async () => {
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Requested" });
    fill(as(PRIYA, "pass-1", "mark-borrowed", "reader@example.com"));
    await submit("submitConfirmStatus", FORM);
    expect(writesTo("books")[0].data).toMatchObject({ status: "Borrowed" });
    expect(writesTo("confirmations")[0].data).toMatchObject({ recipientEmail: "" });
  });

  it("asks the mail helper to email the waitlist when a book is Available again", async () => {
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed" });
    fill(as(VARUN, "pass-1", "mark-available"));
    await submit("submitConfirmStatus", FORM);
    expect(fake.helperCalls.map((c) => c.body)).toEqual([{ action: "available", idToken: "token-for-anon-test", bookId: "pass-1" }]);
  });

  it("refuses a Lend book update from someone who isn't the owner", async () => {
    fill(as(VARUN, "lend-1", "mark-borrowed"));
    await submit("submitConfirmStatus", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/Only the original book owner/);
  });

  it("checks Lend ownership against the private owner record, not the public book", async () => {
    // The public book has no owner email or ID at all.
    expect(Object.keys(fake.store.get(pathOf("books", "lend-1"))!)).not.toContain("ownerMemberId");
    putDoc(pathOf("book_contacts", "lend-1"), { ownerMemberId: VARUN.id, ownerEmail: VARUN.email, updatedAt: 3 });
    fill(as(VARUN, "lend-1", "mark-borrowed"));
    await submit("submitConfirmStatus", FORM);

    expect(writesTo("books")[0].data).toMatchObject({ status: "Borrowed" });
  });

  it("passes a Pass Along book to the member who marks it Available", async () => {
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed" });
    fill(as(PRIYA, "pass-1", "mark-available"));
    await submit("submitConfirmStatus", FORM);

    const bookWrite = writesTo("books")[0].data;
    expect(bookWrite).toMatchObject({ status: "Available", owner: PRIYA.name });
    expect(JSON.stringify(bookWrite)).not.toContain(PRIYA.email);
    expect(JSON.stringify(bookWrite)).not.toContain(PRIYA.id);
    expect(writesTo("book_contacts")[0].data).toMatchObject({ ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email });
  });

  it("keeps the holder when a Pass Along book is already Available", async () => {
    fill(as(PRIYA, "pass-1", "mark-available"));
    await submit("submitConfirmStatus", FORM);

    // Nothing to change: the holder stays, nothing is saved, and the form says why.
    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("book_contacts")).toHaveLength(0);
    expect(writesTo("events")).toHaveLength(0);
    expect(text("confirm-error-text")).toContain("already Available");
  });

  it("lets any member flag a check-in without changing the book", async () => {
    fill(as(VARUN, "lend-1", "flag-checkin"));
    await submit("submitConfirmStatus", FORM);

    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("confirmations")[0].data).toMatchObject({ actionType: "checkin_flag", followUpRequired: true });
    // Varun can't read Priya's private record, and nothing of hers is saved.
    expect(JSON.stringify(writesTo("confirmations")[0].data)).not.toContain(PRIYA.id);
    // The check-in shows on the book's progress, under the same id as the confirmation.
    const confId = writesTo("confirmations")[0].path.split("/").pop();
    expect(writesTo("events")[0]).toMatchObject({ path: expect.stringContaining(`/books/lend-1/events/${confId}`), data: { type: "checkin" } });
  });

  it("refuses an unknown member", async () => {
    fill({ ...as(PRIYA, "lend-1", "mark-borrowed"), "confirm-member-id": "BC-NOPE-999" });
    await submit("submitConfirmStatus", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/Member not found/);
  });

  it("reports a failed check-in flag, because the flag is the whole action", async () => {
    fill(as(VARUN, "lend-1", "flag-checkin"));
    fake.failWrite = () => Object.assign(new Error("x"), { code: "permission-denied" });
    await submit("submitConfirmStatus", FORM);

    expect(text("confirm-error-text")).not.toBe("");
  });

  it("tells the visitor they're offline and saves nothing", async () => {
    fill(as(PRIYA, "lend-1", "mark-borrowed"));
    setOffline();
    await submit("submitConfirmStatus", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/offline/);
  });
});
