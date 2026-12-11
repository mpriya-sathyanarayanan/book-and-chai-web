// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Every email goes through the circle's mail helper (mail-helper/), which
// sends from the circle Gmail.

import { MAIL_HELPER_URL } from "./config";
import { auth } from "./firebase";
import { withTimeout } from "./util";
import { emailOn } from "./emailSwitches";

// Ask the circle's mail helper to send an email. It checks the caller's
// sign-in (and member login, where one is needed) and the database itself, so
// it only sends what the database shows really happened. Best effort: returns the
// helper's answer ({ ok, sent }) or null.
// "cancelled": a requester put the book back; its waitlist hears "available again".
// "welcome" (joining) and "contact" (Contact form) work without a member login.
const HELPER_SWITCH = {
  request: "helper_request",
  available: "helper_available",
  cancelled: "helper_available",
  welcome: "join_welcome",
  contact: "contact"
};
export async function callMailHelper(action, data) {
  if (!MAIL_HELPER_URL || !auth?.currentUser?.getIdToken) return null;
  // Each kind of helper email has a switch on the admin page (Email switches).
  if (!(await emailOn(HELPER_SWITCH[action] || action))) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        // text/plain keeps it a "simple" request, which Apps Script accepts.
        const res = await withTimeout(
          fetch(MAIL_HELPER_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action, idToken, ...data }),
            // Keep sending even when the member closes the tab after saving.
            keepalive: true
          }),
          30000
        );
        const result = await res.json();
        if (result?.error !== "server" || attempt === 1) return result;
      } catch (err) {
        if (attempt === 1) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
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
function siteUrl() {
  return `${location.origin}${location.pathname}`.replace(/index\.html$/, "");
}
