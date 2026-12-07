// Works out a book's progress timeline from its history entries
// (books/{id}/events) and its current status.
//
// Lend: four steps, listed, requested, handed over, returned.
// Pass Along: three steps, listed, requested, passed along. Handing a Pass
// Along book over IS passing it along (the reader keeps it, and later lists
// it again as its holder), so there is no separate "handed over" step.
// After the last step the book is back on the shelf, and the next request
// starts a new round.

export type BookEvent = { type: string; at: number };

export type StepKey = "listed" | "requested" | "handed_over" | "returned" | "passed_along";

export type Step = {
  key: StepKey;
  done: boolean;
  current: boolean;
  /** When the step happened, if known. */
  at: number | null;
  /** Requested step only: when the owner emailed the requester (this round). */
  contactedAt?: number | null;
};

export type BookLike = {
  tier?: string;
  status?: string;
  createdAt?: number | null;
  lastEvent?: string;
  lastEventAt?: number | null;
};

export type Progress = {
  steps: Step[];
  /** True when the last round finished (returned / passed along) and nobody has asked since. */
  completed: boolean;
  /** When completed: how and when the last round finished. The timeline then
   *  shows the book listed again (Listed is the current step from that time). */
  lastRound?: { key: StepKey; at: number | null };
};

type Round = { listed: number | null; requested: number | null; contacted: number | null; handed_over: number | null; finished: number | null };

// Steps that don't move the book along the timeline.
// ("contacted" is shown under the Requested step, not as a step.)
const NOT_STEPS = new Set(["waitlisted", "checkin", "confirmed"]);

export function bookProgress(book: BookLike, events: BookEvent[]): Progress {
  const finalKey: StepKey = book.tier === "pass-along" ? "passed_along" : "returned";
  let round: Round = { listed: book.createdAt ?? null, requested: null, contacted: null, handed_over: null, finished: null };

  const steps = events.filter((e) => !NOT_STEPS.has(e.type)).sort((a, b) => a.at - b.at);

  if (steps.length === 0 && book.lastEvent && book.lastEventAt) {
    // Books from before history was kept: only the latest change is known.
    if (book.lastEvent === "requested") round.requested = book.lastEventAt;
    if (book.lastEvent === "borrowed") round.handed_over = book.lastEventAt;
  }

  for (const e of steps) {
    // Anything after a finished round starts the next one.
    if (round.finished !== null && e.type !== "listed") {
      round = { listed: round.finished, requested: null, contacted: null, handed_over: null, finished: null };
    }
    switch (e.type) {
      case "listed":
        round.listed = round.listed ?? e.at;
        break;
      case "requested":
        round.requested = e.at;
        round.contacted = null;
        round.handed_over = null;
        break;
      case "contacted":
        round.contacted = e.at;
        break;
      case "handed_over":
        round.handed_over = e.at;
        break;
      case "returned":
      case "passed_along":
        round.finished = e.at;
        break;
      case "available":
      case "cancelled":
        // The request fell through (or the requester cancelled it): back to
        // the start of this round.
        round.requested = null;
        round.contacted = null;
        round.handed_over = null;
        break;
    }
  }

  // The book's status is the source of truth for where it is now.
  let stage: number; // 1 listed, 2 requested, 3 handed over
  if (book.status === "Borrowed") stage = 3;
  else if (book.status === "Requested") stage = 2;
  else stage = 1;

  // Returned / passed along and Available again: it is listed again at once,
  // so the timeline starts a new round at Listed (from the return).
  let lastRound: Progress["lastRound"];
  if (stage === 1 && round.finished !== null) {
    lastRound = { key: finalKey, at: round.finished };
    round = { listed: round.finished, requested: null, contacted: null, handed_over: null, finished: null };
  }

  const passAlong = book.tier === "pass-along";
  const times = passAlong ? [round.listed, round.requested, round.handed_over] : [round.listed, round.requested, round.handed_over, round.finished];
  const keys: StepKey[] = passAlong ? ["listed", "requested", "passed_along"] : ["listed", "requested", "handed_over", finalKey];
  return {
    completed: Boolean(lastRound),
    ...(lastRound ? { lastRound } : {}),
    steps: keys.map((key, i) => ({
      key,
      done: i + 1 <= stage,
      current: i + 1 === stage,
      at: i + 1 <= stage ? times[i] ?? null : null,
      ...(key === "requested" && stage >= 2 && round.contacted !== null ? { contactedAt: round.contacted } : {})
    }))
  };
}
