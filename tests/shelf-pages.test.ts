import { beforeEach, describe, expect, it, vi } from "vitest";
import { isHidden, loadSite, PRIYA } from "./site";
import { pathOf, putDoc } from "./fakes";

const cards = () => [...document.querySelectorAll("#books-list [data-book-card]")].map((el) => (el as HTMLElement).dataset.bookCard);
const pages = () => [...document.querySelectorAll("#shelf-more .shelf-page:not(.shelf-page-arrow), #shelf-more .shelf-page-gap")].map((el) => el.textContent);
const page = (n: string) => (document.querySelector(`#shelf-more [data-page="${n}"]:not(.shelf-page-arrow)`) as HTMLElement).click();

function addBooks(n: number) {
  // Newest first on the shelf: b-1 is the newest.
  for (let i = 1; i <= n; i++) {
    putDoc(pathOf("books", `b-${i}`), { id: `b-${i}`, title: `Book ${i}`, author: "A", tier: "lend", owner: PRIYA.name, city: "Tokyo", status: "Available", createdAt: 10000 - i });
  }
}

describe("Bookshelf pages", () => {
  beforeEach(loadSite);

  it("previews up to three available books on the guest homepage", () => {
    addBooks(4);
    expect(isHidden("shelf-preview")).toBe(false);
    const links = [...document.querySelectorAll("#shelf-preview-books a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/bookshelf?book=b-1&from=preview", "/bookshelf?book=b-2&from=preview", "/bookshelf?book=b-3&from=preview"
    ]);
    putDoc(pathOf("books", "b-1"), { title: "Book 1", status: "Borrowed", createdAt: 9999 });
    expect(document.querySelector('#shelf-preview-books a[href="/bookshelf?book=b-1&from=preview"]')).toBeNull();
    expect(document.querySelector('#shelf-preview-books a[href="/bookshelf?book=b-4&from=preview"]')).not.toBeNull();
  });

  it("opens Browse Shelf as its own page and preserves the book ID in old sharing links", () => {
    const browse = document.querySelector<HTMLAnchorElement>("#hero a[href='/bookshelf']")!;
    expect(browse.textContent).toBe("Browse Shelf");
    expect(isHidden("catalog")).toBe(true);

    browse.click();
    expect(location.pathname).toBe("/bookshelf");
    expect(document.activeElement?.id).toBe("catalog-title");
    expect(isHidden("home-page")).toBe(true);
    expect(isHidden("catalog")).toBe(false);
    expect(cards()).toHaveLength(2);

    history.replaceState(null, "", "/?book=lend-1#catalog");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(location.pathname + location.search).toBe("/bookshelf?book=lend-1");
    expect(isHidden("catalog")).toBe(false);
  });

  it("opens the Bookshelf on a tap without focusing its heading", () => {
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      const browse = document.querySelector<HTMLAnchorElement>("#hero a[href='/bookshelf']")!;
      browse.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      expect(location.pathname).toBe("/bookshelf");
      expect(document.activeElement?.id).not.toBe("catalog-title");
      expect(scroll).toHaveBeenCalledWith(0, 0);
    } finally {
      scroll.mockRestore();
    }
  });

  it("shows no page numbers for 6 books or fewer", () => {
    expect(cards()).toHaveLength(2);
    expect(isHidden("shelf-more")).toBe(true);
  });

  it("shows 6 books a page with numbered pages", () => {
    addBooks(13); // + the 2 seeded books = 15 → 3 pages
    expect(cards()).toEqual(["b-1", "b-2", "b-3", "b-4", "b-5", "b-6"]);
    expect(pages()).toEqual(["1", "2", "3"]);
    expect(document.querySelector("#shelf-more .is-current")?.textContent).toBe("1");
    expect(document.querySelector("#shelf-more .shelf-range")?.textContent).toBe("Books 1–6 of 15");

    page("2");
    expect(cards()).toEqual(["b-7", "b-8", "b-9", "b-10", "b-11", "b-12"]);
    expect(document.querySelector("#shelf-more .is-current")?.textContent).toBe("2");

    page("3");
    expect(cards()).toHaveLength(3);
    expect((document.querySelector('#shelf-more .shelf-page-arrow[aria-label="Next page"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("shortens a long list of pages with …", () => {
    addBooks(98); // 100 books → 17 pages
    expect(pages()).toEqual(["1", "2", "3", "4", "…", "17"]);
    page("17");
    expect(pages()).toEqual(["1", "…", "14", "15", "16", "17"]);
    page("15");
    page("14"); // reached through the list after moving to 15
    expect(pages()).toEqual(["1", "…", "13", "14", "15", "…", "17"]);
  });

  it("goes back to page 1 when the search changes", () => {
    addBooks(13);
    page("2");
    const search = document.getElementById("search-input") as HTMLInputElement;
    search.value = "Book";
    (window as any).onShelfFilterChange();
    expect(document.querySelector("#shelf-more .is-current")?.textContent).toBe("1");
  });
});
