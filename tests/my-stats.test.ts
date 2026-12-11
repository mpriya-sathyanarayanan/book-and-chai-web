import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, isHidden, loadSite, PRIYA, putRequest, settle, submit, text, VARUN } from "./site";
import { pathOf, putDoc } from "./fakes";

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id.toLowerCase(), "login-email": who.email.toUpperCase() });
  await submit("submitLogin", "#login-form");
  await settle();
}
const tab = (name: string) =>
  document.querySelector(`[data-my-tab="${name}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

const t0 = Date.now() - 60 * 60 * 1000;

/**
 * Varun asked for Priya's Lend book and she handed it over. Priya asked for
 * Varun's Pass Along book (not handed over yet) and also joined its waitlist
 * earlier, which is not a request.
 */
function seedActivity() {
  putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: t0 + 2000 });
  putRequest("r1", {
    bookId: "lend-1", bookTitle: "The Psychology of Money", tier: "lend", owner: PRIYA.name, requesterMemberId: VARUN.id,
    requesterName: VARUN.name, requesterContact: VARUN.email, type: "Request", createdAt: t0, requestedAt: t0
  });
  putDoc(pathOf("books", "lend-1/events/e1"), { type: "requested", at: t0 });
  putDoc(pathOf("books", "lend-1/events/e2"), { type: "handed_over", at: t0 + 2000 });

  putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Requested", lastEvent: "requested", lastEventAt: t0 + 6000 });
  putRequest("w1", {
    bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: PRIYA.id,
    requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Waitlist", createdAt: t0 + 3000, requestedAt: t0 + 3000
  });
  putRequest("r2", {
    bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: PRIYA.id,
    requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Request", createdAt: t0 + 6000, requestedAt: t0 + 6000
  });
  putDoc(pathOf("books", "pass-1/events/e3"), { type: "requested", at: t0 + 6000 });
}

describe("My page activity cards", () => {
  beforeEach(loadSite);

  it("count requests sent and received, and swaps both ways (not waitlist places)", async () => {
    seedActivity();
    await logIn(VARUN);
    expect(text("my-stat-shared")).toBe("1");
    expect(text("my-stat-requests")).toBe("2");
    expect(text("my-stat-requests-split")).toBe("1 sent · 1 received");
    expect(text("my-stat-swaps")).toBe("1");
    expect(text("my-stat-swaps-split")).toBe("0 given · 1 received");
    // The details are tucked away until the number is tapped; a second tap or Escape closes them.
    const reqBtn = document.querySelector('[aria-controls="my-stat-requests-split"]') as HTMLButtonElement;
    expect(reqBtn.getAttribute("aria-expanded")).toBe("false");
    reqBtn.click();
    expect(reqBtn.getAttribute("aria-expanded")).toBe("true");
    expect(reqBtn.closest(".my-stat")!.classList.contains("is-open")).toBe(true);
    (document.querySelector('[aria-controls="my-stat-swaps-split"]') as HTMLButtonElement).click();
    expect(reqBtn.getAttribute("aria-expanded")).toBe("false");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelectorAll(".my-stat.is-open")).toHaveLength(0);
  });

  it("show the owner's side of the same activity", async () => {
    seedActivity();
    await logIn(PRIYA);
    expect(text("my-stat-shared")).toBe("1");
    expect(text("my-stat-requests")).toBe("2");
    expect(text("my-stat-requests-split")).toBe("1 sent · 1 received");
    expect(text("my-stat-swaps")).toBe("1");
    expect(text("my-stat-swaps-split")).toBe("1 given · 0 received");
  });

  it("start at zero for a new member", async () => {
    await logIn(PRIYA);
    expect(text("my-stat-requests")).toBe("0");
    expect(text("my-stat-swaps")).toBe("0");
  });
});

describe("My page tab badges", () => {
  beforeEach(loadSite);

  it("Notifications shows only unread ones: cleared once the tab has been opened", async () => {
    seedActivity();
    await logIn(VARUN);
    // Priya's request for Ikigai is new, so My page opens on Notifications.
    expect(document.querySelector('[data-my-tab="notifications"]')?.getAttribute("aria-selected")).toBe("true");
    expect(isHidden("my-notif-count")).toBe(true);
    // Seen: it stays cleared on the other tabs.
    tab("books");
    expect(isHidden("my-notif-count")).toBe(true);
  });

  it("Notifications counts unread ones while another tab is open", async () => {
    seedActivity();
    await logIn(VARUN);
    tab("books");
    (window as any).openMyPage("books");
    expect(isHidden("my-notif-count")).toBe(true);
    expect(document.querySelector('[data-my-tab="notifications"]')?.classList.contains("has-new")).toBe(false);
    // A new request arrives later.
    putRequest("r3", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: "BC-AIKO-003",
      requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Waitlist", createdAt: Date.now() + 5000, requestedAt: Date.now() + 5000
    });
    await settle();
    expect(text("my-notif-count")).toBe("1");
    expect(isHidden("my-notif-count")).toBe(false);
    // The bell on the tab lights up; opening the tab turns it off.
    expect(document.querySelector('[data-my-tab="notifications"]')?.classList.contains("has-new")).toBe(true);
    tab("notifications");
    await settle();
    expect(document.querySelector('[data-my-tab="notifications"]')?.classList.contains("has-new")).toBe(false);
  });
});

describe("Requests tab count", () => {
  beforeEach(loadSite);

  it("counts only new requests for my books, and clears once I open the tab", async () => {
    seedActivity();
    await logIn(VARUN);
    tab("books");
    // Priya's request for Ikigai (his book) is new; his own request and her waitlist place don't count.
    expect(text("my-req-count")).toBe("1");
    tab("requests");
    await settle();
    expect(isHidden("my-req-count")).toBe(true);
    tab("books");
    expect(isHidden("my-req-count")).toBe(true);
    // Another member requests it later: 1 again.
    putRequest("r4", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: "BC-AIKO-003",
      requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Request", createdAt: Date.now() + 5000, requestedAt: Date.now() + 5000
    });
    await settle();
    expect(text("my-req-count")).toBe("1");
  });

  it("the owner of a book I requested sees it; I see no count for my own request", async () => {
    seedActivity();
    await logIn(PRIYA);
    tab("books");
    // Varun's request for her Lend book.
    expect(text("my-req-count")).toBe("1");
  });
});

describe("Notifications search and filters", () => {
  beforeEach(loadSite);

  const titles = () => [...document.querySelectorAll("#my-panel .my-notif-title")].map((el) => el.textContent);
  const filter = (name: string) =>
    document.querySelector(`[data-notif-filter="${name}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  it("filter by kind, and search by book title", async () => {
    seedActivity();
    await logIn(VARUN);
    tab("notifications");
    await settle();
    // Varun: Priya's request and waitlist place on his book; his own request and its handover.
    expect(titles()).toHaveLength(4);
    // Every one of them can open its conversation: each has the chat icon.
    expect(document.querySelectorAll("#my-panel .my-notif .conversation-btn")).toHaveLength(4);
    // …named "Chat" on hover, and each has a way into Requests too.
    expect(document.querySelector("#my-panel .my-notif .conversation-btn")?.getAttribute("aria-label")).toBe("Chat");
    expect(document.querySelectorAll('#my-panel .my-notif [data-my-action="my-req"]')).toHaveLength(4);

    filter("waitlist");
    expect(titles()).toEqual([`${PRIYA.name} joined the waitlist for “Ikigai”`]);
    expect(document.querySelector('[data-notif-filter="waitlist"]')?.getAttribute("aria-pressed")).toBe("true");

    filter("handovers");
    expect(titles()).toEqual(["“The Psychology of Money” was marked as handed over"]);

    filter("requests");
    expect(titles()).toHaveLength(2);
    expect(titles().every((x) => /requested/.test(x!))).toBe(true);

    filter("all");
    const box = document.getElementById("notif-search") as HTMLInputElement;
    box.focus();
    box.value = "psychology";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(titles()).toHaveLength(2);
    expect(document.activeElement?.id).toBe("notif-search");

    // My own name finds nothing: only the other member's name counts.
    const own = document.getElementById("notif-search") as HTMLInputElement;
    own.value = VARUN.name.toLowerCase();
    own.dispatchEvent(new Event("input", { bubbles: true }));
    expect(titles()).toHaveLength(0);
    const other = document.getElementById("notif-search") as HTMLInputElement;
    other.value = PRIYA.name.toLowerCase();
    other.dispatchEvent(new Event("input", { bubbles: true }));
    expect(titles()).toHaveLength(4);

    const again = document.getElementById("notif-search") as HTMLInputElement;
    again.value = "nothing like this";
    again.dispatchEvent(new Event("input", { bubbles: true }));
    expect(titles()).toHaveLength(0);
    expect(document.querySelector("#my-panel .chat-list-empty")?.textContent).toContain("No notifications match your search.");
  });
});

describe("Notifications keep the chat icon while a conversation exists", () => {
  beforeEach(loadSite);

  it("a returned book: the icon stays when there are messages, and goes when there are none", async () => {
    seedActivity();
    // Priya's Lend book came back: Varun's request is finished.
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "returned", lastEventAt: t0 + 4000 });
    putDoc(pathOf("books", "lend-1/events/e4"), { type: "returned", at: t0 + 4000 });
    const icons = () => document.querySelectorAll('#my-panel .my-notif [data-request-id="r1"].conversation-btn').length;

    await logIn(VARUN);
    tab("notifications");
    await settle();
    expect(icons()).toBe(0); // finished, nothing said: nothing to open

    putDoc(pathOf("chats", "r1"), { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: t0 + 3000, messages: [{ from: "owner", text: "See you at the station", at: t0 + 3000 }] });
    await settle();
    tab("books");
    tab("notifications");
    await settle();
    // Requested, handed over and returned: each keeps the way into the chat.
    expect(icons()).toBe(3);
  });
});

describe("Notifications after I delete a conversation", () => {
  beforeEach(loadSite);
  const icons = () => document.querySelectorAll('#my-panel .my-notif [data-request-id="r1"].conversation-btn').length;

  it("a finished request: no chat icon once I deleted its conversation", async () => {
    seedActivity();
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "returned", lastEventAt: t0 + 4000 });
    putDoc(pathOf("books", "lend-1/events/e4"), { type: "returned", at: t0 + 4000 });
    putDoc(pathOf("chats", "r1"), { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: t0 + 3000, messages: [{ from: "owner", text: "Hi", at: t0 + 3000 }], memberHiddenAt: t0 + 5000 });
    await logIn(VARUN);
    tab("notifications");
    await settle();
    expect(icons()).toBe(0);
  });

  it("a request still open: no icon either, until a new message comes", async () => {
    seedActivity();
    putDoc(pathOf("chats", "r1"), { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: VARUN.name, lastFrom: "owner", lastAt: t0 + 3000, messages: [{ from: "owner", text: "Hi", at: t0 + 3000 }], memberHiddenAt: t0 + 5000 });
    await logIn(VARUN);
    tab("notifications");
    await settle();
    expect(icons()).toBe(0);

    // The owner writes again: the chat and its icon come back.
    putDoc(pathOf("chats", "r1"), { ...fake.store.get(pathOf("chats", "r1")), lastAt: t0 + 6000, messages: [{ from: "owner", text: "Hi", at: t0 + 3000 }, { from: "owner", text: "Still on for Saturday?", at: t0 + 6000 }] });
    await settle();
    tab("books");
    tab("notifications");
    await settle();
    expect(icons()).toBeGreaterThan(0);
  });
});
