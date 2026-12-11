// The circle's mail helper (mail-helper/Code.js, a Google Apps Script). It
// runs here in a sandbox with stand-ins for Apps Script's UrlFetchApp,
// MailApp and friends, and an in-memory Firestore behind the REST URLs.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

const code = readFileSync(resolve(__dirname, "../mail-helper/Code.js"), "utf8");
const FS = "https://firestore.googleapis.com/v1/projects/book-and-chai/databases/(default)/documents";
const FS_TEST = "https://firestore.googleapis.com/v1/projects/book-and-chai-test/databases/(default)/documents";
const DATA = "artifacts/book-and-chai-japan/public/data";
const PRIYA = { id: "BC-PRIY-001", email: "priya@example.com" };
const VARUN = { id: "BC-VARU-002", email: "varun@example.com" };
const AIKO = { id: "BC-AIKO-003", email: "aiko@example.com" };

type Doc = Record<string, unknown>;
let store: Map<string, Doc>; // production database
let testStore: Map<string, Doc>; // test project's database
let sent: Record<string, string>[];
let calls: { url: string; auth: string }[];
let failNextMailTo: string | null;

const iso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString();
const ts = (msAgo = 0) => ({ __ts: iso(msAgo) });

function toValue(v: unknown): unknown {
  if (v && typeof v === "object" && "__ts" in (v as Doc)) return { timestampValue: (v as { __ts: string }).__ts };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "number") return { integerValue: String(v) };
  if (typeof v === "boolean") return { booleanValue: v };
  return { nullValue: null };
}
const toDoc = (path: string, d: Doc) => ({
  name: `${FS}/${path}`,
  fields: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, toValue(v)]))
});
const put = (path: string, d: Doc) => store.set(`${DATA}/${path}`, d);
// A Firebase ID token: only the payload matters here (Firestore checks the rest).
const token = (uid: string, aud = "book-and-chai") =>
  `x.${Buffer.from(JSON.stringify({ aud, user_id: uid })).toString("base64url")}.sig`;

function response(code: number, body: unknown) {
  return { getResponseCode: () => code, getContentText: () => JSON.stringify(body) };
}

const UrlFetchApp = {
  fetch(url: string, opts: { method?: string; headers?: Record<string, string>; payload?: string }) {
    if (url.startsWith("https://www.googleapis.com/drive/") || url.startsWith("https://www.googleapis.com/upload/drive/")) return driveFetch(url, opts);
    const auth = opts.headers?.Authorization || "";
    calls.push({ url, auth });
    const admin = auth === "Bearer admin-oauth";
    // Each project's database is separate.
    const isTest = url.startsWith(FS_TEST + "/") || url.startsWith(FS_TEST + ":");
    const base = isTest ? FS_TEST : FS;
    const db = isTest ? testStore : store;
    const rest = url.slice(base.length + 1);
    // The organizer's own token may list status confirmations (admin only).
    const payload = auth.startsWith("Bearer x.") ? JSON.parse(Buffer.from(auth.split(".")[1], "base64url").toString()) : {};
    if (!admin && payload.admin && /confirmations\?pageSize=1$/.test(rest)) return response(200, { documents: [] });
    if (!admin) {
      // A member's own token may only read their own session (like the rules).
      // Any signed-in visitor may read the email switches (404 until saved).
      if (/meta\/email_switches$/.test(rest) && auth.startsWith("Bearer x.")) {
        const d = db.get(rest);
        return d ? response(200, toDoc(rest, d)) : response(404, {});
      }
      const m = rest.match(/member_sessions\/([^/?]+)$/);
      const uid = auth.startsWith("Bearer x.") ? JSON.parse(Buffer.from(auth.split(".")[1], "base64url").toString()).user_id : "";
      if (!m || m[1] !== uid) return response(403, { error: "denied" });
    }
    // documents:commit with field transforms (the email counter's increments).
    if (url.endsWith(":commit")) {
      for (const w of JSON.parse(opts.payload!).writes) {
        const path = w.transform.document.split("/documents/")[1];
        const d: Doc = { ...(db.get(path) || {}) };
        for (const t of w.transform.fieldTransforms) {
          if (t.increment) d[t.fieldPath] = Number(d[t.fieldPath] || 0) + Number(t.increment.integerValue);
          else d[t.fieldPath] = iso();
        }
        db.set(path, d);
      }
      return response(200, {});
    }
    if (rest.endsWith(":runQuery")) {
      const q = JSON.parse(opts.payload!).structuredQuery;
      // The query's parent: the data root, or a document (e.g. books/<id>).
      const col = `${rest.slice(0, -":runQuery".length)}/${q.from[0].collectionId}/`;
      const f = q.where?.fieldFilter;
      const rows = [...db.entries()]
        .filter(([p, d]) => p.startsWith(col) && !p.slice(col.length).includes("/") && (!f || d[f.field.fieldPath] === f.value.stringValue))
        .map(([p, d]) => ({ document: toDoc(p, d) }));
      return response(200, rows.length ? rows : [{ readTime: iso() }]);
    }
    if (opts.method === "post") {
      const [colPath, qs] = rest.split("?");
      const id = decodeURIComponent(qs.replace("documentId=", ""));
      if (db.has(`${colPath}/${id}`)) return response(409, { error: "ALREADY_EXISTS" });
      db.set(`${colPath}/${id}`, { sentAt: iso() });
      return response(200, {});
    }
    if (opts.method === "delete") return response(db.delete(rest) ? 200 : 404, {});
    const d = db.get(rest);
    return d ? response(200, toDoc(rest, d)) : response(404, {});
  }
};

// Drive web API, for the nightly backup (drive.file: only the script's own
// folder and files, by ID; DriveApp isn't used because it needs full Drive).
let driveFiles: { id: string; name: string; content: string; trashed: boolean }[];
let props: Map<string, string>;
let foldersMade = 0;
const DriveApp = { createFolder: () => { throw new Error("DriveApp needs full Drive access"); } };
function driveFetch(url: string, opts: { method?: string; payload?: string }) {
  const m = (opts.method || "get").toLowerCase();
  if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
    const meta = JSON.parse(String(opts.payload).split("\r\n\r\n")[1].split("\r\n--")[0]);
    const content = String(opts.payload).split("\r\n\r\n")[2].split("\r\n--")[0];
    const f = { id: `file-${driveFiles.length + 1}`, name: meta.name, content, trashed: false };
    driveFiles.push(f);
    return response(200, { id: f.id });
  }
  const path = url.slice("https://www.googleapis.com/drive/v3/".length).split("?")[0];
  if (m === "post" && path === "files") {
    foldersMade++;
    return response(200, { id: `folder-${foldersMade}` });
  }
  const id = path.replace("files/", "");
  if (m === "get") return id.startsWith("folder-") ? response(200, { id, trashed: false }) : response(404, {});
  if (m === "patch") {
    const f = driveFiles.find((x) => x.id === id);
    if (!f) return response(404, {});
    f.trashed = JSON.parse(opts.payload!).trashed;
    return response(200, {});
  }
  return response(400, {});
}
const PropertiesService = {
  getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => props.set(k, v) })
};

function context() {
  return vm.createContext({
    UrlFetchApp,
    DriveApp,
    PropertiesService,
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    MailApp: {
      sendEmail: (mail: Record<string, string>) => {
        if (mail.to === failNextMailTo) {
          failNextMailTo = null;
          throw new Error("Temporary mail failure");
        }
        sent.push(mail);
      },
      getRemainingDailyQuota: () => 100
    },
    ScriptApp: { getOAuthToken: () => "admin-oauth" },
    Utilities: {
      base64DecodeWebSafe: (s: string) => [...Buffer.from(s.replace(/=+$/, ""), "base64url")],
      newBlob: (bytes: number[]) => ({ getDataAsString: () => Buffer.from(bytes).toString("utf8") }),
      formatDate: (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, ""),
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (_alg: string, str: string) => [...createHash("sha256").update(str).digest()].map((b) => (b > 127 ? b - 256 : b))
    },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) })
    },
    console
  });
}

// A daily job (time trigger), e.g. "dailyChatDigest".
function runJob(name: string) {
  const ctx = context();
  vm.runInContext(code, ctx);
  return (ctx[name] as () => unknown)();
}

function run(body: Doc) {
  const ctx = context();
  vm.runInContext(code, ctx);
  return (ctx.doPost as (e: unknown) => Doc)({ postData: { contents: JSON.stringify(body) } });
}

const login = (uid: string, m: { id: string; email: string }, msAgo = 0) =>
  put(`member_sessions/${uid}`, { memberId: m.id, email: m.email, verifiedAt: ts(msAgo) });

beforeEach(() => {
  driveFiles = [];
  props = new Map();
  foldersMade = 0;
  store = new Map();
  testStore = new Map();
  sent = [];
  calls = [];
  failNextMailTo = null;
  put("books/lend-1", { id: "lend-1", title: "The Psychology of Money", owner: "Priya", status: "Requested", lastEvent: "requested", lastEventAt: ts() });
  put("book_contacts/lend-1", { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email });
  put("requests/r1", { bookId: "lend-1", bookTitle: "The Psychology of Money", type: "Request", requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, handoff: "Station", station: "Shibuya", requestedAt: ts(), createdAt: Date.now() });
  login("u-varun", VARUN);
  login("u-priya", PRIYA);
});

describe("mail helper: request alerts", () => {
  it("emails the owner about a member's new request, with Reply going to the requester", () => {
    expect(run({ action: "request", idToken: token("u-varun"), requestId: "r1" })).toEqual({ ok: true, sent: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: PRIYA.email, replyTo: VARUN.email, subject: 'Book & Chai: New request for "The Psychology of Money"', name: "Book & Chai" });
    expect(sent[0].htmlBody).toContain("Varun just requested your book");
    // The site's email design: logo and heading.
    expect(sent[0].htmlBody).toContain('src="https://book-and-chai.web.app/email-logo.png"');
    expect(sent[0].htmlBody).toContain("New request for \u201C");
    expect(sent[0].htmlBody).not.toContain(VARUN.id);
    // Reply by email, or talk in Conversations on My page.
    expect(sent[0].htmlBody).toContain("Reply to this email to arrange the handoff with Varun");
    expect(sent[0].htmlBody).toContain("message Varun in Conversations on your My page");
    // Database reads are made as the circle Gmail; the session read with the member's token.
    expect(calls[0]).toMatchObject({ url: expect.stringContaining("member_sessions/u-varun"), auth: `Bearer ${token("u-varun")}` });
  });

  it("sends each alert once", () => {
    run({ action: "request", idToken: token("u-varun"), requestId: "r1" });
    expect(run({ action: "request", idToken: token("u-varun"), requestId: "r1" })).toMatchObject({ ok: true, sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("refuses someone else's request, an old one, or no login", () => {
    expect(run({ action: "request", idToken: token("u-priya"), requestId: "r1" })).toMatchObject({ ok: false });
    expect(run({ action: "request", idToken: token("u-nobody"), requestId: "r1" })).toMatchObject({ ok: false, error: "not_logged_in" });
    expect(run({ action: "request", idToken: token("u-varun", "other-project"), requestId: "r1" })).toMatchObject({ ok: false, error: "not_logged_in" });
    expect(run({ action: "request", requestId: "r1" })).toMatchObject({ ok: false, error: "not_logged_in" });
    put("requests/r1", { ...store.get(`${DATA}/requests/r1`), requestedAt: ts(60 * 60000) });
    expect(run({ action: "request", idToken: token("u-varun"), requestId: "r1" })).toMatchObject({ ok: false, error: "too_late" });
    expect(sent).toHaveLength(0);
  });

  it("refuses an expired login", () => {
    login("u-old", VARUN, 31 * 86400000);
    expect(run({ action: "request", idToken: token("u-old"), requestId: "r1" })).toMatchObject({ ok: false, error: "not_logged_in" });
  });

  it("waitlist alerts don't share the waitlister's address, and come at most once a day per member and book", () => {
    login("u-aiko", AIKO);
    put("requests/w1", { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, requestedAt: ts() });
    put("requests/w2", { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, requestedAt: ts() });
    expect(run({ action: "request", idToken: token("u-aiko"), requestId: "w1" })).toEqual({ ok: true, sent: 1 });
    expect(run({ action: "request", idToken: token("u-aiko"), requestId: "w2" })).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(PRIYA.email);
    expect(sent[0].replyTo).toBeUndefined();
    expect(JSON.stringify(sent[0])).not.toContain(AIKO.email);
  });

  it("retries a failed send and preserves the daily limit after delivery", () => {
    login("u-aiko", AIKO);
    for (const id of ["w1", "w2"]) {
      put("requests/" + id, { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id,
        requesterName: "Aiko", requesterContact: AIKO.email, requestedAt: ts() });
    }
    const request = { action: "request", idToken: token("u-aiko"), requestId: "w1" };
    failNextMailTo = PRIYA.email;
    expect(run(request)).toEqual({ ok: false, error: "server" });
    expect(sent).toHaveLength(0);
    expect(store.has(DATA + "/mail_log/request_w1")).toBe(false);
    expect(run(request)).toEqual({ ok: true, sent: 1 });
    expect(run(request)).toMatchObject({ sent: 0, duplicate: true });
    expect(run({ ...request, requestId: "w2" })).toMatchObject({ sent: 0, duplicate: true });
    expect(sent).toHaveLength(1);
  });

  it("escapes what members typed", () => {
    put("requests/r1", { ...store.get(`${DATA}/requests/r1`), requesterName: "<b>Varun</b>" });
    run({ action: "request", idToken: token("u-varun"), requestId: "r1" });
    expect(sent[0].htmlBody).toContain("&lt;b&gt;Varun&lt;/b&gt;");
  });
});

describe("mail helper: available again", () => {
  beforeEach(() => {
    put("books/lend-1", { id: "lend-1", title: "The Psychology of Money", owner: "Priya", status: "Available", lastEvent: "available", lastEventAt: ts() });
    put("requests/w1", { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, handoff: "Mail", requestedAt: ts(5000) });
    put("requests/w2", { bookId: "lend-1", type: "Waitlist", requesterMemberId: "BC-KENJ-004", requesterName: "Kenji", requesterContact: "kenji@example.com", requestedAt: ts(4000) });
    // Varun waited, then borrowed it (his later Request takes him off the list).
    put("requests/w0", { bookId: "lend-1", type: "Waitlist", requesterMemberId: VARUN.id, requesterContact: VARUN.email, requestedAt: ts(90000) });
    put("requests/r1", { ...store.get(`${DATA}/requests/r1`), requestedAt: ts(60000) });
  });

  it("emails everyone still waiting, once", () => {
    expect(run({ action: "available", idToken: token("u-priya"), bookId: "lend-1" })).toEqual({ ok: true, sent: 2 });
    expect(sent.map((m) => m.to).sort()).toEqual([AIKO.email, "kenji@example.com"]);
    expect(sent[0].subject).toBe('Book & Chai: "The Psychology of Money" is available again');
    expect(sent[0].htmlBody).toContain("Request now");
    for (const m of sent) expect(JSON.stringify(m)).not.toMatch(/BC-[A-Z]{4}-\d{3}/);
    expect(run({ action: "available", idToken: token("u-priya"), bookId: "lend-1" })).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(2);
  });

  it("retries the remaining waitlist delivery without resending earlier emails", () => {
    const request = { action: "available", idToken: token("u-priya"), bookId: "lend-1" };
    failNextMailTo = "kenji@example.com";
    expect(run(request)).toEqual({ ok: false, error: "server" });
    expect(sent.map((mail) => mail.to)).toEqual([AIKO.email]);
    expect(run(request)).toEqual({ ok: true, sent: 1 });
    expect(sent.map((mail) => mail.to)).toEqual([AIKO.email, "kenji@example.com"]);
  });

  it("only for the book's owner, and only right after it became Available", () => {
    expect(run({ action: "available", idToken: token("u-varun"), bookId: "lend-1" })).toMatchObject({ ok: false, error: "not_owner" });
    put("books/lend-1", { ...store.get(`${DATA}/books/lend-1`), lastEventAt: ts(60 * 60000) });
    expect(run({ action: "available", idToken: token("u-priya"), bookId: "lend-1" })).toMatchObject({ ok: false });
    put("books/lend-1", { ...store.get(`${DATA}/books/lend-1`), status: "Borrowed", lastEvent: "borrowed", lastEventAt: ts() });
    expect(run({ action: "available", idToken: token("u-priya"), bookId: "lend-1" })).toMatchObject({ ok: false });
    expect(sent).toHaveLength(0);
  });

  it("skips members who left the waitlist", () => {
    put("requests/w1", { ...store.get(`${DATA}/requests/w1`), cancelledAt: ts(1000) });
    expect(run({ action: "available", idToken: token("u-priya"), bookId: "lend-1" })).toEqual({ ok: true, sent: 1 });
    expect(sent.map((m) => m.to)).toEqual(["kenji@example.com"]);
  });

  it("refuses unknown actions", () => {
    expect(run({ action: "anything", idToken: token("u-priya"), to: "x@y.z" })).toMatchObject({ ok: false, error: "unknown_action" });
  });
});

describe("mail helper: a requester cancelled", () => {
  beforeEach(() => {
    const at = ts();
    put("books/lend-1", { id: "lend-1", title: "The Psychology of Money", owner: "Priya", status: "Available", lastEvent: "available", lastEventAt: at });
    put("requests/r1", { ...store.get(`${DATA}/requests/r1`), cancelledAt: at });
    put("request_cancels/lend-1", { bookId: "lend-1", reqId: "r1", requesterName: "Varun", cancelledAt: at });
    put("requests/w1", { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, requestedAt: ts(500) });
  });

  it("emails the waitlist (not the owner: they see it on My page), once", () => {
    expect(run({ action: "cancelled", idToken: token("u-varun"), bookId: "lend-1" })).toEqual({ ok: true, sent: 1 });
    expect(sent.map((m) => m.to)).toEqual([AIKO.email]);
    expect(sent[0].subject).toBe('Book & Chai: "The Psychology of Money" is available again');
    expect(run({ action: "cancelled", idToken: token("u-varun"), bookId: "lend-1" })).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("only for the member who cancelled, right when they did", () => {
    expect(run({ action: "cancelled", idToken: token("u-priya"), bookId: "lend-1" })).toMatchObject({ ok: false });
    put("books/lend-1", { ...store.get(`${DATA}/books/lend-1`), lastEventAt: ts(-0) , lastEvent: "borrowed", status: "Borrowed" });
    expect(run({ action: "cancelled", idToken: token("u-varun"), bookId: "lend-1" })).toMatchObject({ ok: false });
    expect(sent).toHaveLength(0);
  });
});

describe("test site (book-and-chai-test)", () => {
  it("reads and writes only the test database, and marks the email [TEST]", () => {
    // The same request, but in the test project's database.
    for (const [k, v] of store) testStore.set(k, structuredClone(v));
    const prodBefore = new Map(store);
    expect(run({ action: "request", idToken: token("u-varun", "book-and-chai-test"), requestId: "r1" })).toMatchObject({ ok: true, sent: 1 });

    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe('[TEST] Book & Chai: New request for "The Psychology of Money"');
    expect(calls.every((c) => c.url.startsWith(FS_TEST))).toBe(true);
    expect(testStore.has(`${DATA}/mail_log/request_r1`)).toBe(true);
    expect(store).toEqual(prodBefore); // production untouched
  });

  it("links to the test site in its emails", () => {
    for (const [k, v] of store) testStore.set(k, structuredClone(v));
    testStore.set(`${DATA}/requests/r1`, { ...testStore.get(`${DATA}/requests/r1`), type: "Waitlist" });
    run({ action: "request", idToken: token("u-varun", "book-and-chai-test"), requestId: "r1" });
    expect(sent[0].htmlBody).toContain("https://book-and-chai-test.web.app/");
    expect(sent[0].htmlBody).toContain("https://book-and-chai-test.web.app/email-logo.png");
    expect(sent[0].htmlBody).not.toContain("https://book-and-chai.web.app/");
  });

  it("still refuses any other project", () => {
    expect(run({ action: "request", idToken: token("u-varun", "someone-elses-project"), requestId: "r1" })).toMatchObject({ ok: false, error: "not_logged_in" });
    expect(calls).toHaveLength(0);
  });
});

describe("organizer and Pass Along handovers", () => {
  const adminToken = `x.${Buffer.from(JSON.stringify({ aud: "book-and-chai", user_id: "admin", admin: true })).toString("base64url")}.sig`;

  it("emails the waitlist when the organizer fixes a book to Available", () => {
    put("books/lend-1", { id: "lend-1", title: "The Psychology of Money", owner: "Priya", status: "Available", lastEvent: "available", lastEventAt: ts() });
    put("requests/w1", { bookId: "lend-1", type: "Waitlist", requesterMemberId: AIKO.id, requesterContact: AIKO.email, requestedAt: ts(60000) });
    expect(run({ action: "available_admin", idToken: adminToken, bookId: "lend-1" })).toMatchObject({ ok: true, sent: 1 });
    expect(sent.map((m) => m.to)).toContain(AIKO.email);
  });

  it("refuses the organizer's action from a member's sign-in", () => {
    put("books/lend-1", { id: "lend-1", title: "x", status: "Available", lastEvent: "available", lastEventAt: ts() });
    expect(run({ action: "available_admin", idToken: token("u-varun"), bookId: "lend-1" })).toMatchObject({ ok: false, error: "not_admin" });
    expect(sent).toHaveLength(0);
  });

  it("alerts the reader, not the old holder, about a Pass Along book not yet picked up", () => {
    put("books/pass-1", { id: "pass-1", title: "Ikigai", owner: "Priya", tier: "pass-along", status: "Borrowed", lastEvent: "borrowed", lastEventAt: ts() });
    put("book_contacts/pass-1", { ownerMemberId: PRIYA.id, ownerEmail: PRIYA.email, handoverRequestId: "h1" });
    put("requests/h1", { bookId: "pass-1", type: "Request", requesterMemberId: VARUN.id, requesterName: "Varun", requesterContact: VARUN.email, requestedAt: ts(600000) });
    put("requests/w2", { bookId: "pass-1", bookTitle: "Ikigai", type: "Waitlist", requesterMemberId: AIKO.id, requesterName: "Aiko", requesterContact: AIKO.email, requestedAt: ts(), createdAt: Date.now() });
    login("u-aiko", AIKO);
    expect(run({ action: "request", idToken: token("u-aiko"), requestId: "w2" })).toMatchObject({ ok: true, sent: 1 });
    expect(sent[0].to).toBe(VARUN.email);
  });
});

describe("Daily: email about unread Conversations messages", () => {
  const sha = (x: string) => createHash("sha256").update(x.trim().toLowerCase()).digest("hex");
  beforeEach(() => {
    put("members/BC-PRIY-001", { memberId: PRIYA.id, email: PRIYA.email });
    put("members/BC-VARU-002", { memberId: VARUN.id, email: VARUN.email });
  });

  it("tells the member about the owner's unread reply, once, without the text or any Member ID", () => {
    put("chats/r1", { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: "Varun", lastFrom: "owner", lastAt: ts(2 * 3600000) });
    expect(runJob("dailyChatDigest")).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: VARUN.email, subject: "Book & Chai: you have new messages" });
    expect(sent[0].htmlBody).toContain("The Psychology of Money");
    expect(sent[0].htmlBody).toContain("from Priya");
    expect(sent[0].htmlBody).not.toContain(VARUN.id);
    expect(sent[0].htmlBody).not.toContain(PRIYA.id);
    // The next run doesn't repeat it.
    expect(runJob("dailyChatDigest")).toBe(0);
  });

  it("tells the owner (found by the chat's ownerKey) about the member's message", () => {
    put("chats/r1", { bookId: "lend-1", bookTitle: "The Psychology of Money", memberName: "Varun", ownerKey: sha(PRIYA.id), lastFrom: "member", lastAt: ts(3 * 3600000) });
    runJob("dailyChatDigest");
    expect(sent.map((m) => m.to)).toEqual([PRIYA.email]);
    expect(sent[0].htmlBody).toContain("from Varun");
  });

  it("skips messages already read, very new, or older than a day; nothing when switched off", () => {
    put("chats/r1", { bookId: "lend-1", bookTitle: "T", lastFrom: "owner", lastAt: ts(2 * 3600000), memberSeenAt: ts(3600000) });
    put("chats/r2", { bookId: "lend-1", bookTitle: "T", lastFrom: "owner", lastAt: ts(10 * 60000) });
    put("chats/r3", { bookId: "lend-1", bookTitle: "T", lastFrom: "owner", lastAt: ts(30 * 3600000) });
    put("requests/r2", { bookId: "lend-1", requesterMemberId: VARUN.id, requesterContact: VARUN.email });
    put("requests/r3", { bookId: "lend-1", requesterMemberId: VARUN.id, requesterContact: VARUN.email });
    expect(runJob("dailyChatDigest")).toBe(0);
    put("chats/r1", { bookId: "lend-1", bookTitle: "T", lastFrom: "owner", lastAt: ts(2 * 3600000) });
    put("meta/email_switches", { helper_chat_digest: false });
    expect(runJob("dailyChatDigest")).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("the test site's digest is off unless switched on", () => {
    testStore.set(`${DATA}/requests/t1`, { bookId: "b", requesterMemberId: VARUN.id, requesterContact: VARUN.email });
    testStore.set(`${DATA}/chats/t1`, { bookId: "b", bookTitle: "T", lastFrom: "owner", lastAt: ts(2 * 3600000) });
    expect(runJob("dailyChatDigest")).toBe(0);
    testStore.set(`${DATA}/meta/email_switches`, { helper_chat_digest: true });
    expect(runJob("dailyChatDigest")).toBe(1);
    expect(sent[0].subject).toBe("[TEST] Book & Chai: you have new messages");
  });
});

describe("Daily: backup of the production database to Drive", () => {
  it("writes one JSON file with every collection and each book's history, leaving out logins", () => {
    put("books/lend-1/events/e1", { type: "listed", at: ts() });
    const name = String(runJob("dailyBackup"));
    expect(name).toMatch(/^book-and-chai-backup-.*\.json \(\d+ records\)$/);
    expect(driveFiles).toHaveLength(1);
    const data = JSON.parse(driveFiles[0].content);
    expect(data.project).toBe("book-and-chai");
    expect(data.collections.books).toHaveLength(1);
    expect(data.collections["books/*/events"]).toHaveLength(1);
    expect(data.collections.requests).toHaveLength(1);
    expect(data.collections).not.toHaveProperty("member_sessions");
  });

  it("reuses its folder, and moves backups older than 14 days to the bin (no Drive search)", () => {
    runJob("dailyBackup");
    expect(foldersMade).toBe(1);
    // Pretend the first backup is 15 days old.
    const kept = JSON.parse(props.get("BACKUP_FILES")!);
    kept[0].at = Date.now() - 15 * 86400000;
    props.set("BACKUP_FILES", JSON.stringify(kept));
    runJob("dailyBackup");
    expect(foldersMade).toBe(1); // same folder
    expect(driveFiles.map((f) => f.trashed)).toEqual([true, false]);
    expect(JSON.parse(props.get("BACKUP_FILES")!)).toHaveLength(1);
  });
});

describe("Welcome email (joining)", () => {
  const KENJI = { id: "BC-KENJ-004", email: "kenji@example.com" };
  const hash = (e: string) => createHash("sha256").update(e).digest("hex");
  beforeEach(() => put(`member_directory/${KENJI.id}`, { memberId: KENJI.id, name: "Kenji", emailHash: hash(KENJI.email), createdAt: Date.now() }));

  it("emails the new member their ID, with a copy to the circle inbox, once", () => {
    const body = { action: "welcome", idToken: token("u-new"), memberId: KENJI.id, email: "Kenji@Example.com" };
    expect(run(body)).toEqual({ ok: true, sent: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: KENJI.email, bcc: "bookandchai.circle@gmail.com", subject: "Welcome to Book & Chai \u2014 Your Member Invite ID: BC-KENJ-004" });
    expect(sent[0].htmlBody).toContain("Welcome to Book &amp; Chai, Kenji");
    expect(sent[0].htmlBody).toContain(">BC-KENJ-004<");
    expect(sent[0].htmlBody).toContain("Open the bookshelf");
    expect(sent[0].htmlBody).toContain("If you didn't join");
    expect(run(body)).toEqual({ ok: true, sent: 0, duplicate: true });
    expect(sent).toHaveLength(1);
  });

  it("only to the address in the new directory entry, and only right after joining", () => {
    expect(run({ action: "welcome", idToken: token("u-new"), memberId: KENJI.id, email: "someone@else.com" })).toEqual({ ok: false, error: "not_found" });
    put(`member_directory/${KENJI.id}`, { memberId: KENJI.id, name: "Kenji", emailHash: hash(KENJI.email), createdAt: Date.now() - 16 * 60000 });
    expect(run({ action: "welcome", idToken: token("u-new"), memberId: KENJI.id, email: KENJI.email })).toEqual({ ok: false, error: "too_late" });
    expect(run({ action: "welcome", idToken: token("u-new", "other-project"), memberId: KENJI.id, email: KENJI.email })).toEqual({ ok: false, error: "not_logged_in" });
    expect(sent).toHaveLength(0);
  });
});

describe("Contact form", () => {
  const visitor = (uid: string, over: Doc = {}) => ({ action: "contact", idToken: token(uid), name: "Aiko", email: "aiko@example.com", topic: "General Question", message: "How do I join?", ...over });

  it("a visitor: the circle inbox gets it with Reply going to them; no copy to the typed address", () => {
    expect(run(visitor("u-visitor"))).toEqual({ ok: true, sent: 1, copy: false });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "bookandchai.circle@gmail.com", replyTo: "aiko@example.com", subject: "Book & Chai: Contact: General Question \u2014 from Aiko" });
    expect(sent[0].htmlBody).toContain("How do I join?");
    expect(sent[0].htmlBody).not.toContain("Member ID");
  });

  it("a logged-in member: their Member ID for the circle, and a copy to their own address (not the one typed)", () => {
    const res = run(visitor("u-varun", { name: "Varun", email: "typed@else.com", copy: { subject: "\u304A\u554F\u3044\u5408\u308F\u305B\u306E\u63A7\u3048", messageLabel: "\u5185\u5BB9" } }));
    expect(res).toEqual({ ok: true, sent: 1, copy: true });
    expect(sent.map((m) => m.to)).toEqual(["bookandchai.circle@gmail.com", VARUN.email]);
    expect(sent[0].replyTo).toBe(VARUN.email);
    expect(sent[0].htmlBody).toContain(VARUN.id);
    expect(sent[1].subject).toBe("Book & Chai: \u304A\u554F\u3044\u5408\u308F\u305B\u306E\u63A7\u3048");
    expect(sent[1].htmlBody).toContain("\u5185\u5BB9");
  });

  it("daily limits: 3 per sender, 20 per site", () => {
    for (let i = 0; i < 3; i++) expect(run(visitor("u-a")).ok).toBe(true);
    expect(run(visitor("u-a"))).toEqual({ ok: false, error: "limit" });
    for (let i = 0; i < 17; i++) expect(run(visitor(`u-${i}`)).ok).toBe(true);
    expect(run(visitor("u-new"))).toEqual({ ok: false, error: "limit" });
    expect(sent).toHaveLength(20);
  });

  it("refuses an empty or very long message, a bad email, or no sign-in", () => {
    expect(run(visitor("u-v", { message: "" }))).toEqual({ ok: false, error: "bad_request" });
    expect(run(visitor("u-v", { message: "x".repeat(3001) }))).toEqual({ ok: false, error: "bad_request" });
    expect(run(visitor("u-v", { email: "not-an-email" }))).toEqual({ ok: false, error: "bad_request" });
    expect(run({ ...visitor("u-v"), idToken: "junk" })).toEqual({ ok: false, error: "not_logged_in" });
    expect(sent).toHaveLength(0);
  });
});

describe("Emails sent per day (email_counts)", () => {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, ""); // the stand-in formatDate
  const counts = () => store.get(`${DATA}/email_counts/${day}`);

  it("counts every email, its recipients and its kind, in that site's database", () => {
    const KENJI = { id: "BC-KENJ-004", email: "kenji@example.com" };
    put(`member_directory/${KENJI.id}`, { memberId: KENJI.id, name: "Kenji", emailHash: createHash("sha256").update(KENJI.email).digest("hex"), createdAt: Date.now() });
    run({ action: "welcome", idToken: token("u-new"), memberId: KENJI.id, email: KENJI.email });
    run({ action: "request", idToken: token("u-varun"), requestId: "r1" });
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toHaveProperty("kind"); // not passed to Gmail
    // The welcome email has 2 recipients (the member and the circle copy).
    expect(counts()).toMatchObject({ emails: 2, recipients: 3, "kinds.welcome": 1, "kinds.request": 1 });
    expect(testStore.size).toBe(0);
  });

  it("a duplicate that isn't sent isn't counted", () => {
    run({ action: "request", idToken: token("u-varun"), requestId: "r1" });
    run({ action: "request", idToken: token("u-varun"), requestId: "r1" });
    expect(counts()).toMatchObject({ emails: 1, recipients: 1 });
  });

  it("tells the organizer how much of Gmail's daily allowance is left; nobody else", () => {
    const adminToken = `x.${Buffer.from(JSON.stringify({ aud: "book-and-chai", user_id: "admin", admin: true })).toString("base64url")}.sig`;
    expect(run({ action: "quota", idToken: adminToken })).toEqual({ ok: true, remaining: 100 });
    expect(run({ action: "quota", idToken: token("u-varun") })).toEqual({ ok: false, error: "not_admin" });
  });
});
