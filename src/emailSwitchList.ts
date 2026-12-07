// Every email the site sends, and every form copy it sends to Formspree, has a
// switch here. The admin page (Email switches panel) turns each one on or off,
// separately for production and the test site. The switches are stored in
// each project's own database (meta/email_switches), so the test site's
// switches never affect production and the other way round.
//
// Adding a new email or Formspree call? Add a switch here and check it with
// emailOn("<key>") (src/emailSwitches.ts) right before sending.

export type EmailSwitch = {
  key: string;
  label: string;
  service: "EmailJS" | "Mail helper" | "Formspree";
  /** The mail helper only works for production (it rejects test-site logins). */
  productionOnly?: boolean;
};

export const EMAIL_SWITCHES: EmailSwitch[] = [
  { key: "join_welcome", label: "Join the Circle: welcome email to the new member", service: "EmailJS" },
  { key: "request_copy", label: "Request / Waitlist: copy to the member who asked", service: "EmailJS" },
  { key: "helper_request", label: "Request / Waitlist: alert to the book's owner", service: "Mail helper", productionOnly: true },
  { key: "helper_available", label: "Book available again: email the waitlist", service: "Mail helper", productionOnly: true },
  { key: "helper_cancelled", label: "Request cancelled: email the owner and waitlist", service: "Mail helper", productionOnly: true },
  { key: "fs_contact", label: "Contact form", service: "Formspree" },
  { key: "fs_join", label: "Join the Circle: copy to the circle inbox", service: "Formspree" },
  { key: "fs_addbook", label: "Add Book: copy to the circle inbox", service: "Formspree" },
  { key: "fs_request", label: "Request / Waitlist: copy to the circle inbox", service: "Formspree" },
  { key: "fs_status", label: "Report status: copy to the circle inbox", service: "Formspree" }
];

// Used until a switch has been saved from the admin page (or when it can't be
// read): production keeps sending as before, the test site sends nothing.
const FORMSPREE_COPIES = import.meta.env.VITE_ENABLE_FORMSPREE_OTHER_FORMS === "true";
export function defaultSwitch(key: string, env: "production" | "test"): boolean {
  if (env === "test") return false;
  if (["fs_join", "fs_addbook", "fs_request", "fs_status"].includes(key)) return FORMSPREE_COPIES;
  return true;
}

export const EMAIL_SWITCHES_DOC = ["meta", "email_switches"];

// Stored on a member / request record when its email was skipped by a switch,
// so the admin page shows "Email off" rather than "Failed".
export const EMAIL_OFF_NOTE = "Turned off in admin (Email switches)";
