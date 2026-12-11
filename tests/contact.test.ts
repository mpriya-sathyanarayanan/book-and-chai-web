import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, loadSite, PRIYA, submit } from "./site";

const FORM = 'form[onsubmit^="submitContactForm"]';
const toast = () => document.getElementById("toast-container")?.textContent || "";
const message = () => (document.getElementById("contact-message") as HTMLTextAreaElement).value;

async function logIn(who: { id: string; email: string }) {
  (window as any).openModal("login-modal");
  fill({ "login-member-id": who.id, "login-email": who.email });
  await submit("submitLogin", "#login-form");
}

describe("Contact form (submitContactForm), sent by the mail helper", () => {
  beforeEach(loadSite);

  it("a visitor: the circle inbox gets the message with Reply going to them; no copy to the typed address", async () => {
    fill({
      "contact-name": "Aiko",
      "contact-email": "aiko@example.com",
      "contact-topic": "General Question",
      "contact-message": "How do I join?"
    });
    await submit("submitContactForm", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.helperCalls.map((c) => c.action)).toEqual(["contact"]);
    expect(fake.helperCalls[0].body).toMatchObject({ name: "Aiko", email: "aiko@example.com", topic: "General Question", message: "How do I join?" });
    expect(fake.helperEmails).toEqual([{ to: "bookandchai.circle@gmail.com", kind: "contact", replyTo: "aiko@example.com", text: "How do I join?" }]);
    expect(toast()).toContain("Message Sent");
    expect(toast()).toContain("We’ll reply to the email address you gave.");
    expect(message()).toBe("");
  });

  it("a logged-in member also gets a copy, worded in their language", async () => {
    await logIn(PRIYA);
    (window as any).openModal("contact-modal");
    fill({ "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(fake.helperCalls.at(-1)?.body.copy).toMatchObject({ subject: "Copy of your message", messageLabel: "Message" });
    expect(fake.helperEmails.map((e) => e.kind)).toEqual(["contact", "contact_copy"]);
    expect(fake.helperEmails[1].to).toBe(PRIYA.email);
    expect(toast()).toContain("We sent a copy");
  });

  it("over the daily limit: says so and keeps the message", async () => {
    fake.helperAnswer = (action) => (action === "contact" ? { ok: false, error: "limit" } : null);
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(toast()).toContain("Not sent");
    expect(toast()).toContain("try again tomorrow");
    expect(message()).toBe("Hi");
  });

  it("keeps the message for a retry if the helper can't send", async () => {
    fake.helperAnswer = (action) => (action === "contact" ? { ok: false, error: "server" } : null);
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(fake.helperEmails).toHaveLength(0);
    expect(toast()).toContain("couldn’t send your message right now");
    expect(message()).toBe("Hi");
  });
});
