// Firestore security rules tests. They run against the local Firestore
// emulator (needs Java), not the real database: npm run test:rules
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, deleteField, collection, getDocs, query, where, Timestamp } from "firebase/firestore";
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
  it("only the book's owner and the organizer can read it", async () => {
    await assertFails(getDoc(doc(as("u1"), D, "book_contacts", "lend-1")));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), D, "book_contacts", "lend-1")));
    // A logged-in member who doesn't own the book can't read the owner's email or ID.
    await login(as("u1"), "u1", VARUN);
    await assertFails(getDoc(doc(as("u1"), D, "book_contacts", "lend-1")));
    await assertFails(getDocs(collection(as("u1"), D, "book_contacts")));
    await assertFails(getDocs(query(collection(as("u1"), D, "book_contacts"), where("ownerMemberId", "==", PRIYA.id))));
    // The owner can.
    await login(as("p"), "p", PRIYA);
    await assertSucceeds(getDoc(doc(as("p"), D, "book_contacts", "lend-1")));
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
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() }));
    await assertSucceeds(addRequest(writeBatch(v), v, "r1").commit());
    // Joining a waitlist doesn't touch the book (its step goes with the request).
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { lastEvent: "waitlisted", lastEventAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { status: "Borrowed" }));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(updateDoc(doc(p, D, "books", "lend-1"), { status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(p, D, "books", "lend-1"), { ownerEmail: "x@y.z" }));
  });
  it("only the recorded recipient can claim a Pass Along handoff", async () => {
    const reader = as("p"); await login(reader, "p", PRIYA);
    const holder = as("v"); await login(holder, "v", VARUN);
    const contacts = { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 2, holderSince: serverTimestamp() };
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "pass-1"), {
      status: "Requested", lastEvent: "requested", lastEventAt: Timestamp.fromMillis(1000)
    }));
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "requests", "r-pass"), {
      bookId: "pass-1", type: "Request", requesterMemberId: PRIYA.id, requestedAt: Timestamp.fromMillis(1000)
    }));
    const move = (db) => updateDoc(doc(db, D, "books", "pass-1"), {
      status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp()
    });
    await assertFails(move(reader));
    await assertFails(move(holder));
    const handover = writeBatch(holder);
    handover.update(doc(holder, D, "books", "pass-1"), {
      status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp()
    });
    handover.update(doc(holder, D, "book_contacts", "pass-1"), { handoverRequestId: "r-pass" });
    await assertSucceeds(handover.commit());

    await assertFails(setDoc(doc(reader, D, "book_contacts", "pass-1"), { ...contacts, ownerEmail: VARUN.email }));
    await assertFails(updateDoc(doc(reader, D, "books", "pass-1"), { owner: PRIYA.name }));
    const claim = writeBatch(reader);
    claim.set(doc(reader, D, "book_contacts", "pass-1"), contacts);
    claim.update(doc(reader, D, "books", "pass-1"), { owner: PRIYA.name });
    await assertSucceeds(claim.commit());
    await assertFails(updateDoc(doc(holder, D, "books", "pass-1"), { status: "Available" }));
    await assertSucceeds(updateDoc(doc(reader, D, "books", "pass-1"), {
      status: "Available", lastEvent: "available", lastEventAt: serverTimestamp()
    }));
  });

  it("a Pass Along request changes availability only with its matching request", async () => {
    const reader = as("p"); await login(reader, "p", PRIYA);
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "pass-1"), { status: "Available" }));
    await assertFails(updateDoc(doc(reader, D, "books", "pass-1"), {
      status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp()
    }));
    const batch = writeBatch(reader);
    addRequest(batch, reader, "pass-request", { bookId: "pass-1", tier: "pass-along",
      requesterMemberId: PRIYA.id, requesterName: PRIYA.name, requesterContact: PRIYA.email });
    batch.set(ev(reader, "pass-1", "requested"), { type: "requested", at: serverTimestamp() });
    await assertSucceeds(batch.commit());
    await assertFails(getDoc(doc(reader, D, "book_request_links", "pass-1")));
  });

  it("lets a recorded recipient claim and relist a Pass Along book together", async () => {
    const reader = as("p"); await login(reader, "p", PRIYA);
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "requests", "handed-over"), { bookId: "pass-1", type: "Request", requesterMemberId: PRIYA.id });
      await updateDoc(doc(db, D, "book_contacts", "pass-1"), { handoverRequestId: "handed-over" });
    });
    const batch = writeBatch(reader);
    batch.update(doc(reader, D, "books", "pass-1"), {
      status: "Available", owner: PRIYA.name, lastEvent: "available",
      lastEventAt: serverTimestamp(), availableAt: serverTimestamp()
    });
    batch.set(doc(reader, D, "book_contacts", "pass-1"), {
      ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 2, holderSince: serverTimestamp()
    });
    batch.set(ev(reader, "pass-1", "relisted"), { type: "passed_along", at: serverTimestamp() });
    await assertSucceeds(batch.commit());
  });

  it("keeps a legacy Pass Along listing with its recorded holder", async () => {
    const reader = as("p"); await login(reader, "p", PRIYA);
    await assertFails(updateDoc(doc(reader, D, "books", "pass-1"), {
      status: "Available", lastEvent: "available", lastEventAt: serverTimestamp()
    }));
  });
  it("pass along mark available without handover (owner unchanged) works", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(updateDoc(doc(v, D, "books", "pass-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() }));
  });
});
describe("migration by admin", () => {
  it("admin splits an older request and takes the owner's details off it", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "requests", "old-r"), { bookId: "lend-1", bookTitle: "T", ownerEmail: PRIYA.email, ownerMemberId: PRIYA.id, requesterMemberId: VARUN.id, requesterContact: VARUN.email, requesterName: "Varun", type: "Request", createdAt: 1, requestedAt: Timestamp.now() }));
    const a = admin();
    await assertSucceeds(setDoc(doc(a, D, "owner_requests", "old-r"), { bookId: "lend-1", bookTitle: "T", type: "Request", requesterName: "Varun", handoff: "", station: "", createdAt: 1 }));
    await assertSucceeds(setDoc(doc(a, D, "request_contacts", "old-r"), { bookId: "lend-1", requesterContact: VARUN.email, requestedAt: Timestamp.now() }));
    await assertSucceeds(updateDoc(doc(a, D, "requests", "old-r"), { ownerEmail: deleteField(), ownerMemberId: deleteField() }));
  });
  it("admin can move legacy fields", async () => {
    const a = admin();
    await assertSucceeds(setDoc(doc(a, D, "book_contacts", "old-1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 }));
    await assertSucceeds(updateDoc(doc(a, D, "books", "old-1"), { ownerEmail: deleteField(), ownerMemberId: deleteField(), borrowerEmail: deleteField() }));
  });
});
// The three records the site writes for one request (see the rules).
const reqData = (over = {}) => ({ bookId: "lend-1", bookTitle: "T", tier: "lend", owner: "Priya", requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, handoff: "h", station: "s", type: "Request", createdAt: 1, requestedAt: serverTimestamp(), ...over });
const ownerView = (r) => ({ bookId: r.bookId, bookTitle: r.bookTitle, type: r.type, requesterName: r.requesterName, handoff: r.handoff, station: r.station, createdAt: r.createdAt, requestedAt: serverTimestamp() });
// Adds a request (and for a Request, the book move to Requested) to a batch.
const addRequest = (b, db, id, over = {}, { contact = true, view = true, move = true, mark = true, link = true } = {}) => {
  const r = reqData(over);
  if (r.type === "Request" && move) {
    b.update(doc(db, D, "books", r.bookId), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() });
    if (link) b.set(doc(db, D, "book_request_links", r.bookId), { requestId: id });
  }
  b.set(doc(db, D, "requests", id), r);
  if (view) b.set(doc(db, D, "owner_requests", id), ownerView(r));
  if (r.type === "Request" && contact) b.set(doc(db, D, "request_contacts", id), { bookId: r.bookId, requesterContact: r.requesterContact, requestedAt: serverTimestamp() });
  // A waitlist entry also writes the member's mark for this round (PR #74).
  if (r.type === "Waitlist" && mark) b.set(doc(db, D, "waitlist_marks", `${r.bookId}_${r.requesterMemberId}`), { bookId: r.bookId, memberId: r.requesterMemberId, requestId: id, at: serverTimestamp() });
  return b;
};
const confData = (over = {}) => ({ bookId: "lend-1", bookTitle: "T", tier: "lend", actionType: "flag-checkin", followUpRequired: true, followUpNote: "", newStatus: "Available", verifiedByEmail: VARUN.email, memberId: VARUN.id, recipientEmail: "", confirmedAt: 1, ...over });
// Every field of every document, as plain text, to look for Member IDs and emails.
const allText = (snaps) => JSON.stringify(snaps.map((d) => d.data()));
const ev = (db, bookId, id) => doc(db, D, "books", bookId, "events", id);

describe("member login sessions", () => {
  it("expire after 30 days", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "member_sessions", "old"), { memberId: PRIYA.id, email: PRIYA.email, verifiedAt: Timestamp.fromMillis(Date.now() - 31 * 86400000) }));
    await assertFails(getDoc(doc(as("old"), D, "book_contacts", "lend-1")));
    await login(as("old"), "old", PRIYA);
    await assertSucceeds(getDoc(doc(as("old"), D, "book_contacts", "lend-1")));
  });
  it("can be deleted by the member (log out)", async () => {
    const { deleteDoc } = await import("firebase/firestore");
    await login(as("u1"), "u1", PRIYA);
    await assertSucceeds(deleteDoc(doc(as("u1"), D, "member_sessions", "u1")));
  });
});

describe("My page reads", () => {
  it("lists only my own book records", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(getDocs(query(collection(p, D, "book_contacts"), where("ownerMemberId", "==", PRIYA.id))));
    await assertFails(getDocs(query(collection(p, D, "book_contacts"), where("ownerMemberId", "==", VARUN.id))));
    await assertFails(getDocs(collection(p, D, "book_contacts")));
    await assertFails(getDocs(query(collection(as("anon"), D, "book_contacts"), where("ownerMemberId", "==", PRIYA.id))));
  });
});

describe("requests keep contact details private", () => {
  it.each(["Request", "Waitlist"])("rejects an owner's %s for their own book", async (type) => {
    const p = as("p");
    await login(p, "p", PRIYA);
    if (type === "Waitlist") {
      await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Borrowed" }));
    }
    const batch = writeBatch(p);
    addRequest(batch, p, "own-request", { type, requesterMemberId: PRIYA.id, requesterContact: PRIYA.email, requesterName: PRIYA.name });
    batch.set(ev(p, "lend-1", "own-request"), { type: type === "Waitlist" ? "waitlisted" : "requested", at: serverTimestamp() });
    await assertFails(batch.commit());
  });
  it("a member requests a book in one batch: the book move and the three records", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    // As the site sends it: with the history step too.
    const b = addRequest(writeBatch(v), v, "r1");
    b.set(ev(v, "lend-1", "r1"), { type: "requested", at: serverTimestamp() });
    await assertSucceeds(b.commit());
    // And a waitlist entry while it's Requested, with its step.
    const a = as("a2");
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "member_directory", "BC-AIKO-003"), { memberId: "BC-AIKO-003", name: "Aiko", emailHash: h("aiko@example.com"), createdAt: 1 }));
    await login(a, "a2", { id: "BC-AIKO-003", email: "aiko@example.com" });
    const w = addRequest(writeBatch(a), a, "w1", { type: "Waitlist", requesterMemberId: "BC-AIKO-003", requesterContact: "aiko@example.com", requesterName: "Aiko" });
    w.set(ev(a, "lend-1", "w1"), { type: "waitlisted", at: serverTimestamp() });
    await assertSucceeds(w.commit());
  });
  it("needs a session, the member's own ID and email, and all three records", async () => {
    const anon = as("anon");
    await assertFails(addRequest(writeBatch(anon), anon, "r1").commit());
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(addRequest(writeBatch(v), v, "r1", { requesterMemberId: PRIYA.id }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", { requesterContact: PRIYA.email }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", {}, { view: false }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", {}, { contact: false }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", {}, { move: false }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", {}, { link: false }).commit());
    await assertFails(setDoc(doc(v, D, "requests", "r1"), reqData()));
  });
  it("owner emails and Member IDs can't be copied onto a request", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(addRequest(writeBatch(v), v, "r1", { ownerEmail: PRIYA.email }).commit());
    await assertFails(addRequest(writeBatch(v), v, "r1", { ownerMemberId: PRIYA.id }).commit());
    const b = writeBatch(v);
    b.set(doc(v, D, "requests", "w1"), reqData({ type: "Waitlist" }));
    b.set(doc(v, D, "owner_requests", "w1"), { ...ownerView(reqData({ type: "Waitlist" })), requesterContact: VARUN.email });
    await assertFails(b.commit());
  });
  it("the owner's view must match the request", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    const b = writeBatch(v);
    b.set(doc(v, D, "requests", "w1"), reqData({ type: "Waitlist" }));
    b.set(doc(v, D, "owner_requests", "w1"), { ...ownerView(reqData({ type: "Waitlist" })), bookId: "pass-1" });
    await assertFails(b.commit());
  });
  it("the requester reads their own full request; the owner reads names only", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await addRequest(writeBatch(v), v, "r1").commit();
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(getDocs(query(collection(v, D, "requests"), where("requesterMemberId", "==", VARUN.id))));
    // The owner can't read the full request (requester's ID and email).
    await assertFails(getDoc(doc(p, D, "requests", "r1")));
    await assertFails(getDocs(query(collection(p, D, "requests"), where("bookId", "==", "lend-1"))));
    await assertFails(getDocs(query(collection(p, D, "requests"), where("requesterMemberId", "==", VARUN.id))));
    // The owner's view has no IDs or emails.
    const views = await assertSucceeds(getDocs(query(collection(p, D, "owner_requests"), where("bookId", "==", "lend-1"))));
    const text = allText(views.docs);
    if (!text.includes("Varun") || text.includes(VARUN.id) || text.includes(VARUN.email) || text.includes(PRIYA.id)) throw new Error("owner view leaks: " + text);
    // Other members and visitors see nothing.
    await assertFails(getDocs(query(collection(as("anon"), D, "owner_requests"), where("bookId", "==", "lend-1"))));
    await assertFails(getDocs(query(collection(v, D, "owner_requests"), where("bookId", "==", "lend-1"))));
    await assertFails(getDocs(collection(p, D, "owner_requests")));
  });
  it("the owner gets the requester's email only while that request is live", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await addRequest(writeBatch(v), v, "r1").commit();
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(getDoc(doc(p, D, "request_contacts", "r1")));
    await assertFails(getDoc(doc(v, D, "request_contacts", "r1"))); // not the owner
    await assertFails(getDocs(query(collection(p, D, "request_contacts"), where("bookId", "==", "lend-1"))));
    // Handed over: the request is no longer live.
    await updateDoc(doc(p, D, "books", "lend-1"), { status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp() });
    await assertFails(getDoc(doc(p, D, "request_contacts", "r1")));
  });
  it("a request that fell through no longer shows its email", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await addRequest(writeBatch(v), v, "r1").commit();
    const p = as("p"); await login(p, "p", PRIYA);
    await updateDoc(doc(p, D, "books", "lend-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() });
    await assertFails(getDoc(doc(p, D, "request_contacts", "r1")));
  });
  it("waitlist entries have no email record at all", async () => {
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Borrowed" }));
    const v = as("v"); await login(v, "v", VARUN);
    const b = writeBatch(v);
    addRequest(b, v, "w1", { type: "Waitlist" });
    b.set(doc(v, D, "request_contacts", "w1"), { bookId: "lend-1", requesterContact: VARUN.email, requestedAt: serverTimestamp() });
    await assertFails(b.commit());
  });
  it("confirmations: only the organizer reads them", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(setDoc(doc(v, D, "confirmations", "c1"), confData()));
    await assertFails(setDoc(doc(v, D, "confirmations", "c2"), confData({ ownerMemberId: PRIYA.id })));
    await assertFails(setDoc(doc(v, D, "confirmations", "c3"), confData({ memberId: PRIYA.id, verifiedByEmail: PRIYA.email })));
    // Only the owner records a borrower's email.
    await assertFails(setDoc(doc(v, D, "confirmations", "c4"), confData({ recipientEmail: "x@y.z" })));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(setDoc(doc(p, D, "confirmations", "c5"), confData({ memberId: PRIYA.id, verifiedByEmail: PRIYA.email, actionType: "mark-borrowed", recipientEmail: VARUN.email })));
    await assertFails(getDoc(doc(p, D, "confirmations", "c1")));
    await assertFails(getDocs(query(collection(p, D, "confirmations"), where("bookId", "==", "lend-1"))));
    await assertFails(getDoc(doc(v, D, "confirmations", "c1")));
    await assertSucceeds(getDoc(doc(admin(), D, "confirmations", "c1")));
  });
});

describe("status reports (checkin_notes)", () => {
  const report = (db, id, over = {}, note = { bookId: "lend-1", note: "I think it's out", at: serverTimestamp() }) => {
    const b = writeBatch(db);
    b.set(doc(db, D, "confirmations", id), confData({ actionType: "checkin_flag", followUpNote: "I think it's out", ...over }));
    if (note) b.set(doc(db, D, "checkin_notes", id), note);
    b.set(ev(db, "lend-1", id), { type: "checkin", at: serverTimestamp() });
    return b.commit();
  };
  it("a member can write a note; only the organizer can read the archived copy", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(report(v, "k1"));
    const p = as("p"); await login(p, "p", PRIYA);
    const snap = await assertSucceeds(getDocs(query(collection(admin(), D, "checkin_notes"), where("bookId", "==", "lend-1"))));
    const text = allText(snap.docs);
    if (!text.includes("I think it's out") || text.includes(VARUN.id) || text.includes(VARUN.email)) throw new Error(text);
    await assertFails(getDocs(query(collection(v, D, "checkin_notes"), where("bookId", "==", "lend-1"))));
    await assertFails(getDoc(doc(p, D, "checkin_notes", "k1")));
    await assertFails(getDocs(query(collection(p, D, "checkin_notes"), where("bookId", "==", "lend-1"))));
  });
  it("must go with the member's own report, and carry no names or emails", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(doc(v, D, "checkin_notes", "k2"), { bookId: "lend-1", note: "x", at: serverTimestamp() }));
    await assertFails(report(v, "k3", {}, { bookId: "lend-1", note: "x", at: serverTimestamp(), who: VARUN.email }));
    await assertFails(report(v, "k4", {}, { bookId: "pass-1", note: "x", at: serverTimestamp() }));
  });
});

describe("archived reports after a Pass Along handoff", () => {
  it("keeps a report with its reporter and organizer when the book changes hands", async () => {
    const reporter = as("p"); await login(reporter, "p", PRIYA);
    const originalHolder = as("v"); await login(originalHolder, "v", VARUN);
    const nextHolder = as("a");
    const member = { id: "BC-AIKO-003", email: "aiko@example.com", name: "Aiko" };
    const bookId = "pass-1";
    const id = "old-report";
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "member_directory", member.id), {
        memberId: member.id, name: member.name, emailHash: h(member.email), createdAt: 1
      });
      await setDoc(doc(db, D, "my_reports", id), { bookId, memberId: PRIYA.id });
      await setDoc(doc(db, D, "reports", id), {
        bookId, state: "open", messages: [{ from: "member", text: "Original report", at: 1 }]
      });
      await setDoc(doc(db, D, "checkin_notes", id), { bookId, note: "Original note", at: Timestamp.fromMillis(1) });
    });
    await login(nextHolder, "a", member);
    await assertFails(getDoc(doc(originalHolder, D, "reports", id)));
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "book_contacts", bookId), {
      ownerMemberId: member.id, ownerEmail: member.email, holderSince: Timestamp.now()
    }));
    await assertFails(getDoc(doc(nextHolder, D, "reports", id)));
    await assertFails(getDoc(doc(nextHolder, D, "checkin_notes", id)));
    await assertFails(updateDoc(doc(nextHolder, D, "reports", id), {
      state: "resolved", resolvedBy: "owner", resolvedAt: serverTimestamp(), updatedAt: serverTimestamp()
    }));
    await assertSucceeds(getDoc(doc(reporter, D, "reports", id)));
    await assertSucceeds(updateDoc(doc(reporter, D, "reports", id), {
      state: "resolved", resolvedBy: "member", resolvedAt: serverTimestamp(), updatedAt: serverTimestamp()
    }));
    await assertSucceeds(getDoc(doc(admin(), D, "reports", id)));
    await assertSucceeds(getDoc(doc(admin(), D, "checkin_notes", id)));
  });
});

describe("mail helper log", () => {
  it("members can't read or write it (only the helper, as the circle Gmail, can)", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(doc(v, D, "mail_log", "request_r1"), { sentAt: serverTimestamp() }));
    await assertFails(getDoc(doc(v, D, "mail_log", "request_r1")));
  });
});

describe("emails sent per day (email_counts)", () => {
  it("only the organizer reads them; nobody writes them from a browser", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "email_counts", "20261211"), { emails: 3, recipients: 4 }));
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(getDoc(doc(v, D, "email_counts", "20261211")));
    await assertFails(setDoc(doc(v, D, "email_counts", "20261211"), { emails: 0 }));
    await assertSucceeds(getDoc(doc(admin(), D, "email_counts", "20261211")));
    await assertFails(setDoc(doc(admin(), D, "email_counts", "20261211"), { emails: 0 }));
  });
});

describe("no other member's Member ID can be read anywhere", () => {
  it("a logged-in member reading everything they're allowed to sees only their own ID", async () => {
    const AIKO = { id: "BC-AIKO-003", email: "aiko@example.com", name: "Aiko" };
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: h(AIKO.email), createdAt: 1 }));
    // Varun requests Priya's lend-1; Aiko joins the waitlist; Varun flags pass-1.
    const v = as("v"); await login(v, "v", VARUN);
    await addRequest(writeBatch(v), v, "r1").commit();
    await setDoc(doc(v, D, "confirmations", "c1"), confData());
    const a = as("a"); await login(a, "a", AIKO);
    const wb = writeBatch(a);
    addRequest(wb, a, "w1", { type: "Waitlist", requesterMemberId: AIKO.id, requesterContact: AIKO.email, requesterName: "Aiko" });
    await wb.commit();
    // Priya, the owner, reads all she can.
    const p = as("p"); await login(p, "p", PRIYA);
    const seen = [];
    const tryRead = async (fn) => { try { const r = await fn(); seen.push(...(r.docs || [r])); } catch {} };
    await tryRead(() => getDocs(query(collection(p, D, "owner_requests"), where("bookId", "==", "lend-1"))));
    await tryRead(() => getDoc(doc(p, D, "request_contacts", "r1")));
    await tryRead(() => getDoc(doc(p, D, "request_contacts", "w1")));
    await tryRead(() => getDocs(query(collection(p, D, "book_contacts"), where("ownerMemberId", "==", PRIYA.id))));
    for (const id of ["r1", "w1"]) await tryRead(() => getDoc(doc(p, D, "requests", id)));
    await tryRead(() => getDoc(doc(p, D, "confirmations", "c1")));
    await tryRead(() => getDoc(doc(p, D, "book_contacts", "pass-1")));
    await tryRead(() => getDoc(doc(p, D, "books", "lend-1")));
    await tryRead(() => getDocs(collection(p, D, "books", "lend-1", "events")));
    const text = allText(seen.filter((d) => d.exists?.() !== false));
    for (const other of [VARUN.id, AIKO.id]) if (text.includes(other)) throw new Error(`owner can read ${other}: ${text}`);
    if (text.includes(AIKO.email)) throw new Error("owner can read a waitlister's email");
    // Varun, the requester, reads all he can: never Priya's ID or email.
    const seenV = [];
    const tryV = async (fn) => { try { const r = await fn(); seenV.push(...(r.docs || [r])); } catch {} };
    await tryV(() => getDocs(query(collection(v, D, "requests"), where("requesterMemberId", "==", VARUN.id))));
    await tryV(() => getDoc(doc(v, D, "book_contacts", "lend-1")));
    await tryV(() => getDoc(doc(v, D, "request_contacts", "r1")));
    await tryV(() => getDocs(query(collection(v, D, "owner_requests"), where("bookId", "==", "lend-1"))));
    await tryV(() => getDoc(doc(v, D, "books", "lend-1")));
    const textV = allText(seenV.filter((d) => d.exists?.() !== false));
    if (textV.includes(PRIYA.id) || textV.includes(PRIYA.email) || textV.includes(AIKO.id)) throw new Error(`requester can read: ${textV}`);
  });
});

describe("book history (events)", () => {
  it("is public to read", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(ev(c.firestore(), "lend-1", "e0"), { type: "listed", at: Timestamp.now() }));
    await assertSucceeds(getDocs(collection(env.unauthenticatedContext().firestore(), D, "books", "lend-1", "events")));
  });
  it("a step must come with the matching book change", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(ev(v, "lend-1", "e1"), { type: "requested", at: serverTimestamp() }));
    let b = writeBatch(v);
    addRequest(b, v, "e1");
    b.set(ev(v, "lend-1", "e1"), { type: "requested", at: serverTimestamp() });
    await assertSucceeds(b.commit());
    // wrong type for the change
    b = writeBatch(v);
    addRequest(b, v, "e2", { type: "Waitlist" });
    b.set(ev(v, "lend-1", "e2"), { type: "handed_over", at: serverTimestamp() });
    await assertFails(b.commit());
    // extra fields (names, emails) are refused
    b = writeBatch(v);
    addRequest(b, v, "e3", { type: "Waitlist" });
    b.set(ev(v, "lend-1", "e3"), { type: "waitlisted", at: serverTimestamp(), who: VARUN.email });
    await assertFails(b.commit());
    // owner hands over, then marks returned
    const p = as("p"); await login(p, "p", PRIYA);
    b = writeBatch(p);
    b.update(doc(p, D, "books", "lend-1"), { status: "Borrowed", lastEvent: "borrowed", lastEventAt: serverTimestamp() });
    b.set(ev(p, "lend-1", "e4"), { type: "handed_over", at: serverTimestamp() });
    await assertSucceeds(b.commit());
    b = writeBatch(p);
    b.update(doc(p, D, "books", "lend-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() });
    b.set(ev(p, "lend-1", "e5"), { type: "passed_along", at: serverTimestamp() });
    await assertFails(b.commit()); // Lend books are returned, not passed along
    b = writeBatch(p);
    b.update(doc(p, D, "books", "lend-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() });
    b.set(ev(p, "lend-1", "e5"), { type: "returned", at: serverTimestamp() });
    await assertSucceeds(b.commit());
  });
  it("listing writes the first step with the book", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    const b = writeBatch(p);
    b.set(doc(p, D, "books", "n1"), { id: "n1", title: "T", author: "A", tier: "lend", genre: "g", city: "Tokyo", owner: "Priya", status: "Available", coverBg: "x", note: "n", createdAt: 1, lastEvent: "listed", lastEventAt: serverTimestamp() });
    b.set(doc(p, D, "book_contacts", "n1"), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    b.set(ev(p, "n1", "e1"), { type: "listed", at: serverTimestamp() });
    await assertSucceeds(b.commit());
  });
  it("a check-in step needs its status confirmation in the same batch", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(ev(v, "lend-1", "c9"), { type: "checkin", at: serverTimestamp() }));
    const b = writeBatch(v);
    b.set(doc(v, D, "confirmations", "c9"), confData());
    b.set(ev(v, "lend-1", "c9"), { type: "checkin", at: serverTimestamp() });
    await assertSucceeds(b.commit());
    // and only for that book
    const b2 = writeBatch(v);
    b2.set(doc(v, D, "confirmations", "c10"), confData());
    b2.set(ev(v, "pass-1", "c10"), { type: "checkin", at: serverTimestamp() });
    await assertFails(b2.commit());
  });
  it("a waitlist step needs the member's own waitlist request (same ID) in the same batch", async () => {
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Requested" }));
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(ev(v, "lend-1", "w1"), { type: "waitlisted", at: serverTimestamp() }));
    let b = writeBatch(v);
    addRequest(b, v, "w1", { type: "Waitlist" });
    b.set(ev(v, "lend-1", "w1"), { type: "waitlisted", at: serverTimestamp() });
    await assertSucceeds(b.commit());
    // the book is unchanged
    let book;
    await env.withSecurityRulesDisabled(async (c) => { book = (await getDoc(doc(c.firestore(), D, "books", "lend-1"))).data(); });
    if (book.lastEvent !== undefined || book.status !== "Requested") throw new Error("book changed");
    // not with an existing request, a Request (not Waitlist), another book's request, or someone else's
    await assertFails(setDoc(ev(v, "lend-1", "w1"), { type: "waitlisted", at: serverTimestamp() }));
    b = writeBatch(v);
    addRequest(b, v, "w2", { type: "Request" });
    b.set(ev(v, "lend-1", "w2"), { type: "waitlisted", at: serverTimestamp() });
    await assertFails(b.commit());
    b = writeBatch(v);
    addRequest(b, v, "w3", { type: "Waitlist", bookId: "pass-1" });
    b.set(ev(v, "lend-1", "w3"), { type: "waitlisted", at: serverTimestamp() });
    await assertFails(b.commit());
    const p = as("p"); await login(p, "p", PRIYA);
    b = writeBatch(p);
    addRequest(b, p, "w4", { type: "Waitlist" });
    b.set(ev(p, "lend-1", "w4"), { type: "waitlisted", at: serverTimestamp() });
    await assertFails(b.commit()); // the request is Varun's, the session Priya's
  });
  it("no restamping a book without moving it, so no invented steps", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    // Available Lend book: "returned" stamp + step without a return
    let b = writeBatch(v);
    b.update(doc(v, D, "books", "lend-1"), { lastEvent: "available", lastEventAt: serverTimestamp() });
    b.set(ev(v, "lend-1", "f1"), { type: "returned", at: serverTimestamp() });
    await assertFails(b.commit());
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { lastEvent: "borrowed", lastEventAt: serverTimestamp() }));
    // the stamp must name the move
    await assertFails(updateDoc(doc(v, D, "books", "lend-1"), { status: "Requested", lastEvent: "borrowed", lastEventAt: serverTimestamp() }));
    // the owner can't restamp either
    const p = as("p"); await login(p, "p", PRIYA);
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Borrowed" }));
    b = writeBatch(p);
    b.update(doc(p, D, "books", "lend-1"), { lastEvent: "borrowed", lastEventAt: serverTimestamp() });
    b.set(ev(p, "lend-1", "f2"), { type: "handed_over", at: serverTimestamp() });
    await assertFails(b.commit());
    // the organizer still can
    await assertSucceeds(updateDoc(doc(admin(), D, "books", "lend-1"), { lastEvent: "borrowed", lastEventAt: serverTimestamp() }));
  });
  it("a second request for a book that was just requested is refused", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(addRequest(writeBatch(v), v, "r1").commit());
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(updateDoc(doc(p, D, "books", "lend-1"), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() }));
  });
  it("visitors without a session can't write history", async () => {
    const a = as("anon");
    await assertFails(setDoc(ev(a, "lend-1", "x"), { type: "listed", at: serverTimestamp() }));
  });
});

describe("organizer's member account", () => {
  const ORG = { id: "BC-BOOK-003", email: "bookandchai.circle@gmail.com" };
  it("joins like any member and logs in with the circle email", async () => {
    const o = as("org");
    await assertSucceeds(setDoc(doc(o, D, "member_directory", ORG.id), { memberId: ORG.id, emailHash: h(ORG.email), name: "Book & Chai", createdAt: 1 }));
    await assertFails(login(o, "org", ORG, PRIYA.email));
    await assertSucceeds(login(o, "org", ORG));
    await assertSucceeds(getDocs(query(collection(o, D, "book_contacts"), where("ownerMemberId", "==", ORG.id))));
  });
});

describe("members deleting their own books (My page)", () => {
  const logEntry = (m, over = {}) => ({ bookId: "lend-1", title: "T", author: "A", tier: "lend", owner: m.name, ownerEmail: m.email, ownerMemberId: m.id, lastStatus: "Available", deletedVia: "My page", deletedBy: m.id, deletedAt: Date.now(), ...over });
  const delBatch = (db, m, { log = true, contacts = true, events = ["e1", "e2", "e3"], entry = {}, logId = "lend-1_owner", bookId = "lend-1" } = {}) => {
    const b = writeBatch(db);
    if (log) b.set(doc(db, D, "deletions", logId), logEntry(m, { bookId, ...entry }));
    events.forEach((id) => b.delete(ev(db, bookId, id)));
    b.delete(doc(db, D, "books", bookId));
    if (contacts) b.delete(doc(db, D, "book_contacts", bookId));
    return b.commit();
  };
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      for (const id of ["e1", "e2", "e3"]) await setDoc(ev(c.firestore(), "lend-1", id), { type: "listed", at: Timestamp.now() });
    });
  });
  it("the owner deletes an Available book with its contacts, history and a log entry", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(delBatch(p, PRIYA));
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      if ((await getDoc(doc(db, D, "books", "lend-1"))).exists()) throw new Error("book still there");
      if ((await getDocs(collection(db, D, "books", "lend-1", "events"))).size) throw new Error("history still there");
      if (!(await getDoc(doc(db, D, "deletions", "lend-1_owner"))).exists()) throw new Error("no log entry");
    });
  });
  it("needs the log entry and the contacts delete in the same batch", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(delBatch(p, PRIYA, { log: false }));
    await assertFails(delBatch(p, PRIYA, { contacts: false }));
    await assertFails(deleteDoc(doc(p, D, "books", "lend-1")));
    await assertFails(deleteDoc(ev(p, "lend-1", "e1"))); // history only goes with the book
    await assertFails(deleteDoc(doc(p, D, "book_contacts", "lend-1")));
  });
  it("the log entry must be true: right title, owner and via My page", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(delBatch(p, PRIYA, { entry: { title: "Something else" } }));
    await assertFails(delBatch(p, PRIYA, { entry: { deletedVia: "Admin Dashboard" } }));
    await assertFails(delBatch(p, PRIYA, { entry: { ownerEmail: VARUN.email } }));
    await assertFails(delBatch(p, PRIYA, { logId: "123_lend-1" }));
  });
  it("other members, visitors and books that are out can't be deleted", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(delBatch(v, VARUN));
    await assertFails(delBatch(as("anon"), PRIYA));
    // Varun holds pass-1 but it is Borrowed
    await assertFails(delBatch(v, VARUN, { bookId: "pass-1", logId: "pass-1_owner", events: [], entry: { tier: "pass-along", lastStatus: "Borrowed" } }));
    // Requested Lend book
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Requested" }));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(delBatch(p, PRIYA));
  });
  it("a server-stamped log entry works whatever the phone's clock says", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    // The device clock is a day off, but deletedAtServer is the server's time.
    await assertSucceeds(delBatch(p, PRIYA, { entry: { deletedAt: Date.now() - 86400000, deletedAtServer: serverTimestamp() } }));
  });
  it("without the server stamp, the device time must be close; a made-up server stamp fails", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(delBatch(p, PRIYA, { entry: { deletedAt: Date.now() - 86400000 } }));
    await assertFails(delBatch(p, PRIYA, { entry: { deletedAtServer: Timestamp.fromMillis(Date.now() - 3600000) } }));
  });
  it("members still can't read the log", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(delBatch(p, PRIYA));
    await assertFails(getDoc(doc(p, D, "deletions", "lend-1_owner")));
  });
});

describe("owner steps from My page notifications", () => {
  it("only the owner records 'emailed the requester', and only while the book is Requested", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(ev(p, "lend-1", "c1"), { type: "contacted", at: serverTimestamp() })); // Available
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Requested" }));
    await assertSucceeds(setDoc(ev(p, "lend-1", "c1"), { type: "contacted", at: serverTimestamp() }));
    await assertFails(setDoc(ev(v, "lend-1", "c2"), { type: "contacted", at: serverTimestamp() }));
    await assertFails(setDoc(ev(p, "lend-1", "c3"), { type: "contacted", at: serverTimestamp(), to: VARUN.email }));
    await assertFails(setDoc(ev(as("anon"), "lend-1", "c4"), { type: "contacted", at: serverTimestamp() }));
  });
  it("only the owner confirms a status", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(setDoc(ev(p, "lend-1", "k1"), { type: "confirmed", at: serverTimestamp() }));
    await assertFails(setDoc(ev(v, "lend-1", "k2"), { type: "confirmed", at: serverTimestamp() }));
    await assertFails(setDoc(ev(p, "lend-1", "k3"), { type: "confirmed", at: Timestamp.fromMillis(1) }));
  });
});

describe("waitlist on My page", () => {
  const AIKO = { id: "BC-AIKO-003", email: "aiko@example.com", name: "Aiko" };
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: h(AIKO.email), createdAt: 1 });
      await setDoc(doc(db, D, "requests", "w1"), reqData({ bookId: "pass-1", tier: "pass-along", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, type: "Waitlist", requestedAt: Timestamp.now() }));
      await setDoc(doc(db, D, "owner_requests", "w1"), { bookId: "pass-1", bookTitle: "T", type: "Waitlist", requesterName: "Aiko", handoff: "h", station: "s", createdAt: 1, requestedAt: Timestamp.now() });
    });
  });
  const waitQ = (db, bookId) => getDocs(query(collection(db, D, "owner_requests"), where("bookId", "==", bookId)));
  it("the book's current holder sees names, not emails or IDs", async () => {
    const v = as("v"); await login(v, "v", VARUN); // Varun holds pass-1
    const snap = await assertSucceeds(waitQ(v, "pass-1"));
    const text = allText(snap.docs);
    if (!text.includes("Aiko") || text.includes(AIKO.email) || text.includes(AIKO.id)) throw new Error(text);
    await assertFails(getDocs(query(collection(v, D, "requests"), where("bookId", "==", "pass-1"), where("type", "==", "Waitlist"))));
    await assertFails(getDoc(doc(v, D, "requests", "w1")));
  });
  it("other members can't read someone else's book waitlist", async () => {
    const a = as("a"); await login(a, "a", AIKO);
    await assertFails(waitQ(a, "pass-1"));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(waitQ(p, "pass-1"));
  });
  it("the waitlister can still see their own entry", async () => {
    const a = as("a"); await login(a, "a", AIKO);
    await assertSucceeds(getDocs(query(collection(a, D, "requests"), where("requesterMemberId", "==", AIKO.id))));
  });
});
describe("organizer test books", () => {
  const tb = (id, extra = {}) => ({ id, title: "[TEST] T", author: "A", tier: "lend", genre: "Lend · 30d", city: "Tokyo", owner: "Priya", status: "Available", coverBg: "", note: "n", isTest: true, createdAt: 1, lastEvent: "listed", lastEventAt: serverTimestamp(), ...extra });
  const addTest = (db, id, extra) => {
    const b = writeBatch(db);
    b.set(doc(db, D, "books", id), tb(id, extra));
    b.set(doc(db, D, "book_contacts", id), { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, updatedAt: 1 });
    b.set(doc(db, D, "books", id, "events", `listed-${id}`), { type: "listed", at: serverTimestamp() });
    return b.commit();
  };
  it("the organizer can add marked test books under a member, and remove them", async () => {
    const a = admin();
    await assertSucceeds(addTest(a, "test-1-001"));
    const b = writeBatch(a);
    b.delete(doc(a, D, "books", "test-1-001", "events", "listed-test-1-001"));
    b.delete(doc(a, D, "book_contacts", "test-1-001"));
    b.delete(doc(a, D, "books", "test-1-001"));
    await assertSucceeds(b.commit());
  });
  it("the organizer may also put back any book (Undo in Deleted Books, PR #75)", async () => {
    // Since PR #75 the organizer's create isn't limited to marked test books:
    // Undo restores a deleted book exactly as it was.
    await assertSucceeds(addTest(admin(), "x-1"));
    await assertSucceeds(addTest(admin(), "test-1-004", { status: "Borrowed" }));
  });
  it("members can't use the organizer's test-book route", async () => {
    const db = as("u1"); await login(db, "u1", PRIYA);
    await assertFails(addTest(db, "test-1-005"));
  });
  it("the owner sees a test book among their books (My page)", async () => {
    await addTest(admin(), "test-1-006");
    const db = as("u1"); await login(db, "u1", PRIYA);
    await assertSucceeds(getDocs(query(collection(db, D, "book_contacts"), where("ownerMemberId", "==", PRIYA.id))));
  });
});
describe("favourites", () => {
  const fav = (m, bookId) => ({ memberId: m.id, bookId, createdAt: serverTimestamp() });
  it("a logged-in member can star and unstar a book, and see only their own stars", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(setDoc(doc(p, D, "favorites", `${PRIYA.id}_pass-1`), fav(PRIYA, "pass-1")));
    await assertSucceeds(getDocs(query(collection(p, D, "favorites"), where("memberId", "==", PRIYA.id))));
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(getDoc(doc(v, D, "favorites", `${PRIYA.id}_pass-1`)));
    await assertFails(getDocs(collection(v, D, "favorites")));
    await assertFails(deleteDoc(doc(v, D, "favorites", `${PRIYA.id}_pass-1`)));
    await assertSucceeds(deleteDoc(doc(p, D, "favorites", `${PRIYA.id}_pass-1`)));
  });
  it("refuses visitors, stars in someone else's name, wrong IDs and missing books", async () => {
    await assertFails(setDoc(doc(as("x"), D, "favorites", `${PRIYA.id}_pass-1`), fav(PRIYA, "pass-1")));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(setDoc(doc(p, D, "favorites", `${VARUN.id}_pass-1`), fav(VARUN, "pass-1")));
    await assertFails(setDoc(doc(p, D, "favorites", `${PRIYA.id}_lend-1`), fav(PRIYA, "pass-1")));
    await assertFails(setDoc(doc(p, D, "favorites", `${PRIYA.id}_nope`), fav(PRIYA, "nope")));
    await assertFails(setDoc(doc(p, D, "favorites", `${PRIYA.id}_pass-1`), { ...fav(PRIYA, "pass-1"), note: "x" }));
  });
});

describe("members cancelling their own requests (My requests)", () => {
  // Varun asked for Priya's lend-1 (live: requested 5 s after the book move,
  // as the site saves it today), and is on the waitlist for pass-1.
  const T0 = Date.now() - 60000;
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "books", "lend-1"), { id: "lend-1", title: "T", author: "A", tier: "lend", owner: "Priya", status: "Requested", note: "", createdAt: 1, lastEvent: "requested", lastEventAt: Timestamp.fromMillis(T0) });
      await setDoc(doc(db, D, "requests", "r1"), { bookId: "lend-1", bookTitle: "T", type: "Request", requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, ownerMemberId: PRIYA.id, createdAt: T0, requestedAt: Timestamp.fromMillis(T0 + 5000) });
      await setDoc(doc(db, D, "requests", "w1"), { bookId: "pass-1", bookTitle: "T", type: "Waitlist", requesterMemberId: PRIYA.id, requesterName: "Priya", requesterContact: PRIYA.email, createdAt: T0, requestedAt: Timestamp.fromMillis(T0) });
    });
  });
  const cancelBatch = (db, { reqId = "r1", bookId = "lend-1", name = "Varun", withCancel = true, withReq = true, event = "cancelled" } = {}) => {
    const b = writeBatch(db);
    b.update(doc(db, D, "books", bookId), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() });
    if (withReq) b.update(doc(db, D, "requests", reqId), { cancelledAt: serverTimestamp() });
    if (withCancel) b.set(doc(db, D, "request_cancels", bookId), { bookId, reqId, requesterName: name, cancelledAt: serverTimestamp() });
    if (event) b.set(doc(db, D, "books", bookId, "events", "e1"), { type: event, at: serverTimestamp() });
    return b.commit();
  };
  it("the requester cancels a live request: book back to Available with a 'cancelled' step", async () => {
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertSucceeds(cancelBatch(v));
    await env.withSecurityRulesDisabled(async (c) => {
      const b = (await getDoc(doc(c.firestore(), D, "books", "lend-1"))).data();
      if (b.status !== "Available") throw new Error("book not Available");
    });
  });
  it("the owner's view is marked cancelled in the same batch, only by the requester", async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "owner_requests", "r1"), { bookId: "lend-1", bookTitle: "T", type: "Request", requesterName: "Varun", handoff: "", station: "", createdAt: T0, requestedAt: Timestamp.fromMillis(T0 + 5000) }));
    const p = as("up"); await login(p, "up", PRIYA);
    await assertFails(updateDoc(doc(p, D, "owner_requests", "r1"), { cancelledAt: serverTimestamp() }));
    const v = as("uv"); await login(v, "uv", VARUN);
    // Alone (without cancelling the request itself) it's refused.
    await assertFails(updateDoc(doc(v, D, "owner_requests", "r1"), { cancelledAt: serverTimestamp() }));
    const b = writeBatch(v);
    b.update(doc(v, D, "books", "lend-1"), { status: "Available", lastEvent: "available", lastEventAt: serverTimestamp() });
    b.update(doc(v, D, "requests", "r1"), { cancelledAt: serverTimestamp() });
    b.update(doc(v, D, "owner_requests", "r1"), { cancelledAt: serverTimestamp() });
    b.set(doc(v, D, "request_cancels", "lend-1"), { bookId: "lend-1", reqId: "r1", requesterName: "Varun", cancelledAt: serverTimestamp() });
    b.set(doc(v, D, "books", "lend-1", "events", "e1"), { type: "cancelled", at: serverTimestamp() });
    await assertSucceeds(b.commit());
  });
  it("works the same when the request was saved with the book move (contact lockdown layout)", async () => {
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "requests", "r1"), { requestedAt: Timestamp.fromMillis(T0) }));
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertSucceeds(cancelBatch(v));
  });
  it("another member can't cancel it, even naming the requester's request", async () => {
    const p = as("up");
    await login(p, "up", PRIYA);
    // Priya owns lend-1, so she may move it herself; the cancel record still refuses her.
    await assertFails(cancelBatch(p));
    const x = as("ux");
    await login(x, "ux", { ...PRIYA });
    await assertFails(cancelBatch(x, { withReq: false }));
  });
  it("needs all parts: the cancel record, the request and the book move", async () => {
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertFails(cancelBatch(v, { withCancel: false }));
    await assertFails(cancelBatch(v, { withReq: false }));
    await assertFails(updateDoc(doc(v, D, "requests", "r1"), { cancelledAt: serverTimestamp() }));
    await assertFails(setDoc(doc(v, D, "request_cancels", "lend-1"), { bookId: "lend-1", reqId: "r1", requesterName: "Varun", cancelledAt: serverTimestamp() }));
  });
  it("can't cancel a request that is no longer the live one", async () => {
    // The book was handed over, then requested again by someone else.
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { lastEventAt: Timestamp.fromMillis(T0 + 3600000) }));
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertFails(cancelBatch(v));
    // ...but can take the ended request off their list.
    await assertSucceeds(updateDoc(doc(v, D, "requests", "r1"), { cancelledAt: serverTimestamp() }));
  });
  it("can't cancel once the book is handed over", async () => {
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Borrowed", lastEvent: "borrowed", lastEventAt: Timestamp.fromMillis(T0 + 60000) }));
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertFails(cancelBatch(v));
  });
  it("cancelledAt is set once, by the requester, and nothing else changes", async () => {
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertSucceeds(cancelBatch(v));
    await assertFails(updateDoc(doc(v, D, "requests", "r1"), { cancelledAt: serverTimestamp() }));
    const p = as("up");
    await login(p, "up", PRIYA);
    await assertFails(updateDoc(doc(p, D, "requests", "w1"), { cancelledAt: serverTimestamp(), handoff: "x" }));
    await assertFails(updateDoc(doc(p, D, "requests", "w1"), { cancelledAt: 5 }));
  });
  it("leaving a waitlist just marks the entry; the book is untouched", async () => {
    const p = as("up");
    await login(p, "up", PRIYA);
    const v = as("uv");
    await login(v, "uv", VARUN);
    await assertFails(updateDoc(doc(v, D, "requests", "w1"), { cancelledAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(p, D, "requests", "w1"), { cancelledAt: serverTimestamp() }));
  });
  it("only the organizer reads cancel records", async () => {
    const v = as("uv");
    await login(v, "uv", VARUN);
    await cancelBatch(v);
    await assertFails(getDoc(doc(v, D, "request_cancels", "lend-1")));
    await assertSucceeds(getDoc(doc(admin(), D, "request_cancels", "lend-1")));
  });
  it("nobody can write a 'cancelled' step without a cancel", async () => {
    const p = as("up");
    await login(p, "up", PRIYA);
    // Owner marks it fell through but labels the step 'cancelled'.
    await assertFails(cancelBatch(p, { withReq: false, withCancel: false }));
    await assertSucceeds(cancelBatch(p, { withReq: false, withCancel: false, event: "available" }));
  });
});

// ---------- waitlist: one entry per member per round (PR #74) ----------
describe("waitlist marks", () => {
  const joinWaitlist = (db, id, over = {}, opts = {}) => {
    const b = addRequest(writeBatch(db), db, id, { type: "Waitlist", ...over }, opts);
    b.set(ev(db, "lend-1", id), { type: "waitlisted", at: serverTimestamp() });
    return b.commit();
  };
  beforeEach(() => env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { status: "Requested" })));

  it("a waitlist entry needs its mark, naming the member's own waitlist request", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(joinWaitlist(v, "w1", {}, { mark: false }));
    await assertSucceeds(joinWaitlist(v, "w1"));
    // Nobody else's mark, and members can't read marks.
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(setDoc(doc(p, D, "waitlist_marks", `lend-1_${VARUN.id}`), { bookId: "lend-1", memberId: VARUN.id, requestId: "w1", at: serverTimestamp() }));
    await assertFails(getDoc(doc(v, D, "waitlist_marks", `lend-1_${VARUN.id}`)));
  });

  it("only once per round: again after the book was Available, or after leaving", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertSucceeds(joinWaitlist(v, "w1"));
    await assertFails(joinWaitlist(v, "w2")); // same round
    // The book came back (a new round): allowed again.
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "books", "lend-1"), { availableAt: Timestamp.fromMillis(Date.now() + 1000) }));
    await assertSucceeds(joinWaitlist(v, "w3"));
    // Left the waitlist: allowed again in the same round.
    await assertSucceeds(updateDoc(doc(v, D, "requests", "w3"), { cancelledAt: serverTimestamp() }));
    await assertSucceeds(joinWaitlist(v, "w4"));
  });
});

// ---------- Conversations: chats/{requestId} (PR #81) ----------
describe("chats", () => {
  const key = (id) => h(id); // sha256 of the lowercased Member ID, as the site and rules compute it
  const AIKO = { id: "BC-AIKO-003", email: "aiko@example.com", name: "Aiko" };
  const first = (from, over = {}) => ({
    bookId: "lend-1", bookTitle: "T", memberName: "Varun",
    messages: [{ from, text: "Hello", at: 1 }],
    createdAt: serverTimestamp(), lastAt: serverTimestamp(), lastFrom: from,
    [from === "member" ? "memberSeenAt" : "ownerSeenAt"]: serverTimestamp(),
    ...over
  });
  beforeEach(() => env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, D, "requests", "r1"), { ...reqData(), requestedAt: Timestamp.now() });
    await setDoc(doc(db, D, "member_directory", AIKO.id), { memberId: AIKO.id, name: "Aiko", emailHash: h(AIKO.email), createdAt: 1 });
  }));

  it("the requester starts it, without any Member ID; nobody else can start it as the member", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(setDoc(doc(v, D, "chats", "r1"), first("member", { memberId: VARUN.id })));
    await assertFails(setDoc(doc(v, D, "chats", "r1"), first("member", { ownerKey: key(PRIYA.id) })));
    await assertFails(setDoc(doc(v, D, "chats", "r1"), first("owner", { ownerKey: key(VARUN.id) })));
    const a = as("a"); await login(a, "a", AIKO);
    await assertFails(setDoc(doc(a, D, "chats", "r1"), first("member")));
    await assertSucceeds(setDoc(doc(v, D, "chats", "r1"), first("member")));
  });

  it("the owner may write first, stamped with a hash of their own ID only", async () => {
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(setDoc(doc(p, D, "chats", "r1"), first("owner", { ownerKey: key(VARUN.id) })));
    await assertFails(setDoc(doc(p, D, "chats", "r1"), first("owner", { ownerKey: key(PRIYA.id), ownerMemberId: PRIYA.id })));
    await assertSucceeds(setDoc(doc(p, D, "chats", "r1"), first("owner", { ownerKey: key(PRIYA.id) })));
  });

  it("only the requester and the owner can read it, not other members or the organizer", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await setDoc(doc(v, D, "chats", "r1"), first("member"));
    await assertSucceeds(getDoc(doc(v, D, "chats", "r1")));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(getDoc(doc(p, D, "chats", "r1")));
    await assertFails(getDocs(query(collection(p, D, "chats"), where("bookId", "==", "lend-1"))));
    const a = as("a"); await login(a, "a", AIKO);
    await assertFails(getDoc(doc(a, D, "chats", "r1")));
    await assertFails(getDocs(query(collection(a, D, "chats"), where("bookId", "==", "lend-1"))));
    await assertFails(getDoc(doc(admin(), D, "chats", "r1")));
  });

  it("messages are only added, each by its own sender; each side stamps only its own seen time", async () => {
    const { arrayUnion } = await import("firebase/firestore");
    const v = as("v"); await login(v, "v", VARUN);
    await setDoc(doc(v, D, "chats", "r1"), first("member"));
    const add = (db, from, text = "More") => updateDoc(doc(db, D, "chats", "r1"), { messages: arrayUnion({ from, text, at: Date.now() }), lastAt: serverTimestamp(), lastFrom: from });
    await assertSucceeds(add(v, "member"));
    await assertFails(add(v, "owner"));
    await assertFails(updateDoc(doc(v, D, "chats", "r1"), { messages: [], lastAt: serverTimestamp(), lastFrom: "member" }));
    await assertFails(add(v, "member", "x".repeat(1001)));
    // Only "I've returned it" carries a kind; "status" messages are no longer sent.
    const addKind = (kind) => updateDoc(doc(v, D, "chats", "r1"), { messages: arrayUnion({ from: "member", text: "Kind", at: Date.now(), kind }), lastAt: serverTimestamp(), lastFrom: "member" });
    await assertFails(addKind("status"));
    await assertSucceeds(addKind("returned"));
    const p = as("p"); await login(p, "p", PRIYA);
    await assertSucceeds(add(p, "owner"));
    await assertSucceeds(updateDoc(doc(p, D, "chats", "r1"), { ownerSeenAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(p, D, "chats", "r1"), { memberSeenAt: serverTimestamp() }));
    // Delete conversation: each side hides it for itself only, at server time.
    await assertSucceeds(updateDoc(doc(p, D, "chats", "r1"), { ownerHiddenAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(p, D, "chats", "r1"), { memberHiddenAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(p, D, "chats", "r1"), { ownerHiddenAt: 1 }));
    await assertSucceeds(updateDoc(doc(v, D, "chats", "r1"), { memberHiddenAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(v, D, "chats", "r1")));
    // Archive: each side for itself, and back again.
    await assertSucceeds(updateDoc(doc(v, D, "chats", "r1"), { memberArchivedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "chats", "r1"), { ownerArchivedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "chats", "r1"), { memberArchivedAt: 5 }));
    await assertSucceeds(updateDoc(doc(v, D, "chats", "r1"), { memberArchivedAt: deleteField() }));
    // Star: each side for itself, at server time, and off again.
    await assertSucceeds(updateDoc(doc(v, D, "chats", "r1"), { memberStarredAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "chats", "r1"), { ownerStarredAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(v, D, "chats", "r1"), { memberStarredAt: 5 }));
    await assertSucceeds(updateDoc(doc(v, D, "chats", "r1"), { memberStarredAt: deleteField() }));
    await assertSucceeds(updateDoc(doc(p, D, "chats", "r1"), { ownerStarredAt: serverTimestamp() }));
    // The owner stamps it once, with their own key.
    await assertFails(updateDoc(doc(p, D, "chats", "r1"), { ownerKey: key(VARUN.id) }));
    await assertSucceeds(updateDoc(doc(p, D, "chats", "r1"), { ownerKey: key(PRIYA.id) }));
    await assertFails(updateDoc(doc(p, D, "chats", "r1"), { ownerKey: key(PRIYA.id) + "x" }));
    const a = as("a"); await login(a, "a", AIKO);
    await assertFails(add(a, "member"));
  });

  it("keeps stamped conversations private after a Pass Along handoff", async () => {
    const originalHolder = as("v"); await login(originalHolder, "v", VARUN);
    const requester = as("p"); await login(requester, "p", PRIYA);
    const nextHolder = as("a"); await login(nextHolder, "a", AIKO);
    const bookId = "pass-1";
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      for (const id of ["old-stamped", "old-unstamped", "old-unstarted"]) {
        await setDoc(doc(db, D, "requests", id), {
          bookId, requesterMemberId: PRIYA.id, requestedAt: Timestamp.fromMillis(1000)
        });
      }
    });
    await assertSucceeds(setDoc(doc(originalHolder, D, "chats", "old-stamped"), first("owner", {
      bookId, ownerKey: key(VARUN.id)
    })));
    await assertSucceeds(setDoc(doc(requester, D, "chats", "old-unstamped"), first("member", { bookId })));
    await assertSucceeds(getDoc(doc(originalHolder, D, "chats", "old-unstamped")));

    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "book_contacts", bookId), {
        ownerMemberId: AIKO.id, ownerEmail: AIKO.email, holderSince: Timestamp.fromMillis(2000), updatedAt: 1
      });
      await setDoc(doc(db, D, "requests", "new-request"), {
        bookId, requesterMemberId: PRIYA.id, requestedAt: Timestamp.fromMillis(3000)
      });
    });
    for (const id of ["old-stamped", "old-unstamped"]) {
      await assertFails(getDoc(doc(nextHolder, D, "chats", id)));
      await assertSucceeds(getDoc(doc(requester, D, "chats", id)));
    }
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), D, "book_contacts", bookId), {
      holderSince: deleteField(), updatedAt: 2000
    }));
    await assertFails(getDoc(doc(nextHolder, D, "chats", "old-unstamped")));
    await assertSucceeds(getDoc(doc(originalHolder, D, "chats", "old-stamped")));
    await assertSucceeds(getDocs(query(collection(originalHolder, D, "chats"), where("ownerKey", "==", key(VARUN.id)))));
    await assertFails(setDoc(doc(nextHolder, D, "chats", "old-unstarted"), first("owner", {
      bookId, ownerKey: key(AIKO.id)
    })));
    await assertSucceeds(setDoc(doc(requester, D, "chats", "new-request"), first("member", { bookId })));
    await assertSucceeds(getDoc(doc(nextHolder, D, "chats", "new-request")));
  });
});

describe("requests stamped by the member they were made to (ownerKey)", () => {
  const key = (id) => h(id);
  const AIKO = { id: "BC-AIKO-003", email: "aiko@example.com", name: "Aiko" };
  const view = (over = {}) => ({ bookId: "pass-1", bookTitle: "T", type: "Request", requesterName: "Priya", handoff: "h", station: "s", createdAt: 1, ...over });
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, D, "member_directory", AIKO.id), { memberId: AIKO.id, name: AIKO.name, emailHash: h(AIKO.email), createdAt: 1 });
      // Varun has held pass-1 since t=1000. One request came after that, one before.
      await setDoc(doc(db, D, "book_contacts", "pass-1"), { ownerMemberId: VARUN.id, ownerEmail: VARUN.email, holderSince: Timestamp.fromMillis(1000), updatedAt: 1 });
      await setDoc(doc(db, D, "owner_requests", "to-varun"), view({ requestedAt: Timestamp.fromMillis(2000) }));
      await setDoc(doc(db, D, "owner_requests", "earlier"), view({ requestedAt: Timestamp.fromMillis(500) }));
      await setDoc(doc(db, D, "owner_requests", "lend-r"), view({ bookId: "lend-1", requestedAt: Timestamp.fromMillis(2000) }));
    });
  });

  it("the holder stamps a request made to them, once, with a hash of their own ID only", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await assertFails(updateDoc(doc(v, D, "owner_requests", "to-varun"), { ownerKey: key(PRIYA.id) }));
    await assertFails(updateDoc(doc(v, D, "owner_requests", "to-varun"), { ownerKey: key(VARUN.id), requesterName: "X" }));
    await assertSucceeds(updateDoc(doc(v, D, "owner_requests", "to-varun"), { ownerKey: key(VARUN.id) }));
    await assertFails(updateDoc(doc(v, D, "owner_requests", "to-varun"), { ownerKey: key(VARUN.id) + "x" }));
    // Not one made before the book reached them, nor one for someone else's book.
    await assertFails(updateDoc(doc(v, D, "owner_requests", "earlier"), { ownerKey: key(VARUN.id) }));
    await assertFails(updateDoc(doc(v, D, "owner_requests", "lend-r"), { ownerKey: key(VARUN.id) }));
    // Other members can't stamp it as theirs.
    const a = as("a"); await login(a, "a", AIKO);
    await assertFails(updateDoc(doc(a, D, "owner_requests", "earlier"), { ownerKey: key(AIKO.id) }));
    await assertFails(updateDoc(doc(as("anon"), D, "owner_requests", "lend-r"), { ownerKey: key(VARUN.id) }));
  });

  it("after the book moves on, only the stamped holder still reads it", async () => {
    const v = as("v"); await login(v, "v", VARUN);
    await updateDoc(doc(v, D, "owner_requests", "to-varun"), { ownerKey: key(VARUN.id) });
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), D, "book_contacts", "pass-1"), {
      ownerMemberId: AIKO.id, ownerEmail: AIKO.email, holderSince: Timestamp.fromMillis(3000), updatedAt: 1
    }));
    const mine = await assertSucceeds(getDocs(query(collection(v, D, "owner_requests"), where("ownerKey", "==", key(VARUN.id)))));
    if (mine.docs.map((d) => d.id).join() !== "to-varun") throw new Error("unexpected: " + mine.docs.map((d) => d.id));
    await assertSucceeds(getDoc(doc(v, D, "owner_requests", "to-varun")));
    await assertFails(getDoc(doc(v, D, "owner_requests", "earlier")));
    // Nobody else can list by someone's key.
    const p = as("p"); await login(p, "p", PRIYA);
    await assertFails(getDocs(query(collection(p, D, "owner_requests"), where("ownerKey", "==", key(VARUN.id)))));
    await assertFails(getDocs(query(collection(as("anon"), D, "owner_requests"), where("ownerKey", "==", key(VARUN.id)))));
    // The new holder still reads the book's requests as before.
    const a = as("a"); await login(a, "a", AIKO);
    await assertSucceeds(getDocs(query(collection(a, D, "owner_requests"), where("bookId", "==", "pass-1"))));
  });
});
