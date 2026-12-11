// @ts-nocheck  -- same style as the other My page modules
// Conversations (My page), like a marketplace inbox: one chat per request,
// between the member who asked for a book (or joined its waitlist) and the
// book's owner. Either of them may write first. chats/{requestId}; it holds
// the requester's name but never their Member ID (the owner can read the
// chat). Only those two can read it, not the organizer. "I've returned it"
// is a message here too. Once the round is over the chat is read-only.

import { arrayUnion, deleteField, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { emailKey } from "./emailKey";
import { db } from "./firebase";
import { currentLang, handoffLabel, t } from "./i18n";
import { requireLogin, renderMemberNav } from "./login";
import { contactedAtFor, latestRequestFor, myBorrowing, renderMyPage } from "./mypage";
import { currentMember, memberData } from "./member";
import { myRequestOn } from "./myrequests";
import { bookById, isMyBook } from "./shelf";
import { addBookEvent, cachedEvents, ensureEvents, eventCache, myRoundProgress, roundSteps } from "./history";
import { appState } from "./state";
import { MY_PAGE_PATH } from "./siteRoutes";
import { showToast } from "./ui";
import { escapeHtml, exactTime, fillTemplate, isOffline, saveErrorText, timeAgo, toMillis, toMillisOrNull, withTimeout } from "./util";

export const CHAT_MAX = 1000; // characters per message
const COUNT_FROM = 800; // show "n / 1000" from here
const INPUT_MAX_PX = 200; // the reply box grows with the text up to this

const chatRef = (id) => doc(db, "artifacts", appId, "public", "data", "chats", String(id));
const reqAt = (r) => toMillisOrNull(r.requestedAt) ?? toMillisOrNull(r.createdAt) ?? (Number(r.createdAt) || 0);
const myRequest = (id) => memberData.myRequests.find((r) => String(r.id) === String(id)) || null;
// Requests for books I hold, then ones made to me before a Pass Along moved on.
const ownerRequest = (id) => memberData.ownerRequests.find((r) => String(r.id) === String(id))
  || memberData.pastOwnerRequests.find((r) => String(r.id) === String(id)) || null;

/** "member" (it's about my request) or "owner" (a request for my book). */
export function chatRole(chat) {
  return chat && myRequest(chat.id) ? "member" : "owner";
}

/** What a chat id stands for, whether or not the chat exists yet. */
function chatContext(id) {
  const chat = memberData.chats.get(String(id)) || null;
  const mine = myRequest(id);
  const theirs = mine ? null : ownerRequest(id);
  return {
    chat,
    role: mine ? "member" : "owner",
    bookId: String(chat?.bookId ?? mine?.bookId ?? theirs?.bookId ?? ""),
    memberName: chat?.memberName || (mine ? currentMember?.name : theirs?.requesterName) || "",
    request: mine || theirs
  };
}

// Saved times (a missing or still-saving one is not "now" here).
const lastAtOf = (chat) => toMillisOrNull(chat.lastAt) ?? chat.messages?.[chat.messages.length - 1]?.at ?? 0;

// When I opened each chat on this device (the saved time arrives later).
const seenHere = new Map();

// "Delete conversation" only hides it for me: the chat stays saved and the
// other member keeps it. memberHiddenAt / ownerHiddenAt is when I deleted
// it; the messages before then stay hidden for me. A new message brings the
// chat back to my list.
const hiddenHere = new Map(); // chat id -> when I deleted it on this device
function hiddenAt(chat) {
  if (!chat) return 0;
  const saved = toMillisOrNull(chatRole(chat) === "member" ? chat.memberHiddenAt : chat.ownerHiddenAt) ?? 0;
  return Math.max(saved, hiddenHere.get(String(chat.id)) || 0);
}
const isHidden = (chat) => hiddenAt(chat) > 0 && lastAtOf(chat) <= hiddenAt(chat);

// "Archive" moves the chat to the Archived group at the bottom of my list,
// messages and all; "Move back" undoes it. A new message brings it back too,
// so a handover message is never missed. memberArchivedAt / ownerArchivedAt.
const archivedHere = new Map(); // chat id -> when I archived it here (0: moved back)
const archiveKey = (chat) => (chatRole(chat) === "member" ? "memberArchivedAt" : "ownerArchivedAt");
function archivedAt(chat) {
  if (!chat) return 0;
  if (archivedHere.has(String(chat.id))) return archivedHere.get(String(chat.id));
  return toMillisOrNull(chat[archiveKey(chat)]) ?? 0;
}
const isArchived = (chat) => archivedAt(chat) > 0 && lastAtOf(chat) <= archivedAt(chat);
// Starred: my own mark, kept until I remove it (a new message doesn't clear it).
const starKey = (chat) => (chatRole(chat) === "member" ? "memberStarredAt" : "ownerStarredAt");
// What I just chose here (true / false), so the star changes at once. Kept
// per side: the owner and the requester of a chat may share a device.
const starredHere = new Map(); // "<starKey>:<chat id>" -> true / false
const starHereKey = (chat) => `${starKey(chat)}:${chat.id}`;
const isStarred = (chat) => {
  if (!chat) return false;
  if (starredHere.has(starHereKey(chat))) return starredHere.get(starHereKey(chat));
  return (toMillisOrNull(chat[starKey(chat)]) ?? 0) > 0;
};
const visibleMessages = (chat) => {
  const since = hiddenAt(chat);
  return since ? (chat?.messages || []).filter((m) => m.at > since) : chat?.messages || [];
};

/** I deleted this chat and nothing new has been said since. */
export const deletedByMe = (chat) => Boolean(chat) && hiddenAt(chat) > 0 && !visibleMessages(chat).length;

/** New messages from the other member that I haven't opened yet. */
export function isUnread(chat) {
  const role = chatRole(chat);
  if (!chat?.lastFrom || chat.lastFrom === role || isHidden(chat)) return false;
  const seen = Math.max(toMillisOrNull(role === "member" ? chat.memberSeenAt : chat.ownerSeenAt) ?? 0, seenHere.get(String(chat.id)) || 0);
  return lastAtOf(chat) > seen;
}

export function unreadChatCount() {
  if (!currentMember) return 0;
  return [...memberData.chats.values()].filter(isUnread).length;
}

/** Prefer the latest request even before someone starts its conversation. */
export function myChatIdFor(bookId) {
  const latest = myBorrowing().find((r) => String(r.bookId) === String(bookId));
  if (latest) return String(latest.id);
  const historical = [...memberData.chats.values()]
    .filter((c) => String(c.bookId) === String(bookId) && myRequest(c.id))
    .sort((a, b) => lastAtOf(b) - lastAtOf(a))[0];
  return historical ? String(historical.id) : "";
}

function myChatFor(bookId) {
  return memberData.chats.get(myChatIdFor(bookId));
}

/**
 * I may message this book's owner: my request or waitlist place on it is
 * still open. Not after it's finished (that chat is closed; it stays in
 * Conversations).
 */
export function canMessageOwner(book) {
  if (!book || !currentMember || isMyBook(book)) return false;
  return ["live", "with_me", "waiting"].includes(myRequestOn(book));
}

/** I told the owner "I've returned it" since the book last moved. */
export function returnSaid(book) {
  const chat = book && myChatFor(book.id);
  const since = toMillis(book?.lastEventAt) || 0;
  return Boolean(chat?.messages?.some((m) => m.from === "member" && m.kind === "returned" && m.at >= since));
}

// ---------- opening ----------
/** Shelf / Requests: open my chat about this book (made on the first message). */
export function openChatAbout(bookId) {
  if (!currentMember) {
    requireLogin("login_reason_message", () => openChatAbout(bookId));
    return;
  }
  const book = bookById(bookId);
  if (!canMessageOwner(book)) {
    showToast(t("chat_title"), t("chat_only_after_request"));
    return;
  }
  openConversation(myChatIdFor(bookId));
}

export function conversationButtonHtml(source, id, chat, requestId = "", labelKey = "chat_start") {
  // A finished request with nothing said has nothing to open: no button.
  const chatId = source === "owner" ? String(id) : source === "request" ? String(requestId || myChatIdFor(id)) : myChatIdFor(id);
  if (chatId && !visibleMessages(chat).length) {
    const ctx = chatContext(chatId);
    if (chatClosed(ctx.chat || { id: chatId, bookId: ctx.bookId, memberName: ctx.memberName })) return "";
  }
  const unread = isUnread(chat);
  const label = t(labelKey);
  const action = {
    shelf: 'data-book-action="chat"',
    request: 'data-my-action="chat"',
    owner: 'data-my-action="owner-chat"'
  }[source];
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const dot = unread ? `<span class="chat-dot" aria-label="${escapeHtml(t("chat_new"))}"></span>` : "";
  // On a shelf card: a round icon beside Share, so the card's buttons stay on one line.
  if (source === "shelf") {
    return `<button type="button" ${action} data-book-id="${escapeHtml(String(id))}" class="book-btn-chat conversation-btn cursor-pointer" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon}${dot}</button>`;
  }
  return `<button type="button" ${action} data-book-id="${escapeHtml(String(id))}"${requestId ? ` data-request-id="${escapeHtml(requestId)}"` : ""} class="book-btn-secondary conversation-btn cursor-pointer" aria-label="${escapeHtml(label)}">
    ${icon}
    <span>${escapeHtml(label)}</span>${dot}
  </button>`;
}

export function messageOwnerButtonHtml(source, bookId) {
  return conversationButtonHtml(source, bookId, myChatFor(bookId));
}

// ---------- sending ----------
/**
 * Send a message in the chat about request chatId. The first message, from
 * either the member or the owner, creates the chat. Returns true when saved.
 */
export async function sendChatMessage(chatId, text, kind = "") {
  const body = String(text || "").trim().slice(0, CHAT_MAX);
  if (!body || !currentMember || !chatId) return false;
  if (isOffline()) {
    showToast(t("chat_title"), t("err_offline"));
    return false;
  }
  const ctx = chatContext(chatId);
  const role = ctx.chat ? chatRole(ctx.chat) : ctx.role;
  const msg = { from: role, text: body, at: Date.now(), ...(kind ? { kind } : {}) };
  const seenKey = role === "member" ? "memberSeenAt" : "ownerSeenAt";
  try {
    if (ctx.chat) {
      await withTimeout(updateDoc(chatRef(chatId), { messages: arrayUnion(msg), lastAt: serverTimestamp(), lastFrom: role, [seenKey]: serverTimestamp() }));
    } else {
      const book = bookById(ctx.bookId);
      if (!book || !ctx.request) {
        showToast(t("chat_title"), t("chat_only_after_request"));
        return false;
      }
      await withTimeout(
        setDoc(chatRef(chatId), {
          bookId: ctx.bookId,
          bookTitle: book.title,
          memberName: ctx.memberName || t("member_fallback"),
          // The owner's stamp is a hash of their Member ID: the requester can
          // read the chat, and never sees the owner's ID.
          ...(role === "owner" ? { ownerKey: await emailKey(currentMember.id) } : {}),
          messages: [msg],
          createdAt: serverTimestamp(),
          lastAt: serverTimestamp(),
          lastFrom: role,
          [seenKey]: serverTimestamp()
        })
      );
    }
    if (role === "owner") noteContacted(ctx.bookId, chatId);
    return true;
  } catch (err) {
    console.error("Chat send error:", err?.code, err?.message, err);
    showToast(t("chat_title"), saveErrorText(err));
    return false;
  }
}

// The owner wrote to the member whose request is waiting: that's "contacted"
// (as emailing them was), so "Did you hand it over?" follows. Best effort.
function noteContacted(bookId, requestId) {
  const book = bookById(bookId);
  const req = book && latestRequestFor(bookId);
  if (!book || book.status !== "Requested" || !req || String(req.id) !== String(requestId) || contactedAtFor(bookId, req)) return;
  const batch = writeBatch(db);
  addBookEvent(batch, bookId, "contacted");
  batch
    .commit()
    .then(() => {
      const cached = eventCache.get(String(bookId));
      if (cached) cached.events = [...cached.events, { type: "contacted", at: Date.now() }];
      renderMyPage();
    })
    .catch((err) => console.error("Contacted step error:", err?.code, err?.message, err));
}

/** Open the same conversation thread from any member-facing entry point. */
export function openConversation(requestId) {
  if (!currentMember || !requestId) return;
  if (location.pathname !== MY_PAGE_PATH || appState.myTab !== "messages") window.openMyPage("messages");
  appState.openChatId = String(requestId);
  renderMyPage();
}

/** Opened: the other member's messages are read now. */
function markSeen(chat) {
  if (!chat || !isUnread(chat)) return;
  const key = chatRole(chat) === "member" ? "memberSeenAt" : "ownerSeenAt";
  seenHere.set(String(chat.id), Math.max(Date.now(), lastAtOf(chat))); // the badge clears at once; the save follows
  updateDoc(chatRef(chat.id), { [key]: serverTimestamp() }).catch((err) => console.error("Chat seen error:", err?.code, err?.message, err));
  renderMemberNav();
}

// ---------- My page → Messages ----------
const drafts = new Map(); // chat id -> unsent text (kept across re-renders)

function otherName(chat, book) {
  return chatRole(chat) === "member" ? myRequest(chat.id)?.owner || book?.owner || t("member_fallback") : chat.memberName || t("member_fallback");
}

// ---------- what happened with the book, inside the chat ----------

/**
 * The chat member's requests for this book and what came of each, from the
 * book's history: requested / joined the waitlist, handed over (Pass Along:
 * passed to them), returned / passed on, or ended without a handover. Shown
 * as notices between the messages; nothing is saved for them.
 */
/** The request this chat is about, and when it was made (0: not known). */
function chatRound(chat) {
  const book = bookById(chat.bookId);
  const request = myRequest(chat.id) || ownerRequest(chat.id);
  let at = request ? reqAt(request) : 0;
  // The owner after a Pass Along moved on (no request list for it any more):
  // the book's last "requested" step before the chat began.
  if (!request && book) {
    const began = toMillisOrNull(chat.createdAt) ?? chat.messages?.[0]?.at ?? Date.now();
    const asked = cachedEvents(book.id).filter((e) => e.type === "requested" && e.at <= began).sort((a, b) => b.at - a.at)[0];
    at = asked?.at || 0;
  }
  return { book, request, at };
}

export function chatEvents(chat) {
  const who = chat.memberName || t("member_fallback");
  const { book, request, at } = chatRound(chat);
  if (!at) return [];
  if (request?.type === "Waitlist") {
    const joined = { at, key: "waitlist", text: fillTemplate(t("chat_ev_waitlist"), { name: who }) };
    const leftAt = toMillisOrNull(request.cancelledAt);
    return leftAt ? [joined, { at: leftAt, key: "left", text: fillTemplate(t("chat_ev_left"), { name: who }) }] : [joined];
  }
  const requested = fillTemplate(t("chat_ev_requested"), { name: who });
  if (!book) return [{ at, key: "requested", text: requested }];
  const s = roundSteps(book, at);
  const out = [{ at: s.requestedAt, key: "requested", text: requested }];
  if (s.handedAt) out.push({ at: s.handedAt, key: s.passAlong ? "passed" : "handed", text: fillTemplate(t(s.passAlong ? "chat_ev_passed" : "chat_ev_handed"), { name: who }) });
  if (s.finishedAt) out.push({ at: s.finishedAt, key: s.passAlong ? "passed_on" : "returned", text: fillTemplate(t(s.passAlong ? "chat_ev_passed_on" : "chat_ev_returned"), { name: who }) });
  if (s.endedAt) out.push({ at: s.endedAt, key: "ended", text: t("chat_ev_ended") });
  return out;
}

/** Where the chat member's latest round stands, for the chat list. */
function chatStateChip(chat) {
  const last = chatEvents(chat).sort((a, b) => a.at - b.at).pop();
  if (!last) return "";
  return `<span class="chat-state chat-state-${last.key}">${escapeHtml(t(`chat_state_${last.key}`))}</span>`;
}

// The other member's first letter, for the round picture beside their name.
function initialOf(name) {
  return escapeHtml((String(name || "").trim()[0] || "?").toUpperCase());
}

function chatRowHtml(c) {
  const book = bookById(c.bookId);
  const last = c.messages?.[c.messages.length - 1];
  const unread = isUnread(c);
  const mine = last && last.from === chatRole(c);
  const archived = isArchived(c);
  const name = otherName(c, book);
  return `<li class="chat-item"><div class="chat-item-main"><button type="button" data-chat-open="${escapeHtml(c.id)}" class="chat-row${unread ? " is-unread" : ""}${String(c.id) === String(appState.openChatId) ? " is-active" : ""} cursor-pointer">
      <span class="chat-avatar" aria-hidden="true">${initialOf(name)}</span>
      <span class="chat-row-body">
        <span class="chat-row-top">
          <span class="chat-row-name">${escapeHtml(name)}</span>
          <span class="chat-row-time">${unread ? `<span class="chat-dot" aria-label="${escapeHtml(t("chat_new"))}"></span>` : ""}${escapeHtml(timeAgo(lastAtOf(c)))}</span>
        </span>
        <span class="chat-row-title">${escapeHtml(book?.title || c.bookTitle || "")}${chatStateChip(c)}</span>
        <span class="chat-row-last">${mine ? `${escapeHtml(t("chat_you"))}: ` : ""}${escapeHtml(last?.text || "")}</span>
      </span>
    </button><div class="chat-actions">${starChatHtml(c.id, isStarred(c))}${archiveChatHtml(c.id, archived)}${deleteChatHtml(c.id)}</div></div>${confirmingDelete === String(c.id) ? deleteConfirmHtml(c.id) : ""}</li>`;
}

// Filters above the list: Inbox (not archived), Unread, Starred, Archived.
export const CHAT_FILTERS = {
  inbox: (c) => !isArchived(c),
  // The open chat stays listed while I read it (reading marks it read).
  unread: (c) => isUnread(c) || String(c.id) === String(appState.openChatId),
  starred: (c) => isStarred(c),
  archived: (c) => isArchived(c)
};

function chatFiltersHtml(chats, filter) {
  const unread = chats.filter(isUnread).length;
  return `<div class="chat-filters" role="group" aria-label="${escapeHtml(t("chat_filters"))}">${Object.keys(CHAT_FILTERS)
    .map((f) => `<button type="button" data-chat-filter="${f}" aria-pressed="${f === filter}" class="chat-filter${f === filter ? " is-active" : ""} cursor-pointer">${escapeHtml(t(`chat_filter_${f}`))}${f === "unread" && unread ? ` <span class="chat-filter-count">${unread}</span>` : ""}</button>`)
    .join("")}</div>`;
}

const visibleChats = () => [...memberData.chats.values()].filter((c) => !isHidden(c)).sort((a, b) => lastAtOf(b) - lastAtOf(a));
const currentFilter = () => (CHAT_FILTERS[appState.chatFilter] ? appState.chatFilter : "inbox");

// Search: the other member's name, the book's title or any message I can see.
function matchesSearch(c, q) {
  if (!q) return true;
  const book = bookById(c.bookId);
  const text = [otherName(c, book), book?.title || c.bookTitle || "", ...visibleMessages(c).map((m) => m.text)].join(" ").toLowerCase();
  return text.includes(q);
}

function chatListHtml() {
  const chats = visibleChats();
  if (!chats.length) return `<div class="my-empty"><p>${escapeHtml(t("chat_empty"))}</p></div>`;
  const filter = currentFilter();
  const q = (appState.chatSearch || "").trim().toLowerCase();
  const shown = chats.filter(CHAT_FILTERS[filter]).filter((c) => matchesSearch(c, q));
  const emptyKey = q ? "chat_search_none" : filter === "inbox" ? "chat_all_archived" : `chat_empty_${filter}`;
  return shown.length
    ? `<ul class="chat-list" data-chat-list="${filter}">${shown.map(chatRowHtml).join("")}</ul>`
    : `<div class="chat-list-empty"><p>${escapeHtml(t(emptyKey))}</p></div>`;
}

// Where this request stands, at the top of the conversation: the same steps
// as its card in My request (listed, requested, handed over, returned /
// passed along). Not for a waitlist, which has no round yet.
function chatProgressHtml(chat) {
  const { book, request, at } = chatRound(chat);
  if (!book || !at || request?.type === "Waitlist") return "";
  return `<div class="chat-progress">${myRoundProgress(book, at).html}</div>`;
}

// "I've returned it": what became of it. Marked as returned (by the owner),
// or still waiting for that, with the owner's button right here.
function returnedNoteHtml(m, role, round) {
  const { book, at } = round;
  if (!book || !at) return "";
  const s = roundSteps(book, at);
  if (s.finishedAt) {
    return `<span class="chat-msg-note is-done">${escapeHtml(fillTemplate(t("chat_returned_done"), { when: timeAgo(s.finishedAt) }))}</span>`;
  }
  // Still out with this member (handed over on this request, not back yet).
  if (!s.handedAt || book.status !== "Borrowed" || book.tier === "pass-along") return "";
  if (role === "owner") {
    return `<button type="button" data-my-action="returned" data-book-id="${escapeHtml(String(book.id))}" class="book-btn-primary chat-msg-action cursor-pointer">${escapeHtml(t("my_btn_returned"))}</button>`;
  }
  return `<span class="chat-msg-note">${escapeHtml(fillTemplate(t("chat_returned_waiting"), { name: book.owner || t("member_fallback") }))}</span>`;
}

// Links in a message open in a new tab (a map pin for the meeting spot).
// The text is escaped first; only http(s) addresses become links.
const URL_RE = /\bhttps?:\/\/[^\s<>"']+/g;
export function linkify(text) {
  return escapeHtml(text).replace(URL_RE, (url) => {
    const trail = url.match(/[.,;:!?)\]]+$/)?.[0] || "";
    const href = trail ? url.slice(0, -trail.length) : url;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="chat-link">${href}</a>${trail}`;
  });
}

const dayKey = (ms) => new Date(ms).toDateString();
const clockTime = (ms) => new Date(ms).toLocaleTimeString(currentLang === "ja" ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" });
// "Today", "Yesterday", or the date ("10 Dec", with the year if not this year).
function dayLabel(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (dayKey(ms) === now.toDateString()) return t("chat_today");
  if (dayKey(ms) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return t("chat_yesterday");
  return d.toLocaleDateString(currentLang === "ja" ? "ja-JP" : "en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

// One message: mine on the right, theirs on the left. The writer's name goes
// above the first of their messages in a row; the time is inside. The logo's
// two colours tell who wrote it: saffron for the requester, indigo for the owner.
function bubbleHtml(m, role, round, name, showName, seen) {
  const mine = m.from === role;
  const tag = m.kind === "status" ? t("chat_tag_status") : m.kind === "returned" ? t("chat_tag_returned") : "";
  return `<div class="chat-msg-row ${mine ? "is-mine" : "is-theirs"}${showName ? "" : " is-cont"}">
    ${showName ? `<span class="chat-msg-who">${escapeHtml(name)}</span>` : ""}
    <div class="chat-msg ${mine ? "is-mine" : "is-theirs"} ${m.from === "owner" ? "is-owner" : "is-requester"}">
      ${tag ? `<span class="chat-tag">${escapeHtml(tag)}</span>` : ""}
      <p class="chat-text">${linkify(m.text)}</p>
      ${m.kind === "returned" ? returnedNoteHtml(m, role, round) : ""}
      <span class="chat-time" title="${escapeHtml(exactTime(m.at))}">${escapeHtml(clockTime(m.at))}</span>
    </div>
    ${seen ? `<span class="chat-seen">${escapeHtml(t("chat_seen"))}</span>` : ""}
  </div>`;
}

function starChatHtml(id, starred) {
  const label = t(starred ? "chat_unstar" : "chat_star");
  return `<button type="button" data-chat-star="${escapeHtml(id)}" data-starred="${starred ? "1" : ""}" class="chat-action chat-star${starred ? " is-on" : ""} cursor-pointer" aria-label="${escapeHtml(label)}" aria-pressed="${starred}" title="${escapeHtml(label)}">
      <svg viewBox="0 0 24 24" fill="${starred ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>
    </button>`;
}

/** Star a chat (or remove the star): my own mark, the other member doesn't see it. */
async function starChat(id, star, rerender) {
  const chat = memberData.chats.get(String(id));
  if (!chat) return;
  starredHere.set(starHereKey(chat), star);
  rerender();
  try {
    await withTimeout(updateDoc(chatRef(id), { [starKey(chat)]: star ? serverTimestamp() : deleteField() }));
  } catch (err) {
    console.error("Chat star error:", err?.code, err?.message, err);
    starredHere.set(starHereKey(chat), !star);
    rerender();
    showToast(t("chat_title"), saveErrorText(err));
  }
}

function archiveChatHtml(id, archived) {
  const label = t(archived ? "chat_unarchive" : "chat_archive");
  const icon = archived
    ? '<path d="M3 7h18"/><path d="M5 7v12h14V7"/><path d="M12 17v-6"/><path d="M9 14l3-3 3 3"/>'
    : '<path d="M3 7h18"/><path d="M5 7v12h14V7"/><path d="M10 11h4"/>';
  return `<button type="button" data-chat-archive="${escapeHtml(id)}" data-archived="${archived ? "1" : ""}" class="chat-action chat-archive cursor-pointer" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>
    </button>`;
}

/** Archive a chat (or move it back). Its messages stay as they are. */
async function archiveChat(id, archive, rerender) {
  const chat = memberData.chats.get(String(id));
  if (!chat) return;
  try {
    await withTimeout(updateDoc(chatRef(id), { [archiveKey(chat)]: archive ? serverTimestamp() : deleteField() }));
    archivedHere.set(String(id), archive ? Math.max(Date.now(), lastAtOf(chat)) : 0);
    rerender();
    showToast(t("chat_title"), t(archive ? "chat_archived_done" : "chat_unarchived_done"));
  } catch (err) {
    console.error("Chat archive error:", err?.code, err?.message, err);
    showToast(t("chat_title"), saveErrorText(err));
  }
}

// Delete, beside each chat in the list, asks once more in place before hiding it.
let confirmingDelete = "";
function deleteChatHtml(id) {
  return `<button type="button" data-chat-delete="${escapeHtml(id)}" class="chat-action chat-delete cursor-pointer" aria-label="${escapeHtml(t("chat_delete"))}" title="${escapeHtml(t("chat_delete"))}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
    </button>`;
}
function deleteConfirmHtml(id) {
  return `<div class="chat-delete-confirm">
      <p>${escapeHtml(t("chat_delete_ask"))}</p>
      <div class="flex gap-2 mt-2">
        <button type="button" data-chat-delete-yes="${escapeHtml(id)}" class="book-btn-primary cursor-pointer">${escapeHtml(t("chat_delete_yes"))}</button>
        <button type="button" data-chat-delete-no class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_delete_cancel"))}</button>
      </div>
    </div>`;
}

/** Hide this chat from my list (it stays saved; the other member keeps it). */
async function deleteChat(id, rerender) {
  const chat = memberData.chats.get(String(id));
  if (!chat) return;
  const key = chatRole(chat) === "member" ? "memberHiddenAt" : "ownerHiddenAt";
  try {
    await withTimeout(updateDoc(chatRef(id), { [key]: serverTimestamp() }));
    hiddenHere.set(String(id), Math.max(Date.now(), lastAtOf(chat)));
    confirmingDelete = "";
    appState.openChatId = "";
    renderMemberNav();
    rerender();
    showToast(t("chat_title"), t("chat_deleted"));
  } catch (err) {
    console.error("Chat delete error:", err?.code, err?.message, err);
    showToast(t("chat_title"), saveErrorText(err));
  }
}

// The round is over: returned, passed on, ended without a handover, or the
// member left the waitlist. The chat stays readable but takes no new messages.
function chatClosed(chat) {
  const { book, request, at } = chatRound(chat);
  if (request?.type === "Waitlist") return Boolean(toMillisOrNull(request.cancelledAt));
  if (!book || !at) return false;
  const s = roundSteps(book, at);
  return Boolean(s.finishedAt || s.endedAt);
}

function threadHtml(id) {
  const { chat, role, bookId, memberName } = chatContext(id);
  const book = bookById(bookId);
  const who = role === "member" ? myRequest(id)?.owner || book?.owner || t("member_fallback") : memberName || t("member_fallback");
  const messages = visibleMessages(chat);
  const request = chatContext(id).request;
  const handover = request && request.type !== "Waitlist" ? [handoffLabel(request.handoff), request.station].filter(Boolean).join(" · ") : "";
  const closed = chatClosed(chat || { id, bookId, memberName });
  const draft = drafts.get(id) || "";
  return `<div class="chat-view">
    <button type="button" data-chat-back class="chat-back cursor-pointer">← ${escapeHtml(t("chat_all"))}</button>
    <div class="chat-thread" data-chat-id="${escapeHtml(id)}">
      <div class="chat-head">
        <span class="chat-avatar chat-avatar-lg" aria-hidden="true">${initialOf(who)}</span>
        <div class="chat-head-body">
        <h4 class="chat-head-name">${escapeHtml(who)}</h4>
        <p class="chat-head-book"><span class="chat-head-title">${escapeHtml(book?.title || chat?.bookTitle || "")}</span></p>
        ${handover ? `<p class="chat-handover">${escapeHtml(fillTemplate(t("chat_handover"), { details: handover }))}</p>` : ""}
        </div>
        <button type="button" data-my-action="my-req" data-request-id="${escapeHtml(id)}" data-book-id="${escapeHtml(bookId)}" class="chat-open-req cursor-pointer">${escapeHtml(t("chat_open_request"))} →</button>
      </div>
      ${chatProgressHtml(chat || { id, bookId, memberName })}
      <div class="chat-messages" id="chat-messages">
        ${timelineHtml(chat || { id, bookId, memberName }, messages, role, who, closed)}
      </div>
      ${closed
        ? `<p class="chat-closed">${escapeHtml(t("chat_closed"))}</p>`
        : `<form class="chat-compose" data-chat-form="${escapeHtml(id)}">
        <div class="chat-compose-row">
          <textarea id="chat-text" rows="1" maxlength="${CHAT_MAX}" required class="chat-input" placeholder="${escapeHtml(t("chat_placeholder"))}">${escapeHtml(draft)}</textarea>
          <button type="submit" class="chat-send cursor-pointer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg><span>${escapeHtml(t("chat_send"))}</span></button>
        </div>
        <span class="chat-count${draft.length >= COUNT_FROM ? "" : " hidden"}" id="chat-count">${draft.length} / ${CHAT_MAX}</span>
      </form>`}
    </div>
  </div>`;
}

// Messages and what happened with the book, in time order.
const SKEW_MS = 10 * 60 * 1000;
function timelineHtml(chat, messages, role, who, closed = false) {
  const events = chatEvents(chat);
  const hintKey = role === "member" ? "chat_start_hint" : "chat_start_hint_owner";
  // No "say hello" once the chat is closed.
  const hintHtml = closed ? "" : `<p class="text-xs text-sepia">${escapeHtml(t(hintKey))}</p>`;
  if (!messages.length && !events.length) return hintHtml;
  const round = chatRound(chat);
  // Messages carry the sender's device time, the steps the server's: a few
  // seconds apart can put "returned the book" above the "I've returned it"
  // that asked for it. A step never goes above the message that led to it.
  const returnMsgs = messages.filter((m) => m.kind === "returned").map((m) => m.at);
  const sortAt = (e) => {
    if (e.key !== "returned") return e.at;
    const before = returnMsgs.filter((at) => at > e.at && at - e.at < SKEW_MS);
    return before.length ? Math.max(...before) + 1 : e.at;
  };
  // "Seen" under my latest message, once the other member opened the chat after it.
  const theirSeen = toMillisOrNull(role === "member" ? chat.ownerSeenAt : chat.memberSeenAt) ?? 0;
  const myLast = [...messages].reverse().find((m) => m.from === role);
  const seenMsg = myLast && theirSeen >= myLast.at ? myLast : null;
  const me = currentMember?.name || t("member_fallback");
  const items = [
    ...messages.map((m) => ({ at: m.at, msg: m })),
    ...events.map((e) => ({ at: sortAt(e), html: `<p class="chat-event chat-event-${e.key}"><span>${escapeHtml(e.text)}</span> · <span title="${escapeHtml(exactTime(e.at))}">${escapeHtml(clockTime(e.at))}</span></p>` }))
  ].sort((a, b) => a.at - b.at);
  // A line for each new day; the name only on the first message of a run.
  let day = "";
  let prev = null;
  const out = items.map((x) => {
    let html = "";
    if (dayKey(x.at) !== day) {
      day = dayKey(x.at);
      prev = null;
      html += `<p class="chat-day"><span>${escapeHtml(dayLabel(x.at))}</span></p>`;
    }
    if (x.msg) {
      const m = x.msg;
      html += bubbleHtml(m, role, round, m.from === role ? me : who, prev?.from !== m.from, m === seenMsg);
      prev = m;
    } else {
      html += x.html;
      prev = null;
    }
    return html;
  });
  return out.join("") + (!messages.length ? hintHtml : "");
}

export function renderMessagesPanel() {
  // The books' histories give the steps shown in the chats.
  ensureEvents([...memberData.chats.values()].map((c) => bookById(c.bookId)).filter(Boolean), renderMyPage);
  const id = appState.openChatId;
  const chats = visibleChats();
  if (!id && !chats.length) return chatListHtml();
  // Like a messaging site: one bar across the top (search, then filters), then two
  // panes, the list on the left and the open conversation on the right. On
  // phones only one pane shows at a time (CSS): the list, or the open
  // conversation with its back button.
  return `<div class="chat-layout${id ? " has-open" : ""}">
    <div class="chat-toolbar">
      <label class="chat-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="chat-search" type="search" autocomplete="off" value="${escapeHtml(appState.chatSearch || "")}" placeholder="${escapeHtml(t("chat_search"))}" aria-label="${escapeHtml(t("chat_search"))}" />
      </label>
      ${chatFiltersHtml(chats, currentFilter())}
    </div>
    <div class="chat-pane-list">
      ${chatListHtml()}
    </div>
    <div class="chat-pane-thread">
      ${id ? threadHtml(id) : `<div class="chat-pick"><p>${escapeHtml(t("chat_pick"))}</p></div>`}
    </div>
  </div>`;
}

// The reply box grows with what is typed (up to a limit), and shows how many
// characters are left near the end.
function fitInput(ta) {
  if (!ta) return;
  // Empty, it stays one line high; it grows as you type.
  ta.style.height = "auto";
  if (ta.value) ta.style.height = `${Math.min(ta.scrollHeight + 2, INPUT_MAX_PX)}px`;
  const count = document.getElementById("chat-count");
  if (count) {
    count.textContent = `${ta.value.length} / ${CHAT_MAX}`;
    count.classList.toggle("hidden", ta.value.length < COUNT_FROM);
  }
}

/** After the panel is drawn: scroll the thread to its end, mark it read, keep typing focus. */
export function afterMessagesRender(hadFocus) {
  const id = appState.openChatId;
  if (!id) return;
  fitInput(document.getElementById("chat-text"));
  const box = document.getElementById("chat-messages");
  if (box) box.scrollTop = box.scrollHeight;
  markSeen(memberData.chats.get(id));
  if (hadFocus) {
    const ta = document.getElementById("chat-text");
    ta?.focus();
    ta?.setSelectionRange?.(ta.value.length, ta.value.length);
  }
}

/** Clicks and typing inside My page → Messages (wired once). */
export function initChat(rerender) {
  const modal = document.getElementById("my-page");
  if (!modal) return;
  modal.addEventListener("click", (e) => {
    const open = e.target.closest("[data-chat-open]");
    if (open) {
      openConversation(open.dataset.chatOpen);
      return;
    }
    if (e.target.closest("[data-chat-back]")) {
      appState.openChatId = "";
      confirmingDelete = "";
      rerender();
      return;
    }
    const arch = e.target.closest("[data-chat-archive]");
    if (arch) {
      arch.disabled = true;
      archiveChat(arch.dataset.chatArchive, !arch.dataset.archived, rerender);
      return;
    }
    const filter = e.target.closest("[data-chat-filter]");
    if (filter) {
      appState.chatFilter = filter.dataset.chatFilter;
      confirmingDelete = "";
      rerender();
      return;
    }
    const star = e.target.closest("[data-chat-star]");
    if (star) {
      starChat(star.dataset.chatStar, !star.dataset.starred, rerender);
      return;
    }
    const del = e.target.closest("[data-chat-delete]");
    if (del) {
      confirmingDelete = del.dataset.chatDelete;
      rerender();
      return;
    }
    if (e.target.closest("[data-chat-delete-no]")) {
      confirmingDelete = "";
      rerender();
      return;
    }
    const yes = e.target.closest("[data-chat-delete-yes]");
    if (yes) {
      yes.disabled = true;
      deleteChat(yes.dataset.chatDeleteYes, rerender);
      return;
    }
  });
  // Enter sends, Shift+Enter starts a new line. Not while a Japanese (IME)
  // word is still being chosen, and not on phones, where Enter adds a line.
  modal.addEventListener("keydown", (e) => {
    if (e.target.id !== "chat-text" || e.key !== "Enter" || e.shiftKey) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    e.preventDefault();
    e.target.closest("[data-chat-form]")?.requestSubmit();
  });
  modal.addEventListener("input", (e) => {
    if (e.target.id === "chat-search") {
      // Redraw the list as I type, keeping the cursor in the search box.
      appState.chatSearch = e.target.value;
      const pos = e.target.selectionStart;
      rerender();
      const box = document.getElementById("chat-search");
      box?.focus();
      box?.setSelectionRange?.(pos, pos);
      return;
    }
    if (e.target.id !== "chat-text") return;
    const form = e.target.closest("[data-chat-form]");
    if (form) drafts.set(form.dataset.chatForm, e.target.value);
    if (!e.target.value) delete e.target.dataset.kind;
    fitInput(e.target);
  });
  modal.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-chat-form]");
    if (!form) return;
    e.preventDefault();
    const ta = form.querySelector("#chat-text");
    const btn = form.querySelector("button[type='submit']");
    if (btn) btn.disabled = true;
    const ok = await sendChatMessage(form.dataset.chatForm, ta?.value || "", ta?.dataset.kind || "");
    if (btn) btn.disabled = false;
    if (ok) {
      drafts.delete(form.dataset.chatForm);
      if (ta) {
        ta.value = "";
        delete ta.dataset.kind;
      }
      rerender();
    }
  });
}
