import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, loadSite, PRIYA, savedWrites, setOffline, submit, text, VARUN, writesTo } from "./site";
import { pathOf, putDoc } from "./fakes";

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

  it("marks an Available book Requested and logs the request", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(collectionsWritten()).toEqual(["books", "events", "requests"]);
    expect(writesTo("events")[0].data).toMatchObject({ type: "requested" });
    expect(writesTo("books")[0]).toMatchObject({ op: "update", data: { status: "Requested", lastEvent: "requested" } });
    expect(writesTo("requests")[0].data).toMatchObject({
      bookId: "lend-1",
      requesterMemberId: VARUN.id,
      requesterContact: VARUN.email,
      type: "Request",
      // From the private owner record: lets Priya see it on My page.
      ownerMemberId: PRIYA.id,
      // The server's clock, for comparing with the book's changes.
      requestedAt: { __serverTimestamp: true }
    });
  });

  it("emails the owner and sends the requester a copy", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(fake.emails.map((e) => e.params.to_email)).toEqual([PRIYA.email, VARUN.email]);
    expect(fake.emails.every((e) => e.templateId === "tpl-request")).toBe(true);
    // Generic template: each email has its own subject, details box and footer.
    expect(fake.emails.map((e) => e.params.subject)).toEqual([
      'Book & Chai: New request for "The Psychology of Money"',
      'Book & Chai: Your request for "The Psychology of Money"'
    ]);
    expect(String(fake.emails[0].params.details_html)).toContain(`<strong>Requested by:</strong> `);
    expect(String(fake.emails[1].params.footer_note)).toContain("Reply to this email to reach Priya");
  });

  it("never puts a Member ID in the emails (with the email it's the login)", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    expect(fake.emails).toHaveLength(2);
    for (const e of fake.emails) expect(JSON.stringify(e.params)).not.toContain(VARUN.id);
    expect(fake.emails[0].params).toMatchObject({ requester_name: VARUN.name, requester_contact: VARUN.email });
  });

  it("leaves the Member ID out of waitlist emails to the owner too", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);
    for (const e of fake.emails) expect(JSON.stringify(e.params)).not.toContain(VARUN.id);
  });

  it("escapes what members typed in the HTML details box", async () => {
    fill({ ...asVarun("lend-1"), "req-member-name": "<b>Varun</b>" });
    await submit("submitBookRequest", FORM);
    expect(String(fake.emails[0].params.details_html)).toContain("&lt;b&gt;Varun&lt;/b&gt;");
    expect(String(fake.emails[0].params.details_html)).not.toContain("<b>Varun");
  });

  it("finds the owner's email in the private record, since public books don't carry it", async () => {
    expect(JSON.stringify(fake.store.get(pathOf("books", "lend-1")))).not.toContain(PRIYA.email);
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(fake.emails[0].params).toMatchObject({ to_email: PRIYA.email });
    expect(writesTo("requests")[0].data).toMatchObject({ ownerEmail: PRIYA.email });
  });

  it("still reaches the owner of a book not yet moved to the private record", async () => {
    fake.store.delete(pathOf("book_contacts", "lend-1"));
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), ownerEmail: PRIYA.email, ownerMemberId: PRIYA.id });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(fake.emails[0].params).toMatchObject({ to_email: PRIYA.email });
  });

  it("puts the requester on the waitlist when the book is already requested", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    // The book itself doesn't change; the waitlist step is saved with the
    // request, under the request's ID (the rules check the two together).
    expect(writesTo("books")).toHaveLength(0);
    expect(writesTo("requests")[0].data).toMatchObject({ type: "Waitlist" });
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
