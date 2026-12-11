import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { EMAIL_OFF_NOTE, EMAIL_SWITCHES } from "../src/emailSwitchList";
import { fake, settle } from "./site";
import { todayInJapan } from "../src/admin/emailCounts";

const SWITCHES = "artifacts/book-and-chai-japan/public/data/meta/email_switches";
const adminHtml = readFileSync(resolve(__dirname, "../admin.html"), "utf8");

describe("Admin page: Email switches panel", () => {
  beforeAll(async () => {
    document.body.outerHTML = adminHtml
      .slice(adminHtml.indexOf("<body"), adminHtml.lastIndexOf("</body>") + 7)
      .replace(/<script[\s\S]*?<\/script>/g, "");
    fake.store.clear();
    fake.store.set(SWITCHES, { join_welcome: false });
    fake.store.set("artifacts/book-and-chai-japan/public/data/members/BC-KENJ-003", {
      memberId: "BC-KENJ-003", name: "Kenji", email: "kenji@example.com",
      welcomeEmailSent: false, welcomeEmailError: EMAIL_OFF_NOTE, createdAt: 1
    });
    fake.store.set(`artifacts/book-and-chai-japan/public/data/email_counts/${todayInJapan().replace(/-/g, "")}`, {
      emails: 3, recipients: 4, kinds: { welcome: 1, request: 2 }
    });
    fake.adminUser = { uid: "admin", email: "circle@example.com", getIdToken: async () => "t" };
    await import("../src/admin.ts");
    await settle();
  });

  it("lists every email with a switch per site, showing saved values and defaults", () => {
    const rows = document.querySelectorAll("#emailsw-table tbody tr");
    expect(rows).toHaveLength(EMAIL_SWITCHES.length);
    const box = (env: string, key: string) =>
      document.querySelector<HTMLInputElement>(`[data-sw-env="${env}"][data-sw-key="${key}"]`);
    expect(box("production", "join_welcome")?.checked).toBe(false); // saved off
    expect(box("production", "helper_request")?.checked).toBe(true); // default on
    // Only these emails are left: the rest are in the chat / on My page now.
    expect(EMAIL_SWITCHES.map((s) => s.key)).toEqual(["join_welcome", "helper_request", "helper_available", "helper_chat_digest", "contact"]);
    expect(box("test", "join_welcome")?.checked).toBe(false); // test default off
    expect(box("test", "helper_request")?.checked).toBe(false); // mail helper: serves test too, off by default
  });

  it("saves a switch when it's flipped", async () => {
    const box = document.querySelector<HTMLInputElement>('[data-sw-env="production"][data-sw-key="helper_request"]')!;
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(fake.store.get(SWITCHES)).toMatchObject({ join_welcome: false, helper_request: false });
  });

  it("shows a skipped welcome email as Email off, not Failed", () => {
    const table = document.getElementById("table-body")?.textContent || "";
    expect(table).toContain("Email off");
    expect(table).not.toContain("Email failed");
  });

  it("Emails sent: today by default, with the count by kind and Gmail's allowance left", () => {
    const input = document.getElementById("emailcount-date") as HTMLInputElement;
    expect(input.value).toBe(todayInJapan());
    expect(input.max).toBe(todayInJapan());
    expect(document.getElementById("emailcount-emails")?.textContent).toBe("3");
    expect(document.getElementById("emailcount-recipients")?.textContent).toBe("4");
    expect(document.getElementById("emailcount-kinds")?.textContent).toContain("Welcome: 1");
    expect(document.getElementById("emailcount-kinds")?.textContent).toContain("Request alert: 2");
    expect(document.getElementById("emailcount-quota")?.textContent).toBe("Gmail allowance left today: 97 (both sites)");
  });

  it("Emails sent: another day from the date picker", async () => {
    const input = document.getElementById("emailcount-date") as HTMLInputElement;
    input.value = "2026-12-01";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(document.getElementById("emailcount-emails")?.textContent).toBe("0");
    expect(document.getElementById("emailcount-kinds")?.textContent).toContain("No emails sent on this day.");
    expect(document.getElementById("emailcount-quota")?.textContent).toBe("");
  });
});
