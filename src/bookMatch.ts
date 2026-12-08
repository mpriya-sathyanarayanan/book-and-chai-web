// Is this book already on the shelf? A second copy from another member is
// welcome; the same member listing the same book twice is not. Used by Add
// Book (members) and the admin page's test books.
//
// Two books are the same when their main titles match and their authors share
// a name:
//   - main title: before a subtitle (":", " - ", " – ", " — ", "("), without
//     "The / A / An" at the start, accents, punctuation, case and "[TEST] ".
//     So "Sapiens: A Brief History of Humankind" = "sapiens".
//   - author: any shared name of 2+ letters ("Haruki Murakami" = "Murakami");
//     if either author is blank, the title alone decides.
// Not "title contains": a short title like "It" would match almost anything.

const strip = (s: string) =>
  String(s || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // accents
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ") // punctuation → space (keeps Japanese)
    .trim()
    .replace(/\s+/g, " ");

export function mainTitle(title: string): string {
  const t = String(title || "").replace(/^\s*\[TEST\]\s*/i, "");
  const main = t.split(/\s*[:(]|\s+[-–—]\s+/)[0] || t;
  return strip(main).replace(/^(the|a|an) /, "");
}

function authorNames(author: string): Set<string> {
  const s = strip(author);
  if (!s) return new Set();
  const words = s.split(" ").filter((w) => w.length >= 2);
  return new Set(words.length ? words : [s]);
}

export function sameBook(a: { title?: string; author?: string }, b: { title?: string; author?: string }): boolean {
  const ta = mainTitle(a.title || "");
  if (!ta || ta !== mainTitle(b.title || "")) return false;
  const na = authorNames(a.author || "");
  const nb = authorNames(b.author || "");
  if (!na.size || !nb.size) return true;
  for (const n of na) if (nb.has(n)) return true;
  return false;
}

/** Every shelf copy of this book. */
export function findCopies<T extends { title?: string; author?: string }>(books: T[], title: string, author: string): T[] {
  return books.filter((b) => sameBook(b, { title, author }));
}

/** The first shelf copy of this book, if any. */
export function findDuplicate<T extends { title?: string; author?: string }>(books: T[], title: string, author: string): T | null {
  return books.find((b) => sameBook(b, { title, author })) || null;
}
