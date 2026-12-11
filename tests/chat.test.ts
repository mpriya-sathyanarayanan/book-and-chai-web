import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, loadSite, PRIYA, putRequest, settle, submit, VARUN, writesTo } from "./site";
import { pathOf, putDoc } from "./fakes";

// My page → Messages: a member who requested a book (or joined its waitlist)
// chats with its owner. "I've returned it" is a
// message in that chat. Only the two of them can read it.

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id, "login-email": who.email });
  await submit("submitLogin", "#login-form");
  (window as any).closeMyPage();
}
const click = (el: Element | null) => {
  if (!el) throw new Error("Nothing to click");
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
};
const requestAsVarun = () => {
  fill({
    "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
    "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
  });
  return submit("submitBookRequest", "#req-form");
};
async function send(text: string) {
  const ta = document.getElementById("chat-text") as HTMLTextAreaElement;
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  document.querySelector("[data-chat-form]")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}
// A chat is chats/{requestId}: the (only) chat about a book in these tests.
const chatPath = (bookId = "lend-1") => [...fake.store.keys()].find((k) => k.includes("/chats/") && fake.store.get(k)?.bookId === bookId);
const chat = (bookId = "lend-1") => fake.store.get(chatPath(bookId)!) as { messages: { from: string; text: string; kind?: string }[] } & Record<string, unknown>;
const chatRow = () => document.querySelector("[data-chat-open]");

describe("Chat with the owner", () => {
  beforeEach(loadSite);

  it("starts listening for the first conversation when the request is acknowledged, without a reload", async () => {
    await logIn(VARUN);
    const id = "new-request";
    const record = { bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, type: "Request", createdAt: Date.now() };
    const requests = fake.listeners.find((listener) => listener.path === pathOf("requests", "").slice(0, -1))!;
    const thread = pathOf("chats", id);
    expect(requests.includeMetadataChanges).toBe(true);
    requests.cb({ forEach: (fn: (doc: unknown) => void) => fn({ id, data: () => record, metadata: { hasPendingWrites: true } }) });
    expect(fake.listeners.some((listener) => listener.path === thread)).toBe(false);

    putRequest(id, record);
    expect(fake.listeners.some((listener) => listener.path === thread)).toBe(true);
    (window as any).openMyPage("messages");
    const at = Date.now();
    putDoc(thread, {
      bookId: "lend-1", bookTitle: record.bookTitle, memberName: VARUN.name, lastFrom: "owner", lastAt: at,
      messages: [{ from: "owner", text: "Can you meet on Saturday?", at }]
    });
    await settle();
    expect(chatRow()?.textContent).toContain("Can you meet on Saturday?");
    click(chatRow());
    await send("Yes, Saturday works.");
    expect(chat().messages.map((message) => message.from)).toEqual(["owner", "member"]);
  });

  it("opens the new request and conversation after Request again, keeping the earlier thread in history", async () => {
    const book = fake.store.get(pathOf("books", "lend-1"))!;
    const firstAt = Date.now() - 3600000;
    putDoc(pathOf("books", "lend-1"), { ...book, lastEvent: "available", lastEventAt: firstAt + 2000 });
    putRequest("previous", {
      bookId: "lend-1", bookTitle: book.title, owner: PRIYA.name, requesterMemberId: VARUN.id,
      requesterName: VARUN.name, type: "Request", requestedAt: firstAt
    });
    putDoc(pathOf("chats", "previous"), {
      bookId: "lend-1", bookTitle: book.title, memberName: VARUN.name,
      lastAt: firstAt + 1000, messages: [{ from: "member", text: "Previous handoff", at: firstAt + 1000 }]
    });
    await logIn(VARUN);
    (window as any).openMyPage("requests");
    click(document.querySelector('[data-my-action="request-now"][data-book-id="lend-1"]'));
    await settle();
    await requestAsVarun();
    const latestId = writesTo("requests").at(-1)!.path.split("/").pop();
    expect(latestId).not.toBe("previous");

    (window as any).openMyPage("notifications");
    const progress = document.querySelector(`[data-my-action="my-req"][data-request-id="${latestId}"]`);
    click(progress);
    expect(document.querySelector(`details[data-request-id="${latestId}"][open]`)?.textContent).toContain("just now");
    expect(document.querySelector('details[data-request-id="previous"]')?.textContent).toContain("Ended");

    click(document.getElementById("bookshelf-nav-btn"));
    click(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]'));
    expect(document.querySelector(".chat-thread")?.getAttribute("data-chat-id")).toBe(latestId);
    expect(document.querySelector(".chat-thread")?.textContent).not.toContain("Previous handoff");
    expect(document.querySelectorAll(".chat-event-requested")).toHaveLength(1);
    expect(document.querySelector('.chat-thread [data-my-action="my-req"]')?.getAttribute("data-request-id")).toBe(latestId);
  });

  it("Message owner shows only after the member requested the book", async () => {
    await logIn(VARUN);
    expect(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]')).toBeNull();
    await requestAsVarun();
    await settle();
    const button = document.querySelector('[data-book-action="chat"][data-book-id="lend-1"].conversation-btn');
    expect(button?.querySelector("svg")).not.toBeNull();
    // A round icon beside Share, named for screen readers and on hover.
    expect(button?.getAttribute("aria-label")).toBe("Start a conversation");
    expect(button?.nextElementSibling?.getAttribute("data-book-action")).toBe("share");
  });

  it("the member's first message starts the chat; the owner sees it as new, reads it and replies", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    const reqId = writesTo("requests")[0].path.split("/").pop();
    click(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]'));
    await settle();
    expect(document.querySelector(".chat-thread")?.textContent).toContain("Only you and the owner can see this conversation");
    await send("Hi! Can we meet at Shibuya on Saturday?");
    expect(chat()).toMatchObject({
      bookId: "lend-1", memberName: VARUN.name, lastFrom: "member",
      messages: [{ from: "member", text: "Hi! Can we meet at Shibuya on Saturday?" }]
    });
    // Named by the request; no Member ID or email in it (the owner reads it).
    expect(chatPath()).toBe(pathOf("chats", reqId!));
    expect(chat()).not.toHaveProperty("memberId");
    expect(chat()).not.toHaveProperty("memberEmail");
    expect(document.querySelector(".chat-msg.is-mine")?.textContent).toContain("Shibuya");

    // The owner: a new chat in Messages; opening it marks it read; they reply.
    await logIn(PRIYA);
    (window as any).openMyPage("messages");
    await settle();
    expect(document.getElementById("my-msg-count")?.textContent).toBe("1");
    expect(document.querySelector('[data-my-tab="messages"]')?.classList.contains("has-new")).toBe(true);
    const row = chatRow();
    expect(row?.classList.contains("is-unread")).toBe(true);
    expect(row?.querySelector(".chat-row-name")?.textContent).toBe("Varun");
    fake.writes = [];
    click(row);
    await settle();
    expect(writesTo("chats").some((w) => "ownerSeenAt" in (w.data as object))).toBe(true);
    expect(document.getElementById("my-msg-count")?.classList.contains("hidden")).toBe(true);
    expect(document.querySelector('[data-my-tab="messages"]')?.classList.contains("has-new")).toBe(false);
    await send("Saturday works. See you at the east exit.");
    expect(chat().messages.map((m) => m.from)).toEqual(["member", "owner"]);
    expect(chat().lastFrom).toBe("owner");
    click(document.querySelector('.chat-thread [data-my-action="my-req"]'));
    const request = document.querySelector(`details[data-request-id="${reqId}"][open]`);
    expect(request?.textContent).toContain("Shibuya");
    expect(request?.querySelector(".progress-steps .is-current")?.textContent).toContain("Requested");
    expect(request?.querySelector(".conversation-btn")?.textContent).toContain("Start a conversation");

    // Back to the member: the reply is new for them.
    await logIn(VARUN);
    (window as any).openMyPage("messages");
    await settle();
    expect(chatRow()?.classList.contains("is-unread")).toBe(true);
    expect(chatRow()?.textContent).toContain("east exit");
  });

  it("Enter sends; Shift+Enter and a Japanese word being typed do not", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    click(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]'));
    await settle();
    const ta = document.getElementById("chat-text") as HTMLTextAreaElement;
    const press = (init: KeyboardEventInit) => ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }));
    ta.value = "Hello";
    press({ shiftKey: true });
    press({ isComposing: true });
    await settle();
    expect(chatPath()).toBeUndefined();
    press({});
    await settle();
    expect(chat().messages.map((m) => m.text)).toEqual(["Hello"]);
  });

  it("shows a thread like a chat app: date lines, the name once per run, Seen, links and the handover", async () => {
    await logIn(VARUN);
    const id = "styled";
    const at = Date.now();
    putRequest(id, {
      bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, requesterName: VARUN.name,
      type: "Request", createdAt: at - 7200000, handoff: "Local Station Handoff (Free)", station: "Shibuya"
    });
    putDoc(pathOf("chats", id), {
      bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "member", lastAt: at,
      ownerSeenAt: at + 1000,
      messages: [
        { from: "owner", text: "Hi!", at: at - 3000 },
        { from: "owner", text: "Meet here: https://maps.example.com/x?a=1&b=2.", at: at - 2000 },
        { from: "member", text: "Great, see you.", at }
      ]
    });
    (window as any).openMyPage("messages");
    await settle();
    click(document.querySelector(`[data-chat-open="${id}"]`));
    await settle();
    expect(document.querySelector(".chat-day")?.textContent).toContain("Today");
    expect([...document.querySelectorAll(".chat-msg-who")].map((n) => n.textContent)).toEqual([PRIYA.name, VARUN.name]);
    const link = document.querySelector(".chat-link") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://maps.example.com/x?a=1&b=2");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noopener");
    expect(document.querySelectorAll(".chat-seen")).toHaveLength(1);
    expect(document.querySelector(".chat-msg-row.is-mine .chat-seen")?.textContent).toBe("Seen");
    expect(document.querySelector(".chat-handover")?.textContent).toContain("Shibuya");
  });

  it("does not turn other text into links", async () => {
    const { linkify } = await import("../src/chat");
    expect(linkify('<b>hi</b> javascript:alert(1) www.example.com')).not.toContain("<a");
    expect(linkify('<b>hi</b>')).toBe("&lt;b&gt;hi&lt;/b&gt;");
  });

  it("closes the conversation once the request is over, keeping it readable", async () => {
    await logIn(VARUN);
    const id = "left-waitlist";
    const at = Date.now();
    putRequest(id, {
      bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, requesterName: VARUN.name,
      type: "Waitlist", createdAt: at - 7200000, cancelledAt: at - 1000
    });
    putDoc(pathOf("chats", id), {
      bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "member", lastAt: at - 5000,
      messages: [{ from: "member", text: "Still keen when it's free.", at: at - 5000 }]
    });
    (window as any).openMyPage("messages");
    await settle();
    click(document.querySelector(`[data-chat-open="${id}"]`));
    await settle();
    expect(document.querySelector(".chat-msg")?.textContent).toContain("Still keen");
    expect(document.querySelector("[data-chat-form]")).toBeNull();
    expect(document.querySelector(".chat-closed")?.textContent).toContain("closed");
  });

  it("Delete (in the conversation list) hides it for me only; it stays saved and comes back with a new message", async () => {
    await logIn(VARUN);
    const id = "to-delete";
    const at = Date.now() - 60000;
    putRequest(id, { bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, requesterName: VARUN.name, type: "Request", createdAt: at - 60000 });
    const thread = pathOf("chats", id);
    const saved = { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: at, messages: [{ from: "owner", text: "Old message", at }] };
    putDoc(thread, saved);
    (window as any).openMyPage("messages");
    await settle();
    click(document.querySelector(`[data-chat-delete="${id}"]`));
    expect(document.querySelector(".chat-delete-confirm")?.textContent).toContain("keeps their copy");
    click(document.querySelector("[data-chat-delete-yes]"));
    await settle();
    expect(writesTo("chats").some((w) => "memberHiddenAt" in (w.data as object))).toBe(true);
    expect(fake.store.get(thread)?.messages).toHaveLength(1); // still saved
    expect(document.querySelector(`[data-chat-open="${id}"]`)).toBeNull();

    // A new message from the owner brings it back, without the old one.
    const hidAt = Date.now();
    const later = hidAt + 5000;
    putDoc(thread, { ...saved, memberHiddenAt: hidAt, lastAt: later, messages: [...saved.messages, { from: "owner", text: "New message", at: later }] });
    await settle();
    const row = document.querySelector(`[data-chat-open="${id}"]`);
    expect(row?.textContent).toContain("New message");
    click(row);
    await settle();
    const texts = [...document.querySelectorAll(".chat-text")].map((n) => n.textContent);
    expect(texts).toEqual(["New message"]);
  });

  it("Archive moves a chat to the Archived group and back; a new message brings it back too", async () => {
    await logIn(VARUN);
    const id = "to-archive";
    const at = Date.now() - 60000;
    putRequest(id, { bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, requesterName: VARUN.name, type: "Request", createdAt: at - 60000 });
    const thread = pathOf("chats", id);
    const saved = { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: at, messages: [{ from: "owner", text: "Old message", at }] };
    putDoc(thread, saved);
    (window as any).openMyPage("messages");
    await settle();
    const filter = (name: string) => click(document.querySelector(`[data-chat-filter="${name}"]`));
    const archivedRow = () => {
      filter("archived");
      return document.querySelector(`[data-chat-list="archived"] [data-chat-open="${id}"]`);
    };
    const inboxRow = () => {
      filter("inbox");
      return document.querySelector(`[data-chat-list="inbox"] [data-chat-open="${id}"]`);
    };
    click(document.querySelector(`[data-chat-archive="${id}"]`));
    await settle();
    expect(writesTo("chats").some((w) => "memberArchivedAt" in (w.data as object))).toBe(true);
    expect(inboxRow()).toBeNull();
    expect(archivedRow()).not.toBeNull();

    click(document.querySelector(`[data-chat-list="archived"] [data-chat-archive="${id}"]`));
    await settle();
    expect(archivedRow()).toBeNull();
    expect(inboxRow()).not.toBeNull();

    // Archived again, then the owner writes: it comes back with the message.
    click(document.querySelector(`[data-chat-archive="${id}"]`));
    await settle();
    expect(archivedRow()).not.toBeNull();
    const later = Date.now() + 5000;
    putDoc(thread, { ...fake.store.get(thread), lastAt: later, messages: [...saved.messages, { from: "owner", text: "New message", at: later }] });
    await settle();
    expect(archivedRow()).toBeNull();
    expect(inboxRow()?.textContent).toContain("New message");
    // Archiving keeps the messages.
    click(document.querySelector(`[data-chat-open="${id}"]`));
    await settle();
    expect([...document.querySelectorAll(".chat-text")].map((n) => n.textContent)).toEqual(["Old message", "New message"]);
  });

  it("Star keeps a chat under Starred (mine only); Unread lists only unread chats", async () => {
    await logIn(VARUN);
    const id = "to-star";
    const at = Date.now() - 60000;
    putRequest(id, { bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: VARUN.id, requesterName: VARUN.name, type: "Request", createdAt: at - 60000 });
    putDoc(pathOf("chats", id), { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: at, messages: [{ from: "owner", text: "Hello", at }] });
    (window as any).openMyPage("messages");
    await settle();
    const filter = (name: string) => click(document.querySelector(`[data-chat-filter="${name}"]`));
    const rowIn = (name: string) => document.querySelector(`[data-chat-list="${name}"] [data-chat-open="${id}"]`);

    // Not read yet: it's under Unread, with a count on the filter.
    expect(document.querySelector('[data-chat-filter="unread"] .chat-filter-count')?.textContent).toBe("1");
    filter("unread");
    expect(rowIn("unread")).not.toBeNull();

    filter("starred");
    expect(rowIn("starred")).toBeNull();
    filter("inbox");
    click(document.querySelector(`[data-chat-star="${id}"]`));
    await settle();
    expect(writesTo("chats").some((w) => "memberStarredAt" in (w.data as object))).toBe(true);
    filter("starred");
    expect(rowIn("starred")).not.toBeNull();
    expect(document.querySelector(`[data-chat-star="${id}"]`)?.getAttribute("aria-pressed")).toBe("true");

    // Star off again.
    click(document.querySelector(`[data-chat-star="${id}"]`));
    await settle();
    expect(rowIn("starred")).toBeNull();
  });

  it("an empty message sends nothing", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    click(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]'));
    await settle();
    await send("   ");
    expect(chatPath()).toBeUndefined();
  });
});

describe("Returning a borrowed Lend book", () => {
  beforeEach(loadSite);

  it("borrower says I've returned it in the chat; the owner marks it returned", async () => {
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
    (window as any).openMyPage("requests");
    await settle();
    const btn = () => document.querySelector('#my-panel [data-my-action="return-it"][data-book-id="lend-1"]');
    expect(btn()?.textContent).toContain("I've returned it");
    click(btn());
    await settle();
    expect(chat().messages[0]).toMatchObject({ from: "member", kind: "returned" });
    expect(chat().messages[0].text).toContain("I've returned the book");
    (window as any).openMyPage("requests");
    expect(document.querySelector('#my-panel [data-my-req="lend-1"]')?.textContent).toContain("Return reported");

    // In the conversation: where the request stands at the top, and the
    // message says it's waiting for the owner.
    (window as any).openMyPage("messages");
    await settle();
    click(chatRow());
    await settle();
    expect(document.querySelector(".chat-progress .is-current")?.textContent).toContain("Handed over");
    expect(document.querySelector(".chat-msg .chat-msg-note")?.textContent).toContain("Waiting for Priya to mark it as returned");

    // The owner sees it in Messages and marks the book returned from the message itself.
    await logIn(PRIYA);
    (window as any).openMyPage("messages");
    await settle();
    expect(chatRow()?.textContent).toContain("I've returned the book");
    click(chatRow());
    await settle();
    click(document.querySelector('#my-panel .chat-msg [data-my-action="returned"][data-book-id="lend-1"]'));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Available");
    // The server's clock ran a few seconds behind the borrower's phone: the
    // step still comes after the message that asked for it.
    const retStep = writesTo("events").find((w) => (w.data as { type?: string }).type === "returned")!;
    const retAt = Number((fake.store.get(retStep.path) as { at: number }).at);
    const chatPath = [...fake.store.keys()].find((k) => k.includes("/chats/"))!;
    const stored = fake.store.get(chatPath) as { messages: { at: number }[] };
    putDoc(chatPath, { ...stored, messages: stored.messages.map((m, i) => (i === 0 ? { ...m, at: retAt + 5000 } : m)) });
    await settle();

    // The borrower's card shows THEIR round, complete.
    await logIn(VARUN);
    (window as any).openMyPage("requests");
    await settle();
    const card = document.querySelector('#my-panel [data-my-req="lend-1"]');
    expect(card?.textContent).toContain("You returned it");
    // No time on the status line (the request line above has it).
    expect(card?.querySelector(".my-req-state")?.textContent?.trim()).toBe("You returned it. Thanks for reading!");
    expect(card?.textContent).not.toContain("Return reported");

    // The chat stays, marked Returned, with the steps between the messages.
    (window as any).openMyPage("messages");
    await settle();
    const row = chatRow();
    expect(row?.querySelector(".chat-state")?.textContent).toBe("Returned");
    click(row);
    await settle();
    const steps = [...document.querySelectorAll(".chat-event")].map((e) => e.textContent || "");
    expect(steps[0]).toContain("Varun requested this book");
    expect(steps.some((x) => x.includes("Handed over to Varun"))).toBe(true);
    expect(steps.some((x) => x.includes("Varun returned the book"))).toBe(true);
    const order = [...document.querySelectorAll("#chat-messages > *")].map((e) => e.textContent || "");
    const msgAt = order.findIndex((x) => x.includes("I've returned the book"));
    const stepAt = order.findIndex((x) => x.includes("Varun returned the book"));
    expect(msgAt).toBeGreaterThanOrEqual(0);
    expect(stepAt).toBeGreaterThan(msgAt);
    // The message shows it was dealt with, and the steps at the top are all done.
    expect(document.querySelector(".chat-msg .chat-msg-note.is-done")?.textContent).toContain("Marked as returned");
    expect(document.querySelector(".chat-msg [data-my-action]")).toBeNull();
    expect(document.querySelector(".chat-progress .is-current")?.textContent).toContain("Returned");
  });

  it("Lend handover records the request but the book stays in the owner's My books", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    const reqId = writesTo("requests")[0].path.split("/").pop();
    await logIn(PRIYA);
    (window as any).openMyPage("books");
    click(document.querySelector('#my-panel [data-my-action="handed-over"][data-book-id="lend-1"]'));
    await settle();
    expect(fake.store.get(pathOf("book_contacts", "lend-1"))).toMatchObject({ ownerMemberId: PRIYA.id, handoverRequestId: reqId });
    (window as any).openMyPage("books");
    expect(document.querySelector('#my-panel [data-my-book="lend-1"]')).not.toBeNull();
    fake.writes = [];
    click(document.querySelector('#my-panel [data-my-action="returned"][data-book-id="lend-1"]'));
    await settle();
    expect(writesTo("books")[0].data).toMatchObject({ status: "Available", availableAt: { __serverTimestamp: true } });
  });
});

describe("Finished requests", () => {
  beforeEach(loadSite);

  it("a returned book with nothing said shows no conversation button on the shelf or the request card", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    // While the request is open, the shelf offers the conversation.
    expect(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]')).not.toBeNull();
    await logIn(PRIYA);
    (window as any).openMyPage("books");
    click(document.querySelector('#my-panel [data-my-action="handed-over"][data-book-id="lend-1"]'));
    await settle();
    (window as any).openMyPage("books");
    click(document.querySelector('#my-panel [data-my-action="returned"][data-book-id="lend-1"]'));
    await settle();

    await logIn(VARUN);
    await settle();
    expect(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]')).toBeNull();
    (window as any).openMyPage("requests");
    await settle();
    expect(document.querySelector('#my-panel [data-my-req="lend-1"]')).not.toBeNull();
    expect(document.querySelector('#my-panel [data-my-req="lend-1"] .conversation-btn')).toBeNull();
  });

  it("a finished request keeps its conversation button while there are messages, until I delete the chat", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    click(document.querySelector('[data-book-action="chat"][data-book-id="lend-1"]'));
    await settle();
    await send("See you at the station.");
    const id = chatPath()!.split("/").pop()!;
    await logIn(PRIYA);
    (window as any).openMyPage("books");
    click(document.querySelector('#my-panel [data-my-action="handed-over"][data-book-id="lend-1"]'));
    await settle();
    (window as any).openMyPage("books");
    click(document.querySelector('#my-panel [data-my-action="returned"][data-book-id="lend-1"]'));
    await settle();

    // The steps get real server times (the fake leaves placeholders).
    const t0 = Date.now() - 60000;
    writesTo("events").forEach((w, i) => putDoc(w.path, { type: (w.data as { type: string }).type, at: t0 + i * 1000 }));
    await logIn(VARUN);
    (window as any).openMyPage("requests");
    await settle();
    const button = () => document.querySelector('#my-panel [data-my-req="lend-1"] .conversation-btn');
    expect(button()).not.toBeNull();
    click(button());
    await settle();
    expect(document.querySelector(".chat-text")?.textContent).toBe("See you at the station.");
    expect(document.querySelector("[data-chat-form]")).toBeNull(); // read only

    // Deleted from my list: the card has nothing left to open.
    click(document.querySelector("[data-chat-back]"));
    await settle();
    click(document.querySelector(`[data-chat-delete="${id}"]`));
    click(document.querySelector("[data-chat-delete-yes]"));
    await settle();
    (window as any).openMyPage("requests");
    await settle();
    expect(button()).toBeNull();
  });
});

describe("Chats stay, and open from Requests in Conversations", () => {
  beforeEach(loadSite);

  it("Conversation on a Requests card opens that chat in the Conversations tab", async () => {
    await logIn(VARUN);
    await requestAsVarun();
    await settle();
    (window as any).openMyPage("requests");
    await settle();
    const button = document.querySelector('#my-panel [data-my-action="chat"][data-book-id="lend-1"].conversation-btn');
    expect(button?.querySelector("svg")).not.toBeNull();
    click(button);
    await settle();
    expect(document.querySelector("[data-my-tab].is-active")?.getAttribute("data-my-tab")).toBe("messages");
    expect(document.querySelector("#my-panel .chat-thread")).not.toBeNull();
    expect(document.querySelector(".chat-event")?.textContent).toContain("Varun requested this book");
  });

  it("a Pass Along chat stays with its owner after the book moves to the reader, marked Passed along", async () => {
    // Priya asks for Varun's Pass Along book and writes to him.
    await logIn(PRIYA);
    fill({
      "req-book-id": "pass-1", "req-member-id": PRIYA.id, "req-member-name": PRIYA.name, "req-contact": PRIYA.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    const requestId = writesTo("requests")[0].path.split("/").pop()!;
    for (const collection of ["requests", "owner_requests"]) {
      const path = pathOf(collection, requestId);
      // The fake keeps the serverTimestamp sentinel until the test resolves it.
      putDoc(path, { ...fake.store.get(path), requestedAt: Date.now() });
    }
    await settle();
    click(document.querySelector('[data-book-action="chat"][data-book-id="pass-1"]'));
    await settle();
    await send("Thanks! When can we meet?");
    const PASS_CHAT = chatPath("pass-1")!;
    expect(chat("pass-1")).toMatchObject({ bookId: "pass-1", memberName: PRIYA.name });

    // Varun (owner) sees it: the chat is stamped as his.
    await logIn(VARUN);
    await settle();
    // Stamped with a hash of his Member ID, never the ID itself (Priya can read this chat).
    const { emailKey } = await import("../src/emailKey");
    expect(fake.store.get(PASS_CHAT)).toMatchObject({ ownerKey: await emailKey(VARUN.id) });
    expect(JSON.stringify(fake.store.get(PASS_CHAT))).not.toContain(VARUN.id);

    // He passes it along; Priya now holds it (its owner record moves to her).
    const at = Date.now();
    const step = writesTo("events").find((w) => w.path.includes("pass-1") && (w.data as { type?: string }).type === "requested");
    if (step) putDoc(step.path, { type: "requested", at: at - 60000 });
    putDoc(pathOf("books", "pass-1/events/ho"), { type: "handed_over", at: at + 1 });
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: at + 1, owner: PRIYA.name });
    putDoc(pathOf("book_contacts", "pass-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: at + 2 });
    await logIn(PRIYA);
    await logIn(VARUN);
    (window as any).openMyPage("messages");
    await settle();
    const row = chatRow();
    expect(row).not.toBeNull();
    expect(row?.querySelector(".chat-state")?.textContent).toBe("Passed along");
    // The conversation still opens the incoming request after the book moves.
    click(row);
    await settle();
    expect(document.querySelector(".chat-thread")).not.toBeNull();
    expect(document.querySelector('.chat-thread [data-my-action="open-my-book"]')).toBeNull();
    const requestLink = document.querySelector('.chat-thread [data-my-action="my-req"]');
    expect(requestLink?.getAttribute("data-request-id")).toBe(requestId);
    click(requestLink);
    expect(document.querySelector(`details[data-request-id="${requestId}"][open]`)?.textContent).toContain("Incoming request from Priya");
  });
});
