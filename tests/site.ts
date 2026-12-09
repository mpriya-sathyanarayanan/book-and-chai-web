// Loads the real index.html and src/main.ts into jsdom, on top of the fakes.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { emailKey } from "../src/emailKey";
import { fake, pathOf, putDoc, resetFake, collectionOf } from "./fakes";

const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");
const body = html.slice(html.indexOf("<body"), html.lastIndexOf("</body>") + 7).replace(/<script[\s\S]*?<\/script>/g, "");

export const PRIYA = { id: "BC-PRIY-001", name: "Priya", email: "priya@example.com" };
export const VARUN = { id: "BC-VARU-002", name: "Varun", email: "varun@example.com" };

/** Two members, a Lend book owned by Priya and a Pass Along book held by Varun. */
export async function seedCircle() {
  const seed: Record<string, Record<string, unknown>> = {
    [pathOf("meta", "circle_stats")]: { memberCount: 2, updatedAt: 1 },
    [pathOf("books", "lend-1")]: {
      id: "lend-1", title: "The Psychology of Money", author: "Morgan Housel", tier: "lend", city: "Yokohama",
      owner: PRIYA.name,
      status: "Available", note: "Clean copy", createdAt: 2
    },
    [pathOf("books", "pass-1")]: {
      id: "pass-1", title: "Ikigai", author: "Héctor García", tier: "pass-along", city: "Tokyo",
      owner: VARUN.name,
      status: "Available", note: "Happy to pass on", createdAt: 1
    }
  };
  // Owner email and Member ID are private (book_contacts), not on the public books.
  seed[pathOf("book_contacts", "lend-1")] = { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 2 };
  seed[pathOf("book_contacts", "pass-1")] = { ownerMemberId: VARUN.id, ownerEmail: VARUN.email, updatedAt: 1 };
  for (const m of [PRIYA, VARUN]) {
    seed[pathOf("member_directory", m.id)] = { memberId: m.id, name: m.name, emailHash: await emailKey(m.email), createdAt: 1 };
    seed[pathOf("member_emails", await emailKey(m.email))] = { createdAt: 1 };
  }
  resetFake(seed);
}

let loaded = false;

/** Load the page once per test file; later calls just reset the page and data. */
export async function loadSite() {
  history.replaceState(null, "", "/");
  document.body.outerHTML = body;
  localStorage.clear();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  await seedCircle();
  if (!loaded) {
    await import("../src/main.ts");
    loaded = true;
  }
  document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  await settle();
}

/** Let pending promises (sign-in, snapshot, renders) finish. */
export async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

export function setOffline() {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
}

export function fill(values: Record<string, string>) {
  for (const [id, value] of Object.entries(values)) {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) throw new Error(`No field #${id} on the page`);
    el.value = value;
  }
}

/** Call a form's submit handler the way the page does (onsubmit="handler(event)"). */
export async function submit(handler: string, formSelector: string) {
  const form = document.querySelector(formSelector) as HTMLFormElement;
  if (!form) throw new Error(`No form ${formSelector}`);
  const event = { preventDefault() {}, target: form };
  await (window as unknown as Record<string, (e: unknown) => Promise<void>>)[handler](event);
  await settle();
}

export const writesTo = (collection: string) => fake.writes.filter((w) => collectionOf(w.path) === collection);
/** Collections written, leaving out member_sessions (written by every successful ID + email check). */
export const collectionsWritten = () =>
  [...new Set(fake.writes.map((w) => collectionOf(w.path)))].filter((c) => c !== "member_sessions").sort();
/** Writes other than the member_sessions record. */
export const savedWrites = () => fake.writes.filter((w) => collectionOf(w.path) !== "member_sessions");
export const text = (id: string) => document.getElementById(id)?.textContent?.trim() || "";
export const isHidden = (id: string) => document.getElementById(id)?.classList.contains("hidden") ?? true;
export { fake };

/**
 * Save a request the way the request form does: the full record (requester
 * only), the owner's view (name and handoff) and, for a Request, the
 * requester's email record. Owner fields in older test data are dropped.
 */
export function putRequest(id: string, data: Record<string, unknown>) {
  const { ownerEmail, ownerMemberId, ...full } = data;
  void ownerEmail;
  void ownerMemberId;
  putDoc(pathOf("requests", id), full);
  const view: Record<string, unknown> = {
    bookId: full.bookId, bookTitle: full.bookTitle, type: full.type, requesterName: full.requesterName,
    handoff: full.handoff || "", station: full.station || "", createdAt: full.createdAt
  };
  if (full.requestedAt) view.requestedAt = full.requestedAt;
  if (full.cancelledAt) view.cancelledAt = full.cancelledAt;
  putDoc(pathOf("owner_requests", id), view);
  if (full.type === "Request") {
    putDoc(pathOf("request_contacts", id), { bookId: full.bookId, requesterContact: full.requesterContact, requestedAt: full.requestedAt || full.createdAt });
  }
}
