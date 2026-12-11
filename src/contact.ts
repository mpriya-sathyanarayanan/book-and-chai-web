// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The Contact us form, and links into it from error messages.

import { CIRCLE_EMAIL } from "./config";
import { sendCircleEmail, sendTemplateEmail } from "./mail";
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
    const sent =
      (await emailOn("contact")) &&
      (await sendCircleEmail({
        subject: `Contact: ${topic} — from ${name}`,
        // No intro line: the heading already says what it is.
        intro: "",
        rows: [["Name", name], ["Email", email], ...(member ? [["Member ID", member.id]] : []), ["Topic", topic], ["Message", message]],
        footer: "Reply to this email to answer them.",
        replyTo: email
      }));
    if (!sent) {
      showToast("Not sent", `The contact form couldn't send your message right now. Please email ${CIRCLE_EMAIL || "the circle"} instead.`);
      return;
    }

    let copySent = true;
    if (email.toLowerCase() !== CIRCLE_EMAIL.toLowerCase()) {
      // EmailJS permits one send per second. Confirm the circle got its
      // message before using a second send for the visitor's copy.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      copySent = await sendTemplateEmail({
        toEmail: email,
        toName: name,
        subject: t("contact_copy_subject"),
        intro: t("contact_copy_intro"),
        rows: [[t("contact_topic_label"), copyTopic], [t("contact_copy_message"), message]],
        footer: t("contact_copy_footer")
      });
    }
    showToast(t("contact_sent_title"), t(copySent ? "contact_sent_with_copy" : "contact_sent_without_copy"), { showWordmark: true });
    form.reset();
    closeModal("contact-modal");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}
