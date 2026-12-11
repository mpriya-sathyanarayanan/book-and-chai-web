// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The Contact us form, and links into it from error messages.

import { CIRCLE_EMAIL } from "./config";
import { callMailHelper } from "./mail";
import { ensureSignedIn } from "./firebase";
import { fillTemplate } from "./util";
import { t } from "./i18n";
import { ALL_MODAL_IDS, closeModal, openModal, showToast } from "./ui";
import { emailOn } from "./emailSwitches";
import { currentMember } from "./member";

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
  const form = event.target;
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton?.disabled) return;
  const member = currentMember;
  const name = member ? member.name || member.id : document.getElementById("contact-name").value.trim();
  const email = member?.email ?? document.getElementById("contact-email").value.trim();
  const topicField = document.getElementById("contact-topic");
  const topic = topicField.value;
  const copyTopic = topicField.selectedOptions[0]?.textContent.trim() || topic;
  const message = document.getElementById("contact-message").value.trim();

  if (submitButton) submitButton.disabled = true;
  try {
    // The mail helper sends it from the circle Gmail: the message to the circle
    // inbox (Reply goes to the sender) and, for a logged-in member, a copy to
    // their own address. Visitors get no copy (nobody can use the form to send
    // emails to someone else's address). It has daily limits.
    const result =
      (await emailOn("contact")) &&
      (await ensureSignedIn()) &&
      (await callMailHelper("contact", {
        name,
        email,
        topic,
        message,
        copy: {
          subject: t("contact_copy_subject"),
          intro: t("contact_copy_intro"),
          topicLabel: t("contact_topic_label"),
          topic: copyTopic,
          messageLabel: t("contact_copy_message"),
          footer: t("contact_copy_footer")
        }
      }));
    if (!result?.ok) {
      showToast(
        t("contact_not_sent_title"),
        fillTemplate(t(result?.error === "limit" ? "contact_limit" : "contact_not_sent"), { email: CIRCLE_EMAIL || "bookandchai.circle@gmail.com" })
      );
      return;
    }
    const note = !member ? "contact_sent_visitor" : result.copy ? "contact_sent_with_copy" : "contact_sent_without_copy";
    showToast(t("contact_sent_title"), t(note), { showWordmark: true });
    form.reset();
    closeModal("contact-modal");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}
