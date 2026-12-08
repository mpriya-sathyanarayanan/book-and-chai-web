import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, loadSite, PRIYA, savedWrites, setOffline, settle, submit, text, VARUN, writesTo } from "./site";
import { emailjsModule, pathOf, putDoc } from "./fakes";

const FORM = "#req-form";
const asVarun = (bookId: string) => ({
  "req-book-id": bookId,
  "req-member-id": VARUN.id,
  "req-member-name": VARUN.name,
  "req-contact": VARUN.email,
  "req-handoff": "Local Station Handoff (Free)",
  "req-station": "Shibuya"
});

describe("Request / Waitlist form (submitBookRequest)", () => {
  beforeEach(loadSite);

  it("marks an Available book Requested and saves the request in one go", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(collectionsWritten()).toEqual(["books", "events", "owner_requests", "request_contacts", "requests"]);
    expect(writesTo("events")[0].data).toMatchObject({ type: "requested" });
    expect(writesTo("books")[0]).toMatchObject({ op: "update", data: { status: "Requested", lastEvent: "requested" } });
    const full = writesTo("requests")[0];
    expect(full.data).toMatchObject({
      bookId: "lend-1",
      requesterMemberId: VARUN.id,
      requesterContact: VARUN.email,
      type: "Request",
      // The server's clock, for comparing with the book's changes.
      requestedAt: { __serverTimestamp: true }
    });
    const id = full.path.split("/").pop();
    // Same ID for the owner's view and the email record (the rules check it).
    expect(writesTo("owner_requests")[0].path.endsWith(`/${id}`)).toBe(true);
    expect(writesTo("request_contacts")[0]).toMatchObject({ path: expect.stringContaining(`/${id}`), data: { bookId: "lend-1", requesterContact: VARUN.email } });
  });

  it("never looks up or saves the owner's email or Member ID", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    const saved = JSON.stringify(savedWrites());
    expect(saved).not.toContain(PRIYA.email);
    expect(saved).not.toContain(PRIYA.id);
    expect(JSON.stringify(fake.emails)).not.toContain(PRIYA.email);
  });

  it("the owner's view has the name and handoff, never the requester's email or Member ID", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    const view = writesTo("owner_requests")[0].data;
    expect(view).toMatchObject({ bookId: "lend-1", requesterName: VARUN.name, handoff: "Local Station Handoff (Free)", station: "Shibuya", type: "Request" });
    expect(JSON.stringify(view)).not.toContain(VARUN.email);
    expect(JSON.stringify(view)).not.toContain(VARUN.id);
  });

  it("asks the mail helper to alert the owner, and emails the requester a copy", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    const id = writesTo("requests")[0].path.split("/").pop();
    expect(fake.helperCalls).toEqual([{ action: "request", body: { action: "request", idToken: "token-for-anon-test", requestId: id } }]);
    expect(fake.helperEmails).toEqual([{ to: PRIYA.email, kind: "Request", bookId: "lend-1" }]);
    // The page itself only emails the requester.
    expect(fake.emails.map((e) => e.params.to_email)).toEqual([VARUN.email]);
    expect(fake.emails[0].templateId).toBe("tpl-request");
    expect(fake.emails[0].params.subject).toBe('Book & Chai: Your request for "The Psychology of Money"');
    expect(String(fake.emails[0].params.footer_note)).toContain("Priya will email you to arrange the handoff");
    expect(fake.emails[0].params).toMatchObject({ reply_to: "circle@example.com", owner_email: "" });
  });

  it("never puts a Member ID in the requester's email", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(fake.emails).toHaveLength(1);
    expect(JSON.stringify(fake.emails[0].params)).not.toContain(VARUN.id);
  });

  it("escapes what members typed in the HTML details box", async () => {
    fill({ ...asVarun("lend-1"), "req-station": "<b>Shibuya</b>" });
    await submit("submitBookRequest", FORM);
    expect(String(fake.emails[0].params.details_html)).toContain("&lt;b&gt;Shibuya&lt;/b&gt;");
    expect(String(fake.emails[0].params.details_html)).not.toContain("<b>Shibuya");
  });

  it("still saves the request when the mail helper can't be reached", async () => {
    fill(asVarun("lend-1"));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("mail-helper")) throw new Error("offline");
      return realFetch(url, init);
    }) as typeof fetch;
    try {
      await submit("submitBookRequest", FORM);
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(writesTo("requests")).toHaveLength(1);
    expect(text("toast-container")).toContain("is with the owner");
  });

  it("puts the requester on the waitlist when the book is already requested", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    // The book itself doesn't change; the waitlist step is saved with the
    // request, under the request's ID (the rules check the two together).
    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("requests")[0].data).toMatchObject({ type: "Waitlist" });
    // No email record for a waitlist entry; the owner is alerted by the helper.
    expect(writesTo("request_contacts")).toHaveLength(0);
    expect(writesTo("owner_requests")[0].data).toMatchObject({ type: "Waitlist", requesterName: VARUN.name });
    expect(fake.helperEmails).toEqual([{ to: PRIYA.email, kind: "Waitlist", bookId: "lend-1" }]);
    const reqId = writesTo("requests")[0].path.split("/").pop();
    expect(writesTo("events")).toHaveLength(1);
    expect(writesTo("events")[0]).toMatchObject({ path: expect.stringContaining(`/books/lend-1/events/${reqId}`), data: { type: "waitlisted" } });
  });

  it("says so when another member requested the book first", async () => {
    fill(asVarun("lend-1"));
    // Someone else's request already reached the server; ours is refused.
    fake.failWrite = (_op, path) => {
      if (!path.includes("/books/lend-1")) return null;
      // On the server it's already Requested (after the failed batch is rolled back).
      queueMicrotask(() => putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" }));
      return Object.assign(new Error("x"), { code: "permission-denied" });
    };
    await submit("submitBookRequest", FORM);

    expect(text("req-id-error-text")).toContain("Another member requested this book just now");
    expect(fake.emails).toHaveLength(0);
    expect(fake.helperCalls).toHaveLength(0);
    expect(writesTo("requests")).toHaveLength(0);
  });

  it("refuses an unknown member: nothing saved, no emails", async () => {
    fill({ ...asVarun("lend-1"), "req-member-id": "BC-NOPE-999" });
    await submit("submitBookRequest", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(fake.emails).toHaveLength(0);
    expect(text("req-id-error-text")).toMatch(/Member not found/);
  });

  it("refuses an email that doesn't match the Member ID", async () => {
    fill({ ...asVarun("lend-1"), "req-contact": "wrong@example.com" });
    await submit("submitBookRequest", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("req-id-error-text")).toMatch(/does not match/);
  });

  it("sends no emails when reserving the book fails", async () => {
    fill(asVarun("lend-1"));
    fake.failWrite = () => Object.assign(new Error("x"), { code: "permission-denied" });
    await submit("submitBookRequest", FORM);

    expect(fake.emails).toHaveLength(0);
    expect(writesTo("requests")).toHaveLength(0);
  });

  it("tells the visitor they're offline and saves nothing", async () => {
    fill(asVarun("lend-1"));
    setOffline();
    await submit("submitBookRequest", FORM);

    expect(savedWrites()).toHaveLength(0);
    expect(text("req-id-error-text")).toMatch(/offline/);
  });
});

describe("Request / Waitlist form: speed", () => {
  beforeEach(loadSite);

  it("shows the request as done once it's saved, before the emails have gone out", async () => {
    // Hold the requester's copy until the test lets it go.
    let release = () => {};
    emailjsModule.default.send.mockImplementationOnce(
      (serviceId: string, templateId: string, params: Record<string, unknown>) =>
        new Promise((resolve) => {
          release = () => {
            fake.emails.push({ serviceId, templateId, params });
            resolve({ status: 200, text: "OK" });
          };
        })
    );
    fill(asVarun("lend-1"));
    const form = document.querySelector(FORM) as HTMLFormElement;
    const pending = (window as unknown as Record<string, (e: unknown) => Promise<void>>).submitBookRequest({ preventDefault() {}, target: form });
    await settle();

    expect(writesTo("requests")).toHaveLength(1);
    expect(document.getElementById("req-sent-box")?.classList.contains("hidden")).toBe(false);
    expect(text("req-sent-status")).toContain("Request submitted");
    expect(fake.helperCalls.map((c) => c.action)).toEqual(["request"]); // the owner's alert started at once
    expect(fake.emails).toHaveLength(0);

    release();
    await pending;
    expect(fake.emails).toHaveLength(1);
    expect(text("req-sent-status")).toContain("Email sent");
  });
});

describe("Waitlist: one entry per round", () => {
  beforeEach(loadSite);

  const card = (id: string) => document.querySelector(`[data-book-card="${id}"]`);
  const takeBook = (extra: Record<string, unknown> = {}) =>
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested", ...extra });

  it("shows On waitlist after joining, and refuses a second entry", async () => {
    takeBook();
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(writesTo("requests")).toHaveLength(1);

    // The card can't be used to join again.
    const btn = card("lend-1")?.querySelector(".is-waiting") as HTMLButtonElement | null;
    expect(btn?.textContent).toContain("On waitlist");
    expect(btn?.disabled).toBe(true);
    expect(card("lend-1")?.querySelector('[data-book-action="request"]')).toBeNull();

    // Even if the form is sent again, nothing is saved.
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(writesTo("requests")).toHaveLength(1);
    expect(text("req-id-error-text")).toContain("already on the waitlist");
  });

  it("lets the member join again once the book was available and is taken again", async () => {
    takeBook();
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    const joinedAt = Date.now();

    // The book comes back (returned), then someone else requests it.
    putDoc(pathOf("books", "lend-1/events/back"), { type: "returned", at: joinedAt + 1000 });
    takeBook({ lastEvent: "requested", lastEventAt: joinedAt + 2000 });
    await settle();

    expect(card("lend-1")?.querySelector(".is-waiting")).toBeNull();
    expect(card("lend-1")?.querySelector('[data-book-action="request"]')?.textContent).toContain("Waitlist");

    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(writesTo("requests").filter((w) => (w.data as { type?: string }).type === "Waitlist")).toHaveLength(2);
  });

  it("keeps the member on the waitlist while the book is only handed over", async () => {
    takeBook();
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    const joinedAt = Date.now();

    putDoc(pathOf("books", "lend-1/events/ho"), { type: "handed_over", at: joinedAt + 1000 });
    takeBook({ status: "Borrowed", lastEvent: "borrowed", lastEventAt: joinedAt + 1000 });
    await settle();

    expect(card("lend-1")?.querySelector(".is-waiting")?.textContent).toContain("On waitlist");
  });
});

describe("Requested book on the shelf card", () => {
  beforeEach(loadSite);

  const card = (id: string) => document.querySelector(`[data-book-card="${id}"]`);

  it("shows ✓ Requested to the requester, and Waitlist to everyone else", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(fake.store.get(pathOf("books", "lend-1"))?.status).toBe("Requested");

    // The requester: no Request / Waitlist button, just "✓ Requested".
    const mine = card("lend-1")?.querySelector(".is-waiting") as HTMLButtonElement | null;
    expect(mine?.textContent).toContain("Requested");
    expect(mine?.disabled).toBe(true);
    expect(card("lend-1")?.querySelector('[data-book-action="request"]')).toBeNull();

    // Sending the form again saves nothing.
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(writesTo("requests")).toHaveLength(1);
    expect(text("req-id-error-text")).toContain("already requested");

    // Anyone else sees the Waitlist button.
    await (window as unknown as Record<string, () => Promise<void>>).logoutMember();
    await settle();
    expect(card("lend-1")?.querySelector(".is-waiting")).toBeNull();
    expect(card("lend-1")?.querySelector('[data-book-action="request"]')?.textContent).toContain("Waitlist");
  });

  it("shows ✓ With you once the owner has handed it over", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    // In Firestore the request and its "requested" step get the same server
    // time (one save); the fake keeps a placeholder, so set it here.
    const at = Number((writesTo("requests")[0].data as { createdAt: number }).createdAt);
    const step = writesTo("events").find((w) => (w.data as { type?: string }).type === "requested")!;
    putDoc(step.path, { type: "requested", at });
    putDoc(pathOf("books", "lend-1/events/ho"), { type: "handed_over", at: at + 1000 });
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: at + 1000 });
    await settle();

    expect(card("lend-1")?.querySelector(".is-waiting")?.textContent).toContain("With you");
  });
});

describe("Rules-backed records", () => {
  beforeEach(loadSite);

  it("a waitlist entry comes with the member's waitlist mark for that book", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    const reqId = writesTo("requests")[0].path.split("/").pop();
    expect(writesTo("waitlist_marks")[0]).toMatchObject({
      path: pathOf("waitlist_marks", `lend-1_${VARUN.id}`),
      data: { bookId: "lend-1", memberId: VARUN.id, requestId: reqId }
    });
  });
});

describe("Waitlist card on My page", () => {
  beforeEach(loadSite);

  it("only says the member is waiting: no book status, no progress bar", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 1000 });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    (window as unknown as Record<string, (t: string) => void>).openMyPage("requests");
    await settle();
    const card = document.querySelector('#my-panel [data-my-req="lend-1"]');
    expect(card?.textContent).toContain("You're on the waitlist");
    expect(card?.textContent).not.toContain("Borrowed");
    expect(card?.querySelector(".progress-steps")).toBeNull();
    expect(card?.textContent).toContain("Leave waitlist");
  });

  it("says another copy is available when another member's copy is on the shelf", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 1000 });
    putDoc(pathOf("books", "copy-2"), { ...fake.store.get(pathOf("books", "lend-1")), id: "copy-2", owner: "Aiko", status: "Available", lastEvent: "listed" });
    fill({ "login-member-id": VARUN.id, "login-email": VARUN.email });
    await submit("submitLogin", "#login-form");
    (window as unknown as Record<string, (id: string) => void>).openRequestModal("lend-1");
    await settle();
    const note = document.getElementById("req-other-copy");
    expect(note?.classList.contains("hidden")).toBe(false);
    expect(note?.textContent).toContain("Another copy of this book is available on the shelf");
    expect(note?.querySelector("button")).toBeNull();

    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    (window as unknown as Record<string, (t: string) => void>).openMyPage("requests");
    await settle();
    const card = document.querySelector('#my-panel [data-my-req="lend-1"]');
    expect(card?.textContent).toContain("Another copy of this book is available on the shelf");
  });

  it("shows no such message when there's only one copy", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Borrowed", lastEvent: "borrowed", lastEventAt: Date.now() - 1000 });
    fill({ "login-member-id": VARUN.id, "login-email": VARUN.email });
    await submit("submitLogin", "#login-form");
    expect(document.getElementById("req-other-copy")?.classList.contains("hidden")).toBe(true);
    (window as unknown as Record<string, (id: string) => void>).openRequestModal("lend-1");
    expect(document.getElementById("req-other-copy")?.classList.contains("hidden")).toBe(true);
  });
});
