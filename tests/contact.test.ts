import { beforeEach, describe, expect, it } from "vitest";
import { fake, fill, loadSite, submit } from "./site";

const FORM = 'form[onsubmit^="submitContactForm"]';

describe("Contact form (submitContactForm)", () => {
  beforeEach(loadSite);

  it("sends the message to Formspree and never touches the database", async () => {
    fill({
      "contact-name": "Aiko",
      "contact-email": "aiko@example.com",
      "contact-topic": "General Question",
      "contact-message": "How do I join?"
    });
    await submit("submitContactForm", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.fetches).toHaveLength(1);
    expect(fake.fetches[0]).toMatchObject({
      url: "https://formspree.test/f/contact",
      body: { name: "Aiko", email: "aiko@example.com", topic: "General Question", message: "How do I join?" }
    });
  });

  it("confirms with a message and clears the form", async () => {
    fill({ "contact-name": "Aiko", "contact-email": "aiko@example.com", "contact-message": "Hi" });
    await submit("submitContactForm", FORM);

    expect(document.getElementById("toast-container")?.textContent).toContain("Message Sent");
    expect((document.getElementById("contact-message") as HTMLTextAreaElement).value).toBe("");
  });
});
