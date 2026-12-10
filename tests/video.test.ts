import { beforeEach, expect, it, vi } from "vitest";
import { loadSite } from "./site";

beforeEach(loadSite);

it("selects the tutorial by site language and viewport, and plays it on demand", async () => {
  const { setLanguage } = await import("../src/i18n");
  const { openModal, closeModal } = await import("../src/ui");
  const tutorial = document.getElementById("tutorial-modal")!;
  const trigger = document.querySelector<HTMLButtonElement>('[aria-controls="tutorial-modal"]')!;
  const slot = document.getElementById("tutorial-video-slot")!;
  const source = () => slot.querySelector("source")?.getAttribute("src");
  const width = window.innerWidth;
  const resize = (innerWidth: number) => {
    window.innerWidth = innerWidth;
    window.dispatchEvent(new Event("resize"));
  };
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

  try {
    expect(tutorial.classList.contains("hidden")).toBe(true);
    expect(source()).toBeUndefined();
    trigger.focus();
    openModal("tutorial-modal");
    expect(tutorial.classList.contains("hidden")).toBe(false);
    expect(window.location.hash).toBe("");

    resize(1200);
    expect(source()).toBe("/video/book-and-chai-tutorial-en-desktop.mp4");
    resize(390);
    expect(source()).toBe("/video/book-and-chai-tutorial-en-mobile.mp4");
    setLanguage("ja");
    expect(source()).toBe("/video/book-and-chai-tutorial-ja-mobile.mp4");
    resize(1200);
    expect(source()).toBe("/video/book-and-chai-tutorial-ja-desktop.mp4");

    const player = slot.querySelector("video")!;
    expect(player.getAttribute("poster")).toBe("/video/book-and-chai-tutorial-ja-desktop-poster.jpg");
    expect(player.controls).toBe(false);
    expect(play).not.toHaveBeenCalled();
    slot.querySelector("button")!.click();
    expect(player.controls).toBe(true);
    expect(play).toHaveBeenCalledOnce();

    resize(1100);
    expect(slot.querySelector("video")).toBe(player);

    const pause = vi.spyOn(player, "pause").mockImplementation(() => {});
    vi.spyOn(player, "paused", "get").mockReturnValue(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(pause).toHaveBeenCalledOnce();
    expect(tutorial.classList.contains("hidden")).toBe(true);
    expect(document.activeElement).toBe(trigger);
  } finally {
    closeModal("tutorial-modal");
    resize(width);
    setLanguage("en");
    play.mockRestore();
  }
});

it("plays the localized hero intro on demand with captions and native controls", async () => {
  const { setLanguage } = await import("../src/i18n");
  const { renderVideo } = await import("../src/video");
  const slot = document.getElementById("video-slot")!;
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

  try {
    setLanguage("ja");
    const video = slot.querySelector("video")!;
    const button = slot.querySelector<HTMLButtonElement>(".video-play")!;

    expect(video.controls).toBe(false);
    expect(play).not.toHaveBeenCalled();
    expect(video.querySelector("track")?.srclang).toBe("ja");
    expect(button.textContent).toContain("紹介動画を見る");

    button.click();

    expect(video.controls).toBe(true);
    expect(play).toHaveBeenCalledOnce();
    expect(slot.querySelector(".video-play")).toBeNull();
    renderVideo();
    expect(slot.querySelector("video")).toBe(video);
  } finally {
    setLanguage("en");
    play.mockRestore();
  }
});
