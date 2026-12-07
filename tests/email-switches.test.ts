import { beforeEach, describe, expect, it } from "vitest";
import { EMAIL_OFF_NOTE, EMAIL_SWITCHES, defaultSwitch } from "../src/emailSwitchList";
import { fake, fill, loadSite, submit, writesTo } from "./site";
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
    expect(defaultSwitch("fs_contact", "production")).toBe(true);
    expect(defaultSwitch("fs_join", "production")).toBe(false); // VITE_ENABLE_FORMSPREE_OTHER_FORMS=false in tests
    for (const s of EMAIL_SWITCHES) expect(defaultSwitch(s.key, "test")).toBe(false);
  });

  it("Join the Circle: no welcome email when switched off, and the record says why", async () => {
    switchesOff("join_welcome");
    fill(newPerson);
    await submit("submitInviteRequest", "#inv-form");

    expect(fake.emails).toHaveLength(0);
    expect(writesTo("members")[0].data).toMatchObject({ welcomeEmailSent: false, welcomeEmailError: EMAIL_OFF_NOTE });
  });

  it("Join the Circle: sends the welcome email when switched on", async () => {
    putDoc(SWITCHES, { join_welcome: true });
    fill(newPerson);
    await submit("submitInviteRequest", "#inv-form");

    expect(fake.emails).toHaveLength(1);
  });

  it("Contact form: nothing goes to Formspree when switched off, and the visitor is told", async () => {
    switchesOff("fs_contact");
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", 'form[onsubmit^="submitContactForm"]');

    expect(fake.fetches).toHaveLength(0);
    expect(document.getElementById("toast-container")?.textContent).toContain("Not sent");
  });
});
