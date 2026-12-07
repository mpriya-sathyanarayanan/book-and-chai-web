import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, isHidden, loadSite, PRIYA, savedWrites, setOffline, submit, text, VARUN, writesTo } from "./site";

// Report status: a logged-in member tells the owner and the organizer that a
// book's status looks wrong. Owners change their own books on My page.
const FORM = "#confirm-form";

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id, "login-email": who.email });
  await submit("submitLogin", "#login-form");
  (window as any).closeModal("my-page-modal");
}

function report(bookId: string, note = "") {
  (window as any).openConfirmStatusModal(bookId);
  fill({ "confirm-note": note });
  fake.writes = [];
  return submit("submitConfirmStatus", FORM);
}

describe("Report status", () => {
  beforeEach(loadSite);

  it("asks visitors to log in first", () => {
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("login-modal")).toBe(false);
    expect(isHidden("confirm-status-modal")).toBe(true);
  });

  it("logs a check-in with the member's note, without changing the book", async () => {
    await logIn(VARUN);
    await report("lend-1", "I think it was lent out last week.");

    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("confirmations")[0].data).toMatchObject({
      actionType: "checkin_flag", followUpRequired: true, followUpNote: "I think it was lent out last week.",
      memberId: VARUN.id, verifiedByEmail: VARUN.email
    });
    // The organizer's record names nobody else; the owner gets the note alone.
    expect(JSON.stringify(writesTo("confirmations")[0].data)).not.toContain(PRIYA.id);
    expect(writesTo("checkin_notes")[0].data).toEqual({ bookId: "lend-1", note: "I think it was lent out last week.", at: { __serverTimestamp: true } });
    expect(JSON.stringify(writesTo("checkin_notes")[0].data)).not.toContain(VARUN.id);
    // The check-in shows on the book's progress, under the same id as the report.
    const confId = writesTo("confirmations")[0].path.split("/").pop();
    expect(writesTo("events")[0]).toMatchObject({ path: expect.stringContaining(`/books/lend-1/events/${confId}`), data: { type: "checkin" } });
    expect(text("toast-container")).toContain("Report sent");
    expect(isHidden("confirm-status-modal")).toBe(true);
  });

  it("works without a note", async () => {
    await logIn(VARUN);
    await report("lend-1");
    expect(writesTo("confirmations")[0].data).toMatchObject({ actionType: "checkin_flag", followUpNote: "Admin needs to follow up" });
  });

  it("has no status options or ID fields any more", () => {
    expect(document.getElementById("confirm-action")).toBeNull();
    expect(document.getElementById("confirm-member-id")).toBeNull();
    expect(document.getElementById("confirm-email")).toBeNull();
  });

  it("shows the note to the owner on My page", async () => {
    await logIn(VARUN);
    await report("lend-1", "Looks lent out");
    await (window as any).logoutMember();
    await logIn(PRIYA);
    (window as any).openMyPage("notifications");
    expect(document.getElementById("my-panel")?.textContent).toContain("Looks lent out");
  });

  it("points the owner to My page instead, and hides the link on their own cards", async () => {
    await logIn(PRIYA);
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]')).toBeNull();
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="pass-1"]')).not.toBeNull();
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("confirm-own-note")).toBe(false);
    expect(isHidden("confirm-form")).toBe(true);
    (window as any).openConfirmStatusModal("pass-1");
    expect(isHidden("confirm-own-note")).toBe(true);
    expect(isHidden("confirm-form")).toBe(false);
  });

  it("reports a failed save", async () => {
    await logIn(VARUN);
    (window as any).openConfirmStatusModal("lend-1");
    fake.failWrite = () => Object.assign(new Error("x"), { code: "unavailable" });
    await submit("submitConfirmStatus", FORM);
    expect(text("confirm-error-text")).not.toBe("");
  });

  it("tells the member they're offline and saves nothing", async () => {
    await logIn(VARUN);
    (window as any).openConfirmStatusModal("lend-1");
    fake.writes = [];
    setOffline();
    await submit("submitConfirmStatus", FORM);
    expect(savedWrites()).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/offline/);
  });
});
