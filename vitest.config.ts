import { defineConfig } from "vitest/config";

// Unit tests for the member site's forms. Firebase, EmailJS and the network
// are replaced with in-memory fakes (tests/fakes.ts), so tests never touch
// the real database or send real emails.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    env: {
      VITE_APP_ID: "book-and-chai-japan",
      VITE_FIREBASE_API_KEY: "test-key",
      VITE_FIREBASE_AUTH_DOMAIN: "test.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "test-project",
      VITE_FIREBASE_STORAGE_BUCKET: "",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "",
      VITE_FIREBASE_APP_ID: "test-app",
      VITE_FIREBASE_MEASUREMENT_ID: "",
      VITE_EMAILJS_PUBLIC_KEY: "test-public-key",
      VITE_EMAILJS_SERVICE_ID: "test-service",
      VITE_EMAILJS_TEMPLATE_ID: "tpl-welcome",
      VITE_EMAILJS_REQUEST_TEMPLATE_ID: "tpl-request",
      VITE_FORMSPREE_ENDPOINT: "https://formspree.test/f/contact",
      VITE_ENABLE_FORMSPREE_OTHER_FORMS: "false",
      VITE_CIRCLE_EMAIL: "circle@example.com",
      VITE_ADMIN_EMAIL: "circle@example.com",
      VITE_MAIL_HELPER_URL: "https://mail-helper.test/exec"
    }
  }
});
