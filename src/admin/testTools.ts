// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: test users, test books, and clearing the test database (Test only).
import { collection, doc, getDocs, runTransaction, writeBatch, serverTimestamp } from "firebase/firestore";
import { EMAIL_SWITCHES_DOC } from "../emailSwitchList";
import { emailKey } from "../emailKey";
import { findDuplicate } from "../bookMatch";
import { db, APP_ID, DB_ENV, ADMIN_EMAIL, store, showToast, esc, ref } from "./context";

let testUsersBusy = false;
const testUsersButton = document.getElementById("testusers-add");
const removeTestUsersButton = document.getElementById("testusers-remove");
const testUsersCount = document.getElementById("testusers-n");
const testUsersList = document.getElementById("testusers-list");
const testUsersStatus = document.getElementById("testusers-status");
const isTestUser = (member) => member?.isTest === true;

export function renderTestUsersPanel() {
  const members = store.members.filter(isTestUser).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  document.getElementById("testusers-count").textContent = members.length;
  testUsersList.innerHTML = members.map((m) =>
    `<li class="flex flex-wrap items-center gap-x-2 gap-y-1"><strong>${esc(m.name)}</strong><span>${esc(m.memberId)}</span>
      <button type="button" class="bc-btn-outline px-2 py-1 cursor-pointer" data-test-user-email="${esc(m.id)}" aria-label="Copy email for ${esc(m.name)}">Copy email</button></li>`
  ).join("");
  testUsersButton.disabled = testUsersBusy;
  removeTestUsersButton.disabled = testUsersBusy || members.length === 0;
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-test-user-email]");
  if (!button) return;
  const member = store.members.find((m) => m.id === button.dataset.testUserEmail && m.isTest === true);
  if (!member?.email) return;
  try {
    await navigator.clipboard.writeText(member.email);
    showToast(`Email copied for ${member.memberId}.`);
  } catch {
    window.prompt("Copy test email", member.email);
  }
});

removeTestUsersButton.addEventListener("click", async () => {
  const ids = store.members.filter(isTestUser).map((member) => member.id);
  if (testUsersBusy || !ids.length) return;
  const environment = DB_ENV === "test" ? "staging" : "production";
  if (!confirm(`Remove all ${ids.length} test users from ${environment}? Their logins will stop working. Books and activity will be kept.`)) return;

  testUsersBusy = true;
  renderTestUsersPanel();
  testUsersStatus.textContent = "Removing test users…";
  let removed = 0;
  try {
    for (let offset = 0; offset < ids.length; offset += 50) {
      const batch = ids.slice(offset, offset + 50);
      removed += await runTransaction(db, async (transaction) => {
        const members = await Promise.all(batch.map((id) => transaction.get(ref("members", id))));
        const deletedAt = Date.now();
        const testMembers = members.filter((member) => isTestUser(member.data()));
        const emailHashes = await Promise.all(testMembers.map((member) => member.data().email ? emailKey(member.data().email) : ""));
        for (const [index, member] of testMembers.entries()) {
          const data = member.data();
          const memberId = member.id;
          transaction.set(ref("deletions", `${deletedAt}_${memberId}`), {
            kind: "member", snapshot: { member: data }, memberId, name: data.name || "",
            email: data.email || "", city: data.city || "", joinedAt: data.createdAt || null,
            deletedVia: "Admin Dashboard", deletedBy: ADMIN_EMAIL, deletedAt
          });
          transaction.delete(ref("members", memberId));
          transaction.delete(ref("member_directory", memberId));
          if (emailHashes[index]) transaction.delete(ref("member_emails", emailHashes[index]));
        }
        return testMembers.length;
      });
    }
    testUsersStatus.textContent = `Removed ${removed} test ${removed === 1 ? "user" : "users"}.`;
  } catch (err) {
    testUsersStatus.textContent = `Stopped after removing ${removed} test users. ${err.message || "Try again."}`;
  } finally {
    testUsersBusy = false;
    renderTestUsersPanel();
  }
});

testUsersButton.addEventListener("click", async () => {
  if (testUsersBusy) return;
  const count = testUsersCount.valueAsNumber;
  if (!testUsersCount.reportValidity() || !Number.isInteger(count)) return;
  const inbox = (import.meta.env.VITE_CIRCLE_EMAIL || "").trim().toLowerCase();
  const gmail = inbox.match(/^([^@+\s]+)(?:\+[^@\s]+)?@(gmail\.com|googlemail\.com)$/);
  if (!gmail) {
    testUsersStatus.textContent = "Configure the Book & Chai Gmail address before creating test users.";
    return;
  }
  testUsersBusy = true;
  renderTestUsersPanel();
  testUsersStatus.textContent = "Creating test users…";
  try {
    const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
    const aliases = await Promise.all(Array.from({ length: count }, async () => {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(13)), (byte) => alphabet[byte & 31]).join("");
      const email = `${gmail[1]}+${token}@${gmail[2]}`;
      return { email, hash: await emailKey(email) };
    }));
    await runTransaction(db, async (transaction) => {
      const counter = ref("meta", "test_user_counter");
      const last = (await transaction.get(counter)).data()?.last ?? 2;
      const available = aliases.map((_, offset) => {
        const index = last + offset + 1;
        const memberId = `BC-TEST-${String(index).padStart(3, "0")}`;
        return { index, memberId, record: ref("members", memberId), directory: ref("member_directory", memberId) };
      });
      const existingMembers = await Promise.all(available.flatMap(({ record, directory }) =>
        [transaction.get(record), transaction.get(directory)]
      ));
      if (existingMembers.some((member) => member.exists())) {
        throw new Error("A test Member ID is already reserved. No users were added.");
      }
      const reservations = aliases.map(({ hash }) => ref("member_emails", hash));
      const existingReservations = await Promise.all(reservations.map((reservation) => transaction.get(reservation)));
      if (existingReservations.some((reservation) => reservation.exists()) || new Set(aliases.map(({ hash }) => hash)).size !== count) {
        throw new Error("An email alias was already reserved. Try again to generate new aliases.");
      }
      const createdAt = Date.now();
      for (const [offset, { index, memberId, record, directory }] of available.entries()) {
        const { email, hash } = aliases[offset];
        const name = `[TEST] Test Reader ${index}`;
        transaction.set(record, { memberId, name, email, phone: "0000000000", city: "Japan", isTest: true, createdAt });
        transaction.set(directory, { memberId, name, emailHash: hash, createdAt });
        transaction.set(reservations[offset], { createdAt });
      }
      transaction.set(counter, { last: last + count });
    });
    testUsersStatus.textContent = `Created ${count} test ${count === 1 ? "user" : "users"}. No emails were sent.`;
  } catch (err) {
    testUsersStatus.textContent = err.message || "Could not create test users.";
  } finally {
    testUsersBusy = false;
    renderTestUsersPanel();
  }
});

// ---------- Test books ----------
// Fill the shelf with clearly marked books (ID "test-…", title "[TEST] …",
// isTest) under chosen members, to see how the shelf and My page look
// with many books. Nothing here sends an email. "Remove all test books"
// deletes them with everything that points at them (owner records,
// history, requests, status updates and Deleted Books entries), without
// logging them as deleted.
export const TEST_TITLES = [
  ["The Remains of the Day", "Kazuo Ishiguro"], ["Norwegian Wood", "Haruki Murakami"],
  ["Klara and the Sun", "Kazuo Ishiguro"], ["Convenience Store Woman", "Sayaka Murata"],
  ["Before the Coffee Gets Cold", "Toshikazu Kawaguchi"], ["The Midnight Library", "Matt Haig"],
  ["Pachinko", "Min Jin Lee"], ["Educated", "Tara Westover"], ["Sapiens", "Yuval Noah Harari"],
  ["The Housekeeper and the Professor", "Yoko Ogawa"], ["Tomorrow, and Tomorrow, and Tomorrow", "Gabrielle Zevin"],
  ["A Very Long Title About Tea, Trains and the Quiet Towns Along the Sea of Japan", "Test Author"]
];
export const isTestBookId = (id) => String(id || "").startsWith("test-");
export const testBooks = () => store.shelfBooks.filter((b) => b.isTest === true || isTestBookId(b.id));
export let testPicked = null; // Member IDs chosen in the Members dropdown
export let testBusy = false;

export function renderTestBooksPanel() {
  document.getElementById("testbooks-count").textContent = testBooks().length;
  const members = store.members.filter((m) => m.email);
  const ids = members.map((m) => m.memberId || m.id);
  if (!testPicked) testPicked = new Set(ids.slice(0, 1));
  for (const id of [...testPicked]) if (!ids.includes(id)) testPicked.delete(id);
  const list = document.getElementById("testbooks-member-list");
  const allOn = members.length > 0 && ids.every((id) => testPicked.has(id));
  list.innerHTML = members.length
    ? `<label class="ms-drop-item ms-drop-all"><input type="checkbox" data-test-member-all${allOn ? " checked" : ""} /> Select all (${members.length})</label>` +
      members.map((m) => {
        const id = m.memberId || m.id;
        return `<label class="ms-drop-item"><input type="checkbox" data-test-member="${esc(id)}"${testPicked.has(id) ? " checked" : ""} /> ${esc(m.name || id)} <span class="text-[#5f6577]">(${esc(id)})</span></label>`;
      }).join("")
    : `<p class="ms-drop-item text-[#5f6577]">No members yet.</p>`;
  const names = members.filter((m) => testPicked.has(m.memberId || m.id)).map((m) => m.name || m.memberId || m.id);
  document.getElementById("testbooks-member-summary").textContent =
    !names.length ? "Choose members" : allOn && names.length > 2 ? `All members (${names.length})` : names.length > 3 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  document.getElementById("testbooks-add").disabled = testBusy || !members.length;
  document.getElementById("testbooks-remove").disabled = testBusy || testBooks().length === 0;
}

export function setTestStatus(msg) {
  document.getElementById("testbooks-status").textContent = msg;
}

// Members dropdown: tick any number of members (or Select all).
document.getElementById("testbooks-member-list").addEventListener("change", (e) => {
  testPicked = testPicked || new Set();
  if (e.target.matches("[data-test-member-all]")) {
    const ids = store.members.filter((m) => m.email).map((m) => m.memberId || m.id);
    testPicked = new Set(e.target.checked ? ids : []);
  } else if (e.target.matches("[data-test-member]")) {
    if (e.target.checked) testPicked.add(e.target.dataset.testMember);
    else testPicked.delete(e.target.dataset.testMember);
  }
  renderTestBooksPanel();
});
// Close the dropdown when clicking elsewhere.
document.addEventListener("click", (e) => {
  const drop = document.getElementById("testbooks-member");
  if (drop?.open && !drop.contains(e.target)) drop.open = false;
});

export async function addTestBooks() {
  const perMember = Math.max(1, Math.min(50, Number(document.getElementById("testbooks-n").value) || 0));
  const members = store.members.filter((m) => m.email && testPicked?.has(m.memberId || m.id));
  if (!members.length) return setTestStatus("Choose at least one member first.");
  if (!confirm(`Add ${perMember * members.length} test books (${perMember} each for ${members.map((m) => m.name || m.memberId || m.id).join(", ")})? They show on the public shelf until you remove them.`)) return;
  testBusy = true;
  renderTestBooksPanel();
  const base = ["artifacts", APP_ID, "public", "data"];
  const run = Date.now();
  let added = 0;
  // Each member gets titles they don't list yet (a second copy from
  // another member is fine, like on the site).
  const ownerOf = new Map(store.bookContacts.map((c) => [String(c.id), String(c.ownerMemberId || "").toUpperCase()]));
  try {
    for (const [mi, m] of members.entries()) {
      const memberId = m.memberId || m.id;
      const batch = writeBatch(db);
      let inBatch = 0;
      const mine = store.shelfBooks.filter((b) => ownerOf.get(String(b.id)) === String(memberId).toUpperCase());
      // Start each member at a different title, so the shelf gets a mix
      // (copies of the same book still happen once titles wrap round).
      const shift = (mi * perMember) % TEST_TITLES.length;
      const rotated = [...TEST_TITLES.slice(shift), ...TEST_TITLES.slice(0, shift)];
      const free = rotated.filter(([title, author]) => !findDuplicate(mine, title, author));
      let next = 0;
      for (let i = 0; i < perMember; i++) {
        const n = i * members.length + mi; // interleave members on the shelf
        if (next >= free.length) break; // no unused titles left
        inBatch++;
        const [title, author] = free[next++];
        const tier = n % 3 === 0 ? "pass-along" : "lend";
        const id = `test-${run}-${String(n + 1).padStart(3, "0")}`;
        batch.set(doc(db, ...base, "books", id), {
          id,
          title: `[TEST] ${title}`,
          author,
          tier,
          genre: tier === "pass-along" ? "Pass Along" : "Lend · 30d",
          city: m.city || "Tokyo",
          owner: m.name || memberId,
          status: "Available",
          coverBg: "",
          note: "Test book for checking the shelf layout.",
          isTest: true,
          createdAt: run - n * 1000,
          lastEvent: "listed",
          lastEventAt: serverTimestamp()
        });
        batch.set(doc(db, ...base, "book_contacts", id), {
          ownerMemberId: memberId,
          ownerEmail: String(m.email).trim().toLowerCase(),
          updatedAt: run
        });
        batch.set(doc(db, ...base, "books", id, "events", `listed-${id}`), { type: "listed", at: serverTimestamp() });
      }
      if (!inBatch) break;
      await batch.commit();
      added += inBatch;
      setTestStatus(`Added ${added} of ${perMember * members.length}…`);
    }
    const asked = perMember * members.length;
    setTestStatus(
      added < asked
        ? `Added ${added} of ${asked} test books: those members already list every test title. No emails were sent.`
        : `Added ${added} test books. No emails were sent.`
    );
    showToast(`Added ${added} test books.`);
  } catch (err) {
    console.error("Add test books error:", err);
    setTestStatus(`Stopped after ${added} books: ${err.message}. If it says "permission", publish the latest Firestore rules first.`);
  } finally {
    testBusy = false;
    renderTestBooksPanel();
  }
}

export async function commitDeletes(refs) {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}

export async function removeTestBooks() {
  const list = testBooks();
  if (!list.length) return setTestStatus("There are no test books.");
  if (!confirm(`Remove all ${list.length} test books, with their history, requests and status updates? Real books are not touched.`)) return;
  testBusy = true;
  renderTestBooksPanel();
  const base = ["artifacts", APP_ID, "public", "data"];
  try {
    const ids = new Set(list.map((b) => String(b.id)));
    const isTestRow = (r) => ids.has(String(r.bookId)) || isTestBookId(r.bookId);
    const refs = [];
    for (const id of ids) {
      const events = await getDocs(collection(db, ...base, "books", id, "events"));
      events.forEach((d) => refs.push(d.ref));
      refs.push(doc(db, ...base, "book_contacts", id));
      refs.push(doc(db, ...base, "request_cancels", id));
      refs.push(doc(db, ...base, "books", id));
    }
    for (const col of ["requests", "confirmations", "deletions"]) {
      store[col].filter(isTestRow).forEach((r) => refs.push(doc(db, ...base, col, r.id)));
    }
    // Each request's owner view and email record share its ID.
    for (const r of store.requests.filter(isTestRow)) {
      refs.push(doc(db, ...base, "owner_requests", r.id));
      refs.push(doc(db, ...base, "request_contacts", r.id));
    }
    for (const c of store.confirmations.filter(isTestRow)) refs.push(doc(db, ...base, "checkin_notes", c.id));
    setTestStatus(`Removing ${list.length} test books…`);
    await commitDeletes(refs);
    setTestStatus(`Removed ${list.length} test books.`);
    showToast(`Removed ${list.length} test books.`);
  } catch (err) {
    console.error("Remove test books error:", err);
    setTestStatus(`Remove stopped: ${err.message}. Press the button again to finish.`);
  } finally {
    testBusy = false;
    renderTestBooksPanel();
  }
}

// ---------- Clear test database (Test only) ----------
// Every collection of the site's data; books also have their history.
// The rules allow this only to the organizer on the test project.
export const TEST_COLLECTIONS = [
  "books", "book_contacts", "members", "member_directory", "member_emails", "member_sessions",
  "requests", "owner_requests", "request_contacts", "request_cancels", "confirmations",
  "checkin_notes", "my_reports", "reports", "report_marks", "waitlist_marks", "favorites",
  "deletions", "chats", "mail_log", "meta"
];
export const KEEP_DOCS = new Set(["meta/" + EMAIL_SWITCHES_DOC[1]]); // the Email switches stay
export const clearPanel = document.getElementById("cleartest-panel");
if (DB_ENV === "test" && clearPanel) {
  clearPanel.classList.remove("hidden");
  clearPanel.classList.add("inline-flex");
}
export async function clearTestDatabase() {
  if (DB_ENV !== "test") return;
  const statusEl = document.getElementById("cleartest-status");
  const say = (msg) => { if (statusEl) statusEl.textContent = msg; };
  const typed = prompt("This deletes EVERYTHING in the TEST database (books, members, requests, conversations, logins, logs). Email switches are kept. Production is not touched.\n\nType CLEAR to continue.");
  if (String(typed || "").trim().toUpperCase() !== "CLEAR") return say("Nothing deleted.");
  const btn = document.getElementById("cleartest-btn");
  if (btn) btn.disabled = true;
  const base = ["artifacts", APP_ID, "public", "data"];
  try {
    const refs = [];
    for (const col of TEST_COLLECTIONS) {
      say(`Reading ${col}…`);
      const snap = await getDocs(collection(db, ...base, col));
      const docs = [];
      snap.forEach((d) => docs.push(d));
      for (const d of docs) {
        if (KEEP_DOCS.has(`${col}/${d.id}`)) continue;
        if (col === "books") {
          const events = await getDocs(collection(db, ...base, "books", d.id, "events"));
          events.forEach((e) => refs.push(doc(db, ...base, "books", d.id, "events", e.id)));
        }
        refs.push(doc(db, ...base, col, d.id));
      }
    }
    say(`Deleting ${refs.length} records…`);
    await commitDeletes(refs);
    say(`Cleared the test database (${refs.length} records). Reloading…`);
    showToast(`Cleared the test database: ${refs.length} records.`);
    setTimeout(() => location.reload(), 1200);
  } catch (err) {
    console.error("Clear test database error:", err);
    say(`Stopped: ${err.message}. Press the button again to finish.`);
    if (btn) btn.disabled = false;
  }
}
document.getElementById("cleartest-btn")?.addEventListener("click", (e) => {
  e.preventDefault();
  clearTestDatabase();
});

document.getElementById("testbooks-add").addEventListener("click", addTestBooks);
document.getElementById("testbooks-remove").addEventListener("click", removeTestBooks);
