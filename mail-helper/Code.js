// Book & Chai mail helper (Google Apps Script web app).
//
// Runs as the circle Gmail and sends every email the site sends (since Dec
// 2026; EmailJS is no longer used). Most need another member's address,
// which members' browsers can't read:
//   - "request":   a member requested (or joined the waitlist for) a book;
//                  emails the book's owner.
//   - "available": an owner marked a book Available again; emails everyone
//                  on its waitlist.
//   - "cancelled": a member cancelled their live request, so the book is
//                  Available again; emails its waitlist (not the owner).
//   - "available_admin": the organizer fixed a book's status to Available on
//                  the admin page; emails its waitlist.
//   - "quota":     the organizer's admin page asks how many emails Gmail still
//                  allows today (shared by both sites).
//   - "welcome":   someone just joined; emails them their Member ID (copy to
//                  the circle inbox). Only to the address whose hash is in
//                  the new member_directory entry, once, within minutes.
//   - "contact":   the Contact us form; emails the circle inbox, and a copy to
//                  the sender when they're a logged-in member (their own
//                  address from their login). Visitors who aren't members can
//                  use it too, so it has daily limits (CONFIG.CONTACT_*).
// Every email is counted per day (Japan time) in email_counts/{yyyyMMdd} of
// its site's database, by kind, for the admin page's "Emails sent" panel.
// It checks the caller's member login, and reads the database itself to see
// that the thing really just happened, so it can't be used to email anyone
// else or to send the same email twice.
//
// Two daily jobs run on their own (time triggers; run setupDailyJobs() once):
//   - dailyChatDigest (19:00): one email per member with unread
//                  Conversations messages from the last day (book titles and
//                  who wrote; never the text or a Member ID). Email switch
//                  helper_chat_digest.
//   - dailyBackup (03:00): the production database as a JSON file in the
//                  circle Drive folder "Book & Chai — Database backups",
//                  keeping the last 14 days.
//
// Setup: see README.md in this folder. Paste this file and appsscript.json
// into a new Apps Script project signed in as the circle Gmail.

var CONFIG = {
  APP_ID: "book-and-chai-japan",
  // The Firebase projects this helper serves, by the project ID in the
  // caller's sign-in token. Each call reads and writes only its own project's
  // database. Test emails start with [TEST] so nobody mistakes them.
  PROJECTS: {
    "book-and-chai": { SITE_URL: "https://book-and-chai.web.app/", SUBJECT_PREFIX: "" },
    "book-and-chai-test": { SITE_URL: "https://book-and-chai-test.web.app/", SUBJECT_PREFIX: "[TEST] " }
  },
  // How long after a request / a book coming back the email may be sent.
  FRESH_MINUTES: 15,
  // The circle inbox: gets the contact form and a copy of every welcome email.
  CIRCLE_EMAIL: "bookandchai.circle@gmail.com",
  // Contact form limits, per day (Japan time): per browser sign-in, and in
  // total for each site. Stops anyone using the form to fill the circle inbox
  // or use up the daily Gmail allowance (about 100 emails).
  CONTACT_PER_SENDER: 3,
  CONTACT_PER_DAY: 20,
  CONTACT_MAX_MESSAGE: 3000,
  // Member logins last this long (same as the site and the Firestore rules).
  SESSION_DAYS: 30,
  // Daily jobs.
  DIGEST_HOUR: 19, // Japan time
  BACKUP_HOUR: 3,
  BACKUP_FOLDER: "Book & Chai — Database backups",
  BACKUP_KEEP_DAYS: 14,
  // Collections in each backup (books also with their history, "events").
  // member_sessions (logins) and mail_log are left out on purpose.
  BACKUP_COLLECTIONS: [
    "books", "book_contacts", "members", "member_directory", "member_emails",
    "requests", "owner_requests", "request_contacts", "request_cancels",
    "confirmations", "checkin_notes", "my_reports", "reports", "report_marks",
    "waitlist_marks", "favorites", "deletions", "chats", "meta", "email_counts"
  ]
};

var DATA = "artifacts/" + CONFIG.APP_ID + "/public/data";
// Set for each call by useProject() (one call per execution in Apps Script).
var PROJECT_ID = "book-and-chai";
var SITE_URL = CONFIG.PROJECTS[PROJECT_ID].SITE_URL;
var SUBJECT_PREFIX = "";
var FS = fsBase(PROJECT_ID);

function fsBase(projectId) {
  return "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents";
}

function useProject(projectId) {
  PROJECT_ID = projectId;
  SITE_URL = CONFIG.PROJECTS[projectId].SITE_URL;
  SUBJECT_PREFIX = CONFIG.PROJECTS[projectId].SUBJECT_PREFIX;
  FS = fsBase(projectId);
}

function doPost(e) {
  var out;
  try {
    out = handle(JSON.parse((e && e.postData && e.postData.contents) || "{}"));
  } catch (err) {
    console.error("Mail helper error: " + (err && err.stack ? err.stack : err));
    out = { ok: false, error: "server" };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// A quick check that the helper is deployed: open its URL in a browser.
function doGet() {
  return ContentService.createTextOutput("Book & Chai mail helper is running.");
}

function handle(body) {
  // Which site is asking: production or test (any other project is refused).
  var project = tokenPayload(body.idToken).aud;
  if (!Object.prototype.hasOwnProperty.call(CONFIG.PROJECTS, project)) return { ok: false, error: "not_logged_in" };
  useProject(project);
  // The organizer (admin page): only "available again" after a status fix.
  if (body.action === "available_admin") {
    if (!isAdminToken(body.idToken)) return { ok: false, error: "not_admin" };
    return sendAvailableAgainAdmin(String(body.bookId || ""));
  }
  if (body.action === "quota") {
    if (!isAdminToken(body.idToken)) return { ok: false, error: "not_admin" };
    return { ok: true, remaining: MailApp.getRemainingDailyQuota() };
  }
  // Joining and the Contact form: the caller may not be a logged-in member.
  if (body.action === "welcome") return sendWelcome(body.idToken, String(body.memberId || ""), String(body.email || ""));
  if (body.action === "contact") return sendContact(body);
  var member = callerMember(body.idToken);
  if (!member) return { ok: false, error: "not_logged_in" };
  if (body.action === "request") return sendRequestAlert(member, String(body.requestId || ""));
  if (body.action === "available") return sendAvailableAgain(member, String(body.bookId || ""));
  if (body.action === "cancelled") return sendCancelled(member, String(body.bookId || ""));
  return { ok: false, error: "unknown_action" };
}

// ---------- who is asking ----------
// The site sends the visitor's Firebase sign-in token. Reading their own
// member_sessions record WITH that token proves the token is real (Firestore
// checks it and the security rules only allow your own record), and the
// record says which member logged in on that browser.
function callerMember(idToken) {
  if (!idToken || typeof idToken !== "string") return null;
  var uid = tokenUid(idToken);
  if (!uid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return null;
  var res = UrlFetchApp.fetch(FS + "/" + DATA + "/member_sessions/" + uid, {
    headers: { Authorization: "Bearer " + idToken },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  var s = fromDoc(JSON.parse(res.getContentText()));
  var verifiedMs = s.verifiedAt ? Date.parse(s.verifiedAt) : 0;
  if (!s.memberId || !verifiedMs || Date.now() - verifiedMs > CONFIG.SESSION_DAYS * 86400000) return null;
  return { id: String(s.memberId), email: String(s.email || "") };
}

// The organizer's sign-in: only the organizer may list status confirmations
// (the rules allow nobody else), so a successful list with their own token
// proves it.
function isAdminToken(idToken) {
  if (!idToken || typeof idToken !== "string" || tokenPayload(idToken).aud !== PROJECT_ID) return false;
  var res = UrlFetchApp.fetch(FS + "/" + DATA + "/confirmations?pageSize=1", {
    headers: { Authorization: "Bearer " + idToken },
    muteHttpExceptions: true
  });
  return res.getResponseCode() === 200;
}

// Who should hear about a book's requests: its holder, or, for a Pass Along
// book handed over whose reader hasn't picked it up yet, that reader.
function bookHolder(bookId, book, contacts) {
  if (contacts && contacts.handoverRequestId && book && book.tier === "pass-along" && book.status === "Borrowed") {
    var r = getDoc("requests/" + String(contacts.handoverRequestId));
    if (r && r.bookId === bookId && isEmail(r.requesterContact)) {
      return { memberId: String(r.requesterMemberId || ""), email: String(r.requesterContact) };
    }
  }
  return contacts ? { memberId: String(contacts.ownerMemberId || ""), email: String(contacts.ownerEmail || "") } : null;
}

function tokenPayload(idToken) {
  try {
    var part = String(idToken || "").split(".")[1];
    var json = Utilities.newBlob(Utilities.base64DecodeWebSafe(part + "===".slice((part.length + 3) % 4))).getDataAsString();
    return JSON.parse(json) || {};
  } catch (err) {
    return {};
  }
}

function tokenUid(idToken) {
  var p = tokenPayload(idToken);
  if (p.aud !== PROJECT_ID) return "";
  return String(p.user_id || p.sub || "");
}

// Every email goes out through here, so test emails are marked and every
// email is counted. mail.kind (not sent) names it for the count.
function sendMail(mail) {
  var kind = mail.kind || "other";
  delete mail.kind;
  mail.subject = SUBJECT_PREFIX + mail.subject;
  MailApp.sendEmail(mail);
  countEmail(kind, mail);
}

// email_counts/{yyyyMMdd} (Japan time) in this site's database: emails,
// recipients (what Gmail's daily quota counts: To, Cc and Bcc) and emails per
// kind. Atomic increments, so two sends at once both count. Best effort: a
// failed count never stops an email.
var COUNT_KINDS = ["welcome", "contact", "contact_copy", "request", "waitlist", "available", "chat_digest", "other"];
function countEmail(kind, mail) {
  try {
    var recipients = [mail.to, mail.cc, mail.bcc].join(",").split(",").filter(function (a) { return a.trim(); }).length;
    var name = "projects/" + PROJECT_ID + "/databases/(default)/documents/" + DATA + "/email_counts/" + dayKey();
    var inc = function (field, n) { return { fieldPath: field, increment: { integerValue: String(n) } }; };
    var res = UrlFetchApp.fetch(FS + ":commit", {
      method: "post",
      contentType: "application/json",
      headers: adminHeaders(),
      payload: JSON.stringify({
        writes: [{
          transform: {
            document: name,
            fieldTransforms: [
              inc("emails", 1),
              inc("recipients", recipients),
              inc("kinds." + (COUNT_KINDS.indexOf(kind) >= 0 ? kind : "other"), 1),
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
            ]
          }
        }]
      }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) console.error("Email count not saved: " + res.getResponseCode() + " " + res.getContentText());
  } catch (err) {
    console.error("Email count not saved: " + err);
  }
}

// Reserve delivery keys atomically before sending. Release only this call's
// reservations when MailApp rejects the send, so a retry can try again.
function sendOnce(keys, mail) {
  var reserved = [];
  var delivered = false;
  try {
    for (var i = 0; i < keys.length; i++) {
      if (!claim(keys[i])) return false;
      reserved.push(keys[i]);
    }
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error("Mail daily quota exhausted");
    sendMail(mail);
    delivered = true;
    return true;
  } finally {
    if (!delivered) reserved.forEach(releaseClaim);
  }
}

// ---------- welcome and contact ----------
// A real sign-in token of this project (an anonymous visitor's is enough):
// Firestore accepts it for a read every signed-in visitor may do. Returns
// the token's user ID, or "".
function signedInUid(idToken) {
  var uid = tokenUid(idToken);
  if (!uid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return "";
  var res = UrlFetchApp.fetch(FS + "/" + DATA + "/meta/email_switches", {
    headers: { Authorization: "Bearer " + idToken },
    muteHttpExceptions: true
  });
  // 404: the switches haven't been saved yet, but the token was accepted.
  return res.getResponseCode() === 200 || res.getResponseCode() === 404 ? uid : "";
}

// The welcome email, right after joining. member_directory/{memberId} was
// just created by the joining visitor and holds the SHA-256 of their email,
// so the email can only go to that address, once, within FRESH_MINUTES.
function sendWelcome(idToken, memberId, email) {
  email = email.trim().toLowerCase();
  if (!/^[A-Za-z0-9-]{3,40}$/.test(memberId) || !isEmail(email)) return { ok: false, error: "bad_request" };
  if (!signedInUid(idToken)) return { ok: false, error: "not_logged_in" };
  var dir = getDoc("member_directory/" + memberId);
  if (!dir || dir.emailHash !== sha256(email)) return { ok: false, error: "not_found" };
  if (!isFresh(dir.createdAt)) return { ok: false, error: "too_late" };
  var name = String(dir.name || "reader");
  var sent = sendOnce(["welcome_" + memberId], {
    kind: "welcome",
    to: email,
    bcc: CONFIG.CIRCLE_EMAIL,
    subject: "Welcome to Book & Chai \u2014 Your Member Invite ID: " + memberId,
    name: "Book & Chai",
    htmlBody: welcomeHtml(name, memberId, email)
  });
  return sent ? { ok: true, sent: 1 } : { ok: true, sent: 0, duplicate: true };
}

// The Contact us form. The circle inbox gets the message (Reply goes to the
// sender). A logged-in member also gets a copy at their own address (from
// their login, never one typed in the form); visitors don't, so nobody can
// use the form to send emails to strangers.
function sendContact(body) {
  var uid = signedInUid(body.idToken);
  if (!uid) return { ok: false, error: "not_logged_in" };
  var member = callerMember(body.idToken);
  var name = String(body.name || "").trim().slice(0, 100);
  var topic = String(body.topic || "").trim().slice(0, 80) || "General Question";
  var message = String(body.message || "").trim();
  var email = member && isEmail(member.email) ? member.email : String(body.email || "").trim();
  if (!name || !message || message.length > CONFIG.CONTACT_MAX_MESSAGE || !isEmail(email)) return { ok: false, error: "bad_request" };
  if (!contactAllowed(uid)) return { ok: false, error: "limit" };
  var rows = [["Name", name], ["Email", email]];
  if (member) rows.push(["Member ID", member.id]);
  rows.push(["Topic", topic], ["Message", message]);
  var subject = "Contact: " + topic + " \u2014 from " + name;
  if (MailApp.getRemainingDailyQuota() < 1) return { ok: false, error: "server" };
  sendMail({
    kind: "contact",
    to: CONFIG.CIRCLE_EMAIL,
    replyTo: email,
    subject: "Book & Chai: " + subject,
    name: "Book & Chai",
    htmlBody: emailHtml(subject, "", rows, "Reply to this email to answer them.")
  });
  var copy = false;
  if (member && email.toLowerCase() !== CONFIG.CIRCLE_EMAIL) {
    // The copy's words come from the site, in the member's language.
    var c = body.copy || {};
    var text = function (v, fallback) { return String(v || fallback).slice(0, 300); };
    try {
      sendMail({
        kind: "contact_copy",
        to: email,
        subject: "Book & Chai: " + text(c.subject, "Copy of your message"),
        name: "Book & Chai",
        htmlBody: emailHtml(
          text(c.subject, "Copy of your message"),
          text(c.intro, "Thank you for contacting Book & Chai. Here is a copy of your message."),
          [[text(c.topicLabel, "Topic"), text(c.topic, topic)], [text(c.messageLabel, "Message"), message]],
          text(c.footer, "Reply to this email if you'd like to add anything.")
        )
      });
      copy = true;
    } catch (err) {
      console.error("Contact copy not sent: " + err);
    }
  }
  return { ok: true, sent: 1, copy: copy };
}

// Counts contact messages per day (Japan time) in the script's properties:
// one record per site, reset each day. False when a limit is reached.
function contactAllowed(uid) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var key = "contact_counts_" + PROJECT_ID;
    var c = {};
    try { c = JSON.parse(props.getProperty(key) || "{}"); } catch (err) { c = {}; }
    if (c.day !== dayKey()) c = { day: dayKey(), total: 0, by: {} };
    if (c.total >= CONFIG.CONTACT_PER_DAY || (c.by[uid] || 0) >= CONFIG.CONTACT_PER_SENDER) return false;
    c.total++;
    c.by[uid] = (c.by[uid] || 0) + 1;
    props.setProperty(key, JSON.stringify(c));
    return true;
  } finally {
    lock.releaseLock();
  }
}

// ---------- request and waitlist emails ----------
function sendRequestAlert(member, requestId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestId)) return { ok: false, error: "bad_request" };
  var r = getDoc("requests/" + requestId);
  if (!r || r.requesterMemberId !== member.id) return { ok: false, error: "not_found" };
  if (r.cancelledAt) return { ok: false, error: "cancelled" };
  if (!isFresh(r.requestedAt)) return { ok: false, error: "too_late" };
  var bookId = String(r.bookId || "");
  var contacts = getDoc("book_contacts/" + bookId);
  var book = getDoc("books/" + bookId);
  var holder = bookHolder(bookId, book, contacts);
  if (!holder || !book || !isEmail(holder.email)) return { ok: false, error: "no_owner" };
  if (holder.memberId === member.id) return { ok: true, sent: 0 };
  // A waitlist alert also counts toward the member's daily limit for this book.
  var keys = ["request_" + requestId];
  if (r.type === "Waitlist") keys.push("waitlist_" + bookId + "_" + member.id + "_" + dayKey());
  var name = String(r.requesterName || "A member");
  var title = String(book.title || r.bookTitle || "your book");
  var isRequest = r.type !== "Waitlist";
  var rows = [["Book", title], ["Requested by", name], ["Handoff", r.handoff], ["Station / City", r.station]];
  var mail = {
    kind: isRequest ? "request" : "waitlist",
    to: holder.email,
    subject: isRequest ? 'Book & Chai: New request for "' + title + '"' : "Book & Chai: Waitlist: " + name + ' is waiting for "' + title + '"',
    name: "Book & Chai",
    htmlBody: emailHtml(
      isRequest ? "New request for \u201C" + title + "\u201D" : "Waitlist for \u201C" + title + "\u201D",
      isRequest ? name + ' just requested your book "' + title + '" on Book & Chai!' : name + ' joined the waitlist for your book "' + title + '" on Book & Chai.',
      rows,
      isRequest
        ? "Reply to this email to arrange the handoff with " + name + ". You can also message " + name + " in Conversations on your My page to arrange the handoff: " + SITE_URL + " (mark it as handed over there too)."
        : name + " will be emailed when the book is available again. You can see your waitlist on My page: " + SITE_URL
    )
  };
  // Only a live request shares the requester's address with the owner (by
  // replying). Waitlist alerts don't.
  if (isRequest && isEmail(r.requesterContact)) mail.replyTo = String(r.requesterContact);
  if (!sendOnce(keys, mail)) return { ok: true, sent: 0, duplicate: true };
  return { ok: true, sent: 1 };
}

function sendAvailableAgainAdmin(bookId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(bookId)) return { ok: false, error: "bad_request" };
  var book = getDoc("books/" + bookId);
  if (!book || book.status !== "Available" || book.lastEvent !== "available" || !isFresh(book.lastEventAt)) {
    return { ok: false, error: "not_available_again" };
  }
  var delivery = "available_" + bookId + "_" + Date.parse(book.lastEventAt);
  if (getDoc("mail_log/" + delivery)) return { ok: true, sent: 0, duplicate: true };
  return { ok: true, sent: emailWaitlist(bookId, book, [], delivery) };
}

function sendAvailableAgain(member, bookId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(bookId)) return { ok: false, error: "bad_request" };
  var contacts = getDoc("book_contacts/" + bookId);
  if (!contacts || contacts.ownerMemberId !== member.id) return { ok: false, error: "not_owner" };
  var book = getDoc("books/" + bookId);
  if (!book || book.status !== "Available" || book.lastEvent !== "available" || !isFresh(book.lastEventAt)) {
    return { ok: false, error: "not_available_again" };
  }
  var delivery = "available_" + bookId + "_" + Date.parse(book.lastEventAt);
  if (getDoc("mail_log/" + delivery)) return { ok: true, sent: 0, duplicate: true };

  return { ok: true, sent: emailWaitlist(bookId, book, [member.id], delivery) };
}

// The member who asked for a book cancelled their live request (My
// requests): the book is back to Available, so its waitlist is told
// "available again". request_cancels/{bookId} names the request; it must be
// the caller's, and just now. The owner gets no email (they see the cancel
// on My page; owner cancellation emails were removed in Dec 2026).
function sendCancelled(member, bookId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(bookId)) return { ok: false, error: "bad_request" };
  var c = getDoc("request_cancels/" + bookId);
  var book = getDoc("books/" + bookId);
  if (!c || !book || !c.reqId) return { ok: false, error: "not_found" };
  var r = getDoc("requests/" + c.reqId);
  if (!r || r.requesterMemberId !== member.id || !r.cancelledAt) return { ok: false, error: "not_yours" };
  if (book.status !== "Available" || book.lastEvent !== "available" || !isFresh(c.cancelledAt)
      || Date.parse(c.cancelledAt) !== Date.parse(book.lastEventAt)) {
    return { ok: false, error: "not_cancelled_now" };
  }
  var delivery = "cancelled_" + bookId + "_" + Date.parse(c.cancelledAt);
  if (getDoc("mail_log/" + delivery)) return { ok: true, sent: 0, duplicate: true };
  var contacts = getDoc("book_contacts/" + bookId);
  return { ok: true, sent: emailWaitlist(bookId, book, [member.id, contacts && contacts.ownerMemberId], delivery) };
}

// "Available again" to everyone whose latest entry for the book is a
// waitlist entry they haven't left. A later request of theirs (the reader
// who just returned it, too) takes them off. Returns how many were emailed.
function emailWaitlist(bookId, book, skip, delivery) {
  var latest = {};
  queryEqual("requests", "bookId", bookId).forEach(function (r) {
    var who = String(r.requesterMemberId || "");
    if (!who) return;
    if (!latest[who] || reqTime(r) > reqTime(latest[who])) latest[who] = r;
  });
  var title = String(book.title || "a book");
  var sent = 0;
  Object.keys(latest).forEach(function (who) {
    var r = latest[who];
    if (skip.indexOf(who) >= 0 || r.type !== "Waitlist" || r.cancelledAt || !isEmail(r.requesterContact)) return;
    var recipient = sha256(String(r.requesterContact).trim().toLowerCase());
    if (sendOnce([delivery + "_waitlist_" + recipient], {
      kind: "available",
      to: String(r.requesterContact),
      subject: 'Book & Chai: "' + title + '" is available again',
      name: "Book & Chai",
      htmlBody: emailHtml(
        "\u201C" + title + "\u201D is available again",
        'Good news: "' + title + '" is available again on Book & Chai. You were on its waitlist.',
        [["Book", title], ["Shared by", book.owner], ["Your handoff choice", [r.handoff, r.station].filter(Boolean).join(" · ")]],
        'First come, first served: Log in at ' + SITE_URL + ' and tap "Request now" on My page.'
      )
    })) sent++;
  });
  return sent;
}

// ---------- daily jobs (time triggers) ----------
// Run once from the Apps Script editor (Run ▸ setupDailyJobs) to switch the
// daily jobs on; running it again replaces them.
function setupDailyJobs() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === "dailyChatDigest" || fn === "dailyBackup") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyChatDigest").timeBased().atHour(CONFIG.DIGEST_HOUR).everyDays(1).inTimezone("Asia/Tokyo").create();
  ScriptApp.newTrigger("dailyBackup").timeBased().atHour(CONFIG.BACKUP_HOUR).everyDays(1).inTimezone("Asia/Tokyo").create();
  return "Daily jobs set: chat digest at " + CONFIG.DIGEST_HOUR + ":00, backup at " + CONFIG.BACKUP_HOUR + ":00 (Japan time).";
}

// One email per member with unread Conversations messages from the last
// day, for each site whose switch is on. Returns how many emails went out.
function dailyChatDigest() {
  var total = 0;
  Object.keys(CONFIG.PROJECTS).forEach(function (projectId) {
    useProject(projectId);
    if (!switchOn("helper_chat_digest")) return;
    total += chatDigestForProject();
  });
  return total;
}

// Whether an email switch is on for this project (as the site decides: a
// switch never saved is on for production and off for the test site).
function switchOn(key) {
  var sw = getDoc("meta/email_switches") || {};
  if (typeof sw[key] === "boolean") return sw[key];
  return PROJECT_ID === "book-and-chai";
}

function chatDigestForProject() {
  memberKeyCache = null; // each project has its own members
  var now = Date.now();
  // Messages from the last day (a little overlap, so none is missed between
  // two runs), and not in the last half hour (they may still be reading).
  var windowStart = now - 25 * 3600000;
  var windowEnd = now - 30 * 60000;
  var byEmail = {};
  listAll("chats").forEach(function (row) {
    var chat = fromDoc(row.document);
    var id = row.document.name.split("/").pop();
    var lastAt = chat.lastAt ? Date.parse(chat.lastAt) : 0;
    if (!lastAt || lastAt < windowStart || lastAt > windowEnd) return;
    // The side that hasn't read the newest message.
    var side = chat.lastFrom === "member" ? "owner" : chat.lastFrom === "owner" ? "member" : "";
    if (!side) return;
    var seen = Date.parse((side === "owner" ? chat.ownerSeenAt : chat.memberSeenAt) || "") || 0;
    if (seen >= lastAt) return;
    var note = "chatnote_" + id + "_" + side + "_" + lastAt;
    if (getDoc("mail_log/" + note)) return; // already told about this message
    var book = getDoc("books/" + chat.bookId) || {};
    var email = "";
    var fromName = "";
    if (side === "member") {
      var r = getDoc("requests/" + id);
      email = r && r.requesterContact;
      fromName = book.owner || "the owner";
    } else {
      // The owner who stamped the chat (ownerKey: a hash of their Member ID),
      // else the book's owner now.
      var owner = chat.ownerKey ? memberByKey(chat.ownerKey) : null;
      email = owner && owner.email;
      if (!email) {
        var contacts = getDoc("book_contacts/" + chat.bookId);
        email = contacts && contacts.ownerEmail;
      }
      fromName = chat.memberName || "a member";
    }
    if (!isEmail(email)) return;
    var key = String(email).trim().toLowerCase();
    (byEmail[key] = byEmail[key] || []).push({ title: chat.bookTitle || book.title || "a book", from: fromName, note: note });
  });
  var sentCount = 0;
  Object.keys(byEmail).forEach(function (email) {
    var items = byEmail[email];
    if (!sendOnce(["chatdigest_" + dayKey() + "_" + sha256(email)], {
      kind: "chat_digest",
      to: email,
      subject: "Book & Chai: you have new messages",
      name: "Book & Chai",
      htmlBody: emailHtml(
        "You have new messages",
        "You have unread messages in Conversations on Book & Chai:",
        // Label "from {name}" (shown in small capitals), the book's title below.
        items.map(function (it) { return ["from " + it.from, "\u201C" + it.title + "\u201D"]; }),
        "Open Conversations on your My page to read and reply: " + SITE_URL
      )
    })) return; // one digest a day per recipient
    items.forEach(function (it) { claim(it.note); });
    sentCount++;
  });
  return sentCount;
}

// The production database as one JSON file in the circle Drive; files older
// than BACKUP_KEEP_DAYS are moved to the bin. Returns the file name.
function dailyBackup() {
  useProject("book-and-chai");
  var out = { project: PROJECT_ID, root: DATA, exportedAt: new Date().toISOString(), collections: {} };
  var count = 0;
  CONFIG.BACKUP_COLLECTIONS.forEach(function (col) {
    var docs = listAll(col).map(function (row) { return row.document; });
    out.collections[col] = docs;
    count += docs.length;
    if (col === "books") {
      out.collections["books/*/events"] = [];
      docs.forEach(function (d) {
        var id = d.name.split("/").pop();
        listAll("events", "books/" + id).forEach(function (row) { out.collections["books/*/events"].push(row.document); count++; });
      });
    }
  });
  out.count = count;
  // The script may only touch Drive files it created itself (scope
  // drive.file). Apps Script's DriveApp wants full Drive access even for
  // that, so this uses the Drive web API directly, and remembers its folder
  // and backup files by ID (Script Properties) instead of searching.
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty("BACKUP_FOLDER_ID");
  if (folderId) {
    var existing = driveApi("get", "files/" + folderId + "?fields=id,trashed");
    if (!existing || existing.trashed) folderId = "";
  }
  if (!folderId) {
    folderId = driveApi("post", "files?fields=id", { name: CONFIG.BACKUP_FOLDER, mimeType: "application/vnd.google-apps.folder" }).id;
    props.setProperty("BACKUP_FOLDER_ID", folderId);
  }
  var name = "book-and-chai-backup-" + Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd") + ".json";
  var fileId = driveUpload(name, folderId, JSON.stringify(out));
  // Keep the last BACKUP_KEEP_DAYS days; older backups go to the bin.
  var kept = JSON.parse(props.getProperty("BACKUP_FILES") || "[]");
  kept.push({ id: fileId, at: Date.now() });
  var cutoff = Date.now() - CONFIG.BACKUP_KEEP_DAYS * 86400000;
  kept = kept.filter(function (f) {
    if (f.at >= cutoff) return true;
    driveApi("patch", "files/" + f.id, { trashed: true }); // gone already: ignored
    return false;
  });
  props.setProperty("BACKUP_FILES", JSON.stringify(kept));
  return name + " (" + count + " records)";
}

// Google Drive web API as this script (drive.file: only its own files).
// Returns the JSON answer, or null for a file that isn't there (404).
function driveApi(method, path, body) {
  var opts = { method: method, headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (body) {
    opts.contentType = "application/json";
    opts.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/" + path, opts);
  if (res.getResponseCode() === 404) return null;
  if (res.getResponseCode() >= 300) throw new Error("Drive " + method + " " + path + ": " + res.getResponseCode() + " " + res.getContentText());
  return JSON.parse(res.getContentText() || "{}");
}

// Upload one JSON file into the folder; returns its ID.
function driveUpload(name, folderId, content) {
  var boundary = "bc" + Date.now();
  var body =
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify({ name: name, parents: [folderId], mimeType: "application/json" }) +
    "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n" +
    content +
    "\r\n--" + boundary + "--";
  var res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "post",
    contentType: "multipart/related; boundary=" + boundary,
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    payload: body,
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) throw new Error("Drive upload: " + res.getResponseCode() + " " + res.getContentText());
  return JSON.parse(res.getContentText()).id;
}

// Every document of a collection (under the data root, or under a document
// such as "books/<id>"), as runQuery rows with the raw Firestore fields.
function listAll(collectionId, parent) {
  var url = FS + "/" + DATA + (parent ? "/" + parent : "") + ":runQuery";
  var res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: adminHeaders(),
    payload: JSON.stringify({ structuredQuery: { from: [{ collectionId: collectionId }] } }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("Firestore list " + collectionId + ": " + res.getResponseCode() + " " + res.getContentText());
  return JSON.parse(res.getContentText()).filter(function (row) { return row.document; });
}

// The member whose ID hashes to key (sha256 of the lowercased ID, as the
// site and the rules compute it); null if none. Members are read once.
var memberKeyCache = null;
function memberByKey(key) {
  if (!memberKeyCache) {
    memberKeyCache = {};
    listAll("members").forEach(function (row) {
      var m = fromDoc(row.document);
      var id = String(m.memberId || row.document.name.split("/").pop());
      memberKeyCache[sha256(id.trim().toLowerCase())] = m;
    });
  }
  return memberKeyCache[key] || null;
}

function sha256(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s)
    .map(function (b) { return ("0" + (b & 255).toString(16)).slice(-2); })
    .join("");
}

// ---------- email body ----------
// Every Book & Chai email: the logo, a heading, the intro, a saffron box of
// label / value pairs, a divider and a small footer note. Colours are the
// site's Midnight & Saffron (indigo #1e2a4a, saffron #e0a526, ink #161b26,
// text #3b4252, muted #5f6577, line #e4e6ee, soft #f6f7fa, tint #fbf3df).
var FONT = "font-family:Inter,'Helvetica Neue',Arial,'Hiragino Sans','Noto Sans JP',sans-serif;";

function emailHtml(title, intro, rows, footer) {
  var box = rows
    .filter(function (r) { return r[1]; })
    .map(function (r) {
      return '<div style="' + FONT + 'margin:0 0 14px 0;">' +
        '<div style="font-size:12px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:#8a5a00;margin:0 0 3px 0;">' + esc(r[0]) + "</div>" +
        '<div style="font-size:15px;line-height:1.6;color:#161b26;white-space:pre-wrap;">' + esc(String(r[1])) + "</div></div>";
    })
    .join("");
  return emailShell(
    title,
    (intro ? introHtml(intro) : "") +
      (box
        ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;"><tr>' +
          '<td style="background-color:#fbf3df;border-radius:12px;padding:18px 20px 4px 20px;">' + box + "</td></tr></table>"
        : ""),
    footer
  );
}

// The welcome email: the Member ID box, a button to the bookshelf and the
// link written out (docs/email-templates/welcome-email.html before Dec 2026).
function welcomeHtml(name, memberId, email) {
  var site = esc(SITE_URL);
  return emailShell(
    "Welcome to Book & Chai, " + name,
    introHtml("You're now part of a friendly circle of readers sharing good English books across Japan, by station handoff or Japan Post.") +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;"><tr>' +
      '<td style="background-color:#fbf3df;border-radius:12px;padding:16px 20px;">' +
      '<div style="font-size:12px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:#8a5a00;margin-bottom:6px;">Your Member ID</div>' +
      "<div style=\"font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:20px;font-weight:700;color:#161b26;\">" + esc(memberId) + "</div>" +
      '<div style="font-size:13px;line-height:1.5;color:#5f6577;margin-top:6px;">Keep this email. You log in with this ID and ' + esc(email) + ".</div>" +
      "</td></tr></table>" +
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;"><tr>' +
      '<td align="center" style="background-color:#1e2a4a;border-radius:12px;">' +
      '<a href="' + site + '" target="_blank" style="display:inline-block;padding:15px 30px;' + FONT + 'font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:12px;">Open the bookshelf</a>' +
      "</td></tr></table>" +
      '<p style="margin:0 0 6px 0;font-size:14px;line-height:1.6;color:#5f6577;">Button not working? Paste this link into your browser:</p>' +
      '<p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;word-break:break-all;">' + siteLink() + "</p>",
    "If you didn't join Book & Chai, you can safely ignore this email."
  );
}

function introHtml(intro) {
  return '<p style="margin:0 0 24px 0;font-size:16px;line-height:1.6;color:#3b4252;">' + esc(intro) + "</p>";
}

function siteLink() {
  var site = esc(SITE_URL);
  return '<a href="' + site + '" target="_blank" style="color:#1e2a4a;text-decoration:underline;text-decoration-color:#e0a526;">' + site + "</a>";
}

// The frame every email shares: logo, white card with the heading, the body
// (already HTML), a divider and the footer note (the site's address in it is
// a link).
function emailShell(title, bodyHtml, footer) {
  var site = esc(SITE_URL);
  var note = esc(footer).split(site).join(siteLink());
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background-color:#f6f7fa;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f7fa;"><tr><td align="center" style="padding:32px 16px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">' +
    '<tr><td align="center" style="padding:0 0 24px 0;"><a href="' + site + '" target="_blank" style="text-decoration:none;">' +
    '<img src="' + site + 'email-logo.png" width="196" height="43" alt="Book &amp; Chai" style="display:block;border:0;outline:none;width:196px;height:43px;' +
    "font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:43px;font-weight:600;color:#161b26;white-space:nowrap;\"></a></td></tr>" +
    '<tr><td style="background-color:#ffffff;border:1px solid #e4e6ee;border-radius:16px;padding:36px 36px 28px 36px;' + FONT + '">' +
    '<h1 style="margin:0 0 18px 0;' + FONT + 'font-size:26px;line-height:1.25;font-weight:700;letter-spacing:-0.5px;color:#1e2a4a;">' + esc(title) + "</h1>" +
    bodyHtml +
    '<hr style="border:0;border-top:1px solid #e4e6ee;margin:0 0 20px 0;">' +
    '<p style="margin:0;font-size:13px;line-height:1.6;color:#5f6577;">' + note + "</p>" +
    "</td></tr></table></td></tr></table></body></html>"
  );
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function isEmail(v) {
  return typeof v === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
}

function isFresh(ts) {
  var ms = typeof ts === "number" ? ts : ts ? Date.parse(ts) : NaN;
  return !isNaN(ms) && Date.now() - ms < CONFIG.FRESH_MINUTES * 60000 && ms - Date.now() < 60000;
}

function reqTime(r) {
  return (r.requestedAt ? Date.parse(r.requestedAt) : 0) || Number(r.createdAt) || 0;
}

function dayKey() {
  return Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyyMMdd");
}

// ---------- Firestore (as the circle Gmail, which owns the project) ----------
function adminHeaders() {
  // x-goog-user-project: count the calls against the Firebase project.
  return { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "x-goog-user-project": PROJECT_ID };
}

function getDoc(path) {
  var res = UrlFetchApp.fetch(FS + "/" + DATA + "/" + path, { headers: adminHeaders(), muteHttpExceptions: true });
  if (res.getResponseCode() === 404) return null;
  if (res.getResponseCode() !== 200) throw new Error("Firestore read " + path + ": " + res.getResponseCode() + " " + res.getContentText());
  return fromDoc(JSON.parse(res.getContentText()));
}

// Reserve mail_log/{id}; false if another send has already reserved it.
// Members can't read or write mail_log: the rules have no entry for it.
function claim(id) {
  var res = UrlFetchApp.fetch(FS + "/" + DATA + "/mail_log?documentId=" + encodeURIComponent(id), {
    method: "post",
    contentType: "application/json",
    headers: adminHeaders(),
    payload: JSON.stringify({ fields: { sentAt: { timestampValue: new Date().toISOString() } } }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() === 409) return false;
  if (res.getResponseCode() !== 200) throw new Error("Firestore mail_log: " + res.getResponseCode() + " " + res.getContentText());
  return true;
}

function releaseClaim(id) {
  try {
    var res = UrlFetchApp.fetch(FS + "/" + DATA + "/mail_log/" + encodeURIComponent(id), {
      method: "delete",
      headers: adminHeaders(),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200 && res.getResponseCode() !== 404) {
      throw new Error("Firestore mail_log release: " + res.getResponseCode());
    }
  } catch (err) {
    console.error("Mail delivery reservation could not be released: " + err);
  }
}

function queryEqual(collectionId, field, value) {
  var res = UrlFetchApp.fetch(FS + "/" + DATA + ":runQuery", {
    method: "post",
    contentType: "application/json",
    headers: adminHeaders(),
    payload: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collectionId }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: value } } }
      }
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("Firestore query: " + res.getResponseCode() + " " + res.getContentText());
  return JSON.parse(res.getContentText())
    .filter(function (row) { return row.document; })
    .map(function (row) { return fromDoc(row.document); });
}

function fromDoc(d) {
  var out = {};
  var fields = (d && d.fields) || {};
  Object.keys(fields).forEach(function (k) { out[k] = fromValue(fields[k]); });
  return out;
}

function fromValue(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) return fromDoc(v.mapValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  return null;
}
