// Firestore security rules tests. They run against the local Firestore
// emulator (needs Java), not the real database: npm run test:rules
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, writeBatch, serverTimestamp, deleteField, collection, getDocs } from "firebase/firestore";
import { describe, it, beforeAll, beforeEach, afterAll } from "vitest";

const D = "artifacts/book-and-chai-japan/public/data";
const h = (e) => createHash("sha256").update(e.trim().toLowerCase()).digest("hex");
const PRIYA = { id: "BC-PRIY-001", email: "priya@example.com", name: "Priya" };
const VARUN = { id: "BC-VARU-002", email: "varun@example.com", name: "Varun" };
let env;
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-book-and-chai", firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 } });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    for (const m of [PRIYA, VARUN]) await setDoc(doc(db, D, "member_directory", m.id), { memberId: m.id, name: m.name, emailHash: h(m.email), createdAt: 1 });
    await setDoc(doc(db, D, "books", "lend-1"), { id: "lend-1", title: "T", author: "A", tier: "lend", owner: "Priya", status: "Available", note: "", createdAt: 1 });
    await setDoc(doc(db, D, "book_contacts", "lend-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    await setDoc(doc(db, D, "books", "pass-1"), { id: "pass-1", title: "T", author: "A", tier: "pass-along", owner: "Varun", status: "Borrowed", note: "", createdAt: 1 });
    await setDoc(doc(db, D, "book_contacts", "pass-1"), { ownerMemberId: VARUN.id, ownerEmail: VARUN.email, updatedAt: 1 });
    // legacy book
    await setDoc(doc(db, D, "books", "old-1"), { id: "old-1", title: "T", author: "A", tier: "lend", owner: "Priya", ownerEmail: PRIYA.email, ownerMemberId: PRIYA.id, borrowerEmail: "", status: "Available", note: "", createdAt: 1 });
  });
});
const as = (uid) => env.authenticatedContext(uid).firestore();
const admin = () => env.authenticatedContext("admin", { email: "bookandchai.circle@gmail.com" }).firestore();
const login = (db, uid, m, email = m.email) => setDoc(doc(db, D, "member_sessions", uid), { memberId: m.id, email, verifiedAt: serverTimestamp() });

describe("sessions", () => {
  it("needs matching email", async () => {
    await assertFails(login(as("u1"), "u1", PRIYA, "wrong@x.com"));
    await assertSucceeds(login(as("u1"), "u1", PRIYA));
  });
  it("cannot write someone else's session", async () => {
    await assertFails(login(as("u1"), "u2", PRIYA));
  });
  it("others can't read it", async () => {
    await login(as("u1"), "u1", PRIYA);
    await assertFails(getDoc(doc(as("u2"), D, "member_sessions", "u1")));
    await assertSucceeds(getDoc(doc(as("u1"), D, "member_sessions", "u1")));
  });
});
describe("book_contacts", () => {
  it("unverified visitor can't read, verified member can get one, nobody lists", async () => {
    await assertFails(getDoc(doc(as("u1"), D, "book_contacts", "lend-1")));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), D, "book_contacts", "lend-1")));
    await login(as("u1"), "u1", VARUN);
    await assertSucceeds(getDoc(doc(as("u1"), D, "book_contacts", "lend-1")));
    await assertFails(getDocs(collection(as("u1"), D, "book_contacts")));
    await assertSucceeds(getDocs(collection(admin(), D, "book_contacts")));
  });
});
describe("add book", () => {
  const book = (id) => ({ id, title: "T", author: "A", tier: "lend", genre: "Lend · 30d", city: "Tokyo", owner: "Priya", status: "Available", coverBg: "x", note: "n", createdAt: 1, lastEvent: "listed", lastEventAt: serverTimestamp() });
  it("works as a batch with own contacts", async () => {
    const db = as("u1"); await login(db, "u1", PRIYA);
    const b = writeBatch(db);
    b.set(doc(db, D, "books", "n1"), book("n1"));
    b.set(doc(db, D, "book_contacts", "n1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    await assertSucceeds(b.commit());
  });
  it("fails without a session, with someone else's contacts, with ownerEmail on the book, or without contacts", async () => {
    const db = as("u1");
    let b = writeBatch(db);
    b.set(doc(db, D, "books", "n1"), book("n1"));
    b.set(doc(db, D, "book_contacts", "n1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    await assertFails(b.commit());
    await login(db, "u1", PRIYA);
    b = writeBatch(db);
    b.set(doc(db, D, "books", "n2"), book("n2"));
    b.set(doc(db, D, "book_contacts", "n2"), { ownerMemberId: VARUN.id, ownerEmail: VARUN.email, updatedAt: 1 });
    await assertFails(b.commit());
    b = writeBatch(db);
    b.set(doc(db, D, "books", "n3"), { ...book("n3"), ownerEmail: PRIYA.email });
    b.set(doc(db, D, "book_contacts", "n3"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    await assertFails(b.commit());
    await assertFails(setDoc(doc(db, D, "books", "n4"), book("n4")));
    // contacts can't be overwritten for an existing book
    await assertFails(setDoc(doc(db, D, "book_contacts", "lend-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 }));
  });
});
describe("status changes", () => {
  it("any member may request; only owner may move Lend book otherwise", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(updateDoc(doc(as("anon"), D, "books", "lend-1"), { status: "Requested" }));
    await assertSucceeds(updateDoc(doc(v, D, "books", "lend-1"), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(v, D, "books", "lend-1"), { lastEvent: "waitlisted", lastEventAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { status: "Borrowed" }));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(updateDoc(doc(p, D, "books", "lend-1"), { status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(p, D, "books", "lend-1"), { ownerEmail: "x@y.z" }));
  });
  it("pass along handover moves contacts in the same batch", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    // contacts alone fails
    await assertFails(setDoc(doc(p, D, "book_contacts", "pass-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 2 }));
    // owner change without contacts fails
    await assertFails(updateDoc(doc(p, D, "books", "pass-1"), { status: "Available", owner: "Priya" }));
    const b = writeBatch(p);
    b.update(doc(p, D, "books", "pass-1"), { status: "Available", owner: "Priya", lastEvent: "available", lastEventAt: serverTimestamp() });
    b.set(doc(p, D, "book_contacts", "pass-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 2 });
    await assertSucceeds(b.commit());
    // can't claim with someone else's email
    const v = as("v"); await login(v, "v", VARUN);
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "pass-1"), { status: "Borrowed" }));
    const b2 = writeBatch(v);
    b2.update(doc(v, D, "books", "pass-1"), { status: "Available", owner: "Varun" });
    b2.set(doc(v, D, "book_contacts", "pass-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 3 });
    await assertFails(b2.commit());
  });
  it("pass along mark available without handover (owner unchanged) works", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(updateDoc(doc(v, D, "books", "pass-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() }));
  });
});
describe("migration by admin", () => {
  it("admin can move legacy fields", async () => {
    const a = admin();
    await assertSucceeds(setDoc(doc(a, D, "book_contacts", "old-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 }));
    await assertSucceeds(updateDoc(doc(a, D, "books", "old-1"), { ownerEmail: deleteField(), ownerMemberId: deleteField(), borrowerEmail: deleteField() }));
  });
});
describe("requests and confirmations still work", () => {
  it("request create", async () => {
    const v = as("v");
    await assertSucceeds(setDoc(doc(v, D, "requests", "r1"), { bookId: "lend-1", bookTitle: "T", tier: "lend", owner: "Priya", ownerEmail: PRIYA.email, requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, handoff: "h", station: "s", type: "Request", requestEmailSent: true, requestEmailError: "", formspreeLogged: false, createdAt: 1 }));
  });
});
