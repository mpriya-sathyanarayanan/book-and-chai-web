// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Emails that need another member's address go through the circle's mail
// helper (mail-helper/); emails to the circle inbox and the shared EmailJS
// template values are here too.

import emailjs from "@emailjs/browser";
import {
  CIRCLE_EMAIL,
  EMAILJS_PUBLIC_KEY,
  EMAILJS_REQUEST_TEMPLATE_ID,
  EMAILJS_SERVICE_ID,
  EMAILJS_TEMPLATE_ID,
  MAIL_HELPER_URL
} from "./config";
import { auth } from "./firebase";
import { escapeHtml, withTimeout } from "./util";
import { emailOn } from "./emailSwitches";

// Ask the circle's mail helper to send an email that needs another member's
// address. It checks this member's login and the database itself, so it only
// sends what the database shows really happened. Best effort: returns the
// helper's answer ({ ok, sent }) or null.
const HELPER_SWITCH = { request: "helper_request", available: "helper_available" };
export async function callMailHelper(action, data) {
  if (!MAIL_HELPER_URL || !auth?.currentUser?.getIdToken) return null;
  // Each kind of helper email has a switch on the admin page (Email switches).
  if (!(await emailOn(HELPER_SWITCH[action] || action))) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    // text/plain keeps it a "simple" request, which Apps Script accepts.
    const res = await withTimeout(
      fetch(MAIL_HELPER_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, idToken, ...data }),
        // Forms show "done" before the helper answers; keepalive lets the call
        // finish even if the member closes the tab right away.
        keepalive: true
      }),
      30000
    );
    return await res.json();
  } catch (err) {
    console.error("Mail helper error:", err?.code, err?.message, err);
    return null;
  }
}

// Change a book's status as a verified member (the My page buttons), or
// log a check-in (Report status). Saves the book, its history step and, on a Pass Along
// handover, the new holder's private record in one batch; then logs the
// organizer's status confirmation.
// Returns { ok: true, isCheckInFlag } or { ok: false, error, err }.
// Extra values for the generic EmailJS template (subject, a details box and a
// footer line), so each email can say its own thing. Values are escaped: the
// template shows {{{details_html}}} as HTML.
export function mailExtras({ subject, rows, footer }) {
  const box = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<div><strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v))}</div>`)
    .join("");
  return {
    subject: `Book & Chai: ${subject}`,
    details_html: box
      ? `<div style="background-color:#FFFFFF;border:1px solid #E3DDD2;padding:14px 18px;margin-bottom:16px;font-family:system-ui,sans-serif;font-size:13px;line-height:1.7;">${box}</div>`
      : "",
    footer_note: footer
  };
}

// An email to the circle inbox (Contact form, new book, status update) through
// the generic EmailJS template: To = the circle email, Reply-To = whoever the
// circle should answer. Check the matching email switch before calling.
// Returns true when EmailJS accepted it.
export function sendCircleEmail(message) {
  return sendTemplateEmail({ ...message, toEmail: CIRCLE_EMAIL, toName: "Book & Chai" });
}

export async function sendTemplateEmail({ toEmail, toName, subject, intro, rows, footer = "", replyTo = CIRCLE_EMAIL }) {
  const templateId = EMAILJS_REQUEST_TEMPLATE_ID || EMAILJS_TEMPLATE_ID;
  if (!(emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && templateId && toEmail)) return false;
  try {
    await emailjs.send(
      EMAILJS_SERVICE_ID,
      templateId,
      {
        to_name: toName,
        to_email: toEmail,
        email_intro: intro,
        ...mailExtras({ subject, rows, footer }),
        reply_to: replyTo || CIRCLE_EMAIL
      },
      { publicKey: EMAILJS_PUBLIC_KEY }
    );
    return true;
  } catch (err) {
    console.error("EmailJS send error:", err);
    return false;
  }
}

function siteUrl() {
  return `${location.origin}${location.pathname}`.replace(/index\.html$/, "");
}
