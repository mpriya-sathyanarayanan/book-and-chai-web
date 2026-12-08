import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, isHidden, loadSite, PRIYA, putRequest, settle, submit, text, VARUN, writesTo } from "./site";
import { pathOf, putDoc } from "./fakes";

const SESSION = pathOf("member_sessions", "anon-test");

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id.toLowerCase(), "login-email": who.email.toUpperCase() });
  await submit("submitLogin", "#login-form");
}

function click(el: Element | null) {
  if (!el) throw new Error("Nothing to click");
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
const tab = (name: string) => click(document.querySelector(`[data-my-tab="${name}"]`));
const panel = () => document.getElementById("my-panel")?.textContent?.replace(/\s+/g, " ") || "";

/** Varun asked for Priya's Lend book (as the request form would have saved it). */
function seedRequest(over: Record<string, unknown> = {}) {
  putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested", lastEvent: "requested", lastEventAt: Date.now() - 1000 });
  putRequest("r1", {
    bookId: "lend-1", bookTitle: "The Psychology of Money", tier: "lend", owner: PRIYA.name, ownerEmail: PRIYA.email,
    ownerMemberId: PRIYA.id, requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email,
    handoff: "Local Station Handoff (Free)", station: "Shibuya", type: "Request", createdAt: Date.now() - 1000, ...over
  });
}

describe("Member login", () => {
  beforeEach(loadSite);

  it("swaps Join and Log in for My page once logged in", async () => {
    expect(document.body.classList.contains("is-member")).toBe(false);
    await logIn(PRIYA);
    // CSS hides .guest-only and shows .member-only while body has is-member.
    expect(document.body.classList.contains("is-member")).toBe(true);
    const guestOnly = [...document.querySelectorAll(".guest-only")].map((el) => el.textContent?.trim());
    expect(guestOnly).toEqual(expect.arrayContaining(["Join the Circle"]));
    expect(text("member-nav-label")).toBe("My page");
    // Hero: "+ Add a book" right after Browse the Shelf; Join is for visitors only.
    const heroAdd = document.querySelector('#hero [data-i18n="hero_btn_add"]');
    expect(heroAdd?.previousElementSibling?.textContent).toBe("Browse the Shelf");
    expect(document.querySelector('#hero [data-i18n="hero_cta_join"]')?.classList.contains("guest-only")).toBe(true);
    expect(text("toast-container")).toContain("My page any time from the My page button at the top");
    await (window as any).logoutMember();
    expect(document.body.classList.contains("is-member")).toBe(false);
  });

  it("shows Log in until a member logs in", () => {
    expect(text("member-nav-label")).toBe("Log in");
    expect(document.body.classList.contains("is-member")).toBe(false);
  });

  it("logs in with Member ID and email, saves the session and opens My page", async () => {
    await logIn(PRIYA);

    expect(fake.store.get(SESSION)).toMatchObject({ memberId: PRIYA.id, email: PRIYA.email });
    expect(text("member-nav-label")).toBe("My page");
    expect(isHidden("login-modal")).toBe(true);
    expect(isHidden("my-page-modal")).toBe(false);
    expect(text("my-name")).toBe(PRIYA.name);
    expect(text("my-id")).toBe(PRIYA.id);
  });

  it("refuses a wrong email and stays logged out", async () => {
    (window as any).openModal("login-modal");
    fill({ "login-member-id": PRIYA.id, "login-email": VARUN.email });
    await submit("submitLogin", "#login-form");

    expect(fake.store.get(SESSION)).toBeUndefined();
    expect(text("login-error-text")).toMatch(/does not match/);
    expect(text("member-nav-label")).toBe("Log in");
  });

  it("refuses an unknown Member ID with a Join link", async () => {
    (window as any).openModal("login-modal");
    fill({ "login-member-id": "BC-NOPE-999", "login-email": PRIYA.email });
    await submit("submitLogin", "#login-form");

    expect(text("login-error-text")).toMatch(/Member not found/);
    expect(fake.store.get(SESSION)).toBeUndefined();
  });

  it("logs out: deletes the session on this device", async () => {
    await logIn(PRIYA);
    await (window as any).logoutMember();
    await settle();

    expect(fake.deletes).toContain(SESSION);
    expect(text("member-nav-label")).toBe("Log in");
    expect(isHidden("my-page-modal")).toBe(true);
  });

  it("stays logged in on the next visit, for up to 30 days", async () => {
    putDoc(SESSION, { memberId: VARUN.id, email: VARUN.email, verifiedAt: Date.now() - 29 * 86400000 });
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    await settle();
    expect(text("member-nav-label")).toBe("My page");

    putDoc(SESSION, { memberId: VARUN.id, email: VARUN.email, verifiedAt: Date.now() - 31 * 86400000 });
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    await settle();
    expect(text("member-nav-label")).toBe("Log in");
  });

  it("fills the member's details into the forms", async () => {
    await logIn(VARUN);
    (window as any).closeModal("my-page-modal");
    (window as any).openRequestModal("lend-1");

    expect((document.getElementById("req-member-id") as HTMLInputElement).value).toBe(VARUN.id);
    expect((document.getElementById("req-contact") as HTMLInputElement).value).toBe(VARUN.email);
    expect((document.getElementById("req-member-name") as HTMLInputElement).value).toBe(VARUN.name);
  });
});

describe("My page", () => {
  beforeEach(loadSite);

  it("shows new requests for my books as notifications, with a badge", async () => {
    seedRequest();
    await logIn(PRIYA);

    expect(panel()).toContain("Varun requested “The Psychology of Money”");
    expect(panel()).toContain("Shibuya");
    expect(panel()).toContain("New");
    // Seen once My page shows them.
    expect(isHidden("member-nav-badge")).toBe(true);
  });

  it("counts requests that arrive while logged in", async () => {
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");
    seedRequest({ createdAt: Date.now() + 1000 });
    await settle();

    expect(text("member-nav-badge")).toBe("1");
  });

  it("doesn't show other members' requests", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("notifications");

    expect(panel()).not.toContain("Varun requested");
  });

  it("lists my books with their progress, and the owner can mark one handed over", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");

    expect(panel()).toContain("The Psychology of Money");
    expect(panel()).not.toContain("Ikigai"); // Varun's book
    expect(panel()).toContain("Requested by Varun");
    expect(document.querySelector('#my-panel .progress-steps li.is-current')?.textContent).toContain("Requested");

    fake.writes = [];
    click(document.querySelector('[data-my-action="handed-over"][data-book-id="lend-1"]'));
    await settle();

    expect(writesTo("books")[0].data).toMatchObject({ status: "Borrowed", lastEvent: "borrowed" });
    expect(writesTo("events")[0].data).toMatchObject({ type: "handed_over" });
    // The borrower's email goes only to the organizer's private record.
    expect(writesTo("confirmations")[0].data).toMatchObject({ actionType: "mark-borrowed", recipientEmail: VARUN.email, memberId: PRIYA.id });
    expect(document.querySelector('#my-panel .progress-steps li.is-current')?.textContent).toContain("Handed over");
    expect(document.querySelector('[data-my-action="returned"][data-book-id="lend-1"]')).not.toBeNull();
  });

  it("shows my books 6 a page, books that need me first, with page numbers", async () => {
    for (let i = 1; i <= 22; i++) {
      const id = `many-${i}`;
      putDoc(pathOf("books", id), { id, title: `Book ${i}`, author: "A", tier: "lend", owner: PRIYA.name, status: "Available", createdAt: 1000 + i });
      putDoc(pathOf("book_contacts", id), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    }
    seedRequest(); // lend-1, the oldest of Priya's books, is now Requested
    await logIn(PRIYA);
    tab("books");
    const cards = () => [...document.querySelectorAll("#my-panel [data-my-book]")].map((el) => (el as HTMLElement).dataset.myBook);
    const pages = () => [...document.querySelectorAll('#my-panel [data-page-list="books"]:not(.shelf-page-arrow)')].map((el) => el.textContent);
    expect(cards()).toHaveLength(6);
    expect(cards()[0]).toBe("lend-1");
    expect(cards()[1]).toBe("many-22"); // then newest first
    expect(pages()).toEqual(["1", "2", "3", "4"]); // 23 books
    expect(document.querySelector("#my-panel .shelf-range")?.textContent).toBe("Books 1–6 of 23");
    click(document.querySelector('#my-panel [data-page-list="books"][data-page="4"]:not(.shelf-page-arrow)'));
    expect(cards()).toHaveLength(5);
    expect(document.querySelector("#my-panel .shelf-page.is-current")?.textContent).toBe("4");
  });

  it("shows no page numbers with 6 books or fewer", async () => {
    await logIn(PRIYA);
    tab("books");
    expect(document.querySelector("#my-panel .shelf-pager")).toBeNull();
  });

  it("marks a Lend book returned", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed" });
    await logIn(PRIYA);
    tab("books");
    fake.writes = [];
    click(document.querySelector('[data-my-action="returned"]'));
    await settle();

    expect(writesTo("books")[0].data).toMatchObject({ status: "Available", lastEvent: "available" });
    expect(writesTo("events")[0].data).toMatchObject({ type: "returned" });
  });

  it("has Notifications, My books, My requests and Favourites", async () => {
    await logIn(VARUN);
    expect([...document.querySelectorAll("[data-my-tab]")].map((b) => (b as HTMLElement).dataset.myTab)).toEqual(["notifications", "books", "requests", "favorites"]);
  });

  it("shows my own requests in Notifications, without counting them as new", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("notifications");

    expect(panel()).toContain("You requested “The Psychology of Money” from Priya");
    expect(panel()).not.toContain("New");
    expect(isHidden("member-nav-badge")).toBe(true);
  });

  it("tells me when a book I asked for is handed over; its Progress opens My requests at that book", async () => {
    seedRequest();
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() });
    await logIn(VARUN);
    tab("notifications");

    expect(panel()).toContain("“The Psychology of Money” was marked as handed over");
    expect(panel()).toContain("New");
    click(document.querySelector('#my-panel [data-my-action="my-req"][data-book-id="lend-1"]'));
    await settle();
    expect(isHidden("my-page-modal")).toBe(false);
    expect(document.querySelector('[data-my-tab="requests"]')?.getAttribute("aria-selected")).toBe("true");
    const card = document.querySelector('#my-panel [data-my-req="lend-1"]');
    expect(card?.classList.contains("is-focus")).toBe(true);
    expect(card?.textContent).toContain("Handed over to you");
    expect(card?.querySelector(".progress-steps")).not.toBeNull();
    // Handed over: it can't be cancelled any more.
    expect(card?.querySelector('[data-my-action="req-cancel"]')).toBeNull();
  });

  it("compares my request with the handover by the server's clock, not my device's", async () => {
    // My phone's clock was an hour ahead when I asked; the server stamped the real time.
    seedRequest({ createdAt: Date.now() + 60 * 60 * 1000, requestedAt: Date.now() - 2000 });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() });
    await logIn(VARUN);
    tab("notifications");
    expect(panel()).toContain("“The Psychology of Money” was marked as handed over");
  });

  it("Pass Along: the book moves to its reader's My books, where they pass it on", async () => {
    // Varun handed Ikigai over to Priya: the handover recorded her request.
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() });
    putRequest("r2", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, ownerMemberId: VARUN.id,
      requesterMemberId: PRIYA.id, requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Request", createdAt: 5
    });
    putDoc(pathOf("book_contacts", "pass-1"), { ...fake.store.get(pathOf("book_contacts", "pass-1")), handoverRequestId: "r2" });

    // Priya's page claims it: she is its holder now.
    await logIn(PRIYA);
    await settle();
    expect(fake.store.get(pathOf("book_contacts", "pass-1"))).toEqual(expect.objectContaining({ ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email }));
    expect(fake.store.get(pathOf("book_contacts", "pass-1"))).not.toHaveProperty("handoverRequestId");
    expect(fake.store.get(pathOf("books", "pass-1"))?.owner).toBe(PRIYA.name);

    // It's in her My books (not Requests), with "pass it on".
    tab("books");
    expect(document.querySelector('#my-panel [data-my-book="pass-1"]')).not.toBeNull();
    tab("requests");
    expect(document.querySelector('#my-panel [data-my-req="pass-1"]')).toBeNull();
    tab("books");
    fake.writes = [];
    click(document.querySelector('[data-my-action="pass-on"][data-book-id="pass-1"]'));
    await settle();
    expect(writesTo("books")[0].data).toMatchObject({ status: "Available" });
    expect(writesTo("events")[0].data).toMatchObject({ type: "passed_along" });
  });

  it("Pass Along: Mark as handed over records the request and the book leaves the giver's My books", async () => {
    // Priya asked for Varun's Pass Along book.
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Requested", lastEvent: "requested", lastEventAt: Date.now() - 1000 });
    putRequest("r3", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, ownerMemberId: VARUN.id,
      requesterMemberId: PRIYA.id, requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Request", createdAt: Date.now() - 1000
    });
    await logIn(VARUN);
    tab("notifications");
    // The request notification opens the book in My books.
    click(document.querySelector('#my-panel [data-my-action="open-my-book"][data-book-id="pass-1"]'));
    await settle();
    expect(document.querySelector('[data-my-tab="books"]')?.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector('#my-panel [data-my-book="pass-1"]')?.classList.contains("is-focus")).toBe(true);

    click(document.querySelector('#my-panel [data-my-action="handed-over"][data-book-id="pass-1"]'));
    await settle();
    expect(fake.store.get(pathOf("book_contacts", "pass-1"))).toMatchObject({ ownerMemberId: VARUN.id, handoverRequestId: "r3" });
    tab("books");
    expect(document.querySelector('#my-panel [data-my-book="pass-1"]')).toBeNull();
  });
});

describe("Book progress view", () => {
  beforeEach(loadSite);

  it("shows the timeline with the book's history", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: 30 });
    putDoc(`${pathOf("books", "lend-1")}/events/e1`, { type: "listed", at: 10 });
    putDoc(`${pathOf("books", "lend-1")}/events/e2`, { type: "requested", at: 20 });
    putDoc(`${pathOf("books", "lend-1")}/events/e3`, { type: "handed_over", at: 30 });
    (window as any).openProgressModal("lend-1");
    await settle();

    expect(isHidden("progress-modal")).toBe(false);
    const steps = [...document.querySelectorAll("#progress-body .progress-steps li")];
    expect(steps.map((li) => li.className)).toEqual(["is-done", "is-done", "is-current", ""]);
    expect(steps[3].textContent).toContain("Returned");
    expect(text("progress-body")).toContain("Handed over");
    expect(text("progress-body")).toContain("Listed on the shelf");
  });
});

// The organizer joins the circle like any member, with the circle's own email,
// and uses that Member ID to log in (the admin page keeps its separate Google sign-in).
describe("Organizer's member account (Book & Chai)", () => {
  const ADMIN_EMAIL = "bookandchai.circle@gmail.com";
  beforeEach(loadSite);

  async function joinAsOrganizer() {
    (window as any).openModal("invite-modal");
    fill({
      "inv-name": "Book & Chai",
      "inv-email": ADMIN_EMAIL,
      "inv-phone": "090-0000-0000",
      "inv-city": "Yokohama",
      "inv-vouch": "Organizer",
      "inv-book": ""
    });
    await submit("submitInviteRequest", "#inv-form");
    return text("inv-issued-id");
  }

  it("joins through Join the Circle and gets a Member ID", async () => {
    const id = await joinAsOrganizer();

    expect(id).toBe("BC-BOOK-003");
    expect(fake.store.get(pathOf("member_directory", id))).toMatchObject({ memberId: id, name: "Book & Chai" });
    // Joining doesn't log anyone in.
    expect(text("member-nav-label")).toBe("Log in");
  });

  it("logs in with that ID and the organizer email, and opens My page", async () => {
    const id = await joinAsOrganizer();
    (window as any).closeModal("invite-modal");
    await logIn({ id, email: ADMIN_EMAIL });

    expect(fake.store.get(SESSION)).toMatchObject({ memberId: id, email: ADMIN_EMAIL });
    expect(text("my-name")).toBe("Book & Chai");
    expect(text("my-id")).toBe(id);
    expect(text("member-nav-label")).toBe("My page");
  });

  it("refuses the organizer ID with another member's email", async () => {
    const id = await joinAsOrganizer();
    (window as any).closeModal("invite-modal");
    await logIn({ id, email: PRIYA.email });

    expect(fake.store.get(SESSION)).toBeUndefined();
    expect(text("login-error-text")).toMatch(/does not match/);
  });

  it("lists a book while logged in and sees requests for it on My page", async () => {
    const id = await joinAsOrganizer();
    (window as any).closeModal("invite-modal");
    await logIn({ id, email: ADMIN_EMAIL });
    (window as any).closeModal("my-page-modal");

    (window as any).openModal("add-book-modal");
    // Member ID, email and name come pre-filled from the login.
    expect((document.getElementById("new-member-id") as HTMLInputElement).value).toBe(id);
    expect((document.getElementById("new-owner-email") as HTMLInputElement).value).toBe(ADMIN_EMAIL);
    fill({ "new-title": "Kafka on the Shore", "new-author": "Haruki Murakami", "new-tier": "lend", "new-city": "Yokohama" });
    await submit("submitNewBook", "#add-book-form");
    const bookId = writesTo("books")[0].path.split("/").pop()!;
    expect(fake.store.get(pathOf("book_contacts", bookId))).toMatchObject({ ownerMemberId: id, ownerEmail: ADMIN_EMAIL });

    putRequest("r-org", {
      bookId, bookTitle: "Kafka on the Shore", ownerMemberId: id, requesterMemberId: VARUN.id, requesterName: VARUN.name,
      requesterContact: VARUN.email, handoff: "Local Station Handoff (Free)", station: "Yokohama", type: "Request", createdAt: Date.now() + 1000
    });
    await settle();
    expect(text("member-nav-badge")).toBe("1");

    (window as any).openMyPage("books");
    expect(panel()).toContain("Kafka on the Shore");
    tab("notifications");
    expect(panel()).toContain("Varun requested “Kafka on the Shore”");
  });
});

// My page buttons and the timeline steps they record, over a whole loan.
describe("My page: Mark as handed over / Mark as returned", () => {
  beforeEach(loadSite);

  const stepClasses = () => [...document.querySelectorAll("#my-panel .progress-steps li")].map((li) => li.className);
  const eventsOf = (bookId: string) => writesTo("events").filter((w) => w.path.includes(`/books/${bookId}/events/`)).map((w) => w.data.type);
  const btn = (action: string) => document.querySelector(`[data-my-action="${action}"][data-book-id="lend-1"]`);

  it("takes a Lend book through requested, handed over and returned", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    expect(stepClasses()).toEqual(["is-done", "is-current", "", ""]);
    expect(btn("returned")).toBeNull();
    fake.writes = [];

    click(btn("handed-over"));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Borrowed", lastEvent: "borrowed" });
    expect(stepClasses()).toEqual(["is-done", "is-done", "is-current", ""]);
    expect(btn("handed-over")).toBeNull();
    expect(text("toast-container")).toContain("Status updated");

    click(btn("returned"));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Available", lastEvent: "available" });
    expect(eventsOf("lend-1")).toEqual(["handed_over", "returned"]);
    // Returned: listed again straight away, a new round starts at Listed.
    expect(stepClasses()).toEqual(["is-current", "", "", ""]);
    expect(panel()).toContain("Returned just now and listed again for the next reader.");
    expect(btn("returned")).toBeNull();

    // Each change is also in the organizer's status updates.
    expect(writesTo("confirmations").map((w) => w.data.actionType)).toEqual(["mark-borrowed", "mark-available"]);
    expect(writesTo("confirmations")[0].data).toMatchObject({ recipientEmail: VARUN.email });
    expect(Object.keys(writesTo("confirmations")[0].data)).not.toContain("ownerMemberId");
    expect(writesTo("confirmations")[1].data).toMatchObject({ recipientEmail: "", newStatus: "Available" });
  });

  it("shows the same steps on the public Progress view", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    click(btn("handed-over"));
    await settle();
    // The history the buttons wrote, as the shelf reads it back.
    (window as any).closeModal("my-page-modal");
    (window as any).openProgressModal("lend-1");
    await settle();

    const steps = [...document.querySelectorAll("#progress-body .progress-steps li")].map((li) => li.className);
    expect(steps).toEqual(["is-done", "is-done", "is-current", ""]);
    expect(text("progress-body")).toContain("Handed over");
  });

  it("Request fell through puts the book back to Listed", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    fake.writes = [];
    click(btn("fell-through"));
    await settle();

    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Available" });
    expect(eventsOf("lend-1")).toEqual(["available"]);
    expect(stepClasses()).toEqual(["is-current", "", "", ""]);
  });

  it("only the owner gets the buttons", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("books");
    expect(btn("handed-over")).toBeNull();
    tab("notifications");
    expect(btn("handed-over")).toBeNull();
    expect(btn("returned")).toBeNull();
  });

  it("reports a failed save and changes nothing", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    fake.writes = [];
    fake.failWrite = (_op, path) => (path.includes("/books/") ? Object.assign(new Error("x"), { code: "unavailable" }) : null);
    click(btn("handed-over"));
    await settle();

    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Requested" });
    expect(writesTo("events")).toHaveLength(0);
    expect(text("toast-container")).toContain("Couldn't update");
    expect(stepClasses()).toEqual(["is-done", "is-current", "", ""]);
  });

  it("asks to log in again when the 30-day login has run out", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    // The session on the server is now 31 days old, so the rules refuse the save.
    putDoc(SESSION, { ...fake.store.get(SESSION), verifiedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 });
    fake.failWrite = () => Object.assign(new Error("denied"), { code: "permission-denied" });
    click(btn("handed-over"));
    await settle();

    expect(text("toast-container")).toContain("Your login has expired");
    expect(isHidden("login-modal")).toBe(false);
    expect(text("member-nav-label")).toBe("Log in");
  });

  it("stays logged in when a save is refused for another reason", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    fake.failWrite = () => Object.assign(new Error("denied"), { code: "permission-denied" });
    click(btn("handed-over"));
    await settle();

    expect(text("toast-container")).toContain("This change wasn't allowed");
    expect(text("toast-container")).not.toContain("Your login has expired");
    expect(isHidden("login-modal")).toBe(true);
    expect(text("member-nav-label")).toBe("My page");
  });

  it("does the same for Yes, I sent it", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("notifications");
    const email = btn("email") as HTMLAnchorElement;
    email.addEventListener("click", (e) => e.preventDefault());
    click(email);
    await settle();
    putDoc(SESSION, { ...fake.store.get(SESSION), verifiedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 });
    fake.failWrite = () => Object.assign(new Error("denied"), { code: "permission-denied" });
    click(btn("email-sent"));
    await settle();

    expect(text("toast-container")).toContain("Your login has expired");
    expect(isHidden("login-modal")).toBe(false);
  });
});

// Requesting, joining a waitlist, confirming a status and adding a book need a login.
describe("Login required for member actions", () => {
  beforeEach(loadSite);
  const cardBtn = (action: string, id = "lend-1") => document.querySelector(`[data-book-action="${action}"][data-book-id="${id}"]`) as HTMLElement;

  it("shows the card actions as disabled while logged out, with no Progress link", () => {
    expect(cardBtn("request").classList.contains("is-locked")).toBe(true);
    expect(cardBtn("request").getAttribute("aria-disabled")).toBe("true");
    expect(cardBtn("request").dataset.tip).toBe("Log in to use this");
    // Report status is only for members who requested or waitlisted the book.
    expect(cardBtn("confirm")).toBeNull();
    expect(cardBtn("progress")).toBeNull();
  });

  it("tapping a disabled action shows a popup; its Log in continues to the request with details filled in", async () => {
    click(cardBtn("request"));
    expect(document.getElementById("lock-pop")?.textContent).toContain("Please Log in to request this book.");
    expect(isHidden("request-modal")).toBe(true);

    click(document.querySelector("#lock-pop button"));
    expect(document.getElementById("lock-pop")).toBeNull();
    expect(isHidden("login-modal")).toBe(false);
    expect(text("login-reason")).toBe("Please Log in to request this book.");

    await logIn(VARUN);
    expect(isHidden("my-page-modal")).toBe(true);
    expect(isHidden("request-modal")).toBe(false);
    expect((document.getElementById("req-member-id") as HTMLInputElement).value).toBe(VARUN.id);
    expect((document.getElementById("req-contact") as HTMLInputElement).value).toBe(VARUN.email);
    // Logged in: the card actions work normally.
    expect(cardBtn("request").classList.contains("is-locked")).toBe(false);
  });

  it("the bookshelf's + Add Book looks disabled while logged out; tapping it shows the popup, then the form", async () => {
    const btn = document.getElementById("shelf-add-btn")!;
    expect(btn.classList.contains("is-locked")).toBe(true);
    expect(btn.dataset.tip).toBe("Log in to add a book");

    (window as any).onShelfAddClick(btn);
    expect(document.getElementById("lock-pop")?.textContent).toContain("Please Log in to add a book.");
    expect(isHidden("add-book-modal")).toBe(true);
    click(document.querySelector("#lock-pop button"));
    await logIn(PRIYA);

    expect(isHidden("add-book-modal")).toBe(false);
    expect(btn.classList.contains("is-locked")).toBe(false);
    expect(btn.dataset.tip).toBeUndefined();
  });

  it("Report status shows only for a book the member requested or is waiting for", async () => {
    const link = () => document.querySelector('[data-book-action="confirm"][data-book-id="lend-1"]');
    expect(link()).toBeNull(); // logged out
    await logIn(VARUN);
    expect(link()).toBeNull(); // logged in, but not asked for it
    fill({
      "req-book-id": "lend-1", "req-member-id": VARUN.id, "req-member-name": VARUN.name, "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");
    expect(link()).not.toBeNull(); // requested: they can report its status
    click(link());
    expect(isHidden("confirm-status-modal")).toBe(false);
  });

  it("Add a book opens the login screen first, then the form, filled in", async () => {
    (window as any).openModal("add-book-modal");
    expect(isHidden("add-book-modal")).toBe(true);
    expect(text("login-reason")).toBe("Please Log in to add a book.");

    await logIn(PRIYA);
    expect(isHidden("add-book-modal")).toBe(false);
    expect((document.getElementById("new-member-id") as HTMLInputElement).value).toBe(PRIYA.id);
    expect((document.getElementById("new-owner-email") as HTMLInputElement).value).toBe(PRIYA.email);
  });

  it("closing the login screen drops the pending action", async () => {
    (window as any).openModal("add-book-modal");
    (window as any).closeModal("login-modal");
    (window as any).openModal("login-modal");
    expect(isHidden("login-reason")).toBe(true);
    await logIn(PRIYA);
    expect(isHidden("add-book-modal")).toBe(true);
    expect(isHidden("my-page-modal")).toBe(false);
  });

  it("after Join the Circle, offers the login screen with the new ID and email filled in", async () => {
    (window as any).openModal("invite-modal");
    fill({ "inv-name": "Kenji Tanaka", "inv-email": "kenji@example.com", "inv-phone": "090", "inv-city": "Osaka", "inv-vouch": "Priya", "inv-book": "" });
    await submit("submitInviteRequest", "#inv-form");
    // The "Log in with this ID →" button (inline onclick) calls this.
    expect(document.getElementById("inv-login-btn")?.getAttribute("onclick")).toBe("loginWithIssuedId()");
    (window as any).loginWithIssuedId();

    expect(isHidden("invite-modal")).toBe(true);
    expect(isHidden("login-modal")).toBe(false);
    expect((document.getElementById("login-member-id") as HTMLInputElement).value).toBe("BC-KENJ-003");
    expect((document.getElementById("login-email") as HTMLInputElement).value).toBe("kenji@example.com");
  });

  it("shows the running login reminder to every logged-out visitor, with no close button", async () => {
    expect(isHidden("login-ticker")).toBe(false);
    expect(document.querySelector("#login-ticker .login-ticker-close")).toBeNull();
    expect((window as any).closeLoginTicker).toBeUndefined();
    await logIn(PRIYA);
    expect(isHidden("login-ticker")).toBe(true);
    await (window as any).logoutMember();
    expect(isHidden("login-ticker")).toBe(false);
  });

  it("never shows the login reminder to a member who comes back logged in, even while the page loads", async () => {
    putDoc(SESSION, { memberId: VARUN.id, email: VARUN.email, verifiedAt: Date.now() - 86400000 });
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    // Before the saved login has been checked: still hidden.
    expect(isHidden("login-ticker")).toBe(true);
    await settle();
    expect(text("member-nav-label")).toBe("My page");
    expect(isHidden("login-ticker")).toBe(true);
  });
});

describe("My own books", () => {
  beforeEach(loadSite);
  const card = (id: string) => document.querySelector(`[data-book-card="${id}"]`) as HTMLElement;

  it("marks my books on the shelf and offers My page instead of Request", async () => {
    // Logged out: no badge.
    expect(card("lend-1").classList.contains("is-mine")).toBe(false);
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");

    expect(card("lend-1").classList.contains("is-mine")).toBe(true);
    expect(card("lend-1").querySelector(".my-book-badge")?.textContent).toBe("My book");
    expect(card("lend-1").querySelector('[data-book-action="request"]')).toBeNull();
    // Someone else's book: no badge, Request as usual.
    expect(card("pass-1").classList.contains("is-mine")).toBe(false);
    expect(card("pass-1").querySelector('[data-book-action="request"]')).not.toBeNull();

    click(card("lend-1").querySelector('[data-book-action="mine"]'));
    expect(isHidden("my-page-modal")).toBe(false);
    expect(document.querySelector('[data-my-tab="books"]')?.classList.contains("is-active")).toBe(true);

    await (window as any).logoutMember();
    expect(card("lend-1").classList.contains("is-mine")).toBe(false);
  });

  it("deletes my Available book after confirming, with its contacts, history and a log entry", async () => {
    putDoc(pathOf("books", "lend-1") + "/events/e1", { type: "listed", at: 1 });
    await logIn(PRIYA);
    tab("books");
    click(document.querySelector('[data-my-action="delete"][data-book-id="lend-1"]'));
    expect(panel()).toContain("Delete “The Psychology of Money” from the shelf? This can't be undone.");
    // Cancel keeps it.
    click(document.querySelector('[data-my-action="delete-cancel"]'));
    expect(panel()).not.toContain("can't be undone");
    expect(fake.deletes).toEqual([]);

    click(document.querySelector('[data-my-action="delete"][data-book-id="lend-1"]'));
    click(document.querySelector('[data-my-action="delete-yes"]'));
    await settle();

    expect(fake.store.has(pathOf("books", "lend-1"))).toBe(false);
    expect(fake.store.has(pathOf("book_contacts", "lend-1"))).toBe(false);
    expect(fake.store.has(pathOf("books", "lend-1") + "/events/e1")).toBe(false);
    expect(fake.store.get(pathOf("deletions", "lend-1_owner"))).toMatchObject({
      bookId: "lend-1", title: "The Psychology of Money", ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email,
      deletedVia: "My page", deletedBy: PRIYA.id, lastStatus: "Available"
    });
    // Stamped by the server, so a wrong phone clock can't block it.
    expect(writesTo("deletions")[0].data).toMatchObject({ deletedAtServer: { __serverTimestamp: true } });
    expect(text("toast-container")).toContain("is no longer on the shelf");
    expect(card("lend-1")).toBeNull();
    expect(panel()).toContain("You haven't listed any books yet.");
    // Varun's book is untouched.
    expect(fake.store.has(pathOf("books", "pass-1"))).toBe(true);
  });

  it("shows a test book without its [TEST] prefix, and deletes it with the stored title", async () => {
    putDoc(pathOf("books", "test-001"), {
      id: "test-001", title: "[TEST] Atomic Habits", author: "James Clear", tier: "lend", city: "Tokyo",
      owner: PRIYA.name, status: "Available", note: "", createdAt: 3, isTest: true
    });
    putDoc(pathOf("book_contacts", "test-001"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 3 });
    await settle();
    const shelfCard = document.querySelector('[data-book-action][data-book-id="test-001"]')?.closest("article, .book-card, li, div[data-id]") as HTMLElement | null;
    expect(document.body.textContent).toContain("Atomic Habits");
    expect(document.body.textContent).not.toContain("[TEST]");
    expect(shelfCard).not.toBeNull();

    await logIn(PRIYA);
    tab("books");
    expect(panel()).toContain("Atomic Habits");
    expect(panel()).not.toContain("[TEST]");
    click(document.querySelector('[data-my-action="delete"][data-book-id="test-001"]'));
    click(document.querySelector('[data-my-action="delete-yes"]'));
    await settle();
    expect(fake.store.get(pathOf("deletions", "test-001_owner"))).toMatchObject({ bookId: "test-001", title: "[TEST] Atomic Habits" });
  });

  it("offers Delete only while the book is Available", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    expect(document.querySelector('[data-my-action="delete"]')).toBeNull();
    // No hint either: Delete simply appears once the book is Available again.
    expect(panel()).not.toContain("You can delete this book");
  });

  it("keeps the book when the delete is refused", async () => {
    await logIn(PRIYA);
    tab("books");
    fake.failWrite = (op, path) => (op === "delete" && path.includes("/books/") ? Object.assign(new Error("denied"), { code: "permission-denied" }) : null);
    click(document.querySelector('[data-my-action="delete"][data-book-id="lend-1"]'));
    click(document.querySelector('[data-my-action="delete-yes"]'));
    await settle();

    expect(fake.store.has(pathOf("books", "lend-1"))).toBe(true);
    expect(fake.store.has(pathOf("deletions", "lend-1_owner"))).toBe(false);
    expect(text("toast-container")).toContain("Couldn't delete");
  });
});

describe("Waitlist count and actionable notifications", () => {
  beforeEach(loadSite);
  const btn = (action: string) => document.querySelector(`[data-my-action="${action}"]`) as HTMLElement | null;
  const eventsOf = (id: string) => [...fake.store.entries()].filter(([p]) => p.startsWith(pathOf("books", id) + "/events/")).map(([, d]) => d.type);

  it("shows how many members are waiting for each of my books", async () => {
    putRequest("w1", { bookId: "lend-1", bookTitle: "The Psychology of Money", ownerMemberId: PRIYA.id, requesterMemberId: "BC-AIKO-003", requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Waitlist", createdAt: Date.now() - 5000 });
    putRequest("w2", { bookId: "lend-1", bookTitle: "The Psychology of Money", ownerMemberId: PRIYA.id, requesterMemberId: "BC-KENJ-004", requesterName: "Kenji", requesterContact: "kenji@example.com", type: "Waitlist", createdAt: Date.now() - 4000 });
    // Varun waited, then requested it: no longer waiting.
    putRequest("w3", { bookId: "lend-1", bookTitle: "The Psychology of Money", ownerMemberId: PRIYA.id, requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, type: "Waitlist", createdAt: Date.now() - 9000 });
    seedRequest();
    await logIn(PRIYA);
    tab("books");
    const chip = document.querySelector('[data-my-book="lend-1"] .my-waitlist') as HTMLElement;
    expect(chip.textContent).toBe("Waitlist: 2");
    expect(chip.getAttribute("title")).toBe("Aiko, Kenji");
  });

  it("shows Waitlist: 0 when nobody is waiting", async () => {
    await logIn(PRIYA);
    tab("books");
    expect(document.querySelector('[data-my-book="lend-1"] .my-waitlist')?.textContent).toBe("Waitlist: 0");
  });

  it("request: Email the requester, confirm it was sent, then asks whether it was handed over", async () => {
    seedRequest();
    await logIn(PRIYA);
    tab("notifications");
    const email = btn("email") as HTMLAnchorElement;
    expect(email.textContent).toContain("Email Varun");
    expect(email.getAttribute("href")).toMatch(/^mailto:varun%40example\.com\?subject=/);
    expect(decodeURIComponent(email.getAttribute("href")!)).toContain("Thanks for requesting “The Psychology of Money”");
    // The requester's email isn't on any public record.
    expect(JSON.stringify(fake.store.get(pathOf("books", "lend-1")))).not.toContain(VARUN.email);

    email.addEventListener("click", (e) => e.preventDefault()); // no real navigation in tests
    click(email);
    await settle();
    expect(panel()).toContain("Did you send the email to Varun?");
    click(btn("email-not-yet"));
    await settle();
    expect(btn("email")).not.toBeNull();

    click(btn("email"));
    await settle();
    click(btn("email-sent"));
    await settle();
    expect(eventsOf("lend-1")).toContain("contacted");
    expect(panel()).toContain("You emailed Varun");
    expect(panel()).toContain("Did you hand over “The Psychology of Money” to Varun?");
    // Progress on My books shows it.
    tab("books");
    expect(panel()).toContain("Emailed");

    // Answer the follow-up: Handed over updates the book and its history.
    tab("notifications");
    click(btn("handed-over"));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Borrowed");
    expect(eventsOf("lend-1")).toContain("handed_over");
    expect(panel()).not.toContain("Did you hand over");
  });

  it("status check: the owner confirms it is still available", async () => {
    // A member asked to check the status: a check-in step in the book's history.
    putDoc(pathOf("checkin_notes", "c1"), { bookId: "lend-1", note: "", at: Date.now() - 1000 });
    await logIn(PRIYA);
    tab("notifications");
    expect(panel()).toContain("It shows as Available now. Is that right?");
    click(btn("confirm-still"));
    await settle();
    expect(eventsOf("lend-1")).toContain("confirmed");
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Available");
    expect(panel()).toContain("Confirmed: Available");
    expect(btn("confirm-still")).toBeNull();
  });

  it("status check on a requested book: Request fell through makes it available", async () => {
    seedRequest();
    putDoc(pathOf("checkin_notes", "c1"), { bookId: "lend-1", note: "", at: Date.now() });
    await logIn(PRIYA);
    tab("notifications");
    const item = [...document.querySelectorAll(".my-notifs li")].find((li) => li.textContent?.includes("check the status")) as HTMLElement;
    click(item.querySelector('[data-my-action="fell-through"]'));
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Available");
    expect(eventsOf("lend-1")).toContain("available");
  });
});

describe("Waitlist: the book is available again", () => {
  beforeEach(loadSite);
  const AIKO = { id: "BC-AIKO-003", name: "Aiko", email: "aiko@example.com" };
  const notifItems = () => [...document.querySelectorAll(".my-notifs li")].map((li) => li.textContent?.replace(/\s+/g, " ").trim() || "");

  /** Priya's Lend book is out with Varun; Aiko and Kenji are waiting. */
  function seedBorrowedWithWaitlist() {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 50000 });
    const base = { bookId: "lend-1", bookTitle: "The Psychology of Money", tier: "lend", owner: PRIYA.name, ownerMemberId: PRIYA.id, handoff: "Local Station Handoff (Free)", station: "Shibuya" };
    putRequest("r1", { ...base, requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email, type: "Request", createdAt: Date.now() - 90000 });
    putRequest("w1", { ...base, requesterMemberId: AIKO.id, requesterName: AIKO.name, requesterContact: AIKO.email, type: "Waitlist", createdAt: Date.now() - 40000 });
    putRequest("w2", { ...base, requesterMemberId: "BC-KENJ-004", requesterName: "Kenji", requesterContact: "kenji@example.com", type: "Waitlist", createdAt: Date.now() - 30000 });
    // Varun also once joined the waitlist; he's the borrower now, so no email for him.
    putRequest("w0", { ...base, requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email, type: "Waitlist", createdAt: Date.now() - 95000 });
  }

  it("has the mail helper email everyone on the waitlist when the owner marks it returned", async () => {
    seedBorrowedWithWaitlist();
    await logIn(PRIYA);
    tab("books");
    fake.emails = [];
    click(document.querySelector('[data-my-action="returned"]'));
    await settle();

    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Available");
    // The page never sees the waitlisters' addresses: the helper sends.
    expect(fake.helperCalls.map((c) => c.body)).toEqual([{ action: "available", idToken: "token-for-anon-test", bookId: "lend-1" }]);
    expect(fake.helperEmails.map((e) => e.to).sort()).toEqual([AIKO.email, "kenji@example.com"]);
    // From the page itself only the status note to the circle inbox goes out.
    expect(fake.emails.map((e) => e.params.to_email)).toEqual(["circle@example.com"]);
    expect(text("toast-container")).toContain("We emailed 2 member(s) on the waitlist.");
  });

  it("shows the owner waitlisters' names, never their emails or Member IDs", async () => {
    seedBorrowedWithWaitlist();
    await logIn(PRIYA);
    tab("books");
    const html = document.getElementById("my-panel")!.innerHTML;
    expect(html).toContain("Aiko");
    for (const secret of [AIKO.email, AIKO.id, "kenji@example.com", "BC-KENJ-004", VARUN.id]) expect(html).not.toContain(secret);
    // Varun's handed-over request is no longer live, so his email isn't shown either.
    expect(html).not.toContain(VARUN.email);
  });

  it("shows people on the waitlist Request now on My page, then their request", async () => {
    seedBorrowedWithWaitlist();
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "available", lastEventAt: Date.now() - 1000 });
    // Aiko's own view: her waitlist entry carries her ID as requester.
    putDoc(pathOf("member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: await (await import("../src/emailKey")).emailKey(AIKO.email), createdAt: 1 });
    await logIn(AIKO);
    tab("notifications");
    expect(notifItems()[0]).toContain("“The Psychology of Money” is available again. You were on the waitlist");
    click(document.querySelector('[data-my-action="request-now"]'));
    await settle();
    expect(isHidden("my-page-modal")).toBe(true);
    expect(isHidden("request-modal")).toBe(false);
    expect(text("req-modal-title")).toBe("The Psychology of Money");
  });

  it("tells people on the waitlist when someone else requested it first, and never 'handed over'", async () => {
    seedBorrowedWithWaitlist();
    putDoc(pathOf("member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: await (await import("../src/emailKey")).emailKey(AIKO.email), createdAt: 1 });
    await logIn(AIKO);
    tab("notifications");
    // Borrowed by Varun since before Aiko joined: just her own waitlist entry.
    expect(notifItems().join(" | ")).not.toContain("handed over");
    // Handed over to Varun after she joined: still not news for Aiko.
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), lastEvent: "borrowed", lastEventAt: Date.now() });
    tab("notifications");
    expect(notifItems().join(" | ")).not.toContain("handed over");
    // Back, then requested by someone else first.
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested", lastEvent: "requested", lastEventAt: Date.now() + 10 });
    tab("notifications");
    expect(notifItems()[0]).toContain("Another member requested “The Psychology of Money” first. You're still on the waitlist.");
  });

  it("joining the waitlist leaves the book alone, so the reader keeps Pass on", async () => {
    // Priya received Varun's Pass Along book.
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 5000 });
    putRequest("r2", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: VARUN.name, ownerMemberId: VARUN.id,
      requesterMemberId: PRIYA.id, requesterName: PRIYA.name, requesterContact: PRIYA.email, type: "Request", createdAt: Date.now() - 10000
    });
    // Then Aiko joins its waitlist.
    putDoc(pathOf("member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: await (await import("../src/emailKey")).emailKey(AIKO.email), createdAt: 1 });
    fill({ "req-book-id": "pass-1", "req-member-id": AIKO.id, "req-member-name": AIKO.name, "req-contact": AIKO.email, "req-handoff": "Local Station Handoff (Free)", "req-station": "Shibuya" });
    await submit("submitBookRequest", "#req-form");
    expect(writesTo("books")).toHaveLength(0);
    expect(fake.store.get(pathOf("books", "pass-1"))?.lastEvent).toBe("borrowed");

    await logIn(PRIYA);
    tab("notifications");
    expect(notifItems().join(" | ")).toContain("“Ikigai” was marked as handed over");
    expect(document.querySelector('[data-my-action="pass-on"][data-book-id="pass-1"]')).not.toBeNull();
  });
});

describe("Requests for a Pass Along book I passed on", () => {
  beforeEach(loadSite);

  it("no longer shows its requests once the book isn't mine", async () => {
    // Priya held Ikigai when Aiko asked for it; Varun holds it now, and it's Requested again.
    putDoc(pathOf("books", "pass-1"), { ...fake.store.get(pathOf("books", "pass-1")), status: "Requested", lastEvent: "requested", lastEventAt: Date.now() - 1000 });
    putRequest("old", {
      bookId: "pass-1", bookTitle: "Ikigai", tier: "pass-along", owner: PRIYA.name, ownerMemberId: PRIYA.id,
      requesterMemberId: "BC-AIKO-003", requesterName: "Aiko", requesterContact: "aiko@example.com", type: "Request", createdAt: Date.now() - 90000
    });
    await logIn(PRIYA);
    tab("notifications");
    // Requests for a book are shown to its current holder only.
    expect(panel()).not.toContain("Aiko requested “Ikigai”");
    expect(document.querySelector('[data-my-action="email"][data-book-id="pass-1"]')).toBeNull();
  });
});

describe("Header", () => {
  beforeEach(loadSite);

  const headerOrder = () =>
    [...document.getElementById("contact-nav-btn")!.parentElement!.children].map((el) => el.id || el.className.split(" ")[0]);

  it("has Log in / My page, Log out (members), Contact us, then EN / 日本語", () => {
    expect(headerOrder()).toEqual(["member-nav-btn", "logout-nav-btn", "contact-nav-btn", "lang-toggle"]);
    // CSS hides .member-only for visitors, so they see Log in, Contact us and the language switch.
    expect(document.getElementById("logout-nav-btn")?.classList.contains("member-only")).toBe(true);
    expect(document.getElementById("contact-nav-btn")?.classList.contains("member-only")).toBe(false);
    expect(document.getElementById("contact-nav-btn")?.classList.contains("guest-only")).toBe(false);
    expect(text("contact-nav-btn")).toBe("Contact us");
  });

  it("Contact us opens the contact form, logged in or not", async () => {
    click(document.getElementById("contact-nav-btn"));
    expect(isHidden("contact-modal")).toBe(false);
    (window as any).closeModal("contact-modal");
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");
    click(document.getElementById("contact-nav-btn"));
    expect(isHidden("contact-modal")).toBe(false);
  });

  it("Log out in the header logs the member out", async () => {
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");
    click(document.getElementById("logout-nav-btn"));
    await settle();
    expect(document.body.classList.contains("is-member")).toBe(false);
    expect(text("member-nav-label")).toBe("Log in");
  });

  it("names the buttons in Japanese too", () => {
    (window as any).setLanguage("ja");
    try {
      expect(text("contact-nav-btn")).toBe("お問い合わせ");
      expect(text("logout-nav-btn")).toBe("ログアウト");
      expect(document.getElementById("contact-nav-btn")?.getAttribute("aria-label")).toBe("お問い合わせ");
      expect(document.getElementById("logout-nav-btn")?.getAttribute("aria-label")).toBe("ログアウト");
    } finally {
      (window as any).setLanguage("en");
    }
  });
});

describe("Join pop-up (lower right)", () => {
  beforeEach(async () => {
    sessionStorage.clear();
    await loadSite();
  });
  const scrollTo = async (y: number) => {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
    window.dispatchEvent(new Event("scroll"));
    await settle();
    await new Promise((r) => setTimeout(r, 50));
  };

  it("shows for a visitor once they scroll down, not at the top", async () => {
    await scrollTo(0);
    expect(isHidden("join-popup")).toBe(true);
    await scrollTo(3000);
    expect(isHidden("join-popup")).toBe(false);
    expect(text("join-popup")).toContain("Your next English book is closer than you think.");
  });

  it("speaks Japanese on the Japanese page", async () => {
    (window as any).setLanguage("ja");
    try {
      await scrollTo(3000);
      expect(text("join-popup")).toContain("次の英語の本は、意外と近くにあります。");
      expect(document.getElementById("join-popup-close")?.getAttribute("aria-label")).toBe("閉じる");
    } finally {
      (window as any).setLanguage("en");
    }
  });

  it("stays closed for this visit once closed", async () => {
    await scrollTo(3000);
    click(document.getElementById("join-popup-close"));
    expect(isHidden("join-popup")).toBe(true);
    await scrollTo(3500);
    expect(isHidden("join-popup")).toBe(true);
  });

  it("Join the Circle opens the join form", async () => {
    await scrollTo(3000);
    click(document.querySelector('#join-popup [data-i18n="hero_cta_join"]'));
    expect(isHidden("invite-modal")).toBe(false);
    expect(isHidden("join-popup")).toBe(true);
  });

  it("never shows for a logged-in member", async () => {
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");
    await scrollTo(3000);
    expect(isHidden("join-popup")).toBe(true);
  });
});

describe("Login bar", () => {
  beforeEach(loadSite);
  it("reads Already a member? as plain text, with the Log in button beside it", () => {
    expect(document.querySelector("#login-ticker a")).toBeNull();
    expect(document.querySelector("#login-ticker .login-ticker-text")?.textContent?.trim()).toBe(
      "Already a member? Log in to add, request and waitlist books, and track them on My page."
    );
    expect(document.querySelector("#login-ticker .login-ticker-btn")?.textContent).toBe("Log in");
  });
});

describe("Favourites", () => {
  beforeEach(loadSite);
  const star = (id: string) => document.querySelector(`[data-book-action="fav"][data-book-id="${id}"]`);

  it("shows a star only to logged-in members, and not on their own books", async () => {
    expect(star("pass-1")).toBeNull();
    await logIn(PRIYA);
    expect(star("pass-1")).not.toBeNull();
    expect(star("lend-1")).toBeNull(); // Priya's own book
  });

  it("stars a book, lists it under Favourites on My page, and removes it", async () => {
    await logIn(PRIYA);
    (window as any).closeModal("my-page-modal");
    fake.writes = [];
    click(star("pass-1"));
    await settle();
    expect(writesTo("favorites")[0]).toMatchObject({ path: expect.stringContaining(`/favorites/${PRIYA.id}_pass-1`), data: { memberId: PRIYA.id, bookId: "pass-1" } });
    expect(star("pass-1")?.getAttribute("aria-pressed")).toBe("true");

    (window as any).openMyPage("favorites");
    expect(panel()).toContain("Ikigai");
    // Favourites cards only offer "Remove from favourites" (request from the shelf).
    expect(document.querySelector('#my-panel [data-my-fav="pass-1"] [data-my-action="request-now"]')).toBeNull();
    expect(document.querySelectorAll('#my-panel [data-my-fav="pass-1"] button').length).toBe(1);

    click(document.querySelector('#my-panel [data-my-action="unfav"][data-book-id="pass-1"]'));
    await settle();
    expect(fake.deletes).toContain(pathOf("favorites", `${PRIYA.id}_pass-1`));
    expect(panel()).toContain("No favourites yet");
  });

  it("shows how many books are on the My books and Favourites tabs", async () => {
    await logIn(PRIYA);
    expect(text("my-books-count")).toBe("1");
    expect(isHidden("my-books-count")).toBe(false);
    expect(isHidden("my-fav-count")).toBe(true); // none yet
    (window as any).closeModal("my-page-modal");
    click(star("pass-1"));
    await settle();
    (window as any).openMyPage("books");
    expect(text("my-fav-count")).toBe("1");
    expect(isHidden("my-fav-count")).toBe(false);
  });

  it("forgets the stars on log out", async () => {
    await logIn(PRIYA);
    click(star("pass-1"));
    await settle();
    await (window as any).logoutMember();
    expect(star("pass-1")).toBeNull();
  });
});

describe("My requests", () => {
  beforeEach(loadSite);
  const card = (id: string) => document.querySelector(`#my-panel [data-my-req="${id}"]`);
  const act = (a: string, id = "lend-1") => click(document.querySelector(`#my-panel [data-my-action="${a}"][data-book-id="${id}"]`));

  it("lists the book I requested with its progress, waiting for the owner", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("requests");
    expect(text("my-req-count")).toBe("1");
    expect(card("lend-1")?.textContent).toContain("You requested it from Priya");
    expect(card("lend-1")?.textContent).toContain("Waiting for Priya to arrange the handoff.");
    expect(card("lend-1")?.querySelectorAll(".progress-steps li.is-current")[0]?.textContent).toContain("Requested");
  });

  it("cancels a live request after confirming: book back to Available, owner emailed", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("requests");
    act("req-cancel");
    expect(panel()).toContain("Cancel your request for “The Psychology of Money”?");
    fake.writes = [];
    fake.emails = [];
    act("req-cancel-yes");
    await settle();

    expect(writesTo("books")[0].data).toMatchObject({ status: "Available", lastEvent: "available" });
    expect(writesTo("requests")[0]).toMatchObject({ op: "update", path: pathOf("requests", "r1") });
    expect(writesTo("requests")[0].data).toHaveProperty("cancelledAt");
    expect(writesTo("request_cancels")[0]).toMatchObject({ path: pathOf("request_cancels", "lend-1"), data: { bookId: "lend-1", reqId: "r1", requesterName: "Varun" } });
    expect(writesTo("events")[0].data).toMatchObject({ type: "cancelled" });
    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Available" });
    // Gone from My requests and from my notifications.
    expect(card("lend-1")).toBeNull();
    tab("notifications");
    expect(panel()).not.toContain("You requested “The Psychology of Money”");
    // The owner's view is marked too, so it drops off their list.
    expect(writesTo("owner_requests")[0]).toMatchObject({ op: "update", path: pathOf("owner_requests", "r1") });
    // The mail helper tells the owner (and the waitlist); the page never sees their addresses.
    expect(fake.emails).toHaveLength(0);
    expect(fake.helperCalls.map((c) => c.body)).toEqual([{ action: "cancelled", idToken: "token-for-anon-test", bookId: "lend-1" }]);
    expect(fake.helperEmails).toEqual([{ to: PRIYA.email, kind: "cancelled", bookId: "lend-1" }]);
  });

  it("still cancels an older request that has no owner's view yet", async () => {
    seedRequest();
    fake.store.delete(pathOf("owner_requests", "r1"));
    await logIn(VARUN);
    tab("requests");
    act("req-cancel");
    act("req-cancel-yes");
    await settle();
    expect(fake.store.get(pathOf("requests", "r1"))).toHaveProperty("cancelledAt");
    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Available" });
  });

  it("Keep it closes the question and changes nothing", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("requests");
    act("req-cancel");
    fake.writes = [];
    act("req-cancel-no");
    await settle();
    expect(fake.writes.length).toBe(0);
    expect(card("lend-1")?.querySelector('[data-my-action="req-cancel"]')).not.toBeNull();
  });

  it("keeps the request when the cancel is refused", async () => {
    seedRequest();
    await logIn(VARUN);
    tab("requests");
    act("req-cancel");
    fake.failWrite = (_op, path) => (path.includes("/books/") ? Object.assign(new Error("nope"), { code: "unavailable" }) : null);
    act("req-cancel-yes");
    await settle();
    expect(fake.store.get(pathOf("books", "lend-1"))).toMatchObject({ status: "Requested" });
    expect(card("lend-1")).not.toBeNull();
    expect(document.getElementById("toast-container")?.textContent).toContain("Couldn't cancel");
  });

  it("leaves a waitlist without touching the book, and the owner's waitlist drops me", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 50000 });
    putDoc(pathOf("requests", "w1"), { bookId: "lend-1", bookTitle: "The Psychology of Money", tier: "lend", owner: PRIYA.name, ownerMemberId: PRIYA.id, requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email, type: "Waitlist", createdAt: Date.now() - 1000 });
    await logIn(VARUN);
    tab("requests");
    expect(card("lend-1")?.textContent).toContain("You're on the waitlist");
    act("req-cancel");
    expect(panel()).toContain("Leave the waitlist for “The Psychology of Money”?");
    fake.writes = [];
    act("req-cancel-yes");
    await settle();
    expect(writesTo("books").length).toBe(0);
    expect(writesTo("request_cancels").length).toBe(0);
    expect(writesTo("requests")[0]).toMatchObject({ op: "update", path: pathOf("requests", "w1") });
    expect(card("lend-1")).toBeNull();

    (window as any).logoutMember();
    await settle();
    await logIn(PRIYA);
    tab("books");
    expect(document.querySelector('[data-my-book="lend-1"] [data-waitlist-count]')?.getAttribute("data-waitlist-count")).toBe("0");
  });

  it("offers Request now on a waitlisted book that is available again", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "available", lastEventAt: Date.now() });
    putDoc(pathOf("requests", "w1"), { bookId: "lend-1", bookTitle: "The Psychology of Money", type: "Waitlist", requesterMemberId: VARUN.id, requesterName: VARUN.name, requesterContact: VARUN.email, createdAt: Date.now() - 5000 });
    await logIn(VARUN);
    tab("requests");
    expect(card("lend-1")?.textContent).toContain("It's available again");
    expect(card("lend-1")?.querySelector('[data-my-action="request-now"]')).not.toBeNull();
  });

  it("a request that fell through has ended: Remove only marks my own entry", async () => {
    seedRequest({ createdAt: Date.now() - 60000 });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "available", lastEventAt: Date.now() });
    await logIn(VARUN);
    tab("requests");
    expect(card("lend-1")?.textContent).toContain("Your request has ended. The book is available again");
    expect(card("lend-1")?.querySelector('[data-my-action="request-now"]')?.textContent).toBe("Request again");
    // The button replaces the book's progress bar.
    expect(card("lend-1")?.querySelector(".progress-steps")).toBeNull();
    act("req-cancel");
    fake.writes = [];
    act("req-cancel-yes");
    await settle();
    expect(writesTo("books").length).toBe(0);
    expect(writesTo("requests")[0].path).toBe(pathOf("requests", "r1"));
    expect(card("lend-1")).toBeNull();
  });

  it("another member's later request means mine has ended (no cancel of theirs)", async () => {
    seedRequest({ createdAt: Date.now() - 3600000 });
    await logIn(VARUN);
    tab("requests");
    // The book is Requested by someone else: join the waitlist instead.
    expect(card("lend-1")?.textContent).toContain("Your request has ended. The book isn't available right now");
    expect(card("lend-1")?.querySelector('[data-my-action="request-now"]')?.textContent).toBe("Join waitlist");
    expect(card("lend-1")?.textContent).toContain("Remove from this list");
  });

  it("tells the owner when a request is cancelled", async () => {
    seedRequest({ cancelledAt: Date.now() });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Available", lastEvent: "available", lastEventAt: Date.now() });
    await logIn(PRIYA);
    tab("notifications");
    expect(panel()).toContain("Varun cancelled their request for “The Psychology of Money”. It's Available again.");
    expect(document.querySelector('#my-panel [data-my-action="email"]')).toBeNull();
  });

  it("speaks Japanese", async () => {
    seedRequest();
    (window as any).setLanguage("ja");
    await logIn(VARUN);
    tab("requests");
    expect(document.querySelector('[data-my-tab="requests"]')?.textContent).toContain("リクエスト");
    expect(card("lend-1")?.textContent).toContain("リクエストを取り消す");
    (window as any).setLanguage("en");
  });
});

describe("Notifications list", () => {
  beforeEach(loadSite);

  it("lists every notification, newest first, in its own scroll area", async () => {
    // Twelve waitlist joins for Priya's book: more than fit on screen.
    for (let i = 1; i <= 12; i++) {
      putRequest(`w${i}`, {
        bookId: "lend-1", bookTitle: "The Psychology of Money", requesterMemberId: `BC-TEST-${String(i).padStart(3, "0")}`,
        requesterName: `Reader ${i}`, requesterContact: `r${i}@example.com`, type: "Waitlist", createdAt: Date.now() - (20 - i) * 60000
      });
    }
    await logIn(PRIYA);
    tab("notifications");

    const list = document.querySelector("#my-panel .my-notifs-scroll");
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll("li")).toHaveLength(12);
    expect(panel()).toContain("(12 in all, newest first)");
    expect(list?.querySelector("li")?.textContent).toContain("Reader 12"); // newest first
  });
});

describe("Pass Along: a new holder's notifications", () => {
  beforeEach(loadSite);

  it("shows only what happened since they became the holder", async () => {
    // Priya holds Ikigai since t=1000; an older waitlist entry (t=500) was for Varun.
    putDoc(pathOf("book_contacts", "pass-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1000 });
    putRequest("old", {
      bookId: "pass-1", bookTitle: "Ikigai", requesterMemberId: "BC-AIKO-003", requesterName: "Aiko",
      requesterContact: "aiko@example.com", type: "Waitlist", createdAt: 500
    });
    putRequest("new", {
      bookId: "pass-1", bookTitle: "Ikigai", requesterMemberId: "BC-KENJ-004", requesterName: "Kenji",
      requesterContact: "kenji@example.com", type: "Waitlist", createdAt: 2000
    });
    await logIn(PRIYA);
    tab("notifications");
    expect(panel()).toContain("Kenji");
    expect(panel()).not.toContain("Aiko");
  });
});
