import { beforeEach, describe, expect, it } from "vitest";
import { emailKey } from "../src/emailKey";
import { collectionsWritten, fake, fill, isHidden, loadSite, PRIYA, setOffline, submit, text, writesTo } from "./site";
import { pathOf } from "./fakes";

const FORM = "#inv-form";
const newPerson = {
  "inv-name": "Kenji Tanaka",
  "inv-email": "Kenji@Example.com",
  "inv-phone": "090-0000-0000",
  "inv-city": "Osaka",
  "inv-vouch": "Friend of Priya",
  "inv-book": "Norwegian Wood"
};

describe("Join the Circle form (submitInviteRequest)", () => {
  beforeEach(loadSite);

  it("issues the next Member ID and records it everywhere it's needed", async () => {
    fill(newPerson);
    await submit("submitInviteRequest", FORM);

    expect(collectionsWritten()).toEqual(["member_directory", "member_emails", "members", "meta"]);
    expect(text("inv-issued-id")).toBe("BC-KENJ-003");
    expect(isHidden("inv-issued-box")).toBe(false);
    expect(writesTo("books")).toHaveLength(0);
  });

  it("reserves the email by its hash and keeps the plain email out of the public directory", async () => {
    fill(newPerson);
    await submit("submitInviteRequest", FORM);

    const hash = await emailKey("kenji@example.com");
    expect(writesTo("member_emails")[0].path).toBe(pathOf("member_emails", hash));

    const dir = writesTo("member_directory")[0];
    expect(dir.path).toBe(pathOf("member_directory", "BC-KENJ-003"));
    expect(dir.data).toMatchObject({ memberId: "BC-KENJ-003", name: "Kenji Tanaka", emailHash: hash });
    expect(dir.data).not.toHaveProperty("email");
  });

  it("sends the welcome email only after the ID is active", async () => {
    fill(newPerson);
    await submit("submitInviteRequest", FORM);

    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]).toMatchObject({
      templateId: "tpl-welcome",
      params: { to_email: "kenji@example.com", member_id: "BC-KENJ-003" }
    });
    const order = fake.writes.map((w) => w.path.split("/")[4]);
    expect(order.indexOf("member_directory")).toBeLessThan(order.indexOf("members"));
  });

  it("refuses an email that's already registered, without revealing who has it", async () => {
    fill({ ...newPerson, "inv-email": PRIYA.email });
    await submit("submitInviteRequest", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(fake.emails).toHaveLength(0);
    expect(text("inv-error")).toMatch(/couldn't create a new Member ID/);
    expect(text("inv-error")).not.toContain(PRIYA.id);
    expect(isHidden("inv-issued-box")).toBe(true);
  });

  it("skips a number that's already taken (e.g. after a counter reset)", async () => {
    fake.store.set(pathOf("member_directory", "BC-KENJ-003"), { memberId: "BC-KENJ-003", name: "Old", emailHash: "x" });
    fill(newPerson);
    await submit("submitInviteRequest", FORM);

    expect(text("inv-issued-id")).toBe("BC-KENJ-004");
  });

  it("uses READ to fill short names", async () => {
    fill({ ...newPerson, "inv-name": "Al", "inv-email": "al@example.com" });
    await submit("submitInviteRequest", FORM);

    expect(text("inv-issued-id")).toBe("BC-ALRE-003");
  });

  it("issues no ID and sends no email when activating the ID fails", async () => {
    fill(newPerson);
    fake.failWrite = (_op, path) => (path.includes("/member_directory/") ? Object.assign(new Error("x"), { code: "unavailable" }) : null);
    await submit("submitInviteRequest", FORM);

    expect(writesTo("members")).toHaveLength(0);
    expect(fake.emails).toHaveLength(0);
    expect(isHidden("inv-issued-box")).toBe(true);
    expect(isHidden("inv-error")).toBe(false);
  });

  it("tells the visitor they're offline and saves nothing", async () => {
    fill(newPerson);
    setOffline();
    await submit("submitInviteRequest", FORM);

    expect(fake.writes).toHaveLength(0);
    expect(text("inv-error")).toMatch(/offline/);
  });
});

describe("After Log out", () => {
  beforeEach(loadSite);

  it("Join and Log in start empty: no Member ID or email from the account that logged out", async () => {
    fill(newPerson);
    await submit("submitInviteRequest", FORM);
    expect(text("inv-issued-id")).toBe("BC-KENJ-003");
    // Log in with the new ID (the success box's button), then Log out.
    (window as any).loginWithIssuedId();
    await submit("submitLogin", "#login-form");
    expect(document.body.classList.contains("is-member")).toBe(true);
    await (window as any).logoutMember();

    expect(isHidden("inv-issued-box")).toBe(true);
    expect(isHidden("inv-form")).toBe(false);
    expect(text("inv-issued-id")).toBe("");
    expect((document.getElementById("inv-name") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("login-member-id") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("login-email") as HTMLInputElement).value).toBe("");
  });
});
