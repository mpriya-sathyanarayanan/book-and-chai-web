// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The Contact us form, and links into it from error messages.

import { CIRCLE_EMAIL, FORMSPREE_ENDPOINT } from "./config";
import { t } from "./i18n";
import { ALL_MODAL_IDS, closeModal, openModal, showToast } from "./ui";
import { emailOn } from "./emailSwitches";

// Open the Contact form from an error message, pre-filled so the organizer
// knows what went wrong and the person doesn't have to retype it.
function openContactForm(prefill = {}) {
  ALL_MODAL_IDS.forEach((id) => closeModal(id));
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val) el.value = val;
  };
  set("contact-name", prefill.name);
  set("contact-email", prefill.email);
  set("contact-message", prefill.message);
  openModal("contact-modal");
}

// Append a "Contact us →" link after a message element's text.
export function appendContactLink(el, prefill) {
  if (!el) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ml-1 font-semibold underline underline-offset-2 text-terracotta hover:text-ink cursor-pointer";
  btn.textContent = t("contact_link");
  btn.addEventListener("click", () => openContactForm(prefill));
  el.append(" ", btn);
}

export async function submitContactForm(event) {
  event.preventDefault();
  const name = document.getElementById("contact-name").value.trim();
  const email = document.getElementById("contact-email").value.trim();
  const topic = document.getElementById("contact-topic").value;
  const message = document.getElementById("contact-message").value.trim();

  // Switched off on the admin page: say so instead of pretending it was sent.
  if (!FORMSPREE_ENDPOINT || !(await emailOn("fs_contact"))) {
    showToast("Not sent", `The contact form is turned off right now. Please email ${CIRCLE_EMAIL || "the circle"} instead.`);
    return;
  }
  {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai Contact] ${topic} — from ${name}`,
          name,
          email,
          topic,
          message
        })
      });
    } catch (err) {
      console.error("Formspree contact error:", err);
    }
  }

  showToast("Message Sent", "Thank you! We will reply to your email shortly.");
  event.target.reset();
  closeModal("contact-modal");
}
