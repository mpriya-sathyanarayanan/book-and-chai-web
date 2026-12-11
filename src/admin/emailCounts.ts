// @ts-nocheck  -- matches the other admin modules
// "Emails sent" panel: how many emails the mail helper sent on a day (Japan
// time), from email_counts/{yyyyMMdd}, which the helper writes on every send.
// For today it also asks the helper how much of Gmail's daily allowance is
// left (shared by both sites).
import { getDoc } from "firebase/firestore";
import { auth, DB_ENV, esc, ref } from "./context";

export const KIND_LABELS = {
  welcome: "Welcome",
  contact: "Contact form",
  contact_copy: "Contact copy to member",
  request: "Request alert",
  waitlist: "Waitlist alert",
  available: "Available again",
  chat_digest: "Daily messages email",
  other: "Other"
};

// Today in Japan as YYYY-MM-DD (the date input's format).
export function todayInJapan(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

let loadId = 0;

async function remainingQuota() {
  const url = import.meta.env.VITE_MAIL_HELPER_URL || "";
  if (!url || !auth.currentUser) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "quota", idToken })
    });
    const out = await res.json();
    return out?.ok && typeof out.remaining === "number" ? out.remaining : null;
  } catch {
    return null;
  }
}

export async function showEmailCounts(day) {
  const id = ++loadId;
  const set = (elId, text) => {
    const el = document.getElementById(elId);
    if (el) el.textContent = text;
  };
  set("emailcount-emails", "…");
  set("emailcount-recipients", "…");
  set("emailcount-quota", "");
  const kinds = document.getElementById("emailcount-kinds");
  if (kinds) kinds.innerHTML = "";
  let data = null;
  let failed = false;
  try {
    const snap = await getDoc(ref("email_counts", day.replace(/-/g, "")));
    data = snap.exists() ? snap.data() : null;
  } catch (err) {
    console.warn("Email counts couldn't be read:", err);
    failed = true;
  }
  if (id !== loadId) return; // a newer date was picked meanwhile
  set("emailcount-emails", failed ? "?" : String(data?.emails || 0));
  set("emailcount-recipients", failed ? "?" : String(data?.recipients || 0));
  if (kinds) {
    const byKind = data?.kinds || {};
    kinds.innerHTML = failed
      ? `<li class="text-[#b4532f]">Couldn't read the counts. Try ↻ Refresh.</li>`
      : Object.keys(KIND_LABELS)
          .filter((k) => byKind[k])
          .map((k) => `<li class="px-2 py-0.5 rounded-full bg-[#eceff6] text-[#1e2a4a]">${esc(KIND_LABELS[k])}: <b>${esc(String(byKind[k]))}</b></li>`)
          .join("") || `<li class="text-[#5f6577]">No emails sent on this day.</li>`;
  }
  if (day === todayInJapan()) {
    const left = await remainingQuota();
    if (id === loadId && left !== null) set("emailcount-quota", `Gmail allowance left today: ${left} (both sites)`);
  }
}

export function setupEmailCounts() {
  const input = document.getElementById("emailcount-date");
  if (!input) return { start() {} };
  const site = document.getElementById("emailcount-site");
  if (site) site.textContent = DB_ENV === "test" ? "Test site" : "Production";
  input.addEventListener("change", () => {
    if (input.value) showEmailCounts(input.value);
  });
  return {
    // After sign-in: today, and the picker can't go past it.
    start() {
      const today = todayInJapan();
      input.max = today;
      if (!input.value) input.value = today;
      showEmailCounts(input.value);
    }
  };
}
