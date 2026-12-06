// Works out a book's progress timeline from its history entries
// (books/{id}/events) and its current status.
//
// The timeline has four steps: listed, requested, handed over, and finally
// returned (Lend) or passed along (Pass Along). After the last step the book
// is back on the shelf, and the next request starts a new round.

export type BookEvent = { type: string; at: number };

export type StepKey = "listed" | "requested" | "handed_over" | "returned" | "passed_along";

export type Step = {
  key: StepKey;
  done: boolean;
  current: boolean;
  /** When the step happened, if known. */
  at: number | null;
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
};

type Round = { listed: number | null; requested: number | null; handed_over: number | null; finished: number | null };

// Steps that don't move the book along the timeline.
const NOT_STEPS = new Set(["waitlisted", "checkin"]);

export function bookProgress(book: BookLike, events: BookEvent[]): Progress {
  const finalKey: StepKey = book.tier === "pass-along" ? "passed_along" : "returned";
  let round: Round = { listed: book.createdAt ?? null, requested: null, handed_over: null, finished: null };

  const steps = events.filter((e) => !NOT_STEPS.has(e.type)).sort((a, b) => a.at - b.at);

  if (steps.length === 0 && book.lastEvent && book.lastEventAt) {
    // Books from before history was kept: only the latest change is known.
    if (book.lastEvent === "requested") round.requested = book.lastEventAt;
    if (book.lastEvent === "borrowed") round.handed_over = book.lastEventAt;
  }

  for (const e of steps) {
    // Anything after a finished round starts the next one.
    if (round.finished !== null && e.type !== "listed") {
      round = { listed: round.finished, requested: null, handed_over: null, finished: null };
    }
    switch (e.type) {
      case "listed":
        round.listed = round.listed ?? e.at;
        break;
      case "requested":
        round.requested = e.at;
        round.handed_over = null;
        break;
      case "handed_over":
        round.handed_over = e.at;
        break;
      case "returned":
      case "passed_along":
        round.finished = e.at;
        break;
      case "available":
        // The request fell through: back to the start of this round.
        round.requested = null;
        round.handed_over = null;
        break;
    }
  }

  // The book's status is the source of truth for where it is now.
  let stage: number; // 1 listed, 2 requested, 3 handed over, 4 finished
  if (book.status === "Borrowed") stage = 3;
  else if (book.status === "Requested") stage = 2;
  else stage = round.finished !== null ? 4 : 1;

  const times = [round.listed, round.requested, round.handed_over, round.finished];
  const keys: StepKey[] = ["listed", "requested", "handed_over", finalKey];
  return {
    completed: stage === 4,
    steps: keys.map((key, i) => ({
      key,
      done: i + 1 <= stage,
      current: i + 1 === stage && stage < 4,
      at: i + 1 <= stage ? times[i] ?? null : null
    }))
  };
}
