import { defineConfig } from "vitest/config";

// Unit tests for the member site's forms. Firebase, the mail helper and the network
// are replaced with in-memory fakes (tests/fakes.ts), so tests never touch
// the real database or send real emails.
export default defineConfig({
  test: {
    environment: "jsdom",
    // Each test loads the whole site in jsdom; some take 2–3 s, and a busy
    // machine (GitHub's runners) can push them past the default 5 s.
    testTimeout: 20000,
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
      VITE_CIRCLE_EMAIL: "circle@example.com",
      VITE_ADMIN_EMAIL: "circle@example.com",
      VITE_MAIL_HELPER_URL: "https://mail-helper.test/exec"
    }
  }
});
