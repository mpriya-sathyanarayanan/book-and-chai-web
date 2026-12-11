// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Settings read from the environment (.env / GitHub secrets).

import { SITE_ENV, firebaseConfigFor } from "./environments";

export const CIRCLE_EMAIL = import.meta.env.VITE_CIRCLE_EMAIL;
// The circle's mail helper (a Google Apps Script web app run from the circle
// Gmail, see mail-helper/). It sends every email: the welcome email, the
// Contact form, request and waitlist alerts to the owner, and "available
// again" to the waitlist. It looks up member addresses privately; browsers
// never get them. Empty = no emails are sent (My page still shows everything).
export const MAIL_HELPER_URL = import.meta.env.VITE_MAIL_HELPER_URL || "";
export const STORAGE_LANG_KEY = "book_and_chai_lang_v1";

// This build's database: production, or the test project for the test site.
export const MANUAL_FIREBASE_CONFIG = firebaseConfigFor(SITE_ENV);

export const appId = typeof __app_id !== "undefined" ? __app_id : (import.meta.env.VITE_APP_ID || "book-and-chai-japan");
export const hasEnvConfig = typeof __firebase_config !== "undefined" && __firebase_config;
export const hasManualConfig = Boolean(MANUAL_FIREBASE_CONFIG.apiKey && MANUAL_FIREBASE_CONFIG.projectId);
