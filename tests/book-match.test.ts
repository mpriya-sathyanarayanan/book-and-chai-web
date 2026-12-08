import { describe, expect, it } from "vitest";
import { findDuplicate, mainTitle, sameBook } from "../src/bookMatch";

describe("Same book on the shelf (title + author)", () => {
  it("compares the main title: no subtitle, article, accents, case or [TEST]", () => {
    expect(mainTitle("Sapiens: A Brief History of Humankind")).toBe("sapiens");
    expect(mainTitle("The Remains of the Day")).toBe("remains of the day");
    expect(mainTitle("[TEST] The Remains of the Day")).toBe("remains of the day");
    expect(mainTitle("Educated – A Memoir")).toBe("educated");
    expect(mainTitle("Café Tales")).toBe(mainTitle("cafe tales"));
    expect(mainTitle("ノルウェイの森")).toBe("ノルウェイの森");
  });

  it("needs a shared author name when both are given", () => {
    expect(sameBook({ title: "Norwegian Wood", author: "Haruki Murakami" }, { title: "norwegian wood", author: "Murakami" })).toBe(true);
    expect(sameBook({ title: "Norwegian Wood", author: "Haruki Murakami" }, { title: "Norwegian Wood", author: "Someone Else" })).toBe(false);
    expect(sameBook({ title: "Norwegian Wood", author: "" }, { title: "Norwegian Wood", author: "Haruki Murakami" })).toBe(true);
  });

  it("doesn't match on a word inside a longer title", () => {
    expect(sameBook({ title: "It", author: "" }, { title: "It Ends with Us", author: "" })).toBe(false);
    expect(findDuplicate([{ title: "The Midnight Library", author: "Matt Haig" }], "Midnight", "Matt Haig")).toBeNull();
  });
});
