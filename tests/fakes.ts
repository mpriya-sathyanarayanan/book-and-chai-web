// In-memory stand-ins for Firebase (app, auth, Firestore), the mail helper and fetch.
// tests/setup.ts wires them in with vi.mock, so src/main.ts runs unchanged.
import { vi } from "vitest";
import { createHash } from "node:crypto";

export type Write = { op: "set" | "update"; path: string; data: Record<string, unknown> };

type Filter = { field: string; op: string; value: unknown };
type Listener = { path: string; filters: Filter[]; cb: (snap: unknown) => void; includeMetadataChanges: boolean };

export const fake = {
  store: new Map<string, Record<string, unknown>>(),
  writes: [] as Write[],
  deletes: [] as string[],
  listeners: [] as Listener[],
  /** Return an error to make a write fail, e.g. (op, path) => path.includes("/books/") ? err : null */
  failWrite: null as null | ((op: string, path: string) => unknown),
  /** Return an error to make a one-time read (getDocs) fail, e.g. (path) => path.endsWith("/events") ? err : null */
  failRead: null as null | ((path: string) => unknown),
  fetches: [] as { url: string; body: unknown }[],
  /** Calls to the circle's mail helper (Apps Script), and the emails it would send. */
  helperCalls: [] as { action: string; body: Record<string, unknown> }[],
  helperEmails: [] as { to: string; kind: string; bookId?: string; replyTo?: string; subject?: string; text?: string }[],
  /** Make the mail helper answer differently, e.g. (action) => action === "contact" ? { ok: false, error: "limit" } : null */
  helperAnswer: null as null | ((action: string, body: Record<string, unknown>) => Record<string, unknown> | null),
  /** Admin page tests: the Google account signed in there. */
  adminUser: null as null | { uid: string; email: string; getIdToken: () => Promise<string> }
};

export const MAIL_HELPER_URL = "https://mail-helper.test/exec";

const DATA = "artifacts/book-and-chai-japan/public/data";
export const pathOf = (collection: string, id: string) => `${DATA}/${collection}/${id}`;

/** Collection name of a write path: ".../data/books/123" -> "books", ".../books/123/events/e1" -> "events" */
export const collectionOf = (path: string) => {
  const segs = path.slice(DATA.length + 1).split("/");
  return segs[segs.length - 2];
};

export function resetFake(seed: Record<string, Record<string, unknown>> = {}) {
  fake.store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  fake.writes = [];
  fake.deletes = [];
  fake.failWrite = null;
  fake.failRead = null;
  fake.fetches = [];
  fake.helperCalls = [];
  fake.helperEmails = [];
  fake.helperAnswer = null;
  notifyAll();
}

/** Change stored data directly (as if someone else did) and refresh the page's live listeners. */
export function putDoc(path: string, data: Record<string, unknown>) {
  fake.store.set(path, structuredClone(data));
  notifyAll();
}

function childrenOf(colPath: string, filters: Filter[] = []) {
  const out: { id: string; data: Record<string, unknown> }[] = [];
  for (const [path, data] of fake.store) {
    const rest = path.startsWith(colPath + "/") ? path.slice(colPath.length + 1) : null;
    if (!rest || rest.includes("/")) continue;
    if (!filters.every((f) => f.op === "==" && data[f.field] === f.value)) continue;
    out.push({ id: rest, data });
  }
  return out;
}

// A path with an even number of segments is a document, odd is a collection.
function snapshotOf(path: string, filters: Filter[]) {
  if (path.split("/").length % 2 === 0) {
    const data = fake.store.get(path);
    return { id: path.split("/").pop(), exists: () => Boolean(data), data: () => (data ? structuredClone(data) : undefined) };
  }
  const docs = childrenOf(path, filters);
  return { forEach: (fn: (d: unknown) => void) => docs.forEach((d) => fn({ id: d.id, data: () => structuredClone(d.data) })) };
}

function notifyAll() {
  for (const l of fake.listeners) l.cb(snapshotOf(l.path, l.filters));
}

function denied() {
  const err = new Error("Missing or insufficient permissions.") as Error & { code: string };
  err.code = "permission-denied";
  return err;
}

function write(op: "set" | "update", path: string, data: Record<string, unknown>, merge = false) {
  const injected = fake.failWrite?.(op, path);
  if (injected) throw injected;
  const existing = fake.store.get(path);
  // Like the real rules: member_emails can only be created, never overwritten.
  if (op === "set" && existing && collectionOf(path) === "member_emails") throw denied();
  // Like the real rules: a login (member_sessions) is saved only for a real
  // member whose email matches the directory.
  if (collectionOf(path) === "member_sessions") {
    const dir = fake.store.get(`${DATA}/member_directory/${data.memberId}`);
    const hash = createHash("sha256").update(String(data.email || "").trim().toLowerCase()).digest("hex");
    if (!dir || dir.emailHash !== hash) throw denied();
  }
  if (op === "update" && !existing) {
    const err = new Error("No document to update") as Error & { code: string };
    err.code = "not-found";
    throw err;
  }
  // arrayUnion: append to the stored list (like Firestore, skipping equal items).
  const resolved = Object.fromEntries(
    Object.entries(data).map(([k, v]) => {
      const add = (v as { __arrayUnion?: unknown[] })?.__arrayUnion;
      if (!add) return [k, v];
      const list = Array.isArray(existing?.[k]) ? [...(existing![k] as unknown[])] : [];
      for (const item of add) if (!list.some((x) => JSON.stringify(x) === JSON.stringify(item))) list.push(item);
      return [k, list];
    })
  );
  fake.store.set(path, op === "update" || merge ? { ...existing, ...resolved } : { ...resolved });
  fake.writes.push({ op, path, data: structuredClone(data) });
}

type Ref = { path: string; id: string; filters?: Filter[] };

// Like the real rules for the private records: only a book's owner reads its
// book_contacts, only the requester reads their full request, and only the
// owner reads a requester's email while the book is Requested.
function sessionMemberId() {
  const s = fake.store.get(`${DATA}/member_sessions/anon-test`) || fake.store.get(`${DATA}/member_sessions/token-test`);
  return (s?.memberId as string) || "";
}
function ownerOf(bookId: unknown) {
  return (fake.store.get(`${DATA}/book_contacts/${bookId}`)?.ownerMemberId as string) || "";
}
function checkRead(path: string, data: Record<string, unknown> | undefined) {
  if (!data) return;
  const col = collectionOf(path);
  const me = sessionMemberId();
  if (col === "book_contacts" && (!me || data.ownerMemberId !== me)) throw denied();
  if (col === "requests" && (!me || data.requesterMemberId !== me)) throw denied();
  if (col === "request_contacts") {
    const book = fake.store.get(`${DATA}/books/${data.bookId}`);
    if (!me || ownerOf(data.bookId) !== me || book?.status !== "Requested") throw denied();
  }
}

export const firestoreModule = {
  getFirestore: () => ({ fake: true }),
  collection: (_db: unknown, ...segs: string[]): Ref => ({ path: segs.join("/"), id: segs[segs.length - 1] }),
  doc: (_db: unknown, ...segs: string[]): Ref => ({ path: segs.join("/"), id: segs[segs.length - 1] }),
  getDoc: async (ref: Ref) => {
    const data = fake.store.get(ref.path);
    checkRead(ref.path, data);
    return { id: ref.id, exists: () => Boolean(data), data: () => (data ? structuredClone(data) : undefined) };
  },
  query: (ref: Ref, ...filters: Filter[]): Ref => ({ ...ref, filters: [...(ref.filters || []), ...filters] }),
  where: (field: string, op: string, value: unknown): Filter => ({ field, op, value }),
  deleteDoc: async (ref: Ref) => {
    fake.store.delete(ref.path);
    fake.deletes.push(ref.path);
    notifyAll();
  },
  getDocs: async (ref: Ref) => {
    const injected = fake.failRead?.(ref.path);
    if (injected) throw injected;
    const docs = childrenOf(ref.path, ref.filters);
    return { forEach: (fn: (d: unknown) => void) => docs.forEach((d) => fn({ id: d.id, data: () => d.data })) };
  },
  setDoc: async (ref: Ref, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
    write("set", ref.path, data, Boolean(opts?.merge));
    notifyAll();
  },
  updateDoc: async (ref: Ref, data: Record<string, unknown>) => {
    write("update", ref.path, data);
    notifyAll();
  },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: (ref: Ref) => firestoreModule.getDoc(ref),
      set: (ref: Ref, data: Record<string, unknown>, opts?: { merge?: boolean }) => write("set", ref.path, data, Boolean(opts?.merge)),
      update: (ref: Ref, data: Record<string, unknown>) => write("update", ref.path, data),
      delete: (ref: Ref) => {
        fake.store.delete(ref.path);
        fake.deletes.push(ref.path);
      }
    };
    const result = await fn(tx);
    notifyAll();
    return result;
  },
  writeBatch: () => {
    const ops: (() => void)[] = [];
    const batch = {
      set: (ref: Ref, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push(() => write("set", ref.path, data, Boolean(opts?.merge)));
        return batch;
      },
      update: (ref: Ref, data: Record<string, unknown>) => {
        ops.push(() => write("update", ref.path, data));
        return batch;
      },
      delete: (ref: Ref) => {
        ops.push(() => {
          const injected = fake.failWrite?.("delete", ref.path);
          if (injected) throw injected;
          fake.store.delete(ref.path);
          fake.deletes.push(ref.path);
        });
        return batch;
      },
      // All or nothing, like Firestore: a failing write leaves the store unchanged.
      commit: async () => {
        const before = { store: new Map(fake.store), writes: fake.writes.length, deletes: fake.deletes.length };
        try {
          ops.forEach((op) => op());
        } catch (err) {
          fake.store = before.store;
          fake.writes.length = before.writes;
          fake.deletes.length = before.deletes;
          throw err;
        }
        notifyAll();
      }
    };
    return batch;
  },
  deleteField: () => ({ __deleteField: true }),
  serverTimestamp: () => ({ __serverTimestamp: true }),
  arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  onSnapshot: (ref: Ref, optionsOrCallback: { includeMetadataChanges: boolean } | ((snap: unknown) => void), callback?: (snap: unknown) => void) => {
    const cb = typeof optionsOrCallback === "function" ? optionsOrCallback : callback!;
    const l = {
      path: ref.path,
      filters: ref.filters || [],
      cb,
      includeMetadataChanges: typeof optionsOrCallback !== "function" && optionsOrCallback.includeMetadataChanges
    };
    fake.listeners.push(l);
    cb(snapshotOf(ref.path, l.filters));
    return () => {
      fake.listeners = fake.listeners.filter((x) => x !== l);
    };
  }
};

const authState = { currentUser: null as null | { uid: string; getIdToken: () => Promise<string> } };
const user = (uid: string) => ({ uid, getIdToken: async () => `token-for-${uid}` });
export const authModule = {
  getAuth: () => authState,
  signInAnonymously: async (auth: typeof authState) => {
    auth.currentUser = user("anon-test");
    return { user: auth.currentUser };
  },
  signInWithCustomToken: async (auth: typeof authState) => {
    auth.currentUser = user("token-test");
    return { user: auth.currentUser };
  },
  // The member site signs in anonymously and never waits for this. The admin
  // page does: tests set fake.adminUser to be signed in there with Google.
  onAuthStateChanged: (auth: typeof authState, cb: (u: unknown) => void) => {
    // Like Firebase: the signed-in user is also auth.currentUser.
    if (fake.adminUser) setTimeout(() => { auth.currentUser = fake.adminUser; cb(fake.adminUser); }, 0);
    return () => {};
  },
  GoogleAuthProvider: class { setCustomParameters() {} },
  signInWithPopup: async () => ({ user: fake.adminUser }),
  signOut: async () => {}
};

export const appModule = { initializeApp: () => ({ name: "[DEFAULT]" }) };

// The circle's mail helper, as mail-helper/Code.js behaves: it reads the
// database itself (rules don't apply to it) and sends to addresses the page
// never sees.
function mailHelper(body: Record<string, unknown>) {
  fake.helperCalls.push({ action: String(body.action), body });
  const answer = fake.helperAnswer?.(String(body.action), body);
  if (answer) return answer;
  if (body.action === "quota") return { ok: true, remaining: 97 };
  const me = sessionMemberId();
  if (body.action === "welcome") {
    // Only to the address whose hash is in the new directory entry.
    const dir = fake.store.get(`${DATA}/member_directory/${body.memberId}`);
    const hash = createHash("sha256").update(String(body.email).trim().toLowerCase()).digest("hex");
    if (!dir || dir.emailHash !== hash) return { ok: false, error: "not_found" };
    fake.helperEmails.push({ to: String(body.email), kind: "welcome", subject: `Welcome to Book & Chai — Your Member Invite ID: ${body.memberId}` });
    return { ok: true, sent: 1 };
  }
  if (body.action === "contact") {
    fake.helperEmails.push({ to: "bookandchai.circle@gmail.com", kind: "contact", replyTo: String(body.email), text: String(body.message) });
    // A copy only for a logged-in member, to the address from their login.
    const session = fake.store.get(`${DATA}/member_sessions/anon-test`) || fake.store.get(`${DATA}/member_sessions/token-test`);
    if (me && session?.email) fake.helperEmails.push({ to: String(session.email), kind: "contact_copy", subject: String((body.copy as Record<string, unknown>)?.subject) });
    return { ok: true, sent: 1, copy: Boolean(me) };
  }
  const all = [...fake.store.entries()].filter(([p]) => collectionOf(p) === "requests" && p.startsWith(`${DATA}/requests/`));
  if (body.action === "request") {
    const r = fake.store.get(`${DATA}/requests/${body.requestId}`);
    if (!r || r.requesterMemberId !== me) return { ok: false, error: "not_found" };
    const owner = fake.store.get(`${DATA}/book_contacts/${r.bookId}`);
    if (!owner) return { ok: false, error: "no_owner" };
    fake.helperEmails.push({ to: String(owner.ownerEmail), kind: String(r.type), bookId: String(r.bookId) });
    return { ok: true, sent: 1 };
  }
  if (body.action === "cancelled") {
    const c = fake.store.get(`${DATA}/request_cancels/${body.bookId}`);
    const r = c && fake.store.get(`${DATA}/requests/${c.reqId}`);
    if (!r || r.requesterMemberId !== me) return { ok: false, error: "not_yours" };
    // Its waitlist hears "available again"; the owner gets no email.
    const ownerId = ownerOf(body.bookId);
    const latest = new Map<string, Record<string, unknown>>();
    for (const [, x] of all) {
      if (x.bookId !== body.bookId) continue;
      const prev = latest.get(String(x.requesterMemberId));
      if (!prev || Number(x.createdAt) > Number(prev.createdAt)) latest.set(String(x.requesterMemberId), x);
    }
    let sent = 0;
    for (const [who, x] of latest) {
      if (who === me || who === ownerId || x.type !== "Waitlist" || x.cancelledAt) continue;
      fake.helperEmails.push({ to: String(x.requesterContact), kind: "available", bookId: String(body.bookId) });
      sent++;
    }
    return { ok: true, sent };
  }
  if (body.action === "available") {
    if (ownerOf(body.bookId) !== me) return { ok: false, error: "not_owner" };
    const latest = new Map<string, Record<string, unknown>>();
    for (const [, r] of all) {
      if (r.bookId !== body.bookId) continue;
      const prev = latest.get(String(r.requesterMemberId));
      if (!prev || Number(r.createdAt) > Number(prev.createdAt)) latest.set(String(r.requesterMemberId), r);
    }
    let sent = 0;
    for (const [who, r] of latest) {
      if (who === me || r.type !== "Waitlist" || r.cancelledAt) continue;
      fake.helperEmails.push({ to: String(r.requesterContact), kind: "available", bookId: String(body.bookId) });
      sent++;
    }
    return { ok: true, sent };
  }
  return { ok: false, error: "unknown_action" };
}

/** fetch: Open Library answers "no results"; everything else succeeds. */
export async function fakeFetch(url: string | URL, init?: RequestInit) {
  const href = String(url);
  if (href === MAIL_HELPER_URL) {
    const res = mailHelper(JSON.parse(String(init?.body || "{}")));
    return new Response(JSON.stringify(res), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (href.includes("openlibrary.org")) {
    return new Response(JSON.stringify({ docs: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  fake.fetches.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
}
