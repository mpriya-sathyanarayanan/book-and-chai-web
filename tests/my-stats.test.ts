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
    // A new request arrives later.
    putRequest("r3", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, requesterMemberId: "BC-AIKO-003",
      requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Waitlist", createdAt: Date.now() + 5000, requestedAt: Date.now() + 5000
    });
    await settle();
    expect(text("my-notif-count")).toBe("1");
    expect(isHidden("my-notif-count")).toBe(false);
  });
});
