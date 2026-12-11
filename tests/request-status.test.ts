import { beforeEach, describe, expect, it, vi } from "vitest";
import { fake, fill, loadSite, PRIYA, putRequest, settle, submit, VARUN, writesTo } from "./site";
import { pathOf, putDoc } from "./fakes";

// My request, Notifications and Conversations agree on what became of a
// request, from the book's history: whose request was handed over, a cancel
// telling the waitlist, the owner's first message, and waitlist rounds.

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id, "login-email": who.email });
  await submit("submitLogin", "#login-form");
}
function click(el: Element | null) {
  if (!el) throw new Error("Nothing to click");
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
const tab = (name: string) => click(document.querySelector(`[data-my-tab="${name}"]`));
const notifItems = () => [...document.querySelectorAll(".my-notifs li")].map((li) => li.textContent?.replace(/\s+/g, " ").trim() || "");
const reqCard = (id: string) => document.querySelector(`#my-panel [data-request-id="${id}"]`);
const cardText = (id: string) => reqCard(id)?.textContent?.replace(/\s+/g, " ") || "";
const step = (bookId: string, id: string, type: string, at: number) => putDoc(pathOf("books", `${bookId}/events/${id}`), { type, at });
const setBook = (bookId: string, data: Record<string, unknown>) => putDoc(pathOf("books", bookId), { ...fake.store.get(pathOf("books", bookId)), ...data });
const LEND = { bookId: "lend-1", bookTitle: "The Psychology of Money", tier: "lend", owner: PRIYA.name, handoff: "Local Station Handoff (Free)", station: "Shibuya" };
const varunAsks = (id: string, at: number, type = "Request", more: Record<string, unknown> = {}) =>
  putRequest(id, { ...LEND, requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email, type, createdAt: at, requestedAt: at, ...more });

describe("What became of my request", () => {
  beforeEach(loadSite);

  it("doesn't say 'handed over' when my request fell through and the book went to someone else", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("r1", t0);
    step("lend-1", "e1", "requested", t0);
    step("lend-1", "e2", "available", t0 + 10000); // fell through
    step("lend-1", "e3", "requested", t0 + 20000); // someone else
    step("lend-1", "e4", "handed_over", t0 + 30000);
    setBook("lend-1", { status: "Borrowed", lastEvent: "borrowed", lastEventAt: t0 + 30000 });
    await logIn(VARUN);
    tab("notifications");
    await settle();

    const all = notifItems().join(" | ");
    expect(all).not.toContain("was marked as handed over");
    expect(all).toContain("“The Psychology of Money” is available again");
    tab("requests");
    expect(cardText("r1")).toContain("Your request fell through");
    expect(cardText("r1")).not.toContain("Handed over to you");
  });

  it("keeps 'handed over' in Notifications after a Lend book is returned, then says it was returned", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("r1", t0);
    step("lend-1", "e1", "requested", t0);
    step("lend-1", "e2", "handed_over", t0 + 10000);
    step("lend-1", "e3", "returned", t0 + 20000);
    setBook("lend-1", { status: "Available", lastEvent: "available", lastEventAt: t0 + 20000 });
    await logIn(VARUN);
    tab("notifications");
    await settle();
    // The book's history arrives in the background, then the list redraws.
    await vi.waitFor(() => expect(notifItems()[0]).toContain("was marked as returned"));

    const all = notifItems();
    expect(all[0]).toContain("“The Psychology of Money” was marked as returned");
    expect(all[1]).toContain("“The Psychology of Money” was marked as handed over");
    expect(all.join(" | ")).not.toContain("is available again");
    tab("requests");
    expect(reqCard("r1")?.querySelector(".my-request-history-status")?.textContent).toBe("Completed");
  });

  it("never claims a Pass Along book that was handed to someone else", async () => {
    const t0 = Date.now() - 100000;
    // Priya asked for Varun's Pass Along book; it fell through, then it went to another reader.
    putRequest("p1", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: PRIYA.id,
      requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Request", createdAt: t0, requestedAt: t0
    });
    step("pass-1", "e1", "requested", t0);
    step("pass-1", "e2", "available", t0 + 10000);
    step("pass-1", "e3", "requested", t0 + 20000);
    step("pass-1", "e4", "handed_over", t0 + 30000);
    setBook("pass-1", { status: "Borrowed", lastEvent: "borrowed", lastEventAt: t0 + 30000 });
    await logIn(PRIYA);
    await settle();

    expect(writesTo("book_contacts")).toHaveLength(0);
    tab("notifications");
    expect(document.querySelector('[data-my-action="pass-on"][data-book-id="pass-1"]')).toBeNull();
    tab("requests");
    expect(cardText("p1")).not.toContain("Handed over to you");
  });
});

describe("Cancelling a request tells the waitlist", () => {
  beforeEach(loadSite);

  it("asks the mail helper to email the waitlist (not the owner) that it's available again", async () => {
    const t0 = Date.now() - 5000;
    setBook("lend-1", { status: "Requested", lastEvent: "requested", lastEventAt: t0 });
    varunAsks("r1", t0);
    putRequest("w1", { ...LEND, requesterMemberId: "BC-AIKO-003", requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Waitlist", createdAt: t0 + 1000, requestedAt: t0 + 1000 });
    await logIn(VARUN);
    tab("requests");
    click(document.querySelector('[data-my-action="req-cancel"][data-request-id="r1"]'));
    await settle();
    click(document.querySelector('[data-my-action="req-cancel-yes"][data-request-id="r1"]'));
    await settle();

    expect(fake.helperCalls.map((c) => c.action)).toEqual(["cancelled"]);
    expect(fake.helperEmails).toEqual([{ to: "aiko@example.com", kind: "available", bookId: "lend-1" }]);
  });

  it("doesn't call the mail helper when the 'available again' email is switched off", async () => {
    putDoc(pathOf("meta", "email_switches"), { helper_available: false });
    const t0 = Date.now() - 5000;
    setBook("lend-1", { status: "Requested", lastEvent: "requested", lastEventAt: t0 });
    varunAsks("r1", t0);
    await logIn(VARUN);
    tab("requests");
    click(document.querySelector('[data-my-action="req-cancel"][data-request-id="r1"]'));
    await settle();
    click(document.querySelector('[data-my-action="req-cancel-yes"][data-request-id="r1"]'));
    await settle();
    expect(fake.helperCalls).toEqual([]);
  });
});

describe("The requester sees the owner's steps live", () => {
  beforeEach(loadSite);

  it("shows ✓ Messaged on my request as soon as the owner writes, without the book changing", async () => {
    const t0 = Date.now() - 5000;
    setBook("lend-1", { status: "Requested", lastEvent: "requested", lastEventAt: t0 });
    varunAsks("r1", t0);
    step("lend-1", "e1", "requested", t0);
    await logIn(VARUN);
    tab("requests");
    await settle();
    expect(reqCard("r1")?.querySelector(".step-contacted")).toBeNull();
    // Waiting for the owner: still going.
    expect(reqCard("r1")?.querySelector(".my-request-history-status")?.textContent).toBe("In progress");

    step("lend-1", "e2", "contacted", t0 + 2000); // the owner's first message
    await settle();
    expect(reqCard("r1")?.querySelector(".step-contacted")).not.toBeNull();
  });
});

describe("A waitlist after another member requested first", () => {
  beforeEach(loadSite);

  it("shelf, My request and Notifications all say I'm still on the waitlist", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("w1", t0, "Waitlist");
    step("lend-1", "e1", "available", t0 + 10000);
    step("lend-1", "e2", "requested", t0 + 20000);
    setBook("lend-1", { status: "Requested", lastEvent: "requested", lastEventAt: t0 + 20000 });
    await logIn(VARUN);
    tab("requests");
    await settle();

    expect(cardText("w1")).toContain("You're on the waitlist");
    expect(document.querySelector('[data-book-action="request"][data-book-id="lend-1"]')).toBeNull();
    tab("notifications");
    expect(notifItems()[0]).toContain("You're still on the waitlist");
  });
});

describe("The owner's side of My request", () => {
  beforeEach(loadSite);

  it("says where each incoming request stands, tags it In progress while the book is out, and Completed once returned", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("r1", t0);
    step("lend-1", "e1", "requested", t0);
    step("lend-1", "e2", "handed_over", t0 + 10000);
    setBook("lend-1", { status: "Borrowed", lastEvent: "borrowed", lastEventAt: t0 + 10000 });
    await logIn(PRIYA);
    tab("requests");
    await settle();
    expect(reqCard("r1")?.querySelector(".my-req-state")?.textContent).toBe("Handed over");
    expect(reqCard("r1")?.querySelector(".my-request-history-status")?.textContent).toBe("In progress");

    step("lend-1", "e3", "returned", t0 + 20000);
    setBook("lend-1", { status: "Available", lastEvent: "available", lastEventAt: t0 + 20000 });
    await settle();
    tab("requests");
    expect(reqCard("r1")?.querySelector(".my-req-state")?.textContent).toBe("Returned");
    expect(reqCard("r1")?.querySelector(".my-request-history-status")?.textContent).toBe("Completed");
  });

  it("tags a request that fell through Ended", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("r1", t0);
    step("lend-1", "e1", "requested", t0);
    step("lend-1", "e2", "available", t0 + 10000);
    setBook("lend-1", { status: "Available", lastEvent: "available", lastEventAt: t0 + 10000 });
    await logIn(PRIYA);
    tab("requests");
    await settle();
    expect(reqCard("r1")?.querySelector(".my-request-history-status")?.textContent).toBe("Ended");
  });
});

describe("Conversations: a waitlist chat", () => {
  beforeEach(loadSite);

  it("shows Left waitlist once the member left it", async () => {
    const t0 = Date.now() - 100000;
    varunAsks("w1", t0, "Waitlist", { cancelledAt: t0 + 5000 });
    setBook("lend-1", { status: "Borrowed", lastEvent: "borrowed", lastEventAt: t0 - 1000 });
    putDoc(pathOf("chats", "w1"), {
      bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name,
      messages: [{ from: "member", text: "Hi! How long do you think?", at: t0 + 1000 }],
      createdAt: t0 + 1000, lastAt: t0 + 1000, lastFrom: "member"
    });
    await logIn(VARUN);
    tab("messages");
    await settle();
    expect(document.querySelector("[data-chat-open] .chat-state")?.textContent).toBe("Left waitlist");
  });
});
