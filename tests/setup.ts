import { vi } from "vitest";
import { appModule, authModule, firestoreModule, emailjsModule, fakeFetch } from "./fakes";

vi.mock("firebase/app", () => appModule);
vi.mock("firebase/auth", () => authModule);
vi.mock("firebase/firestore", () => firestoreModule);
vi.mock("@emailjs/browser", () => emailjsModule);

globalThis.fetch = fakeFetch as typeof fetch;
// jsdom has no scrollIntoView; the shared-link highlight calls it.
Element.prototype.scrollIntoView = function () {};

// The site logs expected failures (wrong ID, failed saves) with console.error.
// Keep test output readable; set SHOW_LOGS=1 to see them.
if (!process.env.SHOW_LOGS) {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
}
