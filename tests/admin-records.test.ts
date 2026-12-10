import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { emailKey } from "../src/emailKey";
import { fake, settle } from "./site";

const DATA = "artifacts/book-and-chai-japan/public/data";
const adminHtml = readFileSync(resolve(__dirname, "../admin.html"), "utf8");
const click = (el: Element | null) => {
  if (!el) throw new Error("Nothing to click");
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
};
const tab = (name: string) => click(document.querySelector(`.tab-btn[data-tab="${name}"]`));

describe("Admin page: edit, delete and undo", () => {
  beforeAll(async () => {
    document.body.outerHTML = adminHtml
      .slice(adminHtml.indexOf("<body"), adminHtml.lastIndexOf("</body>") + 7)
      .replace(/<script[\s\S]*?<\/script>/g, "");
    fake.store.clear();
    const set = (path: string, data: Record<string, unknown>) => fake.store.set(`${DATA}/${path}`, data);
    set("members/BC-PRIY-001", { memberId: "BC-PRIY-001", name: "Priya", email: "priya@example.com", phone: "090", city: "Yokohama", createdAt: 1 });
    set("member_directory/BC-PRIY-001", { memberId: "BC-PRIY-001", name: "Priya", emailHash: await emailKey("priya@example.com"), createdAt: 1 });
    set(`member_emails/${await emailKey("priya@example.com")}`, { createdAt: 1 });
    set("books/lend-1", { id: "lend-1", title: "Educated", author: "Tara Westover", tier: "lend", owner: "Priya", status: "Requested", createdAt: 2 });
    set("book_contacts/lend-1", { ownerMemberId: "BC-PRIY-001", ownerEmail: "priya@example.com", updatedAt: 2 });
    set("books/lend-1/events/e1", { type: "listed", at: 2 });
    set("requests/w1", { bookId: "lend-1", bookTitle: "Educated", type: "Waitlist", requesterMemberId: "BC-VARU-002", requesterName: "Varun", requesterContact: "varun@example.com", handoff: "Station", station: "Shibuya", createdAt: 3 });
    set("owner_requests/w1", { bookId: "lend-1", type: "Waitlist", requesterName: "Varun", handoff: "Station", station: "Shibuya", createdAt: 3 });
    set("waitlist_marks/lend-1_BC-VARU-002", { bookId: "lend-1", memberId: "BC-VARU-002", requestId: "w1", at: 3 });
    set("confirmations/c1", { bookId: "lend-1", bookTitle: "Educated", actionType: "checkin_flag", followUpRequired: true, followUpNote: "Looks wrong", memberId: "BC-VARU-002", confirmedAt: 4 });
    set("reports/c1", { bookId: "lend-1", state: "open", messages: [{ from: "member", text: "Looks wrong", at: 4 }] });
    set("report_marks/lend-1_BC-VARU-002", { bookId: "lend-1", memberId: "BC-VARU-002", reportId: "c1" });
    fake.adminUser = { uid: "admin", email: "circle@example.com", getIdToken: async () => "t" };
    vi.spyOn(window, "confirm").mockImplementation(() => true);
    await import("../src/admin.ts");
    await settle();
  });

  it("edits a member's email: new lookup records, old one freed, their books follow", async () => {
    tab("members");
    click(document.querySelector('[data-edit="member"][data-id="BC-PRIY-001"]'));
    (document.getElementById("edit-email") as HTMLInputElement).value = "priya.new@example.com";
    (document.getElementById("edit-name") as HTMLInputElement).value = "Priya S";
    const form = document.getElementById("admin-edit-form") as HTMLFormElement;
    form.requestSubmit(form.querySelector('button[value="save"]') as HTMLButtonElement);
    await settle();
    expect(fake.store.get(`${DATA}/members/BC-PRIY-001`)).toMatchObject({ email: "priya.new@example.com", name: "Priya S" });
    expect(fake.store.get(`${DATA}/member_directory/BC-PRIY-001`)).toMatchObject({ name: "Priya S", emailHash: await emailKey("priya.new@example.com") });
    expect(fake.store.has(`${DATA}/member_emails/${await emailKey("priya.new@example.com")}`)).toBe(true);
    expect(fake.store.has(`${DATA}/member_emails/${await emailKey("priya@example.com")}`)).toBe(false);
    expect(fake.store.get(`${DATA}/books/lend-1`)?.owner).toBe("Priya S");
    expect(fake.store.get(`${DATA}/book_contacts/lend-1`)?.ownerEmail).toBe("priya.new@example.com");
  });

  it("exports spreadsheet-sensitive headers and values as text", async () => {
    const { serializeCsv } = await import("../src/admin/table");
    expect(serializeCsv([
      { "@header": "=1+1", note: " \t+123", name: 'Reader, "One"', balance: -10 },
      { "@header": "＝2+2", note: "\tplain text", name: "-One" }
    ])).toBe([
      `"'@header","note","name","balance"`,
      `"'=1+1","' \t+123","Reader, ""One""","-10"`,
      `"'＝2+2","'\tplain text","'-One",""`
    ].join("\n"));
  });

  it("deletes a waitlist entry with the owner's copy and the member's waitlist mark", async () => {
    tab("requests");
    click(document.querySelector('[data-delete-request="w1"]'));
    await settle();
    for (const p of ["requests/w1", "owner_requests/w1", "waitlist_marks/lend-1_BC-VARU-002"]) expect(fake.store.has(`${DATA}/${p}`)).toBe(false);
  });

  it("deletes a status update with its conversation and the member's message mark", async () => {
    tab("confirmations");
    click(document.querySelector('[data-delete-confirmation="c1"]'));
    await settle();
    for (const p of ["confirmations/c1", "reports/c1", "report_marks/lend-1_BC-VARU-002"]) expect(fake.store.has(`${DATA}/${p}`)).toBe(false);
  });

  it("deletes a book with a full copy, and Undo puts it back as it was", async () => {
    tab("books");
    click(document.querySelector('[data-delete-book="lend-1"]'));
    await settle();
    expect(fake.store.has(`${DATA}/books/lend-1`)).toBe(false);
    const delPath = [...fake.store.keys()].find((k) => k.startsWith(`${DATA}/deletions/`) && fake.store.get(k)?.bookId === "lend-1")!;
    expect(fake.store.get(delPath)?.snapshot?.book).toMatchObject({ title: "Educated", status: "Requested" });

    tab("deletions");
    click(document.querySelector(`[data-undo-book="${delPath.split("/").pop()}"]`));
    await settle();
    expect(fake.store.get(`${DATA}/books/lend-1`)).toMatchObject({ title: "Educated", status: "Requested", owner: "Priya S" });
    expect(fake.store.get(`${DATA}/book_contacts/lend-1`)).toMatchObject({ ownerMemberId: "BC-PRIY-001" });
    expect(fake.store.get(`${DATA}/books/lend-1/events/e1`)).toMatchObject({ type: "listed" });
    expect(fake.store.get(delPath)?.restoredAt).toBeTruthy();
    expect(document.querySelector(`[data-undo-book="${delPath.split("/").pop()}"]`)).toBeNull(); // left the list
  });

  it("deletes a member and Undo brings back their record, ID and email", async () => {
    tab("members");
    click(document.querySelector('[data-delete-member="BC-PRIY-001"]'));
    await settle();
    expect(fake.store.has(`${DATA}/members/BC-PRIY-001`)).toBe(false);
    const delPath = [...fake.store.keys()].find((k) => k.startsWith(`${DATA}/deletions/`) && fake.store.get(k)?.kind === "member")!;

    tab("deletedMembers");
    click(document.querySelector(`[data-undo-member="${delPath.split("/").pop()}"]`));
    await settle();
    expect(fake.store.get(`${DATA}/members/BC-PRIY-001`)).toMatchObject({ name: "Priya S", phone: "090", city: "Yokohama" });
    expect(fake.store.get(`${DATA}/member_directory/BC-PRIY-001`)).toMatchObject({ emailHash: await emailKey("priya.new@example.com") });
    expect(fake.store.has(`${DATA}/member_emails/${await emailKey("priya.new@example.com")}`)).toBe(true);
  });
});

describe("Admin fix to Borrowed records the handover", () => {
  it("sets the book's live request as the one it went to", async () => {
    const set = (path: string, data: Record<string, unknown>) => fake.store.set(`${DATA}/${path}`, data);
    set("books/pass-9", { id: "pass-9", title: "Ikigai", tier: "pass-along", owner: "Priya", status: "Requested", lastEvent: "requested", lastEventAt: 9, createdAt: 9 });
    set("book_contacts/pass-9", { ownerMemberId: "BC-PRIY-001", ownerEmail: "priya@example.com", updatedAt: 9 });
    set("requests/r9", { bookId: "pass-9", bookTitle: "Ikigai", type: "Request", requesterMemberId: "BC-VARU-002", requesterName: "Varun", createdAt: 10 });
    set("confirmations/c9", { bookId: "pass-9", bookTitle: "Ikigai", actionType: "checkin_flag", followUpRequired: true, memberId: "BC-VARU-002", confirmedAt: 11 });
    set("reports/c9", { bookId: "pass-9", state: "open", messages: [{ from: "member", text: "Got it?", at: 11 }] });
    const { putDoc } = await import("./fakes");
    putDoc(`${DATA}/books/pass-9`, fake.store.get(`${DATA}/books/pass-9`)!); // let the page see the new records
    await settle();
    const select = document.querySelector('[data-report-fix-status="c9"]') as HTMLSelectElement;
    select.value = "Borrowed";
    click(document.querySelector('[data-report-fix="c9"]'));
    await settle();
    expect(fake.store.get(`${DATA}/books/pass-9`)).toMatchObject({ status: "Borrowed", lastEvent: "borrowed" });
    expect(fake.store.get(`${DATA}/book_contacts/pass-9`)).toMatchObject({ handoverRequestId: "r9" });
  });
});
