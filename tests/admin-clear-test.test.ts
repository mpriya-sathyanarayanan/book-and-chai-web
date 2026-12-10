import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fake, settle } from "./site";
import { emailKey } from "../src/emailKey";

// Admin page on Test: "Clear test database" empties it in one step, keeping
// only the Email switches. (The rules allow it only on the test project.)
const DATA = "artifacts/book-and-chai-japan/public/data";
const adminHtml = readFileSync(resolve(__dirname, "../admin.html"), "utf8");

describe("Admin page: Clear test database", () => {
  beforeAll(async () => {
    localStorage.setItem("book_and_chai_admin_db_v1", "test"); // the header toggle on Test (local page)
    document.body.outerHTML = adminHtml
      .slice(adminHtml.indexOf("<body"), adminHtml.lastIndexOf("</body>") + 7)
      .replace(/<script[\s\S]*?<\/script>/g, "");
    fake.store.clear();
    const set = (path: string, data: Record<string, unknown>) => fake.store.set(`${DATA}/${path}`, data);
    set("members/BC-PRIY-001", { memberId: "BC-PRIY-001", name: "Priya", email: "priya@example.com", createdAt: 1 });
    set("members/BC-VARU-002", { memberId: "BC-VARU-002", name: "Varun", email: "varun@example.com", createdAt: 2 });
    set("books/lend-1", { id: "lend-1", title: "Educated", author: "Tara Westover", tier: "lend", owner: "Priya", status: "Available", createdAt: 2 });
    set("books/lend-1/events/e1", { type: "listed", at: 2 });
    set("book_contacts/lend-1", { ownerMemberId: "BC-PRIY-001", updatedAt: 2 });
    set("chats/r1", { bookId: "lend-1", memberName: "Varun", messages: [] });
    set("mail_log/x", { at: 1 });
    set("meta/email_switches", { join_welcome: true });
    set("meta/member_counter", { count: 3 });
    fake.adminUser = { uid: "admin", email: "circle@example.com", getIdToken: async () => "t" };
    vi.spyOn(window, "prompt").mockImplementation(() => "clear");
    vi.spyOn(window, "confirm").mockImplementation(() => true);
    await import("../src/admin.ts");
    await settle();
  });

  it("Test books: choose several members from the Members dropdown", async () => {
    const list = document.getElementById("testbooks-member-list")!;
    const tick = (sel: string, on: boolean) => {
      const box = list.querySelector(sel) as HTMLInputElement;
      box.checked = on;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    };
    tick("[data-test-member-all]", true); // both members
    expect(document.getElementById("testbooks-member-summary")?.textContent).toBe("Varun, Priya"); // newest member first, as in the Members tab
    tick('[data-test-member="BC-PRIY-001"]', false); // just Varun
    tick('[data-test-member="BC-PRIY-001"]', true); // both again
    (document.getElementById("testbooks-n") as HTMLInputElement).value = "1";
    document.getElementById("testbooks-add")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    const owners = [...fake.store.entries()]
      .filter(([k, v]) => k.startsWith(`${DATA}/book_contacts/test-`) && v)
      .map(([, v]) => (v as { ownerMemberId: string }).ownerMemberId)
      .sort();
    expect(owners).toEqual(["BC-PRIY-001", "BC-VARU-002"]);
  });

  it("adds the selected number of reusable test users with separate inbox aliases and complete login records", async () => {
    vi.stubEnv("VITE_CIRCLE_EMAIL", "circle@gmail.com");
    try {
      const create = document.getElementById("testusers-add") as HTMLButtonElement;
      (document.getElementById("testusers-n") as HTMLInputElement).value = "3";
      create.click();
      await vi.waitFor(() => expect(document.getElementById("testusers-count")?.textContent).toBe("3"));
      const aliases = [];
      for (const id of ["BC-TEST-003", "BC-TEST-004", "BC-TEST-005"]) {
        const member = fake.store.get(`${DATA}/members/${id}`) as { email: string; isTest: boolean };
        expect(member.isTest).toBe(true);
        expect(member.email).toBe(`circle+reader${Number(id.split("-").at(-1))}@gmail.com`);
        aliases.push(member.email);
        const hash = await emailKey(member.email);
        expect(fake.store.get(`${DATA}/member_directory/${id}`)).toMatchObject({ memberId: id, emailHash: hash });
        expect(fake.store.has(`${DATA}/member_emails/${hash}`)).toBe(true);
        expect(document.querySelector(`[data-test-member="${id}"]`)).not.toBeNull();
      }
      expect(new Set(aliases).size).toBe(3);
      expect(document.querySelectorAll("#testusers-list [data-test-user-email]")).toHaveLength(3);
      expect(document.querySelectorAll("#table-body [data-test-user-email]")).toHaveLength(3);
      expect(fake.store.get(`${DATA}/members/BC-TEST-003`)).toMatchObject({ phone: "0000000000", city: "Japan" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("removes only confirmed test users and their login records, keeping books and regular members", async () => {
    const id = "BC-TEST-003";
    const member = fake.store.get(`${DATA}/members/${id}`)!;
    const reservation = await emailKey(String(member.email));
    const remove = document.getElementById("testusers-remove") as HTMLButtonElement;
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    remove.click();
    expect(fake.store.has(`${DATA}/members/${id}`)).toBe(true);

    remove.click();
    await vi.waitFor(() => expect(document.getElementById("testusers-status")?.textContent).toBe("Removed 3 test users."));
    expect(fake.store.has(`${DATA}/members/${id}`)).toBe(false);
    expect(fake.store.has(`${DATA}/member_directory/${id}`)).toBe(false);
    expect(fake.store.has(`${DATA}/member_emails/${reservation}`)).toBe(false);
    expect(fake.store.has(`${DATA}/members/BC-PRIY-001`)).toBe(true);
    expect(fake.store.has(`${DATA}/books/lend-1`)).toBe(true);
    expect(fake.store.has(`${DATA}/meta/test_user_counter`)).toBe(true);
    expect(remove.disabled).toBe(true);
  });

  it("shows on Test, and deletes everything but the Email switches after typing CLEAR", async () => {
    expect(document.getElementById("cleartest-panel")?.classList.contains("hidden")).toBe(false);
    expect(document.getElementById("cleartest-btn")?.getAttribute("title")).toContain("Production is never touched");
    document.getElementById("cleartest-btn")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    await settle();
    const left = [...fake.store.keys()].filter((k) => k.startsWith(DATA)).map((k) => k.slice(DATA.length + 1));
    expect(left).toEqual(["meta/email_switches"]);
    expect(document.getElementById("cleartest-status")?.textContent).toContain("Cleared the test database");
  });
});
