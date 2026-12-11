// @ts-nocheck  -- same style as the other My page modules
// Conversations (My page), like a marketplace inbox: one chat per request,
// between the member who asked for a book (or joined its waitlist) and the
// book's owner. Either of them may write first. chats/{requestId}; it holds
// the requester's name but never their Member ID (the owner can read the
// chat). Only those two can read it, not the organizer. "The status looks
// wrong" and "I've returned it" are messages here too. No emails.

import { arrayUnion, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { emailKey } from "./emailKey";
import { db } from "./firebase";
import { t } from "./i18n";
import { requireLogin, renderMemberNav } from "./login";
import { contactedAtFor, latestRequestFor, myBorrowing, renderMyPage, statusLabel } from "./mypage";
import { currentMember, memberData } from "./member";
import { myRequestOn } from "./myrequests";
import { bookById, isMyBook } from "./shelf";
import { addBookEvent, cachedEvents, ensureEvents, eventCache, myRoundProgress, roundSteps } from "./history";
import { appState } from "./state";
import { MY_PAGE_PATH } from "./siteRoutes";
import { showToast } from "./ui";
import { escapeHtml, exactTime, fillTemplate, isOffline, saveErrorText, timeAgo, toMillis, toMillisOrNull, withTimeout } from "./util";

export const CHAT_MAX = 1000; // characters per message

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

/** New messages from the other member that I haven't opened yet. */
export function isUnread(chat) {
  const role = chatRole(chat);
  if (!chat?.lastFrom || chat.lastFrom === role) return false;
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

/** I may message this book's owner: I requested it or I'm on its waitlist. */
export function canMessageOwner(book) {
  if (!book || !currentMember || isMyBook(book)) return false;
  if (myChatFor(book.id)) return true;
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

export function conversationButtonHtml(source, id, chat, requestId = "") {
  const unread = isUnread(chat);
  const label = t("chat_start");
  const action = {
    shelf: 'data-book-action="chat"',
    request: 'data-my-action="chat"',
    owner: 'data-my-action="owner-chat"'
  }[source];
  return `<button type="button" ${action} data-book-id="${escapeHtml(String(id))}"${requestId ? ` data-request-id="${escapeHtml(requestId)}"` : ""} class="book-btn-secondary conversation-btn cursor-pointer">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
    <span>${escapeHtml(label)}</span>${unread ? `<span class="chat-dot" aria-label="${escapeHtml(t("chat_new"))}"></span>` : ""}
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

function chatListHtml() {
  const chats = [...memberData.chats.values()].sort((a, b) => lastAtOf(b) - lastAtOf(a));
  if (!chats.length) return `<div class="my-empty"><p>${escapeHtml(t("chat_empty"))}</p></div>`;
  return `<ul class="chat-list">${chats
    .map((c) => {
      const book = bookById(c.bookId);
      const last = c.messages?.[c.messages.length - 1];
      const unread = isUnread(c);
      const mine = last && last.from === chatRole(c);
      return `<li><button type="button" data-chat-open="${escapeHtml(c.id)}" class="chat-row${unread ? " is-unread" : ""} cursor-pointer">
          <span class="chat-row-title">${escapeHtml(book?.title || c.bookTitle || "")}</span>
          <span class="chat-row-who">${escapeHtml(fillTemplate(t(chatRole(c) === "member" ? "chat_with_owner" : "chat_with_member"), { name: otherName(c, book) }))} ${chatStateChip(c)}</span>
          <span class="chat-row-last">${mine ? `${escapeHtml(t("chat_you"))}: ` : ""}${escapeHtml(last?.text || "")}</span>
          <span class="chat-row-time">${escapeHtml(timeAgo(lastAtOf(c)))}${unread ? ` <span class="chat-dot" aria-label="${escapeHtml(t("chat_new"))}"></span>` : ""}</span>
        </button></li>`;
    })
    .join("")}</ul>`;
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

function bubbleHtml(m, role, round) {
  const mine = m.from === role;
  const tag = m.kind === "status" ? t("chat_tag_status") : m.kind === "returned" ? t("chat_tag_returned") : "";
  return `<div class="chat-msg ${mine ? "is-mine" : "is-theirs"}">
      ${tag ? `<span class="chat-tag">${escapeHtml(tag)}</span>` : ""}
      <p class="chat-text">${escapeHtml(m.text)}</p>
      <span class="chat-time" title="${escapeHtml(exactTime(m.at))}">${escapeHtml(timeAgo(m.at))}</span>
      ${m.kind === "returned" ? returnedNoteHtml(m, role, round) : ""}
    </div>`;
}

function threadHtml(id) {
  const { chat, role, bookId, memberName } = chatContext(id);
  const book = bookById(bookId);
  const who = role === "member" ? myRequest(id)?.owner || book?.owner || t("member_fallback") : memberName || t("member_fallback");
  const messages = chat?.messages || [];
  return `<div class="chat-view">
    <button type="button" data-chat-back class="chat-back cursor-pointer">← ${escapeHtml(t("chat_all"))}</button>
    <div class="chat-thread" data-chat-id="${escapeHtml(id)}">
      <div class="chat-head">
        <h4 class="book-title">${escapeHtml(book?.title || chat?.bookTitle || "")}</h4>
        <p class="text-xs text-sepia mt-0.5">${escapeHtml(fillTemplate(t(role === "member" ? "chat_with_owner" : "chat_with_member"), { name: who }))} · <button type="button" data-my-action="my-req" data-request-id="${escapeHtml(id)}" data-book-id="${escapeHtml(bookId)}" class="book-btn-link cursor-pointer">${escapeHtml(t("chat_open_request"))} →</button></p>
      </div>
      ${chatProgressHtml(chat || { id, bookId, memberName })}
      <div class="chat-messages" id="chat-messages">
        ${timelineHtml(chat || { id, bookId, memberName }, messages, role)}
      </div>
      <form class="chat-compose" data-chat-form="${escapeHtml(id)}">
        ${role === "member" && book ? `<button type="button" data-chat-status="${escapeHtml(id)}" class="chat-chip cursor-pointer">${escapeHtml(t("chat_status_chip"))}</button>` : ""}
        <textarea id="chat-text" rows="2" maxlength="${CHAT_MAX}" required class="w-full px-3 py-2 rounded-sm border border-hairline bg-white text-sm text-ink focus:outline-none focus:border-ink" placeholder="${escapeHtml(t("chat_placeholder"))}">${escapeHtml(drafts.get(id) || "")}</textarea>
        <div class="flex justify-end mt-2"><button type="submit" class="book-btn-primary cursor-pointer">${escapeHtml(t("chat_send"))}</button></div>
      </form>
    </div>
  </div>`;
}

// Messages and what happened with the book, in time order.
const SKEW_MS = 10 * 60 * 1000;
function timelineHtml(chat, messages, role) {
  const events = chatEvents(chat);
  const hintKey = role === "member" ? "chat_start_hint" : "chat_start_hint_owner";
  if (!messages.length && !events.length) return `<p class="text-xs text-sepia">${escapeHtml(t(hintKey))}</p>`;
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
  const items = [
    ...messages.map((m) => ({ at: m.at, html: bubbleHtml(m, role, round) })),
    ...events.map((e) => ({ at: sortAt(e), html: `<p class="chat-event chat-event-${e.key}"><span>${escapeHtml(e.text)}</span> · <span title="${escapeHtml(exactTime(e.at))}">${escapeHtml(timeAgo(e.at))}</span></p>` }))
  ].sort((a, b) => a.at - b.at);
  const hint = !messages.length ? `<p class="text-xs text-sepia">${escapeHtml(t(hintKey))}</p>` : "";
  return items.map((x) => x.html).join("") + hint;
}

export function renderMessagesPanel() {
  // The books' histories give the steps shown in the chats.
  ensureEvents([...memberData.chats.values()].map((c) => bookById(c.bookId)).filter(Boolean), renderMyPage);
  const id = appState.openChatId;
  if (!id) return chatListHtml();
  return threadHtml(id);
}

/** After the panel is drawn: scroll the thread to its end, mark it read, keep typing focus. */
export function afterMessagesRender(hadFocus) {
  const id = appState.openChatId;
  if (!id) return;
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
      rerender();
      return;
    }
    const status = e.target.closest("[data-chat-status]");
    if (status) {
      const book = bookById(chatContext(status.dataset.chatStatus).bookId);
      const ta = document.getElementById("chat-text");
      if (ta && book) {
        ta.value = fillTemplate(t("chat_status_prefill"), { status: statusLabel(book.status) });
        ta.dataset.kind = "status";
        drafts.set(status.dataset.chatStatus, ta.value);
        ta.focus();
      }
    }
  });
  modal.addEventListener("input", (e) => {
    if (e.target.id !== "chat-text") return;
    const form = e.target.closest("[data-chat-form]");
    if (form) drafts.set(form.dataset.chatForm, e.target.value);
    if (!e.target.value) delete e.target.dataset.kind;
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
