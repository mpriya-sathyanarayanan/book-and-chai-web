import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, loadSite, PRIYA, setOffline, submit, text, VARUN, writesTo } from "./site";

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

    expect(collectionsWritten()).toEqual(["books", "confirmations"]);
    expect(writesTo("books")[0].data).toMatchObject({ status: "Borrowed", borrowerEmail: "", lastEvent: "borrowed" });
  });

  it("keeps the borrower's email only in the private status update", async () => {
    fill(as(PRIYA, "lend-1", "mark-borrowed", "reader@example.com"));
    await submit("submitConfirmStatus", FORM);

    expect(JSON.stringify(writesTo("books")[0].data)).not.toContain("reader@example.com");
    expect(writesTo("confirmations")[0].data).toMatchObject({ recipientEmail: "reader@example.com", newStatus: "Borrowed" });
  });

  it("refuses a Lend book update from someone who isn't the owner", async () => {
    fill(as(VARUN, "lend-1", "mark-borrowed"));
    await submit("submitConfirmStatus", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/Only the original book owner/);
  });

  it("passes a Pass Along book to the member who marks it Available", async () => {
    fill(as(PRIYA, "pass-1", "mark-available"));
    await submit("submitConfirmStatus", FORM);

    expect(writesTo("books")[0].data).toMatchObject({
      status: "Available",
      owner: PRIYA.name,
      ownerEmail: PRIYA.email,
      ownerMemberId: PRIYA.id
    });
  });

  it("lets any member flag a check-in without changing the book", async () => {
    fill(as(VARUN, "lend-1", "flag-checkin"));
    await submit("submitConfirmStatus", FORM);

    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("confirmations")[0].data).toMatchObject({ actionType: "checkin_flag", followUpRequired: true });
  });

  it("refuses an unknown member", async () => {
    fill({ ...as(PRIYA, "lend-1", "mark-borrowed"), "confirm-member-id": "BC-NOPE-999" });
    await submit("submitConfirmStatus", FORM);

    expect(fake.writes).toHaveLength(0);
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

    expect(fake.writes).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/offline/);
  });
});
