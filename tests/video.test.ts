import { beforeEach, expect, it, vi } from "vitest";
import { loadSite } from "./site";

beforeEach(loadSite);

it("offers the English file in a new tab if inline playback fails", async () => {
  const slot = document.getElementById("video-slot")!;
  const player = slot.querySelector("video")!;
  const play = vi.spyOn(player, "play").mockRejectedValue(new Error("Playback failed"));
  const fallback = slot.querySelector<HTMLAnchorElement>(".video-fallback")!;

  expect(fallback.classList.contains("hidden")).toBe(true);
  slot.querySelector<HTMLButtonElement>(".video-play")!.click();
  await Promise.resolve();

  expect(play).toHaveBeenCalledOnce();
  expect(player.controls).toBe(true);
  expect(fallback.classList.contains("hidden")).toBe(false);
  expect(fallback.getAttribute("href")).toBe("/video/book-and-chai-intro-en.mp4");
  expect(fallback.target).toBe("_blank");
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
