// Member site: is this email / Formspree copy switched on for this site?
// Read fresh before each send (a handful a day), so a change on the admin
// page applies at once. See src/emailSwitchList.ts.

import { doc, getDoc, type DocumentSnapshot } from "firebase/firestore";
import { appId } from "./config";
import { EMAIL_SWITCHES_DOC, defaultSwitch } from "./emailSwitchList";
import { SITE_ENV } from "./environments";
import { db } from "./firebase";

export async function emailOn(key: string): Promise<boolean> {
  try {
    if (!db) return defaultSwitch(key, SITE_ENV);
    const snap = await Promise.race<DocumentSnapshot>([
      getDoc(doc(db, "artifacts", appId, "public", "data", ...EMAIL_SWITCHES_DOC)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000))
    ]);
    const value = snap.exists() ? snap.data()?.[key] : undefined;
    return typeof value === "boolean" ? value : defaultSwitch(key, SITE_ENV);
  } catch (err) {
    console.warn("Email switches unreadable, using the default:", err);
    return defaultSwitch(key, SITE_ENV);
  }
}
