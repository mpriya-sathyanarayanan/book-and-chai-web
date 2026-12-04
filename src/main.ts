// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
import "./style.css";
import emailjs from "@emailjs/browser";
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from "firebase/auth";
import { emailKey } from "./emailKey";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  runTransaction,
  serverTimestamp,
  onSnapshot
} from "firebase/firestore";

const FORMSPREE_ENDPOINT = import.meta.env.VITE_FORMSPREE_ENDPOINT || "";
// Trigger to turn Formspree ON/OFF for non-contact forms (Join Circle, Add Book, Request Book, Confirm Status).
// Contact modal always uses Formspree when FORMSPREE_ENDPOINT is set.
const ENABLE_FORMSPREE_OTHER_FORMS = import.meta.env.VITE_ENABLE_FORMSPREE_OTHER_FORMS === "true";

const CIRCLE_EMAIL = import.meta.env.VITE_CIRCLE_EMAIL;
const STORAGE_LANG_KEY = "book_and_chai_lang_v1";
const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY;
const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID;
const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID;
const EMAILJS_REQUEST_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_REQUEST_TEMPLATE_ID;

const MANUAL_FIREBASE_CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

if (emailjs && EMAILJS_PUBLIC_KEY) {
  emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY });
}

let currentLang = localStorage.getItem(STORAGE_LANG_KEY) || "en";
let activeTierFilter = "all";
let lastIssuedMemberId = "";

const appId = typeof __app_id !== "undefined" ? __app_id : (import.meta.env.VITE_APP_ID || "book-and-chai-japan");
const hasEnvConfig = typeof __firebase_config !== "undefined" && __firebase_config;
const hasManualConfig = Boolean(MANUAL_FIREBASE_CONFIG.apiKey && MANUAL_FIREBASE_CONFIG.projectId);
let db = null;
let auth = null;
let currentUser = null;

if (hasEnvConfig || hasManualConfig) {
  try {
    const firebaseConfig = hasEnvConfig ? JSON.parse(__firebase_config) : MANUAL_FIREBASE_CONFIG;
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    auth = getAuth(app);
  } catch (err) {
    console.error("Cloud config init error:", err);
  }
}

let books = [];

// Offline, the database client queues writes and waits instead of failing, so
// a form could look stuck. Check the connection first, and give up on a save
// that takes too long. (Queued writes live only in this page, so asking the
// person to reload also discards any half-finished save.)
const SAVE_TIMEOUT_MS = 15000;

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function withTimeout(promise, ms = SAVE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("Timed out waiting for the database");
      err.code = "timeout";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Firestore Timestamp, millisecond number, or a just-written placeholder -> ms.
function toMillis(v) {
  if (typeof v === "number") return v;
  if (v && typeof v.toMillis === "function") return v.toMillis();
  if (v && typeof v.seconds === "number") return v.seconds * 1000;
  return Date.now(); // pending server timestamp: it's happening now
}

// "2 hours ago" / "2 時間前" in the current language.
function timeAgo(ms) {
  const diffSec = Math.round((ms - Date.now()) / 1000);
  if (Math.abs(diffSec) < 60) return t("act_just_now");
  const rtf = new Intl.RelativeTimeFormat(currentLang === "ja" ? "ja" : "en", { numeric: "auto" });
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, sec] of units) {
    if (Math.abs(diffSec) >= sec) return rtf.format(Math.round(diffSec / sec), unit);
  }
  return t("act_just_now");
}

// "Added 3 days ago · Requested 2 hours ago": shows the book and its owner are active.
function activityHtml(book) {
  const parts = [];
  const exact = (ms) => new Date(ms).toLocaleString(currentLang === "ja" ? "ja-JP" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  if (book.createdAt) {
    const ms = toMillis(book.createdAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t("act_listed"))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  const key = `act_${book.lastEvent}`;
  if (book.lastEvent && book.lastEvent !== "listed" && book.lastEventAt && I18N[currentLang][key]) {
    const ms = toMillis(book.lastEventAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t(key))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  return parts.join(" · ");
}

// Message for a failed save: a timeout gets "reload and try again".
function saveErrorText(err) {
  return t(err?.code === "timeout" ? "err_timeout" : "err_save_failed");
}

// Book data comes from the database and can be written by any member, so it
// must never be inserted into the page as raw HTML.
function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const COVER_PALETTES = [
  "bg-gradient-to-br from-[#233934] via-[#2F5241] to-[#16241F]",
  "bg-gradient-to-br from-[#8C3F27] via-[#B55D3D] to-[#4A2013]",
  "bg-gradient-to-br from-[#243247] via-[#344966] to-[#151D29]",
  "bg-gradient-to-br from-[#6E3B3B] via-[#8F4F4A] to-[#3D1F1F]"
];

async function initCloudSync() {
  if (!db || !auth) return;

  try {
    if (typeof __initial_auth_token !== "undefined" && __initial_auth_token) {
      const cred = await signInWithCustomToken(auth, __initial_auth_token);
      currentUser = cred.user;
    } else {
      const cred = await signInAnonymously(auth);
      currentUser = cred.user;
    }
  } catch (err) {
    console.error("Auth error:", err);
    return;
  }

  if (!currentUser) return;

  // If the visitor gets signed out (e.g. by another tab), sign in again so
  // saves don't fail with permission-denied.
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      currentUser = user;
      return;
    }
    currentUser = null;
    try {
      currentUser = (await signInAnonymously(auth)).user;
    } catch (err) {
      console.error("Auth re-sign-in error:", err);
    }
  });

  const booksCol = collection(db, "artifacts", appId, "public", "data", "books");

  onSnapshot(
    booksCol,
    (snapshot) => {
      const liveBooks = [];
      snapshot.forEach((docSnap) => {
        liveBooks.push({ id: docSnap.id, ...docSnap.data() });
      });
      liveBooks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      books = liveBooks;
      renderBooks();
    },
    (err) => {
      console.error("Books listener error:", err);
    }
  );
}

function showInlineError(containerId, textId, message, showJoinLink = false) {
  const container = document.getElementById(containerId);
  const textEl = document.getElementById(textId);
  if (!container || !textEl) return;
  textEl.textContent = message;
  const joinBtn = container.querySelector("[data-i18n='inline_join_link']");
  if (joinBtn) {
    joinBtn.classList.toggle("hidden", !showJoinLink);
  }
  // Avoid showing "Join Circle" twice: hide the top link while the error offers one.
  toggleTopJoinLink(container, !showJoinLink);
  container.classList.remove("hidden");
}

function hideInlineError(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.classList.add("hidden");
  toggleTopJoinLink(container, true);
}

function toggleTopJoinLink(container, visible) {
  const form = container.closest("form");
  const topLink = form?.querySelector("[data-i18n='add_get_id_link']");
  if (topLink) topLink.classList.toggle("hidden", !visible);
}

async function verifyExistingMember(memberIdInput, emailInput = "") {
  const normalizedId = (memberIdInput || "").trim().toUpperCase();
  const normalizedEmail = (emailInput || "").trim().toLowerCase();

  // At least 3 digits, so member numbers past 999 (BC-XXXX-1000) still work.
  if (!/^BC-[A-Z0-9]{4}-\d{3,}$/.test(normalizedId)) {
    return { valid: false, reason: "not_member" };
  }

  if (!db || !currentUser) {
    return { valid: false, reason: "offline" };
  }

  try {
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", normalizedId);
    const dirSnap = await getDoc(dirRef);
    if (!dirSnap.exists()) {
      return { valid: false, reason: "not_member" };
    }
    const memberData = dirSnap.data() || {};
    // The directory stores a SHA-256 of the email, never the address itself.
    // The email is always required and must match; the Firestore rules repeat
    // this check for requests and status updates, so it can't be skipped.
    const storedHash = memberData.emailHash || "";
    if (!normalizedEmail || !storedHash || storedHash !== (await emailKey(normalizedEmail))) {
      return { valid: false, reason: "email_mismatch" };
    }
    return { valid: true, member: memberData };
  } catch (err) {
    // Couldn't reach the server: don't tell a real member they aren't one.
    console.error("Member verification error:", err?.code, err?.message, err);
    return { valid: false, reason: "connection" };
  }
}

const I18N = {
  en: {
    nav_menu: "Menu",
    nav_two_tier: "Two-Tier Shelf",
    nav_bookshelf: "Bookshelf",
    nav_book_care: "Book Care",
    nav_mail: "Mail & Handoff",
    nav_contact: "Contact",
    nav_invite: "Join Circle →",
    hero_badge: "Closed-Circle Library · Across Japan",
    hero_title: "An English reading circle across Japan.",
    hero_subtitle: "English books in Japan are precious and often carried across oceans. We are a small, vouched circle of open-minded readers.",
    hero_cta_browse: "Browse the Shelf",
    hero_cta_add: "Add Book",
    hero_cta_join: "Join Circle",
    tier_eyebrow: "How Sharing Works",
    tier_title: "The Two-Tier Shelf",
    tier_intro: "Owners choose one of two stamps when listing so casual paperbacks circulate freely while cherished editions return home intact.",
    tier_pass_badge: "Pass Along",
    tier_pass_heading: "Keep or re-list freely",
    tier_pass_desc: "A permanent handoff for finished paperbacks. No return deadline—keep it on your shelf or pass it along to the next reader in Japan.",
    tier_lend_badge: "Lend · 30 Days",
    tier_lend_heading: "Return in original condition",
    tier_lend_desc: "A 30-day loan for hardcovers, tech books, and personal favorites. Strict bookmarks-only care; renewable if nobody is waiting.",
    shelf_eyebrow: "Live Catalog",
    shelf_title: "Community Bookshelf",
    shelf_add_btn: "+ Add Book",
    filter_all: "All",
    filter_pass: "Pass Along",
    filter_lend: "Lend · 30d",
    search_placeholder: "Search title, author, city...",
    status_all: "All Status",
    status_available: "Available",
    status_requested: "Requested",
    status_borrowed: "Borrowed",
    empty_title: "No books on the shelf yet — click + Add Book to share the first one.",
    empty_reset: "Reset filters",
    pledge_eyebrow: "Book Care & Etiquette",
    pledge_title: "The Book Lovers’ Pledge",
    pledge_1_title: "1. Bookmarks Only",
    pledge_1_desc: "Never fold page corners or crack spines flat. Use a bookmark for every session.",
    pledge_2_title: "2. Dry & Chai-Safe",
    pledge_2_desc: "Carry and mail books in a protective sleeve, and keep drinks safely aside while reading.",
    pledge_3_title: "3. 30-Day Return Check-In",
    pledge_3_desc: "Return Lend books within 30 days, or check in early with the owner if you need extra time.",
    pledge_4_title: "4. Quick Handoff Photo",
    pledge_4_desc: "Share a cover snapshot at handoff so condition stays clear and effortless for everyone.",
    mail_summary_eyebrow: "Postage Paid by Receiver",
    mail_summary_title: "Mail & Handoff Across Japan",
    mail_summary_desc: "Free same-city station handoffs, or nationwide flat-rate Japan Post envelopes (Click Post ¥185, Smart Letter ¥210, Letter Pack Light ¥430).",
    mail_summary_btn: "View Postage & Mail Guide ↗",
    footer_tagline: "An invite-only English reading circle across Japan—rooted in the Indian expat community and warm to all open-minded book lovers—sharing books via local station handoffs or flat-rate Japan Post mail.",
    footer_contact_heading: "Contact",
    footer_contact_link: "Contact Us",
    footer_copy: "© Book & Chai — Reading Circle Across Japan",
    footer_note: "Invite-only community · Handle every page with care.",
    status_available_label: "Available",
    status_requested_label: "Requested · Pending Handoff",
    status_borrowed_label: "Borrowed",
    action_request: "Request →",
    action_waitlist: "Waitlist →",
    action_confirm: "Confirm Status",
    req_eyebrow_request: "Request Book",
    req_eyebrow_waitlist: "Join Waitlist",
    req_label_id: "Member Invite ID *",
    req_label_name: "Your Name *",
    req_ph_name: "Your full name",
    req_label_contact: "Registered Email ID *",
    req_ph_contact: "you@example.com",
    req_label_handoff: "Handoff Preference *",
    req_opt_station: "Local Station Handoff (Free)",
    req_opt_clickpost: "Japan Post Mail: Click Post (¥185 · Receiver Pays)",
    req_opt_smartletter: "Japan Post Mail: Smart Letter (¥210 · Receiver Pays)",
    req_opt_letterpack: "Japan Post Mail: Letter Pack Light (¥430 · Receiver Pays)",
    req_postal_note: "Flat-rate Japan Post envelopes are sender-prepaid—receiver reimburses postage via PayPay or sends a Click Post PDF label.",
    req_label_station: "City / Nearest Station *",
    req_ph_station: "e.g., Yokohama Station, Shibuya, Umeda",
    req_pledge_check: "I agree to the Book Lovers’ Pledge (bookmarks only, dry & chai-safe, and timely return/handoff).",
    req_btn_request: "Submit Book Request",
    req_btn_waitlist: "Join Waitlist",
    req_sent_badge: "Request Logged · Check Your Inbox",
    req_sent_hint: "We’ve sent a copy of your request details to your email—please check your inbox (and spam folder just in case) and communicate further to arrange the handover of the book.",
    req_btn_done: "Done",
    add_eyebrow: "Share With Circle",
    add_title: "Add a Book to the Shelf",
    add_label_id: "Member Invite ID *",
    add_get_id_link: "Need an ID? Join Circle →",
    inline_join_link: "Join Circle →",
    add_ph_id: "BC-XXXX-000",
    add_label_title: "Book Title *",
    add_ph_title: "Enter book title",
    add_label_author: "Author *",
    add_ph_author: "Enter author name",
    add_label_tier: "Shelf Tier *",
    add_opt_pass: "Pass Along",
    add_opt_lend: "Lend · 30 Days",
    add_label_city: "Your City / Hub *",
    add_ph_city: "e.g., Yokohama / Nationwide",
    add_label_owner: "Your Name *",
    add_ph_owner: "Your display name",
    add_label_email: "Registered Email ID *",
    add_ph_email: "you@example.com",
    add_label_note: "Short Note & Condition",
    add_ph_note: "e.g., Paperback, clean copy — happy to ship nationwide.",
    add_btn_submit: "Publish to Bookshelf",
    err_member_not_found: "Member not found. Please join the circle first:",
    inv_err_exists: "We couldn't create a new Member ID with this email. If you've joined before, please use the Member ID from your original welcome email. Need help?",
    inv_err_unavailable: "We couldn't complete your registration right now. Please try again in a moment.",
    inv_err_save_failed: "We couldn't complete your registration right now. Please let us know:",
    inv_warn_record_failed: "Your Member ID is active, but your details didn't reach the organizer. Please send us your ID:",
    err_save_failed: "We couldn't save this right now. Nothing was changed — please try again in a moment.",
    req_warn_log_failed: "The organizer's copy of this request couldn't be saved. Please let us know:",
    err_offline: "You seem to be offline. Please check your internet connection and try again.",
    act_just_now: "just now",
    share_published: "“{title}” is now on the shelf.",
    share_invite: "Help the circle grow: share your book with friends who love English books. The link opens straight to it.",
    share_text: "I just shared “{title}” on Book & Chai, an English book-sharing circle across Japan. Take a look:",
    share_email_subject: "A book for you on Book & Chai",
    share_copy: "Copy link",
    share_native: "Share…",
    share_email: "Email",
    share_add_another: "Add another book",
    share_done: "Done",
    share_copied_title: "Link copied",
    share_banner: "A friend shared “{title}” (from {owner}) with you. Book & Chai is a small circle of readers sharing English books across Japan. Members can borrow books like this one.",
    share_banner_join: "Join the Circle →",
    act_listed: "Added",
    act_requested: "Requested",
    act_waitlisted: "Waitlist joined",
    act_borrowed: "Handed over",
    act_available: "Available again",
    err_connection: "We couldn't reach the server to check your Member ID. Please check your connection and try again.",
    err_timeout: "The connection is too slow or was interrupted. Please reload the page and try again.",
    contact_link: "Contact us →",
    contact_prefill_join_exists: "I tried to join with {email}, but the site said it couldn't create a new Member ID.",
    contact_prefill_join_failed: "I tried to join with {email}, but the registration couldn't be completed.",
    contact_prefill_record_failed: "My Member ID {id} is active, but my registration details didn't reach the organizer.",
    contact_prefill_request_log: "I requested \"{title}\" with Member ID {id}. The request went through, but the organizer's copy couldn't be saved.",
    err_member_email_mismatch: "This email does not match the registered Member Invite ID.",
    inv_eyebrow: "Closed-Circle Entry",
    inv_title: "Join the Circle",
    inv_subtitle: "Receive your Member Invite ID immediately so you can list and borrow books across Japan.",
    inv_issued_label: "Your Member Invite ID",
    inv_btn_copy: "Copy ID",
    inv_issued_note: "We’ve sent a copy of your Member Invite ID to your email—please check your inbox (and spam folder just in case).",
    inv_btn_add_now: "List Your First Book Now →",
    inv_label_name: "Full Name *",
    inv_ph_name: "Your full name",
    inv_label_email: "Email ID *",
    inv_ph_email: "you@example.com",
    inv_label_phone: "Phone Number *",
    inv_ph_phone: "090-0000-0000",
    inv_label_city: "City / Prefecture in Japan *",
    inv_ph_city: "e.g., Yokohama, Tokyo, Osaka, Fukuoka...",
    inv_label_vouch: "Vouched By or Short Intro *",
    inv_ph_vouch: "Friend who referred you, or a short note about what you enjoy reading",
    inv_label_book: "1–2 English Books You’d Love to Share (Optional)",
    inv_ph_book: "List 1–2 English book titles you can share",
    inv_btn_submit: "Generate Member ID & Join",
    conf_eyebrow: "Owner & Member Verification",
    conf_title: "Confirm Book Status",
    conf_action_label: "Status Update *",
    conf_opt_borrowed: "Confirm Handoff / Mark as Borrowed",
    conf_opt_available: "Mark as Available Again (Returned / Ready to Pass Along)",
    conf_email_label: "Registered Member Email ID *",
    conf_email_ph: "you@example.com",
    conf_id_label: "Member Invite ID *",
    conf_id_ph: "BC-XXXX-000",
    conf_rec_label: "Recipient / Borrower Email (Optional)",
    conf_rec_ph: "borrower@example.com",
    conf_rec_hint: "For Pass Along books, any verified circle member with a Member Invite ID can mark the book Available again after reading.",
    conf_btn_submit: "Verify & Update Status",
    conf_err_lend_owner_only: "Only the original book owner (matching owner Member ID & Email) can update status for Lend books.",
    conf_opt_checkin: "Status Looks Outdated? Request a Circle Check-In",
    conf_role_lend: "Lender / Owner role: Confirm handoff when giving the book, and confirm return when it comes back.",
    conf_role_pass: "Pass Along recipient / holder role: Confirm handoff when received, and mark Available again when finished or ready to pass on.",
    conf_fallback_note: "If someone forgets to update status, any verified member can flag a Check-In for circle follow-up.",
    conf_checkin_logged: "Check-in logged for this book so the circle can follow up on its status.",
    conf_rule_lend: "Lend · 30d rule: Only the original owner's Member ID & Email can confirm handoff or return.",
    conf_rule_pass: "Pass Along rule: Any verified circle member with a Member Invite ID can confirm handoff or mark Available again.",
    mail_eyebrow: "Postage Paid by Receiver",
    mail_title: "Mail & Handoff Across Japan",
    mail_intro: "Same-city station handoffs are free. For readers in other cities, flat-rate domestic mail envelopes drop straight into any red street postbox (no counter wait) and are always paid by the receiver (borrower):",
    mail_cp_desc: "Up to 3 cm thick / 1 kg · Tracked · Print label at home or konbini",
    mail_sl_desc: "A5 size, up to 2 cm thick / 1 kg · Pre-paid envelope (no printer needed)",
    mail_lp_desc: "A4 size, up to 3 cm thick / 4 kg · Tracked · Thick hardcovers or 2 books",
    mail_official: "Official Info ↗",
    mail_how_title: "How receiver-paid postage works:",
    mail_how_intro: "Click Post, Smart Letter, and Letter Pack Light are sender-prepaid (domestic flat-rate mail does not offer Atobarai or Chakubarai cash-on-delivery). Receivers cover postage in either of two ways:",
    mail_paypay_label: "PayPay / Bank Reimbursement:",
    mail_paypay_desc: "Sender pays ¥185–¥430 upfront and shares a photo of the label; receiver sends the exact amount via PayPay or bank transfer.",
    mail_pdf_label: "Receiver Sends the Click Post PDF:",
    mail_pdf_desc: "Receiver pays ¥185 directly on clickpost.jp with both addresses and sends the PDF label to the sender to print and attach.",
    contact_eyebrow: "Get in Touch",
    contact_title: "Contact Book & Chai",
    contact_subtitle: "Have a question about book sharing, postage, or joining the circle? Send us a note directly.",
    contact_name_label: "Your Name *",
    contact_name_ph: "Your full name",
    contact_email_label: "Your Email *",
    contact_email_ph: "you@example.com",
    contact_topic_label: "Topic",
    contact_topic_general: "General Question",
    contact_topic_handoff: "Book Handoff or Postage Help",
    contact_topic_collab: "Local Reading Meetup / Collaboration",
    contact_topic_other: "Other",
    contact_msg_label: "Message *",
    contact_msg_ph: "How can we help?",
    contact_btn_submit: "Send Message"
  },
  ja: {
    nav_menu: "メニュー",
    nav_two_tier: "2つの棚の仕組み",
    nav_bookshelf: "本棚を見る",
    nav_book_care: "本の扱い方",
    nav_mail: "郵送・手渡し",
    nav_contact: "お問い合わせ",
    nav_invite: "サークル参加 →",
    hero_badge: "招待制サークル · 日本全国対応",
    hero_title: "日本全国の英語読書サークル",
    hero_subtitle: "海を越えて日本へ運ばれた英語の本は、とても貴重な存在です。私たちは、紹介でつながる小さなオープンマインドな読書サークルです。",
    hero_cta_browse: "本棚を見る",
    hero_cta_add: "本を登録する",
    hero_cta_join: "サークル参加",
    tier_eyebrow: "シェアの仕組み",
    tier_title: "2つの棚のスタイル",
    tier_intro: "出品時に2つのスタンプから選べるため、気軽に読めるペーパーバックは自由に循環し、大切な愛蔵版はきれいなまま持ち主へ戻ります。",
    tier_pass_badge: "Pass Along",
    tier_pass_heading: "手元に残すか、自由に再出品",
    tier_pass_desc: "読み終えたペーパーバックを次の読者へつなぐ永久譲渡です。返却期限はなく、本棚に残すことも、日本全国の次の読者へ回すこともできます。",
    tier_lend_badge: "Lend · 30 Days",
    tier_lend_heading: "受け取った時の状態で返却",
    tier_lend_desc: "ハードカバーや技術書、お気に入りの一冊のための30日間貸出です。しおり使用必須（折り目禁止）で、次の予約がなければ延長も可能です。",
    shelf_eyebrow: "シェア中の蔵書",
    shelf_title: "コミュニティ本棚",
    shelf_add_btn: "+ 本を登録する",
    filter_all: "すべて",
    filter_pass: "Pass Along",
    filter_lend: "Lend · 30日",
    search_placeholder: "書名・著者・持ち主・都市で検索...",
    status_all: "すべての状態",
    status_available: "貸出可能",
    status_requested: "リクエスト中 · 調整中",
    status_borrowed: "貸出中",
    empty_title: "本棚にはまだ本がありません。「+ 本を登録する」から最初の1冊をシェアしましょう。",
    empty_reset: "フィルターをリセット",
    pledge_eyebrow: "本のケアとエチケット",
    pledge_title: "本を愛する人の約束",
    pledge_1_title: "1. しおりを使う",
    pledge_1_desc: "ページの角を折ったり（ドッグイヤー）、背表紙を強く開いたりしないでください。",
    pledge_2_title: "2. 水濡れ・チャイ厳禁",
    pledge_2_desc: "持ち運びや郵送時は防水スリーブに入れ、飲み物から離して大切に扱います。",
    pledge_3_title: "3. 30日以内の返却連絡",
    pledge_3_desc: "Lend（貸出）の本は30日以内に返却するか、事前に持ち主へ延長を相談します。",
    pledge_4_title: "4. 手渡し時の確認",
    pledge_4_desc: "受け渡し時に表紙の状態を確認し、次に読む人へ気持ちよくつなぎます。",
    mail_summary_eyebrow: "送料は受取人（借り手）負担",
    mail_summary_title: "日本全国の郵送・手渡しガイド",
    mail_summary_desc: "同じ街なら駅で無料手渡し、遠方の場合はクリックポスト（¥185）・スマートレター（¥210）・レターパックライト（¥430）で全国発送できます。",
    mail_summary_btn: "料金と支払い方法を見る ↗",
    footer_tagline: "在日インド人コミュニティをルーツに、すべての本好きに開かれた日本全国の招待制英語読書サークル。駅での手渡しや全国一律メール便で本をつなぎます。",
    footer_contact_heading: "お問い合わせ",
    footer_contact_link: "お問い合わせフォーム",
    footer_copy: "© Book & Chai — 日本全国の読書サークル",
    footer_note: "紹介制コミュニティ · 一冊ずつ大切に。",
    status_available_label: "貸出可能",
    status_requested_label: "リクエスト中 · 受け渡し調整中",
    status_borrowed_label: "貸出中",
    action_request: "リクエスト →",
    action_waitlist: "順番待ち →",
    action_confirm: "ステータス確認",
    req_eyebrow_request: "本をリクエスト",
    req_eyebrow_waitlist: "順番待ちに登録",
    req_label_id: "メンバー招待ID *",
    req_label_name: "お名前 *",
    req_ph_name: "お名前を入力",
    req_label_contact: "登録済みのメールアドレス *",
    req_ph_contact: "you@example.com",
    req_label_handoff: "受け取り方法 *",
    req_opt_station: "最寄り駅での手渡し（無料）",
    req_opt_clickpost: "日本郵便：クリックポスト（¥185 · 受取人払い）",
    req_opt_smartletter: "日本郵便：スマートレター（¥210 · 受取人払い）",
    req_opt_letterpack: "日本郵便：レターパックライト（¥430 · 受取人払い）",
    req_postal_note: "日本郵便の定額サービスは発払いのため、受取人（借り手）がPayPay等で送料を精算するか、クリックポストのPDFラベルを送信します。",
    req_label_station: "希望の都市・最寄り駅 *",
    req_ph_station: "例：横浜駅、渋谷駅、梅田駅",
    req_pledge_check: "本を愛する人の約束（しおり使用・水濡れ厳禁・返却ルール）に同意します。",
    req_btn_request: "リクエストを送信",
    req_btn_waitlist: "順番待ちに登録",
    req_sent_badge: "リクエスト受付完了 · 受信トレイを確認",
    req_sent_hint: "ご登録のメールアドレス宛にリクエスト内容をお送りしました。受信トレイ（念のため迷惑メールフォルダも）をご確認のうえ、今後のやり取りで本の受け渡しを進めてください。",
    req_btn_done: "閉じる",
    add_eyebrow: "本棚に追加",
    add_title: "本をシェアする",
    add_label_id: "メンバー招待ID *",
    add_get_id_link: "IDをお持ちでない方はこちら →",
    inline_join_link: "サークル参加 →",
    add_ph_id: "BC-XXXX-000",
    add_label_title: "本のタイトル *",
    add_ph_title: "本のタイトルを入力",
    add_label_author: "著者名 *",
    add_ph_author: "著者名を入力",
    add_label_tier: "シェア方法 *",
    add_opt_pass: "Pass Along（譲り渡し）",
    add_opt_lend: "Lend（30日間貸出）",
    add_label_city: "お住まいの都市・駅 *",
    add_ph_city: "例：横浜 / 関東",
    add_label_owner: "お名前 *",
    add_ph_owner: "表示名を入力",
    add_label_email: "登録済みのメールアドレス *",
    add_ph_email: "you@example.com",
    add_label_note: "本の状態・メモ",
    add_ph_note: "例：ハードカバー・状態良好。全国郵送対応可能です。",
    add_btn_submit: "本棚に公開する",
    err_member_not_found: "メンバーが見つかりません。先にこちらから参加してください：",
    inv_err_exists: "このメールアドレスでは新しいメンバーIDを発行できませんでした。以前に参加済みの場合は、最初のウェルカムメールに記載のメンバーIDをご利用ください。お困りの場合は：",
    inv_err_unavailable: "現在、登録を完了できませんでした。しばらくしてから再度お試しください。",
    inv_err_save_failed: "現在、登録を完了できませんでした。お手数ですが、こちらからお知らせください：",
    inv_warn_record_failed: "メンバーIDは有効ですが、登録内容が運営者に届きませんでした。上記のIDをこちらからお知らせください：",
    err_save_failed: "現在保存できませんでした。変更は行われていません。しばらくしてから再度お試しください。",
    req_warn_log_failed: "運営者用のリクエスト記録を保存できませんでした。こちらからお知らせください：",
    err_offline: "オフラインのようです。インターネット接続を確認してから、もう一度お試しください。",
    act_just_now: "たった今",
    share_published: "「{title}」を本棚に追加しました。",
    share_invite: "サークルを広げましょう。英語の本が好きな友だちにシェアしてください。リンクからこの本を直接見られます。",
    share_text: "日本全国の英語本シェアサークル「Book & Chai」に「{title}」を登録しました。ぜひ見てみてください：",
    share_email_subject: "Book & Chai でおすすめの本",
    share_copy: "リンクをコピー",
    share_native: "シェア…",
    share_email: "メール",
    share_add_another: "別の本を追加",
    share_done: "閉じる",
    share_copied_title: "リンクをコピーしました",
    share_banner: "友だちが「{title}」（{owner} さん）をシェアしてくれました。Book & Chai は、日本全国で英語の本をシェアする小さな読書サークルです。メンバーはこのような本を借りられます。",
    share_banner_join: "サークルに参加 →",
    act_listed: "追加",
    act_requested: "リクエスト",
    act_waitlisted: "順番待ち登録",
    act_borrowed: "受け渡し",
    act_available: "貸出可能に戻る",
    err_connection: "メンバーIDを確認するためにサーバーへ接続できませんでした。接続を確認してから、もう一度お試しください。",
    err_timeout: "接続が遅いか、途中で切れました。ページを再読み込みしてから、もう一度お試しください。",
    contact_link: "お問い合わせ →",
    contact_prefill_join_exists: "{email} で参加しようとしましたが、新しいメンバーIDを発行できないと表示されました。",
    contact_prefill_join_failed: "{email} で参加しようとしましたが、登録を完了できませんでした。",
    contact_prefill_record_failed: "メンバーID {id} は有効ですが、登録内容が運営者に届きませんでした。",
    contact_prefill_request_log: "メンバーID {id} で「{title}」をリクエストしました。リクエストは送信されましたが、運営者用の記録を保存できませんでした。",
    err_member_email_mismatch: "入力されたメールアドレスがメンバー招待IDの登録情報と一致しません。",
    inv_eyebrow: "招待制サークル参加",
    inv_title: "サークルに参加する",
    inv_subtitle: "登録後すぐにメンバー招待IDが発行され、日本全国で本の登録・リクエストが可能になります。",
    inv_issued_label: "あなたのメンバー招待ID",
    inv_btn_copy: "IDをコピー",
    inv_issued_note: "ご登録のメールアドレス宛にメンバー招待IDをお送りしました。受信トレイ（念のため迷惑メールフォルダも）をご確認ください。",
    inv_btn_add_now: "今すぐ本を登録する →",
    inv_label_name: "お名前 *",
    inv_ph_name: "お名前を入力",
    inv_label_email: "メールアドレス *",
    inv_ph_email: "you@example.com",
    inv_label_phone: "電話番号 *",
    inv_ph_phone: "090-0000-0000",
    inv_label_city: "お住まいの都市・都道府県 *",
    inv_ph_city: "例：神奈川県横浜市、東京都、大阪府...",
    inv_label_vouch: "紹介者 または 自己紹介 *",
    inv_ph_vouch: "紹介してくれたメンバー名、または好きな本のジャンルなど",
    inv_label_book: "シェアしたい英語本（1〜2冊・任意）",
    inv_ph_book: "シェアしたい英語本のタイトルを入力",
    inv_btn_submit: "メンバーIDを発行して参加",
    conf_eyebrow: "持ち主・メンバー確認",
    conf_title: "本のステータスを更新",
    conf_action_label: "更新内容 *",
    conf_opt_borrowed: "受け渡し完了 / 貸出中（Borrowed）にする",
    conf_opt_available: "返却完了・再シェア可能（Available）にする",
    conf_email_label: "登録済みのメールアドレス *",
    conf_email_ph: "you@example.com",
    conf_id_label: "メンバー招待ID *",
    conf_id_ph: "BC-XXXX-000",
    conf_rec_label: "受取人（借り手）のメールアドレス（任意）",
    conf_rec_ph: "borrower@example.com",
    conf_rec_hint: "Pass Alongの本は、メンバー招待IDを持つサークルメンバーであれば誰でも読了後に「貸出可能」へ戻せます。",
    conf_btn_submit: "認証してステータスを更新",
    conf_err_lend_owner_only: "Lend（貸出）の本は、登録した持ち主本人のメンバー招待IDとメールアドレスでのみステータスを更新できます。",
    conf_opt_checkin: "ステータスが古いままの場合：確認リクエストを送る",
    conf_role_lend: "出品オーナーの役割：受け渡し時に「貸出中」、返却確認後に「貸出可能」へ更新してください。",
    conf_role_pass: "Pass Along受取人・現在の所持者の役割：受け取り時に「貸出中」、読み終えて次へ回す際に「貸出可能」へ戻してください。",
    conf_fallback_note: "ステータスが更新されない場合でも、登録メンバーから確認リクエスト（Check-In）を送れます。",
    conf_checkin_logged: "この本のステータス確認リクエストを記録しました。",
    conf_rule_lend: "Lend · 30日ルール：出品した持ち主本人のメンバーIDとメールのみ更新できます。",
    conf_rule_pass: "Pass Alongルール：メンバー招待IDを持つサークルメンバーであれば誰でも受け渡し完了・再シェア可能に更新できます。",
    mail_eyebrow: "送料は受取人払い",
    mail_title: "日本全国の郵送・手渡しガイド",
    mail_intro: "同じ街なら駅の改札で無料手渡し、遠方の場合は郵便ポストへ投函できる全国一律郵便（受取人払い）を利用します：",
    mail_cp_desc: "厚さ3cm・1kgまで · 追跡あり · 自宅やコンビニでラベル印刷",
    mail_sl_desc: "A5サイズ・厚さ2cm・1kgまで · 専用封筒（プリンター不要）",
    mail_lp_desc: "A4サイズ・厚さ3cm・4kgまで · 追跡あり · 厚めの本や2冊まとめ送りに最適",
    mail_official: "公式サイト ↗",
    mail_how_title: "受取人払い（送料精算）の方法：",
    mail_how_intro: "クリックポスト・スマートレター・レターパックライトは発払い専用（着払い不可）のため、以下のどちらかで受取人が送料を負担します：",
    mail_paypay_label: "PayPay・銀行振込での精算：",
    mail_paypay_desc: "送り主が¥185〜¥430を立て替えて発送写真を共有し、受取人がPayPay等で同額を送金します。",
    mail_pdf_label: "受取人がクリックポストPDFを作成：",
    mail_pdf_desc: "受取人が clickpost.jp で¥185を決済してPDFラベルを作成し、送り主へ送って印刷・貼付してもらいます。",
    contact_eyebrow: "お問い合わせ",
    contact_title: "Book & Chai へのお問い合わせ",
    contact_subtitle: "本のシェア方法や郵送、サークル参加についてのご質問はこちらからお気軽にどうぞ。",
    contact_name_label: "お名前 *",
    contact_name_ph: "お名前を入力",
    contact_email_label: "メールアドレス *",
    contact_email_ph: "you@example.com",
    contact_topic_label: "お問い合わせ項目",
    contact_topic_general: "一般的なご質問",
    contact_topic_handoff: "本の受け渡し・郵送について",
    contact_topic_collab: "読書会・コラボレーションについて",
    contact_topic_other: "その他",
    contact_msg_label: "メッセージ *",
    contact_msg_ph: "お問い合わせ内容をご記入ください",
    contact_btn_submit: "メッセージを送信"
  }
};

function t(key) {
  return (I18N[currentLang] && I18N[currentLang][key]) || I18N.en[key] || key;
}

function setLanguage(lang) {
  currentLang = lang === "ja" ? "ja" : "en";
  localStorage.setItem(STORAGE_LANG_KEY, currentLang);
  document.documentElement.lang = currentLang;

  const btnEn = document.getElementById("lang-btn-en");
  const btnJa = document.getElementById("lang-btn-ja");
  if (btnEn && btnJa) {
    const activeCls = "px-2.5 py-1 text-[11px] font-medium bg-ink text-cream transition-colors cursor-pointer is-active";
    const idleCls = "px-2.5 py-1 text-[11px] font-medium text-sepia hover:text-ink transition-colors cursor-pointer";
    btnEn.className = currentLang === "en" ? activeCls : idleCls;
    btnJa.className = currentLang === "ja" ? activeCls : idleCls;
    btnEn.setAttribute("aria-pressed", String(currentLang === "en"));
    btnJa.setAttribute("aria-pressed", String(currentLang === "ja"));
  }

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && I18N[currentLang][key]) {
      el.textContent = I18N[currentLang][key];
    }
  });

  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.getAttribute("data-i18n-html");
    if (key && I18N[currentLang][key]) {
      el.innerHTML = I18N[currentLang][key];
    }
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key && I18N[currentLang][key]) {
      el.setAttribute("placeholder", I18N[currentLang][key]);
    }
  });

  renderBooks();
}

function toggleNavMenu() {
  const drawer = document.getElementById("nav-menu-drawer");
  if (!drawer) return;
  drawer.classList.toggle("hidden");
}

function closeNavMenu() {
  const drawer = document.getElementById("nav-menu-drawer");
  if (!drawer) return;
  drawer.classList.add("hidden");
}

function openModal(id) {
  closeNavMenu();
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  if (id === "add-book-modal") {
    hideInlineError("add-id-error");
    hideSharePanel();
  }
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

function switchToInviteModal() {
  closeModal("add-book-modal");
  openModal("invite-modal");
}

function switchFromRequestToInviteModal() {
  closeModal("request-modal");
  openModal("invite-modal");
}

function switchFromConfirmToInviteModal() {
  closeModal("confirm-status-modal");
  openModal("invite-modal");
}

function setTierFilter(tier) {
  activeTierFilter = tier;
  document.querySelectorAll(".tier-btn").forEach((btn) => {
    if (btn.dataset.tier === tier) {
      btn.className = "tier-btn px-3 py-1.5 rounded-sm text-xs font-medium bg-ink text-cream transition-colors cursor-pointer";
    } else {
      btn.className = "tier-btn px-3 py-1.5 rounded-sm text-xs font-medium border border-hairline text-sepia hover:text-ink transition-colors cursor-pointer";
    }
  });
  renderBooks();
}

function resetFilters() {
  setTierFilter("all");
  const searchEl = document.getElementById("search-input");
  const statusEl = document.getElementById("status-filter");
  if (searchEl) searchEl.value = "";
  if (statusEl) statusEl.value = "all";
  renderBooks();
}

function renderBooks() {
  const listEl = document.getElementById("books-list");
  const emptyEl = document.getElementById("empty-state");
  if (!listEl || !emptyEl) return;

  const searchQuery = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("status-filter")?.value || "all";

  const filtered = books.filter((book) => {
    const matchesTier = activeTierFilter === "all" || book.tier === activeTierFilter;
    const matchesStatus = statusFilter === "all" || book.status === statusFilter;
    const matchesSearch =
      !searchQuery ||
      (book.title || "").toLowerCase().includes(searchQuery) ||
      (book.author || "").toLowerCase().includes(searchQuery) ||
      (book.owner || "").toLowerCase().includes(searchQuery) ||
      (book.city || "").toLowerCase().includes(searchQuery);
    return matchesTier && matchesStatus && matchesSearch;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  listEl.innerHTML = filtered
    .map((book) => {
      const isPassAlong = book.tier === "pass-along";
      const isAvailable = book.status === "Available";
      const isRequested = book.status === "Requested";

      const stampHtml = isPassAlong
        ? `<span class="stamp-pass text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-xs">Pass Along</span>`
        : `<span class="stamp-lend text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-xs">Lend · 30d</span>`;

      const statusColor = isAvailable
        ? "text-forest"
        : isRequested
        ? "text-terracotta"
        : "text-sepia";

      const statusText = isAvailable
        ? t("status_available_label")
        : isRequested
        ? t("status_requested_label")
        : t("status_borrowed_label");

      const safeId = escapeHtml(book.id);
      const primaryAction = isAvailable
        ? `<button data-book-action="request" data-book-id="${safeId}" class="text-xs font-medium text-ink underline underline-offset-4 hover:text-terracotta transition-colors cursor-pointer">${t("action_request")}</button>`
        : `<button data-book-action="request" data-book-id="${safeId}" class="text-xs font-medium text-sepia underline underline-offset-4 hover:text-ink transition-colors cursor-pointer">${t("action_waitlist")}</button>`;

      const coverClass = COVER_PALETTES.includes(book.coverBg)
        ? book.coverBg
        : COVER_PALETTES[isPassAlong ? 0 : 1];

      return `
        <article data-book-card="${safeId}" class="py-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4${String(book.id) === sharedBookId && Date.now() < sharedHighlightUntil ? " is-shared" : ""}">
          <div class="flex items-start gap-4 min-w-0 flex-1">
            <div class="w-14 h-20 sm:w-16 sm:h-24 shrink-0 rounded-r-sm rounded-l-xs ${coverClass} book-cover-mini p-2 flex flex-col justify-between text-cream select-none mt-0.5">
              <span class="text-[7px] uppercase tracking-wider opacity-75 line-clamp-1">${escapeHtml(book.genre || "Circle")}</span>
              <span class="font-editorial text-[10px] sm:text-[11px] font-medium leading-tight line-clamp-3">${escapeHtml(book.title)}</span>
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2.5 mb-1.5">
                ${stampHtml}
                <span class="text-[11px] font-medium ${statusColor}">${statusText}</span>
                <span class="text-[11px] text-sepia">· ${escapeHtml(book.city)}</span>
              </div>

              <h3 class="font-editorial text-xl text-ink leading-snug">
                ${escapeHtml(book.title)}
              </h3>
              <p class="text-xs text-sepia mt-0.5">
                by ${escapeHtml(book.author)} · Shared by <span class="text-ink">${escapeHtml(book.owner)}</span>
              </p>
              <p class="text-xs text-sepia/90 mt-2 leading-relaxed">
                “${escapeHtml(book.note)}”
              </p>
              <p class="text-[11px] text-sepia mt-1.5">${activityHtml(book)}</p>
            </div>
          </div>

          <div class="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-3 shrink-0 pt-1">
            ${primaryAction}
            <button data-book-action="confirm" data-book-id="${safeId}" class="text-[11px] text-sepia hover:text-ink transition-colors cursor-pointer">
              ${t("action_confirm")}
            </button>
          </div>
        </article>
      `;
    })
    .join("");
  highlightSharedBook();
}

function openRequestModal(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  if (reqForm) reqForm.classList.remove("hidden");
  if (reqSentBox) reqSentBox.classList.add("hidden");
  hideInlineError("req-id-error");

  document.getElementById("req-book-id").value = String(book.id);
  document.getElementById("req-modal-title").textContent = book.title;
  document.getElementById("req-modal-meta").textContent = `by ${book.author} · Shared by ${book.owner} (${book.city})`;

  const isAvailable = book.status === "Available";
  const eyebrowEl = document.getElementById("req-modal-eyebrow");
  const btnTextEl = document.getElementById("req-submit-btn-text");
  if (eyebrowEl) {
    eyebrowEl.textContent = isAvailable ? t("req_eyebrow_request") : t("req_eyebrow_waitlist");
  }
  if (btnTextEl) {
    btnTextEl.textContent = isAvailable ? t("req_btn_request") : t("req_btn_waitlist");
  }

  const handoffEl = document.getElementById("req-handoff");
  if (handoffEl) {
    handoffEl.value =
      book.city === "Nationwide Mail"
        ? "Japan Post Mail (Click Post ¥185 - Receiver Pays)"
        : "Local Station Handoff (Free)";
  }
  toggleRequestPostalNote();
  openModal("request-modal");
}

function toggleRequestPostalNote() {
  const handoffEl = document.getElementById("req-handoff");
  const postalNoteEl = document.getElementById("req-postal-note");
  const stationInputEl = document.getElementById("req-station");
  if (!handoffEl || !stationInputEl) return;

  const isJapanPost = handoffEl.value.includes("Japan Post Mail");
  if (postalNoteEl) {
    postalNoteEl.classList.toggle("hidden", !isJapanPost);
  }

  if (isJapanPost) {
    stationInputEl.value = "";
    stationInputEl.disabled = true;
    stationInputEl.required = false;
    stationInputEl.classList.add("opacity-50", "bg-stone-100", "cursor-not-allowed");
  } else {
    stationInputEl.disabled = false;
    stationInputEl.required = true;
    stationInputEl.classList.remove("opacity-50", "bg-stone-100", "cursor-not-allowed");
  }
}

async function submitBookRequest(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("req-book-id").value);
  const requesterMemberId = document.getElementById("req-member-id").value.trim().toUpperCase();
  const memberName = document.getElementById("req-member-name").value.trim();
  const contact = document.getElementById("req-contact").value.trim().toLowerCase();
  const handoff = document.getElementById("req-handoff").value;
  const station = document.getElementById("req-station").value.trim() || "Japan Post Mail";

  if (isOffline()) {
    showInlineError("req-id-error", "req-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(requesterMemberId, contact);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("req-id-error", "req-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }
  hideInlineError("req-id-error");

  const book = books.find((b) => String(b.id) === bookId);
  if (!book) return;

  const ownerEmail = (book.ownerEmail || CIRCLE_EMAIL).trim();
  const wasAvailable = book.status === "Available";
  const nowTs = Date.now();

  // Reserve the book in the database before emailing anyone.
  if (!db || !currentUser) {
    showInlineError("req-id-error", "req-id-error-text", t("err_save_failed"), false);
    return;
  }
  if (wasAvailable) {
    try {
      const bookRef = doc(db, "artifacts", appId, "public", "data", "books", String(book.id));
      await withTimeout(updateDoc(bookRef, { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() }));
    } catch (err) {
      console.error("Cloud status update error:", err?.code, err?.message, err);
      showInlineError("req-id-error", "req-id-error-text", saveErrorText(err), false);
      return;
    }
    book.status = "Requested";
    renderBooks();
  } else {
    // Waitlist: the book stays as it is, but record the interest as activity.
    // Best effort; the request itself doesn't depend on it.
    try {
      const bookRef = doc(db, "artifacts", appId, "public", "data", "books", String(book.id));
      await withTimeout(updateDoc(bookRef, { lastEvent: "waitlisted", lastEventAt: serverTimestamp() }));
    } catch (err) {
      console.error("Waitlist activity stamp error:", err?.code, err?.message, err);
    }
  }

  let directEmailSent = false;
  let emailErrorReason = "";
  const requestTemplateId = EMAILJS_REQUEST_TEMPLATE_ID || EMAILJS_TEMPLATE_ID;
  if (emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && requestTemplateId && ownerEmail) {
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        requestTemplateId,
        {
          to_name: book.owner,
          to_email: ownerEmail,
          email_intro: `${memberName} (${requesterMemberId}) just requested your book "${book.title}" on Book & Chai!`,
          book_title: book.title,
          owner_name: book.owner,
          owner_email: ownerEmail,
          requester_name: `${memberName} (${requesterMemberId})`,
          requester_contact: contact,
          handoff_method: handoff,
          station_or_city: station,
          reply_to: contact.includes("@") ? contact : CIRCLE_EMAIL
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      directEmailSent = true;
    } catch (err) {
      console.error("EmailJS direct owner send error:", err);
      emailErrorReason = err?.text || err?.message || "EmailJS delivery blocked";
    }

    if (contact.includes("@") && contact.toLowerCase() !== ownerEmail.toLowerCase()) {
      try {
        await emailjs.send(
          EMAILJS_SERVICE_ID,
          requestTemplateId,
          {
            to_name: memberName,
            to_email: contact,
            email_intro: `Your request for "${book.title}" has been sent to ${book.owner}. Here are your handoff details:`,
            book_title: book.title,
            owner_name: book.owner,
            owner_email: ownerEmail,
            requester_name: `${memberName} (${requesterMemberId})`,
            requester_contact: contact,
            handoff_method: handoff,
            station_or_city: station,
            reply_to: ownerEmail
          },
          { publicKey: EMAILJS_PUBLIC_KEY }
        );
      } catch (err) {
        console.error("EmailJS requester confirmation error:", err);
      }
    }
  }

  let formspreeLogged = false;
  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      const res = await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] ${wasAvailable ? "Book Request" : "Waitlist"}: ${book.title} → Owner: ${book.owner}`,
          type: wasAvailable ? "Book Request" : "Waitlist",
          bookTitle: book.title,
          bookAuthor: book.author,
          owner: book.owner,
          ownerEmail,
          requesterMemberId,
          requesterName: memberName,
          requesterContact: contact,
          handoffMethod: handoff,
          stationOrCity: station
        })
      });
      formspreeLogged = res.ok;
    } catch (err) {
      console.error("Formspree request log error:", err);
    }
  }

  let requestLogFailed = false;
  {
    try {
      const reqId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
      const reqRef = doc(db, "artifacts", appId, "public", "data", "requests", reqId);
      await withTimeout(setDoc(reqRef, {
        bookId: String(book.id),
        bookTitle: book.title,
        tier: book.tier || "lend",
        owner: book.owner || "",
        ownerEmail,
        requesterMemberId,
        requesterName: memberName,
        requesterContact: contact,
        handoff,
        station,
        type: wasAvailable ? "Request" : "Waitlist",
        requestEmailSent: directEmailSent,
        requestEmailError: emailErrorReason,
        formspreeLogged,
        createdAt: nowTs
      }));
    } catch (err) {
      console.error("Cloud request log error:", err?.code, err?.message, err);
      requestLogFailed = true;
    }
  }

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  const reqSentStatus = document.getElementById("req-sent-status");

  if (reqForm) {
    reqForm.reset();
    toggleRequestPostalNote();
    reqForm.classList.add("hidden");
  }

  if (reqSentStatus) {
    if (directEmailSent) {
      reqSentStatus.className = "text-xs text-forest font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストメールを送信しました。`
          : `✓ Email sent for "${book.title}".`;
    } else if (emailErrorReason) {
      reqSentStatus.className = "text-xs text-terracotta font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent = `Note: Auto-email could not be delivered (${emailErrorReason}). Your request is logged.`;
    } else {
      reqSentStatus.className = "text-xs text-ink mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストを受け付けました。`
          : `✓ Request submitted for "${book.title}".`;
    }
  }

  if (requestLogFailed && reqSentStatus) {
    reqSentStatus.append(" " + t("req_warn_log_failed"));
    appendContactLink(reqSentStatus, {
      name: memberName,
      email: contact.includes("@") ? contact : "",
      message: fillTemplate(t("contact_prefill_request_log"), { title: book.title, id: requesterMemberId })
    });
  }

  if (reqSentBox) {
    reqSentBox.classList.remove("hidden");
  }

  showToast(
    wasAvailable ? "Request Submitted" : "Added to Waitlist",
    "Email sent — check your inbox to communicate further for book handover."
  );
}

// Next member number from the shared counter, or null if it can't be read.
// There is deliberately no random fallback: a made-up number could clash
// with an existing member's ID.
// The rules accept at most one bump every few seconds (stamped with the
// server's clock in bumpedAt), so if two people join at once, wait and retry.
async function getNextSequentialMemberNumber() {
  if (!db || !currentUser) return null;
  const statsRef = doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withTimeout(runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        const currentCount = snap.exists() ? Number(snap.data().memberCount || 0) : 0;
        const updated = currentCount + 1;
        tx.set(statsRef, { memberCount: updated, updatedAt: Date.now(), bumpedAt: serverTimestamp() }, { merge: true });
        return updated;
      }));
    } catch (err) {
      console.error("Member counter error:", err?.code, err?.message, err);
      if (err?.code !== "permission-denied" || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
  }
  return null;
}

// Issue a Member ID that isn't already in use. If the counter was reset (or
// two IDs would otherwise clash), skip forward to the next free number.
async function issueFreeMemberId(prefix) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = await getNextSequentialMemberNumber();
    if (n === null) return null;
    const candidate = `BC-${prefix}-${String(n).padStart(3, "0")}`;
    try {
      const existing = await getDoc(doc(db, "artifacts", appId, "public", "data", "member_directory", candidate));
      if (!existing.exists()) return candidate;
      console.warn("Member ID already in use, trying the next number:", candidate);
    } catch (err) {
      console.error("Member ID check error:", err?.code, err?.message, err);
      return null;
    }
  }
  return null;
}

// Reserve the email before issuing an ID. member_emails can only be created,
// never read, by visitors, so an existing email shows up as a denied create and
// nobody can look up who is registered.
async function claimMemberEmail(email) {
  if (!db || !(await ensureSignedIn())) return "error";
  try {
    const ref = doc(db, "artifacts", appId, "public", "data", "member_emails", await emailKey(email));
    await withTimeout(setDoc(ref, { createdAt: Date.now() }));
    return "new";
  } catch (err) {
    if (err?.code === "timeout") return "timeout";
    if (err?.code === "permission-denied") {
      // A refusal means "already registered" only if this visitor is properly
      // signed in. Check with a read every signed-in visitor is allowed; if that
      // fails too, it's a sign-in/connection problem, not a taken email.
      try {
        await getDoc(doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats"));
        return "taken";
      } catch (checkErr) {
        console.error("Email reservation refused and sign-in check failed:", checkErr?.code, checkErr?.message);
        return "error";
      }
    }
    console.error("Email reservation error:", err?.code, err?.message, err);
    return "error";
  }
}

// Make sure this visitor has an anonymous sign-in before writing.
async function ensureSignedIn() {
  if (!auth) return false;
  if (!auth.currentUser) {
    try {
      await signInAnonymously(auth);
    } catch (err) {
      console.error("Anonymous sign-in error:", err?.code, err?.message);
      return false;
    }
  }
  currentUser = auth.currentUser;
  return Boolean(currentUser);
}

const ALL_MODAL_IDS = ["request-modal", "add-book-modal", "invite-modal", "confirm-status-modal", "contact-modal", "mail-modal"];

// Fill a message template like "Hello {name}".
function fillTemplate(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? "");
}

// Open the Contact form from an error message, pre-filled so the organizer
// knows what went wrong and the person doesn't have to retype it.
function openContactForm(prefill = {}) {
  ALL_MODAL_IDS.forEach((id) => closeModal(id));
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val) el.value = val;
  };
  set("contact-name", prefill.name);
  set("contact-email", prefill.email);
  set("contact-message", prefill.message);
  openModal("contact-modal");
}

// Append a "Contact us →" link after a message element's text.
function appendContactLink(el, prefill) {
  if (!el) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ml-1 font-semibold underline underline-offset-2 text-terracotta hover:text-ink cursor-pointer";
  btn.textContent = t("contact_link");
  btn.addEventListener("click", () => openContactForm(prefill));
  el.append(" ", btn);
}

function showInviteError(message, contactPrefill = null) {
  const el = document.getElementById("inv-error");
  if (!el) return;
  el.textContent = message;
  if (message && contactPrefill) appendContactLink(el, contactPrefill);
  el.classList.toggle("hidden", !message);
}

async function submitInviteRequest(event) {
  event.preventDefault();
  const name = document.getElementById("inv-name").value.trim();
  const email = document.getElementById("inv-email").value.trim().toLowerCase();
  const phone = document.getElementById("inv-phone").value.trim();
  const city = document.getElementById("inv-city").value.trim();
  const vouch = document.getElementById("inv-vouch").value.trim();
  const bookIdea = document.getElementById("inv-book").value.trim();

  const submitBtn = document.querySelector("#inv-form button[type='submit']");
  showInviteError("");
  if (isOffline()) {
    showInviteError(t("err_offline"));
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  const claim = await claimMemberEmail(email);
  if (submitBtn) submitBtn.disabled = false;
  if (claim !== "new") {
    if (claim === "timeout") {
      showInviteError(t("err_timeout"));
    } else if (claim === "taken") {
      showInviteError(t("inv_err_exists"), {
        name,
        email,
        message: fillTemplate(t("contact_prefill_join_exists"), { email })
      });
    } else {
      showInviteError(t("inv_err_unavailable"));
    }
    return;
  }

  const prefix = (name.replace(/[^A-Za-z]/g, "").toUpperCase() + "READ").slice(0, 4);
  const memberId = await issueFreeMemberId(prefix);
  if (!memberId) {
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }
  lastIssuedMemberId = memberId;

  // 1) Activate the ID first. Only email it to the person once it works.
  try {
    if (!db || !currentUser) throw new Error(!db ? "database not configured" : "not signed in to database");
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", memberId);
    await withTimeout(setDoc(dirRef, { memberId, emailHash: await emailKey(email), name, createdAt: Date.now() }));
  } catch (err) {
    console.error("Member directory save error:", err?.code, err?.message, err);
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }

  // 2) Send the welcome email with the now-active ID.
  let autoEmailSent = false;
  let autoEmailErr = "";
  if (emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && EMAILJS_TEMPLATE_ID) {
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        EMAILJS_TEMPLATE_ID,
        {
          to_name: name,
          to_email: email,
          member_id: memberId,
          city
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      autoEmailSent = true;
    } catch (err) {
      console.error("EmailJS send error:", err);
      autoEmailErr = err?.text || err?.message || "EmailJS delivery failed";
    }
  }

  let formspreeLogged = false;
  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      const res = await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] New Member Joined: ${name} (${memberId})`,
          memberId,
          name,
          email,
          phone,
          city,
          vouch,
          bookIdea: bookIdea || "Not specified"
        })
      });
      formspreeLogged = res.ok;
    } catch (err) {
      console.error("Formspree invite log error:", err);
    }
  }

  // 3) Save the organizer's record, including whether the email went out.
  let cloudSaveErr = "";
  {
    try {
      const memberRef = doc(db, "artifacts", appId, "public", "data", "members", memberId);
      await withTimeout(setDoc(memberRef, {
        memberId,
        name,
        email,
        phone,
        city,
        vouch,
        bookIdea,
        welcomeEmailSent: autoEmailSent,
        welcomeEmailError: autoEmailErr,
        formspreeLogged,
        createdAt: Date.now()
      }));
    } catch (err) {
      console.error("Cloud member save error:", err?.code, err?.message, err);
      cloudSaveErr = err?.code || err?.message || "save failed";
    }
  }

  const issuedBox = document.getElementById("inv-issued-box");
  const issuedIdEl = document.getElementById("inv-issued-id");
  const autoStatusEl = document.getElementById("inv-auto-email-status");
  const invForm = document.getElementById("inv-form");

  if (issuedIdEl) issuedIdEl.textContent = memberId;
  if (autoStatusEl) {
    if (autoEmailSent) {
      autoStatusEl.className = "text-[11px] text-forest font-medium mt-2";
      autoStatusEl.textContent =
        currentLang === "ja"
          ? `✓ ${email} 宛にメールを送信しました。`
          : `✓ Email sent to ${email}.`;
    } else if (autoEmailErr) {
      autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
      autoStatusEl.textContent = `Note: Auto-email could not be delivered (${autoEmailErr}). Please copy your ID above.`;
    } else {
      autoStatusEl.textContent = "";
    }
  }
  if (cloudSaveErr && autoStatusEl) {
    autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
    autoStatusEl.textContent = t("inv_warn_record_failed");
    appendContactLink(autoStatusEl, {
      name,
      email,
      message: fillTemplate(t("contact_prefill_record_failed"), { id: memberId })
    });
  }
  if (issuedBox) issuedBox.classList.remove("hidden");
  if (invForm) {
    invForm.reset();
    invForm.classList.add("hidden");
  }

  showToast("Member ID Issued", `Your ID is ${memberId}. Keep it handy to list books!`);
}

function copyIssuedId() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  if (!idText) return;
  const tempInput = document.createElement("input");
  tempInput.value = idText;
  document.body.appendChild(tempInput);
  tempInput.select();
  document.execCommand("copy");
  document.body.removeChild(tempInput);
  showToast("Copied", `${idText} copied to clipboard.`);
}

function useIssuedIdToAddBook() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  closeModal("invite-modal");
  openModal("add-book-modal");
  const idField = document.getElementById("new-member-id");
  if (idField && idText) {
    idField.value = idText;
  }
}

async function submitNewBook(event) {
  event.preventDefault();
  const memberId = document.getElementById("new-member-id").value.trim().toUpperCase();
  const ownerEmail = document.getElementById("new-owner-email").value.trim().toLowerCase();

  if (isOffline()) {
    showInlineError("add-id-error", "add-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(memberId, ownerEmail);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("add-id-error", "add-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }

  hideInlineError("add-id-error");

  const title = document.getElementById("new-title").value.trim();
  const author = document.getElementById("new-author").value.trim();
  const tier = document.getElementById("new-tier").value;
  const city = document.getElementById("new-city").value.trim();
  const owner = document.getElementById("new-owner").value.trim();
  const note =
    document.getElementById("new-note").value.trim() ||
    "Clean copy — happy to share with fellow readers in the circle.";

  const coverBg = COVER_PALETTES[books.length % COVER_PALETTES.length];

  const bookId = String(Date.now());
  const newBook = {
    id: bookId,
    title,
    author,
    tier,
    genre: tier === "pass-along" ? "Pass Along" : "Lend · 30d",
    city,
    owner,
    ownerEmail,
    ownerMemberId: memberId,
    borrowerEmail: "", // kept empty: borrower emails live only in the admin-only status updates
    status: "Available",
    coverBg,
    note,
    createdAt: Date.now(),
    lastEvent: "listed",
    lastEventAt: serverTimestamp()
  };

  // Save first; the live shelf listener shows the book once it's stored.
  try {
    if (!db || !currentUser) throw new Error("database unavailable");
    await withTimeout(setDoc(doc(db, "artifacts", appId, "public", "data", "books", bookId), newBook));
  } catch (err) {
    console.error("Cloud new book error:", err?.code, err?.message, err);
    showInlineError("add-id-error", "add-id-error-text", saveErrorText(err), false);
    return;
  }

  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] New Book Added: ${title}`,
          memberId,
          title,
          author,
          tier,
          city,
          owner,
          ownerEmail,
          note
        })
      });
    } catch (err) {
      console.error("Formspree new book error:", err);
    }
  }

  event.target.reset();
  showSharePanel(bookId, title);
}

// ---------- sharing ----------
// Link to one book: opens the shelf and highlights it (see highlightSharedBook).
function bookShareUrl(bookId) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("book", bookId);
  return url.toString();
}

function showSharePanel(bookId, title) {
  const url = bookShareUrl(bookId);
  const text = fillTemplate(t("share_text"), { title });
  document.getElementById("add-book-form").classList.add("hidden");
  document.getElementById("add-shared-box").classList.remove("hidden");
  document.getElementById("add-shared-title").textContent = fillTemplate(t("share_published"), { title });
  document.getElementById("add-share-url").value = url;

  const enc = encodeURIComponent;
  document.getElementById("share-line").href = `https://line.me/R/share?text=${enc(`${text} ${url}`)}`;
  document.getElementById("share-whatsapp").href = `https://wa.me/?text=${enc(`${text} ${url}`)}`;
  document.getElementById("share-x").href = `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`;
  document.getElementById("share-email").href = `mailto:?subject=${enc(t("share_email_subject"))}&body=${enc(`${text}\n\n${url}`)}`;

  const nativeBtn = document.getElementById("share-native-btn");
  nativeBtn.classList.toggle("hidden", typeof navigator.share !== "function");
  nativeBtn.onclick = () => navigator.share({ title: "Book & Chai", text, url }).catch(() => {});
  document.getElementById("share-copy-btn").onclick = () => copyText(url);
}

function hideSharePanel() {
  document.getElementById("add-shared-box")?.classList.add("hidden");
  document.getElementById("add-book-form")?.classList.remove("hidden");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
  }
  showToast(t("share_copied_title"), text);
}

// Someone opened a shared link (?book=ID): once the shelf loads, scroll to
// that book, highlight it, and welcome them with a Join link.
const sharedBookId = new URLSearchParams(window.location.search).get("book");
let sharedBookShown = false;
let sharedHighlightUntil = 0; // kept through shelf refreshes until this time
function highlightSharedBook() {
  if (!sharedBookId || sharedBookShown) return;
  const book = books.find((b) => String(b.id) === sharedBookId);
  if (!book) return;
  const card = [...document.querySelectorAll("[data-book-card]")].find((el) => el.dataset.bookCard === sharedBookId);
  if (!card) return;
  sharedBookShown = true;
  document.getElementById("shared-banner-text").textContent = fillTemplate(t("share_banner"), { title: book.title, owner: book.owner });
  document.getElementById("shared-banner").classList.remove("hidden");
  sharedHighlightUntil = Date.now() + 6000;
  card.classList.add("is-shared");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => renderBooks(), 6100); // re-render without the highlight
}

function openConfirmStatusModal(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;

  document.getElementById("confirm-book-id").value = String(book.id);
  document.getElementById("confirm-modal-title").textContent = book.title;
  document.getElementById("confirm-modal-meta").textContent = `Shared by ${book.owner} · Current status: ${book.status}`;

  const roleGuideEl = document.getElementById("confirm-role-guide");
  if (roleGuideEl) {
    roleGuideEl.textContent =
      book.tier === "pass-along" ? t("conf_role_pass") : t("conf_role_lend");
  }

  const ruleNoteEl = document.getElementById("confirm-tier-rule-note");
  if (ruleNoteEl) {
    ruleNoteEl.textContent =
      book.tier === "pass-along" ? t("conf_rule_pass") : t("conf_rule_lend");
  }

  hideInlineError("confirm-error");

  const actionSelect = document.getElementById("confirm-action");
  if (actionSelect) {
    actionSelect.value = book.status === "Borrowed" ? "mark-available" : "mark-borrowed";
  }
  toggleRecipientEmailField();
  openModal("confirm-status-modal");
}

function toggleRecipientEmailField() {
  const actionVal = document.getElementById("confirm-action")?.value;
  const wrap = document.getElementById("confirm-recipient-wrap");
  if (wrap) {
    wrap.classList.toggle("hidden", actionVal !== "mark-borrowed");
  }
}

async function submitConfirmStatus(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("confirm-book-id").value);
  const action = document.getElementById("confirm-action").value;
  const emailInput = document.getElementById("confirm-email").value.trim().toLowerCase();
  const memberIdInput = document.getElementById("confirm-member-id").value.trim().toUpperCase();
  const recipientEmailInput = document.getElementById("confirm-recipient-email").value.trim().toLowerCase();

  const book = books.find((b) => String(b.id) === bookId);
  if (!book) return;

  if (isOffline()) {
    showInlineError("confirm-error", "confirm-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(memberIdInput, emailInput);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("confirm-error", "confirm-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("confirm-error", "confirm-error-text", t("err_connection"), false);
    } else {
      showInlineError("confirm-error", "confirm-error-text", t("err_member_not_found"), true);
    }
    return;
  }

  const isCheckInFlag = action === "flag-checkin";
  const isLendBook = book.tier !== "pass-along";
  const ownerEmailMatch = (book.ownerEmail || "").trim().toLowerCase() === emailInput;
  const ownerIdMatch = (book.ownerMemberId || "").trim().toUpperCase() === memberIdInput;

  if (!isCheckInFlag && isLendBook && !(ownerEmailMatch && ownerIdMatch)) {
    showInlineError("confirm-error", "confirm-error-text", t("conf_err_lend_owner_only"), false);
    return;
  }

  hideInlineError("confirm-error");

  // Work out the new values without touching the shelf until they're saved.
  // Borrower emails are recorded only in the admin-only confirmation, so the
  // public book always gets borrowerEmail: "" (this also clears older values).
  const updated = {
    status: book.status,
    owner: book.owner,
    ownerEmail: book.ownerEmail,
    ownerMemberId: book.ownerMemberId,
    borrowerEmail: ""
  };
  const recipientEmail = action === "mark-borrowed" ? recipientEmailInput : "";
  if (action === "mark-borrowed") {
    updated.status = "Borrowed";
  } else if (action === "mark-available") {
    updated.status = "Available";
    if (!isLendBook && !(ownerEmailMatch && ownerIdMatch)) {
      updated.owner = memberCheck.member?.name || book.owner;
      updated.ownerEmail = emailInput;
      updated.ownerMemberId = memberIdInput;
    }
  }

  const nowTs = Date.now();
  const saveFailed = (err, what) => {
    console.error(what, err?.code, err?.message, err);
    showInlineError("confirm-error", "confirm-error-text", saveErrorText(err), false);
  };

  if (!db || !currentUser) {
    saveFailed(new Error("database unavailable"), "Status update skipped:");
    return;
  }
  if (!isCheckInFlag) {
    try {
      const bookRef = doc(db, "artifacts", appId, "public", "data", "books", String(book.id));
      const activity = { lastEvent: action === "mark-borrowed" ? "borrowed" : "available", lastEventAt: serverTimestamp() };
      await withTimeout(updateDoc(bookRef, { ...updated, ...activity }));
    } catch (err) {
      saveFailed(err, "Cloud status sync error:");
      return;
    }
  }
  Object.assign(book, updated);
  renderBooks();

  {
    try {
      const confId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
      const confRef = doc(db, "artifacts", appId, "public", "data", "confirmations", confId);
      await withTimeout(setDoc(confRef, {
        bookId: String(book.id),
        bookTitle: book.title,
        tier: book.tier || "lend",
        actionType: isCheckInFlag ? "checkin_flag" : action,
        followUpRequired: isCheckInFlag,
        followUpNote: isCheckInFlag ? "Admin needs to follow up" : "",
        newStatus: book.status,
        verifiedByEmail: emailInput,
        memberId: memberIdInput,
        recipientEmail,
        confirmedAt: nowTs
      }));
    } catch (err) {
      // For a check-in flag this record IS the action, so report the failure.
      if (isCheckInFlag) {
        saveFailed(err, "Cloud check-in flag error:");
        return;
      }
      console.error("Cloud confirmation log error:", err?.code, err?.message, err);
    }
  }

  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] Status Updated (${book.status}): ${book.title}`,
          bookTitle: book.title,
          newStatus: book.status,
          verifiedByEmail: emailInput,
          memberId: memberIdInput,
          recipientEmail: recipientEmail || "Not specified"
        })
      });
    } catch (err) {
      console.error("Formspree status log error:", err);
    }
  }

  showToast(
    isCheckInFlag ? "Check-In Logged" : "Status Updated",
    isCheckInFlag
      ? t("conf_checkin_logged")
      : `"${book.title}" is now marked as ${book.status}.`
  );

  event.target.reset();
  closeModal("confirm-status-modal");
}

async function submitContactForm(event) {
  event.preventDefault();
  const name = document.getElementById("contact-name").value.trim();
  const email = document.getElementById("contact-email").value.trim();
  const topic = document.getElementById("contact-topic").value;
  const message = document.getElementById("contact-message").value.trim();

  if (FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai Contact] ${topic} — from ${name}`,
          name,
          email,
          topic,
          message
        })
      });
    } catch (err) {
      console.error("Formspree contact error:", err);
    }
  }

  showToast("Message Sent", "Thank you! We will reply to your email shortly.");
  event.target.reset();
  closeModal("contact-modal");
}

function showToast(title, message) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className =
    "pointer-events-auto bg-ink text-cream p-4 rounded-sm shadow-lg border border-hairline transition-all duration-300 transform translate-y-2 opacity-0";
  toast.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div>
        <p class="toast-title font-medium text-xs uppercase tracking-wider text-cream"></p>
        <p class="toast-message text-xs text-cream/85 mt-1 leading-relaxed"></p>
      </div>
      <button type="button" class="toast-close text-cream/70 hover:text-cream text-xs cursor-pointer">✕</button>
    </div>
  `;
  // Titles and messages can contain book titles or names: set them as text.
  toast.querySelector(".toast-title").textContent = title;
  toast.querySelector(".toast-message").textContent = message;
  toast.querySelector(".toast-close").addEventListener("click", () => toast.remove());
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-2", "opacity-0");
  });

  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

window.setLanguage = setLanguage;
window.toggleNavMenu = toggleNavMenu;
window.closeNavMenu = closeNavMenu;
window.openModal = openModal;
window.closeModal = closeModal;
window.switchToInviteModal = switchToInviteModal;
window.switchFromRequestToInviteModal = switchFromRequestToInviteModal;
window.switchFromConfirmToInviteModal = switchFromConfirmToInviteModal;
window.setTierFilter = setTierFilter;
window.resetFilters = resetFilters;
window.renderBooks = renderBooks;
window.openRequestModal = openRequestModal;
window.toggleRequestPostalNote = toggleRequestPostalNote;
window.submitBookRequest = submitBookRequest;
window.submitInviteRequest = submitInviteRequest;
window.copyIssuedId = copyIssuedId;
window.useIssuedIdToAddBook = useIssuedIdToAddBook;
window.submitNewBook = submitNewBook;
window.openConfirmStatusModal = openConfirmStatusModal;
window.toggleRecipientEmailField = toggleRecipientEmailField;
window.submitConfirmStatus = submitConfirmStatus;
window.submitContactForm = submitContactForm;

window.addEventListener("click", (e) => {
  ALL_MODAL_IDS.forEach((id) => {
    const modal = document.getElementById(id);
    if (modal && e.target === modal) closeModal(id);
  });

  const drawer = document.getElementById("nav-menu-drawer");
  const menuBtn = document.getElementById("nav-menu-btn");
  if (drawer && menuBtn && !drawer.classList.contains("hidden") && !drawer.contains(e.target) && !menuBtn.contains(e.target)) {
    closeNavMenu();
  }
});

window.addEventListener("DOMContentLoaded", () => {
  document.getElementById("share-add-another")?.addEventListener("click", hideSharePanel);
  // Refresh relative times ("5 minutes ago") once a minute.
  setInterval(() => renderBooks(), 60000);
  document.getElementById("books-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-book-action]");
    if (!btn) return;
    if (btn.dataset.bookAction === "request") openRequestModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "confirm") openConfirmStatusModal(btn.dataset.bookId);
  });
  setLanguage(currentLang);
  initCloudSync();
});
