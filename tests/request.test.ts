import { beforeEach, describe, expect, it } from "vitest";
import { collectionsWritten, fake, fill, loadSite, PRIYA, setOffline, submit, text, VARUN, writesTo } from "./site";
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

    expect(collectionsWritten()).toEqual(["books", "requests"]);
    expect(writesTo("books")[0]).toMatchObject({ op: "update", data: { status: "Requested", lastEvent: "requested" } });
    expect(writesTo("requests")[0].data).toMatchObject({
      bookId: "lend-1",
      requesterMemberId: VARUN.id,
      requesterContact: VARUN.email,
      type: "Request"
    });
  });

  it("emails the owner and sends the requester a copy", async () => {
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(fake.emails.map((e) => e.params.to_email)).toEqual([PRIYA.email, VARUN.email]);
    expect(fake.emails.every((e) => e.templateId === "tpl-request")).toBe(true);
  });

  it("puts the requester on the waitlist when the book is already requested", async () => {
    putDoc(pathOf("books", "lend-1"), { ...fake.store.get(pathOf("books", "lend-1")), status: "Requested" });
    fill(asVarun("lend-1"));
    await submit("submitBookRequest", FORM);

    expect(writesTo("books")[0].data).toEqual({ lastEvent: "waitlisted", lastEventAt: { __serverTimestamp: true } });
    expect(writesTo("requests")[0].data).toMatchObject({ type: "Waitlist" });
  });

  it("refuses an unknown member: nothing saved, no emails", async () => {
    fill({ ...asVarun("lend-1"), "req-member-id": "BC-NOPE-999" });
    await submit("submitBookRequest", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.emails).toHaveLength(0);
    expect(text("req-id-error-text")).toMatch(/Member not found/);
  });

  it("refuses an email that doesn't match the Member ID", async () => {
    fill({ ...asVarun("lend-1"), "req-contact": "wrong@example.com" });
    await submit("submitBookRequest", FORM);

    expect(fake.writes).toHaveLength(0);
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

    expect(fake.writes).toHaveLength(0);
    expect(text("req-id-error-text")).toMatch(/offline/);
  });
});
