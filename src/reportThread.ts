// Status messages ("Report status") as a small conversation between the
// member who sent it, the book's owner and the organizer. Plain logic only
// (no page code), shared by the member site and the admin page.
//
// reports/{id} (same ID as the member's my_reports/{id} and the organizer's
// confirmations/{id}):
//   bookId, bookTitle, state: "open" | "resolved",
//   messages: [{ from: "member" | "owner" | "admin", text, at (ms) }],
//   createdAt, updatedAt, seenByOwnerAt, seenByAdminAt,
//   resolvedAt, resolvedBy ("member" | "owner" | "admin"),
//   fixedStatus (set when the organizer fixed the book's status and closed it).
// The owner never learns who the member is: the record has no Member ID.

export type ReportRole = "member" | "owner" | "admin";
export type ReportMessage = { from: ReportRole; text: string; at: number };
export type Report = Record<string, any> & { id?: string; messages?: ReportMessage[] };

export const REPORTS = "reports";

/** Firestore Timestamp, server-time placeholder or number → ms (or null). */
export function reportMs(v: any): number | null {
  if (typeof v === "number") return v;
  if (v && typeof v.toMillis === "function") return v.toMillis();
  if (v && typeof v.seconds === "number") return v.seconds * 1000;
  return null;
}

/**
 * Where a status message stands. Shown as a progress bar:
 *   Reported (sent) → In progress (the owner or the organizer opened it or
 *   replied) → Fixed (resolved by anyone, or the organizer fixed the status).
 * `status` is the line under it (who is being waited on / who replied).
 */
export function reportProgress(rep: Report) {
  const messages = rep.messages || [];
  const sentAt = reportMs(rep.createdAt) ?? messages[0]?.at ?? null;
  const seenTimes = [reportMs(rep.seenByOwnerAt), reportMs(rep.seenByAdminAt)].filter((v): v is number => v !== null);
  const firstReply = messages.find((m) => m.from !== "member") || null;
  const last = messages[messages.length - 1] || null;
  // A reply counts as seen, even if the "seen" stamp didn't make it.
  const seenAt = seenTimes.length ? Math.min(...seenTimes) : firstReply?.at ?? null;
  const resolved = rep.state === "resolved";
  const status: "resolved" | "replied" | "waiting" = resolved ? "resolved" : last && last.from !== "member" ? "replied" : "waiting";
  const inProgressAt = [seenAt, firstReply?.at ?? null].filter((v): v is number => v !== null);
  return {
    reportedAt: sentAt,
    inProgressAt: inProgressAt.length ? Math.min(...inProgressAt) : null,
    fixedAt: resolved ? reportMs(rep.resolvedAt) ?? last?.at ?? null : null,
    sentAt,
    seenAt,
    repliedAt: firstReply?.at ?? null,
    repliedBy: firstReply?.from ?? null,
    resolvedAt: resolved ? reportMs(rep.resolvedAt) ?? last?.at ?? null : null,
    resolvedBy: resolved ? (rep.resolvedBy as ReportRole) || null : null,
    fixedStatus: resolved ? rep.fixedStatus || "" : "",
    lastFrom: last?.from ?? null,
    lastAt: last?.at ?? sentAt,
    status
  };
}

/** The newest message from someone other than `role`, if any. */
export function lastMessageNotFrom(rep: Report, role: ReportRole): ReportMessage | null {
  const others = (rep.messages || []).filter((m) => m.from !== role);
  return others[others.length - 1] || null;
}
