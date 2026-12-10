import { describe, expect, it } from "vitest";
import { bookProgress } from "../src/progress";

const state = (p: ReturnType<typeof bookProgress>) => p.steps.map((s) => (s.current ? "now" : s.done ? "done" : "-"));

describe("bookProgress", () => {
  it("a new book is at Listed", () => {
    const p = bookProgress({ tier: "lend", status: "Available", createdAt: 1 }, [{ type: "listed", at: 1 }]);
    expect(state(p)).toEqual(["now", "-", "-", "-"]);
    expect(p.steps[3].key).toBe("returned");
  });

  it("follows requested and handed over, with times", () => {
    const p = bookProgress({ tier: "lend", status: "Borrowed", createdAt: 1 }, [
      { type: "listed", at: 1 }, { type: "requested", at: 2 }, { type: "waitlisted", at: 3 }, { type: "handed_over", at: 4 }
    ]);
    expect(state(p)).toEqual(["done", "done", "now", "-"]);
    expect(p.steps.map((s) => s.at)).toEqual([1, 2, 4, null]);
  });

  it("finishes with Passed along for Pass Along books", () => {
    const p = bookProgress({ tier: "pass-along", status: "Available", createdAt: 1 }, [
      { type: "listed", at: 1 }, { type: "requested", at: 2 }, { type: "handed_over", at: 3 }, { type: "passed_along", at: 4 }
    ]);
    // Passed along and Available again: listed again at once, from the handover.
    expect(p.completed).toBe(true);
    expect(p.lastRound).toEqual({ key: "passed_along", at: 4 });
    expect(state(p)).toEqual(["now", "-", "-"]);
    expect(p.steps[0].at).toBe(4);
    expect(p.steps[2]).toMatchObject({ key: "passed_along", at: null });
  });

  it("Pass Along has three steps: the handover is the passing along", () => {
    const p = bookProgress({ tier: "pass-along", status: "Borrowed", createdAt: 1 }, [
      { type: "listed", at: 1 }, { type: "requested", at: 2 }, { type: "handed_over", at: 3 }
    ]);
    expect(p.steps.map((s) => s.key)).toEqual(["listed", "requested", "passed_along"]);
    expect(state(p)).toEqual(["done", "done", "now"]);
    expect(p.steps[2].at).toBe(3);
  });

  it("starts a new round when the book is requested again", () => {
    const p = bookProgress({ tier: "lend", status: "Requested", createdAt: 1 }, [
      { type: "requested", at: 2 }, { type: "handed_over", at: 3 }, { type: "returned", at: 4 }, { type: "requested", at: 5 }
    ]);
    expect(state(p)).toEqual(["done", "now", "-", "-"]);
    expect(p.steps[0].at).toBe(4); // back on the shelf
    expect(p.steps[1].at).toBe(5);
  });

  it("is listed again as soon as a Lend book is returned", () => {
    const p = bookProgress({ tier: "lend", status: "Available", createdAt: 1 }, [
      { type: "listed", at: 1 }, { type: "requested", at: 2 }, { type: "handed_over", at: 3 }, { type: "returned", at: 4 }
    ]);
    expect(state(p)).toEqual(["now", "-", "-", "-"]);
    expect(p.lastRound).toEqual({ key: "returned", at: 4 });
    expect(p.steps.map((s) => s.at)).toEqual([4, null, null, null]);
  });

  it("goes back to Listed when a request falls through", () => {
    const p = bookProgress({ tier: "lend", status: "Available", createdAt: 1 }, [{ type: "requested", at: 2 }, { type: "available", at: 3 }]);
    expect(state(p)).toEqual(["now", "-", "-", "-"]);
  });

  it("goes back to Listed when the requester cancels, and a new request starts clean", () => {
    const p = bookProgress({ tier: "lend", status: "Available", createdAt: 1 }, [{ type: "requested", at: 2 }, { type: "contacted", at: 3 }, { type: "cancelled", at: 4 }]);
    expect(state(p)).toEqual(["now", "-", "-", "-"]);
    const p2 = bookProgress({ tier: "lend", status: "Requested", createdAt: 1 }, [{ type: "requested", at: 2 }, { type: "contacted", at: 3 }, { type: "cancelled", at: 4 }, { type: "requested", at: 5 }]);
    expect(p2.steps[1].at).toBe(5);
    expect(p2.steps[1].contactedAt).toBeUndefined();
  });

  it("uses the status for books without history", () => {
    const p = bookProgress({ tier: "lend", status: "Borrowed", createdAt: 1, lastEvent: "borrowed", lastEventAt: 9 }, []);
    expect(state(p)).toEqual(["done", "done", "now", "-"]);
    expect(p.steps[2].at).toBe(9);
    expect(p.steps[1].at).toBeNull();
  });

  it("ignores check-ins on the timeline", () => {
    const p = bookProgress({ tier: "lend", status: "Available", createdAt: 1 }, [{ type: "checkin", at: 2 }]);
    expect(state(p)).toEqual(["now", "-", "-", "-"]);
  });

  it("shows when the owner messaged the requester under Requested, for this round only", () => {
    const ev = [{ type: "requested", at: 2 }, { type: "contacted", at: 3 }, { type: "confirmed", at: 4 }];
    const p = bookProgress({ tier: "lend", status: "Requested", createdAt: 1 }, ev);
    expect(state(p)).toEqual(["done", "now", "-", "-"]);
    expect(p.steps[1].contactedAt).toBe(3);
    // A new request starts without it.
    const p2 = bookProgress({ tier: "lend", status: "Requested", createdAt: 1 }, [...ev, { type: "available", at: 5 }, { type: "requested", at: 6 }]);
    expect(p2.steps[1].contactedAt).toBeUndefined();
  });
});
