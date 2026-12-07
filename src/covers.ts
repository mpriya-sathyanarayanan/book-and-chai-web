// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually

// ---------- Book covers from Open Library ----------
// Looked up once per title/author and remembered in this browser, so the
// shelf doesn't ask Open Library again on every visit. Misses are retried
// after a week. If no cover is found, the coloured block stays.
// v2: smarter matching, so misses saved by the first version are looked up again.
const COVER_CACHE_KEY = "bc_covers_v2";
const COVER_RETRY_MS = 3 * 24 * 60 * 60 * 1000;
export let coverCache = {};
try {
  coverCache = JSON.parse(localStorage.getItem(COVER_CACHE_KEY) || "{}") || {};
} catch {
  coverCache = {};
}
const coverPending = new Set();
let coverQueue = Promise.resolve();

export function coverKeyFor(book) {
  return `${(book.title || "").trim().toLowerCase()}|${(book.author || "").trim().toLowerCase()}`;
}

// Lowercase, no accents or punctuation: "Héctor García" -> "hector garcia".
function normText(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "Ikigai: The Japanese secret…" -> "Ikigai" (hyphens inside words are kept).
function mainTitle(title) {
  return (title || "").split(/:| \(| - | – | — /)[0].trim();
}

// First author only, without titles: "Dr. Steven R Gundry, MD" -> "steven r gundry".
function cleanAuthor(author) {
  const first = (author || "").split(/,|&|\/| and /i)[0];
  return normText(first)
    .split(" ")
    .filter((w) => !["dr", "prof", "md", "phd", "mr", "mrs", "ms"].includes(w))
    .join(" ");
}

async function searchCovers(title, author) {
  const params = new URLSearchParams({ title, limit: "10", fields: "cover_i,title,author_name" });
  if (author) params.set("author", author);
  const res = await fetch(`https://openlibrary.org/search.json?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  return (await res.json())?.docs || [];
}

// Only accept a result whose title and author match the book, so another
// book's cover can't be used by mistake.
function pickCover(docs, wantTitle, wantAuthor) {
  const lastName = wantAuthor.split(" ").pop() || "";
  for (const d of docs) {
    if (!Number.isInteger(d.cover_i) || d.cover_i <= 0) continue;
    const title = normText(d.title);
    if (!(title === wantTitle || title.startsWith(wantTitle + " "))) continue;
    const authors = (d.author_name || []).map(normText);
    if (lastName && !authors.some((a) => a.split(" ").includes(lastName))) continue;
    return d.cover_i;
  }
  return null;
}

async function findCoverId(book) {
  const full = (book.title || "").trim();
  const short = mainTitle(full);
  const author = cleanAuthor(book.author);
  const wantTitle = normText(short);
  const tries = [
    [full, author],
    [short, author],
    [short, ""]
  ];
  const seen = new Set();
  for (const [title, auth] of tries) {
    const key = `${title}|${auth}`;
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const id = pickCover(await searchCovers(title, auth), wantTitle, author);
    if (id) return id;
  }
  return null;
}

export function loadCovers(list) {
  for (const book of list) {
    const key = coverKeyFor(book);
    const cached = coverCache[key];
    if (!book.title || coverPending.has(key)) continue;
    if (cached && (cached.u || Date.now() - cached.t < COVER_RETRY_MS)) continue;
    coverPending.add(key);
    // One request at a time, to be polite to Open Library.
    coverQueue = coverQueue.then(async () => {
      try {
        const id = await findCoverId(book);
        coverCache[key] = { u: id ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : "", t: Date.now() };
        localStorage.setItem(COVER_CACHE_KEY, JSON.stringify(coverCache));
        if (id) applyCover(key);
      } catch (err) {
        // Open Library is slow or unreachable: try this book again in an hour.
        coverCache[key] = { u: "", t: Date.now() - COVER_RETRY_MS + 60 * 60 * 1000 };
        console.warn("Cover lookup failed:", err?.message || err);
      } finally {
        coverPending.delete(key);
      }
    });
  }
}

function applyCover(key) {
  const url = coverCache[key]?.u;
  if (!url) return;
  document.querySelectorAll("[data-cover-key]").forEach((el) => {
    if (el.dataset.coverKey !== key || el.querySelector("img")) return;
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.src = url;
    el.appendChild(img);
    wireCoverImages(el);
  });
}

export function wireCoverImages(root) {
  root.querySelectorAll(".book-cover img").forEach((img) => {
    if (img.complete && img.naturalWidth > 1) {
      img.classList.add("is-loaded");
      return;
    }
    img.addEventListener("load", () => {
      // Open Library serves a 1x1 image when it has no cover.
      if (img.naturalWidth > 1) img.classList.add("is-loaded");
      else img.remove();
    }, { once: true });
    img.addEventListener("error", () => img.remove(), { once: true });
  });
}
