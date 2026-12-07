import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, isHidden, loadSite, PRIYA, savedWrites, setOffline, settle, submit, text, VARUN, writesTo } from "./site";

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

  it("needs a message: an empty one saves nothing", async () => {
    await logIn(VARUN);
    await report("lend-1");
    expect(fake.writes).toHaveLength(0);
    expect(text("confirm-error-text")).toContain("write a short message");
  });

  it("keeps the sender's own copy for My page → Requests, readable only by them", async () => {
    await logIn(VARUN);
    await report("lend-1", "It says Available but Priya lent it to me.");
    const conf = writesTo("confirmations")[0];
    const id = conf.path.split("/").pop();
    const mine = writesTo("my_reports")[0];
    expect(mine.path.endsWith(`/${id}`)).toBe(true); // same ID as the report (the rules check it)
    expect(mine.data).toMatchObject({ bookId: "lend-1", memberId: VARUN.id, note: "It says Available but Priya lent it to me." });
    expect(mine.data).not.toHaveProperty("email");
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
    // Not on books the member hasn't requested or waitlisted either.
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="pass-1"]')).toBeNull();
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
    fill({ "confirm-note": "Looks wrong" });
    fake.writes = [];
    setOffline();
    await submit("submitConfirmStatus", FORM);
    expect(savedWrites()).toHaveLength(0);
    expect(text("confirm-error-text")).toMatch(/offline/);
  });
});

describe("Status messages on My page", () => {
  beforeEach(loadSite);

  const REPORT = (id: string) => `artifacts/book-and-chai-japan/public/data/reports/${id}`;
  const click = (el: Element | null) => {
    if (!el) throw new Error("Nothing to click");
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  };
  const panel = () => document.getElementById("my-panel")?.textContent?.replace(/\s+/g, " ") || "";

  async function varunRequestsAndReports() {
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    await report("lend-1", "Has the owner seen my request?");
    return writesTo("reports")[0].path.split("/").pop()!;
  }

  it("starts a conversation with no Member ID in it, shown to the member as Reported", async () => {
    const id = await varunRequestsAndReports();
    const rep = fake.store.get(REPORT(id))!;
    expect(rep).toMatchObject({ bookId: "lend-1", state: "open", messages: [{ from: "member", text: "Has the owner seen my request?" }] });
    expect(JSON.stringify(rep)).not.toContain(VARUN.id);

    (window as any).openMyPage("requests");
    const card = document.querySelector('#my-panel [data-my-req="lend-1"] .rep-card');
    expect(card?.textContent).toContain("Has the owner seen my request?");
    expect(card?.textContent).toContain("Waiting for the owner or the organizer to reply");
    expect([...card!.querySelectorAll(".rep-step.is-done > span:not(.rep-dot):not(.rep-time)")].map((e) => e.textContent)).toEqual(["Reported"]);
  });

  it("owner sees it anonymously, opening it puts it In progress, and their reply reaches the member", async () => {
    const id = await varunRequestsAndReports();
    await logIn(PRIYA);
    (window as any).openMyPage("notifications");
    await settle();
    expect(panel()).toContain("Has the owner seen my request?");
    expect(panel()).toContain("The member is waiting for your reply");
    expect(panel()).not.toContain(VARUN.id);
    expect(panel()).not.toContain(VARUN.name + " ·"); // shown as "Member", never by name
    expect(fake.store.get(REPORT(id))?.seenByOwnerAt).toBeTruthy(); // In progress

    (document.getElementById(`rep-text-${id}`) as HTMLTextAreaElement).value = "Yes, I'll email you today.";
    click(document.querySelector(`[data-report-action="reply"][data-report-id="${id}"]`));
    await settle();
    expect((fake.store.get(REPORT(id))?.messages as { from: string }[]).map((m) => m.from)).toEqual(["member", "owner"]);

    // The member: a notification, and the reply in the conversation.
    await logIn(VARUN);
    (window as any).openMyPage("notifications");
    expect(panel()).toContain("Owner replied to your message about “The Psychology of Money”");
    (window as any).openMyPage("requests");
    const card = document.querySelector('#my-panel [data-my-req="lend-1"] .rep-card');
    expect(card?.textContent).toContain("Yes, I'll email you today.");
    expect(card?.textContent).toContain("Owner replied");
    expect(card?.querySelectorAll(".rep-step.is-done")).toHaveLength(2); // Reported, In progress

    // The member closes it: Fixed.
    click(card!.querySelector(`[data-report-action="resolve"]`));
    await settle();
    expect(fake.store.get(REPORT(id))).toMatchObject({ state: "resolved", resolvedBy: "member" });
    expect(document.querySelector('#my-panel [data-my-req="lend-1"] .rep-card')?.querySelectorAll(".rep-step.is-done")).toHaveLength(3);
  });
});

describe("Fixed by the organizer", () => {
  beforeEach(loadSite);

  it("tells both the member and the owner", async () => {
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    await report("lend-1", "It says Requested but it's back with Priya.");
    const id = writesTo("reports")[0].path.split("/").pop()!;
    const path = `artifacts/book-and-chai-japan/public/data/reports/${id}`;
    const rep = fake.store.get(path)!;
    // What the admin page's "Fix status & close" saves.
    const { putDoc } = await import("./fakes");
    putDoc(path, {
      ...rep, state: "resolved", resolvedBy: "admin", resolvedAt: Date.now(), fixedStatus: "Available",
      messages: [...(rep.messages as unknown[]), { from: "admin", text: "Fixed the status: it's now Available.", at: Date.now() }]
    });
    await settle();
    const panel = () => document.getElementById("my-panel")?.textContent?.replace(/\s+/g, " ") || "";

    (window as any).openMyPage("notifications");
    expect(panel()).toContain("The organizer fixed the status of “The Psychology of Money”: now Available");

    await logIn(PRIYA);
    (window as any).openMyPage("notifications");
    expect(panel()).toContain("The organizer fixed the status of “The Psychology of Money”: now Available");
  });
});

describe("One open status message per book", () => {
  beforeEach(loadSite);

  it("disables Report status until the member's previous message is closed", async () => {
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    const link = () => document.querySelector('[data-book-card="lend-1"] [data-book-action="confirm"]');
    const sent = () => document.querySelector('[data-book-card="lend-1"] .book-btn-link.is-done') as HTMLButtonElement | null;
    expect(link()).not.toBeNull();

    await report("lend-1", "First message");
    await settle();
    expect(link()).toBeNull();
    expect(sent()?.textContent).toContain("Report sent");
    expect(sent()?.disabled).toBe(true);

    // The form refuses a second one while the first is open.
    await report("lend-1", "Second message");
    expect(writesTo("reports")).toHaveLength(0);
    expect(text("confirm-error-text")).toContain("still open");

    // Closed (by anyone): Report status comes back.
    const { putDoc } = await import("./fakes");
    const path = [...fake.store.keys()].find((k) => k.includes("/reports/"))!;
    putDoc(path, { ...fake.store.get(path), state: "resolved", resolvedBy: "owner", resolvedAt: Date.now() });
    await settle();
    expect(sent()).toBeNull();
    expect(link()).not.toBeNull();
  });
});
