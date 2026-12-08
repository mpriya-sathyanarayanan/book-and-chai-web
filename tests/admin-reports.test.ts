import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { fake, settle } from "./site";

const DATA = "artifacts/book-and-chai-japan/public/data";
const adminHtml = readFileSync(resolve(__dirname, "../admin.html"), "utf8");
const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

describe("Admin page: status message conversations", () => {
  beforeAll(async () => {
    document.body.outerHTML = adminHtml
      .slice(adminHtml.indexOf("<body"), adminHtml.lastIndexOf("</body>") + 7)
      .replace(/<script[\s\S]*?<\/script>/g, "");
    fake.store.clear();
    fake.store.set(`${DATA}/books/lend-1`, { id: "lend-1", title: "The Psychology of Money", owner: "Priya", status: "Requested", createdAt: 1 });
    fake.store.set(`${DATA}/confirmations/c1`, {
      bookId: "lend-1", bookTitle: "The Psychology of Money", actionType: "checkin_flag", followUpRequired: true,
      followUpNote: "It was returned last week", memberId: "BC-VARU-002", verifiedByEmail: "varun@example.com", confirmedAt: 5
    });
    fake.store.set(`${DATA}/reports/c1`, {
      bookId: "lend-1", bookTitle: "The Psychology of Money", state: "open",
      messages: [{ from: "member", text: "It was returned last week", at: 5 }], createdAt: 5, updatedAt: 5
    });
    fake.adminUser = { uid: "admin", email: "circle@example.com", getIdToken: async () => "t" };
    await import("../src/admin.ts");
    await settle();
  });

  it("shows the conversation in Needs your attention and marks it In progress", () => {
    const list = document.getElementById("followup-list")?.textContent || "";
    expect(list).toContain("It was returned last week");
    expect(list).toContain("Waiting for a reply");
    expect(fake.store.get(`${DATA}/reports/c1`)?.seenByAdminAt).toBeTruthy();
  });

  it("Fix status & close: fixes the book, closes the conversation and the follow-up", async () => {
    const select = document.querySelector('[data-report-fix-status="c1"]') as HTMLSelectElement;
    // From Requested: only real moves (never "Requested" itself).
    expect([...select.options].map((o) => o.value)).toEqual(["Available", "Borrowed"]);
    select.value = "Available";
    click(document.querySelector('[data-report-fix="c1"]'));
    await settle();

    // A real status change: stamped, a history step, a new waitlist round.
    expect(fake.store.get(`${DATA}/books/lend-1`)).toMatchObject({
      status: "Available", lastEvent: "available", lastEventAt: { __serverTimestamp: true }, availableAt: { __serverTimestamp: true }
    });
    expect([...fake.store.entries()].some(([k, v]) => k.startsWith(`${DATA}/books/lend-1/events/`) && v.type === "available")).toBe(true);
    const rep = fake.store.get(`${DATA}/reports/c1`)!;
    expect(rep).toMatchObject({ state: "resolved", resolvedBy: "admin", fixedStatus: "Available" });
    // No extra English message: members see the change in their own language (from fixedStatus).
    expect((rep.messages as { from: string }[]).some((m) => m.from === "admin")).toBe(false);
    expect(fake.store.get(`${DATA}/confirmations/c1`)?.followUpResolved).toBe(true);
    expect(fake.store.get(`${DATA}/book_contacts/lend-1`)?.handoverRequestId).toBeUndefined(); // only on → Borrowed
    expect(document.getElementById("followup-panel")?.classList.contains("hidden")).toBe(true);
  });
});
