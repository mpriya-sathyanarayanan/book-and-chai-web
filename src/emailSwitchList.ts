// Every email the site sends (EmailJS from the browser, or the circle's mail
// helper) has a switch here. The admin page (Email switches panel) turns each one on or off,
// separately for production and the test site. The switches are stored in
// each project's own database (meta/email_switches), so the test site's
// switches never affect production and the other way round.
//
// Adding a new email? Add a switch here (and its key to the email_switches
// rule in firestore.rules) and check it with
// emailOn("<key>") (src/emailSwitches.ts) right before sending.

export type EmailSwitch = {
  key: string;
  label: string;
  service: "EmailJS" | "Mail helper";
  /** Not usable on the test site (no switch shown there). None today: since
   *  Dec 2026 the mail helper serves the test project too. */
  productionOnly?: boolean;
};

export const EMAIL_SWITCHES: EmailSwitch[] = [
  { key: "join_welcome", label: "Join the Circle: welcome email to the new member", service: "EmailJS" },
  { key: "request_copy", label: "Request / Waitlist: copy to the member who asked", service: "EmailJS" },
  { key: "helper_request", label: "Request / Waitlist: alert to the book's owner", service: "Mail helper" },
  { key: "helper_available", label: "Book available again: email the waitlist", service: "Mail helper" },
  { key: "helper_cancelled", label: "Request cancelled: email the owner and waitlist", service: "Mail helper" },
  { key: "contact", label: "Contact form: message to the circle inbox", service: "EmailJS" },
  { key: "addbook_copy", label: "Add Book: note to the circle inbox", service: "EmailJS" },
  { key: "status_copy", label: "Status report / change: note to the circle inbox", service: "EmailJS" }
];

// Used until a switch has been saved from the admin page (or when it can't be
// read): production sends everything, the test site sends nothing.
export function defaultSwitch(_key: string, env: "production" | "test"): boolean {
  return env !== "test";
}

export const EMAIL_SWITCHES_DOC = ["meta", "email_switches"];

// Stored on a member / request record when its email was skipped by a switch,
// so the admin page shows "Email off" rather than "Failed".
export const EMAIL_OFF_NOTE = "Turned off in admin (Email switches)";
