import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, loadSite, submit } from "./site";

const FORM = 'form[onsubmit^="submitContactForm"]';

describe("Contact form (submitContactForm)", () => {
  beforeEach(loadSite);

  it("emails the message to the circle inbox through EmailJS, Reply-To the visitor, and never touches the database", async () => {
    fill({
      "contact-name": "Aiko",
      "contact-email": "aiko@example.com",
      "contact-topic": "General Question",
      "contact-message": "How do I join?"
    });
    await submit("submitContactForm", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.fetches).toHaveLength(0);
    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]).toMatchObject({
      templateId: "tpl-request",
      params: { to_email: "circle@example.com", reply_to: "aiko@example.com", subject: expect.stringContaining("Contact: General Question") }
    });
    expect(fake.emails[0].params.details_html).toContain("How do I join?");
  });

  it("confirms with a message and clears the form", async () => {
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(document.getElementById("toast-container")?.textContent).toContain("Message Sent");
    expect(document.querySelector("#toast-container .confirmation-logo")?.getAttribute("src")).toBe("/book-and-chai-logo-light.svg");
    expect((document.getElementById("contact-message") as HTMLTextAreaElement).value).toBe("");
  });
});
