// Member site: is this email / Formspree copy switched on for this site?
// The switches record is watched live from sign-in on (one read per visit,
// then only changes), so emailOn() answers at once and a change on the admin
// page still applies within a second. See src/emailSwitchList.ts.

import { doc, onSnapshot } from "firebase/firestore";
import { appId } from "./config";
import { EMAIL_SWITCHES_DOC, defaultSwitch } from "./emailSwitchList";
import { SITE_ENV } from "./environments";
import { db } from "./firebase";

let current: Record<string, unknown> | null = null;
let ready: Promise<void> | null = null;

/** Start watching the switches (called after sign-in; safe to call again). */
export function watchEmailSwitches(): Promise<void> | null {
  if (ready || !db) return ready;
  ready = new Promise<void>((resolve) => {
    onSnapshot(
      doc(db, "artifacts", appId, "public", "data", ...EMAIL_SWITCHES_DOC),
      (snap) => {
        current = snap.exists() ? snap.data() : {};
        resolve();
      },
      (err) => {
        // The listener has stopped: use the defaults, and try again next time.
        console.warn("Email switches unreadable, using the defaults:", err);
        current = null;
        ready = null;
        resolve();
      }
    );
  });
  return ready;
}

export async function emailOn(key: string): Promise<boolean> {
  try {
    if (!current && db) {
      let timer;
      await Promise.race([
        watchEmailSwitches(),
        new Promise<void>((resolve) => (timer = setTimeout(resolve, 5000)))
      ]);
      clearTimeout(timer);
    }
    const value = current?.[key];
    return typeof value === "boolean" ? value : defaultSwitch(key, SITE_ENV);
  } catch (err) {
    console.warn("Email switches unreadable, using the default:", err);
    return defaultSwitch(key, SITE_ENV);
  }
}
