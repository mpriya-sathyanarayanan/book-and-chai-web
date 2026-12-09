// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The Contact us form, and links into it from error messages.

import { CIRCLE_EMAIL } from "./config";
import { sendCircleEmail } from "./mail";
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

  // Sent to the circle inbox through EmailJS; Reply-To is the visitor, so the
  // circle just replies. Switched off (or not sent): say so instead of
  // pretending it went.
  const sent =
    (await emailOn("contact")) &&
    (await sendCircleEmail({
      subject: `Contact: ${topic} — from ${name}`,
      intro: `New message from the Contact form.`,
      rows: [["Name", name], ["Email", email], ["Topic", topic], ["Message", message]],
      footer: "Reply to this email to answer them.",
      replyTo: email
    }));
  if (!sent) {
    showToast("Not sent", `The contact form couldn't send your message right now. Please email ${CIRCLE_EMAIL || "the circle"} instead.`);
    return;
  }

  showToast("Message Sent", "Thank you! We will reply to your email shortly.", { showWordmark: true });
  event.target.reset();
  closeModal("contact-modal");
}
