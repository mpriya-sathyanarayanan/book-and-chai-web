# Email templates (EmailJS)

Paste each file into its EmailJS template (code editor). Keep the template's
To, BCC and Subject settings as they are.

| File | EmailJS template | Used for |
|---|---|---|
| `welcome-email.html` | `template_cka05c5` | Join the Circle: welcome email (BCC to the circle inbox) |
| `message-email.html` | `template_pnqpqhz` | Contact form: the message to the circle inbox, and the copy to the person who wrote |

## Values the site sends

**Welcome** (`src/join.ts`): `{{to_name}}`, `{{to_email}}`, `{{member_id}}`, `{{city}}`.

**Message** (`src/mail.ts`, `sendTemplateEmail`):

| Value | What it is |
|---|---|
| `{{subject}}` | "Book & Chai: …" (used by the template's Subject setting) |
| `{{email_title}}` | The heading: the subject without "Book & Chai:" |
| `{{{intro_html}}}` | The intro paragraph, or nothing (the circle inbox copy has none) |
| `{{{details_html}}}` | Label / value pairs (Name, Email, Topic, Message …) for the saffron box |
| `{{footer_note}}` | The small note at the bottom, e.g. "Reply to this email to answer them." |
| `{{to_name}}`, `{{to_email}}`, `{{reply_to}}` | Addressing (template settings) |
| `{{email_intro}}` | The intro as plain text (older templates) |

Three braces (`{{{ }}}`) show ready-made HTML; the site escapes the text in it.

## Mail helper emails

The request / waitlist alert, "available again" and the daily messages email are
sent by the mail helper (Apps Script), not EmailJS. Their HTML is built by
`emailHtml()` in `mail-helper/Code.js`, in the same design. Changing it means
pasting `Code.js` into the Apps Script editor and deploying a new version
(see `mail-helper/README.md`).

## Logo and colours

The logo is `public/email-logo.png` (the site's header mark, 3x), served at
https://book-and-chai.web.app/email-logo.png. If images are blocked, the alt
text "Book & Chai" shows instead.

Colours are the site's Midnight & Saffron: indigo `#1e2a4a`, saffron `#e0a526`,
ink `#161b26`, text `#3b4252`, muted `#5f6577`, line `#e4e6ee`, soft `#f6f7fa`,
saffron tint `#fbf3df`, saffron ink `#8a5a00`.
