// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Settings read from the environment (.env / GitHub secrets), and EmailJS setup.

import emailjs from "@emailjs/browser";

export const FORMSPREE_ENDPOINT = import.meta.env.VITE_FORMSPREE_ENDPOINT || "";
// Trigger to turn Formspree ON/OFF for non-contact forms (Join Circle, Add Book, Request Book, Confirm Status).
// Contact modal always uses Formspree when FORMSPREE_ENDPOINT is set.
export const ENABLE_FORMSPREE_OTHER_FORMS = import.meta.env.VITE_ENABLE_FORMSPREE_OTHER_FORMS === "true";

export const CIRCLE_EMAIL = import.meta.env.VITE_CIRCLE_EMAIL;
// The circle's mail helper (a Google Apps Script web app run from the circle
// Gmail, see mail-helper/). It looks up member addresses privately and sends
// the emails that need someone else's address: request and waitlist alerts
// to the owner, and "available again" to the waitlist. Browsers never get
// those addresses. Empty = those emails aren't sent (My page still shows them).
export const MAIL_HELPER_URL = import.meta.env.VITE_MAIL_HELPER_URL || "";
export const STORAGE_LANG_KEY = "book_and_chai_lang_v1";
export const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY;
export const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID;
export const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID;
export const EMAILJS_REQUEST_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_REQUEST_TEMPLATE_ID;

export const MANUAL_FIREBASE_CONFIG = {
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

export const appId = typeof __app_id !== "undefined" ? __app_id : (import.meta.env.VITE_APP_ID || "book-and-chai-japan");
export const hasEnvConfig = typeof __firebase_config !== "undefined" && __firebase_config;
export const hasManualConfig = Boolean(MANUAL_FIREBASE_CONFIG.apiKey && MANUAL_FIREBASE_CONFIG.projectId);
