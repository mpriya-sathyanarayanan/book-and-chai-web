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

  // Only the member who requested a book can report on it.
  async function logInAndRequest() {
    await logIn(VARUN);
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    fake.writes = [];
  }

  it("only the member who requested the book can report its status", async () => {
    await logIn(VARUN);
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]')).toBeNull();
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("confirm-not-requester")).toBe(false);
    expect(isHidden("confirm-form")).toBe(true);
    expect(text("confirm-not-requester")).toContain("Only the member who requested this book can report its status.");
    // Even if the form is sent anyway, nothing is saved.
    await report("lend-1", "Looks wrong");
    expect(fake.writes).toHaveLength(0);
    // Once Varun has requested it, the link and the form are there.
    await logInAndRequest();
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]')).not.toBeNull();
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("confirm-not-requester")).toBe(true);
    expect(isHidden("confirm-form")).toBe(false);
  });

  it("asks visitors to log in first", () => {
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("login-modal")).toBe(false);
    expect(isHidden("confirm-status-modal")).toBe(true);
  });

  it("logs a check-in with the member's note, without changing the book", async () => {
    await logInAndRequest();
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
    await logInAndRequest();
    await report("lend-1");
    expect(fake.writes).toHaveLength(0);
    expect(text("confirm-error-text")).toContain("write a short message");
  });

  it("keeps the sender's own copy for My page → Requests, readable only by them", async () => {
    await logInAndRequest();
    await report("lend-1", "It says Available but Priya lent it to me.");
    const conf = writesTo("confirmations")[0];
    const id = conf.path.split("/").pop();
    const mine = writesTo("my_reports")[0];
    expect(mine.path.endsWith(`/${id}`)).toBe(true); // same ID as the report (the rules check it)
    expect(mine.data).toMatchObject({ bookId: "lend-1", memberId: VARUN.id, note: "It says Available but Priya lent it to me." });
    expect(mine.data).not.toHaveProperty("email");
  });

  it("shows the note to the owner on My page", async () => {
    await logInAndRequest();
    await report("lend-1", "Looks lent out");
    await (window as any).logoutMember();
    await logIn(PRIYA);
    (window as any).openMyPage("notifications");
    expect(document.getElementById("my-panel")?.textContent).toContain("Looks lent out");
  });

  it("points the owner to My page instead, and hides the link on their own cards", async () => {
    await logIn(PRIYA);
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]')).toBeNull();
    // Not on books the member hasn't requested either.
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="pass-1"]')).toBeNull();
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("confirm-own-note")).toBe(false);
    expect(isHidden("confirm-form")).toBe(true);
    (window as any).openConfirmStatusModal("pass-1");
    expect(isHidden("confirm-own-note")).toBe(true);
    expect(isHidden("confirm-form")).toBe(true); // Priya hasn't requested it
    expect(isHidden("confirm-not-requester")).toBe(false);
  });

  it("reports a failed save", async () => {
    await logInAndRequest();
    (window as any).openConfirmStatusModal("lend-1");
    fake.failWrite = () => Object.assign(new Error("x"), { code: "unavailable" });
    await submit("submitConfirmStatus", FORM);
    expect(text("confirm-error-text")).not.toBe("");
  });

  it("tells the member they're offline and saves nothing", async () => {
    await logInAndRequest();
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

  it("starts a conversation with no Member ID in it, shown to the member as sent", async () => {
    const id = await varunRequestsAndReports();
    const rep = fake.store.get(REPORT(id))!;
    expect(rep).toMatchObject({ bookId: "lend-1", state: "open", messages: [{ from: "member", text: "Has the owner seen my request?" }] });
    expect(JSON.stringify(rep)).not.toContain(VARUN.id);

    (window as any).openMyPage("requests");
    const card = document.querySelector('#my-panel [data-my-req="lend-1"] .rep-card');
    expect(card?.textContent).toContain("Has the owner seen my request?");
    expect(card?.textContent).toContain("Sent. The owner or the organizer will reply here.");
    // The message's own progress: Sent done, Replied and Closed still to come.
    expect([...card!.querySelectorAll(".rep-step")].map((li) => li.classList.contains("is-done"))).toEqual([true, false, false]);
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

    // The member closes it: Fixed.
    click(card!.querySelector(`[data-report-action="resolve"]`));
    await settle();
    expect(fake.store.get(REPORT(id))).toMatchObject({ state: "resolved", resolvedBy: "member" });
    expect(document.querySelector('#my-panel [data-my-req="lend-1"] .rep-card .rep-status')?.textContent).toBe("Closed by You");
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
    });
    putDoc("artifacts/book-and-chai-japan/public/data/books/lend-1", {
      ...fake.store.get("artifacts/book-and-chai-japan/public/data/books/lend-1"), status: "Available"
    });
    await settle();
    const panel = () => document.getElementById("my-panel")?.textContent?.replace(/\s+/g, " ") || "";

    (window as any).openMyPage("notifications");
    expect(panel()).toContain("The organizer changed the status of “The Psychology of Money” to Available");

    // My request has clearly ended: request it again.
    (window as any).openMyPage("requests");
    const reqCard = document.querySelector('#my-panel [data-my-req="lend-1"]')!;
    expect(reqCard.textContent).toContain("The organizer changed this book's status to Available.");
    expect(reqCard.textContent).toContain("Your request has ended. The book is available again");
    expect(reqCard.querySelector('[data-my-action="request-now"]')?.textContent).toBe("Request again");
    expect(reqCard.querySelector(".rep-status")?.textContent).toBe("The organizer changed the status to Available.");

    await logIn(PRIYA);
    (window as any).openMyPage("notifications");
    expect(panel()).toContain("The organizer changed the status of “The Psychology of Money” to Available");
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

describe("Returning a borrowed Lend book", () => {
  beforeEach(loadSite);

  it("borrower says I've returned it; the owner marks it returned and the message closes itself", async () => {
    const { putDoc, pathOf } = await import("./fakes");
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    // Priya handed it over (request step and handover at server time).
    const at = Number((writesTo("requests")[0].data as { createdAt: number }).createdAt);
    const step = writesTo("events").find((w) => (w.data as { type?: string }).type === "requested")!;
    putDoc(step.path, { type: "requested", at });
    putDoc(pathOf("books", "lend-1/events/ho"), { type: "handed_over", at: at + 1 });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: at + 1 });
    await settle();

    // Once the book is with the borrower, Report status is gone (only "I've returned it").
    expect(document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]')).toBeNull();
    (window as any).openConfirmStatusModal("lend-1");
    expect(isHidden("confirm-form")).toBe(true);
    (window as any).closeModal("confirm-status-modal");
    (window as any).openMyPage("requests");
    await settle();
    const btn = () => document.querySelector('#my-panel [data-my-action="return-it"][data-book-id="lend-1"]');
    expect(btn()?.textContent).toContain("I've returned it");
    btn()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();

    const repPath = [...fake.store.keys()].find((k) => k.includes("/reports/"))!;
    expect((fake.store.get(repPath)?.messages as { text: string }[])[0].text).toContain("I've returned the book");
    (window as any).openMyPage("requests");
    expect(document.querySelector('#my-panel [data-my-req="lend-1"]')?.textContent).toContain("Return reported");

    // The owner marks it returned on My page: the book is back, the message closes.
    await logIn(PRIYA);
    (window as any).openMyPage("books");
    await settle();
    document.querySelector('#my-panel [data-my-action="returned"][data-book-id="lend-1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Available");
    expect(fake.store.get(repPath)).toMatchObject({ state: "resolved", resolvedBy: "owner" });

    // The borrower's card shows THEIR round, complete, not the book listed again.
    await logIn(VARUN);
    (window as any).openMyPage("requests");
    await settle();
    const card = document.querySelector('#my-panel [data-my-req="lend-1"]');
    expect(card?.textContent).toContain("You returned it");
    const steps = [...card!.querySelectorAll(".progress-steps li")].map((li) => li.className);
    expect(steps).toEqual(["is-done", "is-done", "is-done", "is-current"]); // Listed, Requested, Handed over, Returned
    expect(card?.textContent).not.toContain("listed again for the next reader");
  });

  it("status messages fold out from one line with the count and the latest state", async () => {
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    await report("lend-1", "Any news?");
    (window as any).openMyPage("requests");
    const details = document.querySelector('#my-panel details.my-reports') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toContain("Messages about this book (1)");
    expect(details.querySelector("summary")?.textContent).toContain("Waiting for a reply");
  });
});

describe("Rules-backed status messages and handovers", () => {
  beforeEach(loadSite);
  const requestAsVarun = () => {
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    return submit("submitBookRequest", "#req-form");
  };

  it("a status message names the member's request and sets their open-message mark", async () => {
    await requestAsVarun();
    const reqId = writesTo("requests")[0].path.split("/").pop();
    await report("lend-1", "Any news?");
    const mine = writesTo("my_reports")[0];
    const id = mine.path.split("/").pop();
    expect(mine.data).toMatchObject({ requestId: reqId });
    expect(writesTo("report_marks")[0]).toMatchObject({
      path: `artifacts/book-and-chai-japan/public/data/report_marks/lend-1_${VARUN.id}`,
      data: { bookId: "lend-1", memberId: VARUN.id, reportId: id }
    });
  });

  it("Lend handover records the request but the book stays in the owner's My books", async () => {
    const { pathOf } = await import("./fakes");
    await requestAsVarun();
    const reqId = writesTo("requests")[0].path.split("/").pop();
    await logIn(PRIYA);
    (window as any).openMyPage("books");
    document.querySelector('#my-panel [data-my-action="handed-over"][data-book-id="lend-1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(fake.store.get(pathOf("book_contacts", "lend-1"))).toMatchObject({ ownerMemberId: PRIYA.id, handoverRequestId: reqId });
    (window as any).openMyPage("books");
    expect(document.querySelector('#my-panel [data-my-book="lend-1"]')).not.toBeNull();

    // Returned: the book is back with a new waitlist round (availableAt).
    fake.writes = [];
    document.querySelector('#my-panel [data-my-action="returned"][data-book-id="lend-1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(writesTo("books")[0].data).toMatchObject({ status: "Available", availableAt: { __serverTimestamp: true } });
  });

  it("I've returned it is a note to the owner, not an organizer follow-up", async () => {
    const { putDoc, pathOf } = await import("./fakes");
    await requestAsVarun();
    const at = Number((writesTo("requests")[0].data as { createdAt: number }).createdAt);
    const step = writesTo("events").find((w) => (w.data as { type?: string }).type === "requested")!;
    putDoc(step.path, { type: "requested", at });
    putDoc(pathOf("books", "lend-1/events/ho"), { type: "handed_over", at: at + 1 });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: at + 1 });
    await settle();
    (window as any).openMyPage("requests");
    await settle();
    document.querySelector('#my-panel [data-my-action="return-it"][data-book-id="lend-1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(writesTo("confirmations")[0].data).toMatchObject({ actionType: "checkin_flag", followUpRequired: false });
  });
});
