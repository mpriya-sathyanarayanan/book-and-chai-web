import { beforeEach, describe, expect, it } from "vitest";
import { EMAIL_OFF_NOTE, EMAIL_SWITCHES, defaultSwitch } from "../src/emailSwitchList";
import { fake, fill, loadSite, submit, text, VARUN, writesTo } from "./site";
import { putDoc } from "./fakes";

const SWITCHES = "artifacts/book-and-chai-japan/public/data/meta/email_switches";
const switchesOff = (...keys: string[]) => putDoc(SWITCHES, Object.fromEntries(keys.map((k) => [k, false])));

const newPerson = {
  "inv-name": "Kenji Tanaka",
  "inv-email": "kenji@example.com",
  "inv-phone": "090-0000-0000",
  "inv-city": "Osaka",
  "inv-vouch": "Friend of Priya",
  "inv-book": "Norwegian Wood"
};

describe("Email switches (admin page)", () => {
  beforeEach(loadSite);

  it("defaults: production sends as before, the test site sends nothing", () => {
    expect(defaultSwitch("join_welcome", "production")).toBe(true);
    expect(defaultSwitch("contact", "production")).toBe(true);
    expect(defaultSwitch("addbook_copy", "production")).toBe(true);
    for (const s of EMAIL_SWITCHES) expect(defaultSwitch(s.key, "test")).toBe(false);
  });

  it("Join the Circle: no welcome email when switched off, and the record says why", async () => {
    switchesOff("join_welcome");
    fill(newPerson);
    await submit("submitInviteRequest", "#inv-form");

    expect(fake.emails).toHaveLength(0);
    expect(writesTo("members")[0].data).toMatchObject({ welcomeEmailSent: false, welcomeEmailError: EMAIL_OFF_NOTE });
  });

  it("Join the Circle: with the welcome email off, the box asks to copy the ID instead of 'check your inbox'", async () => {
    switchesOff("join_welcome");
    fill(newPerson);
    await submit("submitInviteRequest", "#inv-form");

    expect(text("inv-issued-note")).toContain("Copy your Member ID now");
    expect(text("inv-issued-note")).not.toContain("check your inbox");
    expect(text("inv-auto-email-status")).not.toContain("Turned off in admin");
  });

  it("Request: the member gets no email; the box points to Conversations on My page", async () => {
    fill({
      "req-book-id": "lend-1",
      "req-member-id": VARUN.id,
      "req-member-name": VARUN.name,
      "req-contact": VARUN.email,
      "req-handoff": "Local Station Handoff (Free)",
      "req-station": "Shibuya"
    });
    await submit("submitBookRequest", "#req-form");

    expect(writesTo("requests")).toHaveLength(1);
    expect(text("req-sent-badge")).toBe("Request Logged");
    expect(text("req-sent-hint")).toContain("Conversations on My page");
    expect(text("req-sent-status")).toContain("Request sent for");
    expect(fake.emails).toHaveLength(0);
    expect(text("req-sent-box")).not.toContain("Turned off in admin");
    expect(text("req-sent-box")).not.toContain("check your inbox");
  });

  it("Join the Circle: sends the welcome email when switched on", async () => {
    putDoc(SWITCHES, { join_welcome: true });
    fill(newPerson);
    await submit("submitInviteRequest", "#inv-form");

    expect(fake.emails).toHaveLength(1);
  });

  it("Contact form: nothing is sent when switched off, and the visitor is told", async () => {
    switchesOff("contact");
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", 'form[onsubmit^="submitContactForm"]');

    expect(fake.emails).toHaveLength(0);
    expect(document.getElementById("toast-container")?.textContent).toContain("Not sent");
  });
});
