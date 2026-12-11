import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, loadSite, submit } from "./site";
import { emailjsModule } from "./fakes";

const FORM = 'form[onsubmit^="submitContactForm"]';

describe("Contact form (submitContactForm)", () => {
  beforeEach(loadSite);

  it("emails the circle and sends the visitor a copy with the circle as Reply-To", async () => {
    fill({
      "contact-name": "Aiko",
      "contact-email": "aiko@example.com",
      "contact-topic": "General Question",
      "contact-message": "How do I join?"
    });
    await submit("submitContactForm", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.fetches).toHaveLength(0);
    expect(fake.emails).toHaveLength(2);
    expect(fake.emails[0]).toMatchObject({
      templateId: "tpl-request",
      params: { to_email: "circle@example.com", reply_to: "aiko@example.com", subject: expect.stringContaining("Contact: General Question") }
    });
    expect(fake.emails[0].params.details_html).toContain("How do I join?");
    // No intro line for the circle inbox (the heading says it), and no empty gap.
    expect(fake.emails[0].params.intro_html).toBe("");
    expect(fake.emails[1]).toMatchObject({
      templateId: "tpl-request",
      params: {
        to_email: "aiko@example.com",
        reply_to: "circle@example.com",
        subject: "Book & Chai: Copy of your message",
        email_title: "Copy of your message"
      }
    });
    expect(fake.emails[1].params.details_html).toContain("How do I join?");
    expect(fake.emails[1].params.intro_html).toContain("Thank you for contacting Book &amp; Chai");
  });

  it("confirms with a message and clears the form", async () => {
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(document.getElementById("toast-container")?.textContent).toContain("Message Sent");
    expect(document.getElementById("toast-container")?.textContent).toContain("We sent a copy");
    expect((document.getElementById("contact-message") as HTMLTextAreaElement).value).toBe("");
  });

  it("reports a failed copy without asking the visitor to resend their message", async () => {
    const send = emailjsModule.default.send;
    const original = send.getMockImplementation()!;
    send.mockImplementationOnce(original).mockRejectedValueOnce(new Error("Copy unavailable"));
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });

    await submit("submitContactForm", FORM);

    expect(fake.emails).toHaveLength(1);
    expect(document.getElementById("toast-container")?.textContent).toContain("received your message, but we couldn’t email you a copy");
    expect((document.getElementById("contact-message") as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the message for a retry if the circle email fails", async () => {
    const send = emailjsModule.default.send;
    const callsBefore = send.mock.calls.length;
    send.mockRejectedValueOnce(new Error("Circle email unavailable"));
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });

    await submit("submitContactForm", FORM);

    expect(send.mock.calls).toHaveLength(callsBefore + 1);
    expect(fake.emails).toHaveLength(0);
    expect(document.getElementById("toast-container")?.textContent).toContain("Not sent");
    expect((document.getElementById("contact-message") as HTMLTextAreaElement).value).toBe("Hi");
  });
});
