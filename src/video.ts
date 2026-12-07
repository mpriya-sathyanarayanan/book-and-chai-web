// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
import { currentLang, t } from "./i18n";
import { escapeHtml } from "./util";

// ---------- Video (YouTube, Book & Chai channel) ----------
// Paste the 11-character video IDs here once the videos are on YouTube.
// For https://www.youtube.com/watch?v=AbCdEfGhIjK the ID is AbCdEfGhIjK.
const VIDEO_IDS = { en: "", ja: "" };
// The channel link for the footer, e.g. "https://www.youtube.com/@bookandchai".
const YOUTUBE_CHANNEL_URL = "";

// Videos hosted with the site (in public/video/), used until a YouTube ID is set
// for that language. Each language only shows its own video: no fallback.
const LOCAL_VIDEOS = {
  en: { src: "video/book-and-chai-intro-en.mp4", poster: "video/book-and-chai-intro-en-poster.jpg", captions: "video/book-and-chai-intro-en.vtt", lang: "en", label: "English" },
  ja: { src: "video/book-and-chai-intro-ja.mp4", poster: "video/book-and-chai-intro-ja-poster.jpg", captions: "video/book-and-chai-intro-ja.vtt", lang: "ja", label: "日本語" }
};

function renderLocalVideo(slot, video) {
  const base = import.meta.env.BASE_URL;
  const key = `local:${video.src}`;
  // Keep a playing video when nothing changed.
  if (slot.dataset.videoId === key) return;
  slot.dataset.videoId = key;
  slot.innerHTML = `
    <video class="video-local" controls playsinline preload="none" poster="${base}${video.poster}">
      <source src="${base}${video.src}" type="video/mp4" />
      <track kind="captions" src="${base}${video.captions}" srclang="${video.lang}" label="${video.label}" />
    </video>`;
}

export function renderVideo() {
  const slot = document.getElementById("video-slot");
  const caption = document.getElementById("video-caption");
  if (!slot) return;
  const raw = VIDEO_IDS[currentLang] || VIDEO_IDS.en || "";
  const id = /^[\w-]{11}$/.test(raw) ? raw : "";
  const local = !id ? LOCAL_VIDEOS[currentLang] : null;
  if (caption) caption.classList.toggle("hidden", !id && !local);

  if (local) {
    renderLocalVideo(slot, local);
    return;
  }

  if (!id) {
    slot.dataset.videoId = "";
    slot.innerHTML = `
      <div class="video-placeholder">
        <span class="vp-badge">${escapeHtml(t("video_soon_badge"))}</span>
        <div class="vp-books" aria-hidden="true"><i style="height:4.2rem"></i><i style="height:5.4rem"></i><i style="height:3.6rem"></i><i style="height:4.8rem"></i></div>
        <p class="vp-title">${escapeHtml(t("video_soon_title"))}</p>
        <p class="vp-sub">${escapeHtml(t("video_soon_sub"))}</p>
      </div>`;
    return;
  }
  // Keep a playing video when nothing changed.
  if (slot.dataset.videoId === id) return;
  slot.dataset.videoId = id;
  slot.innerHTML = `
    <button type="button" class="video-play cursor-pointer" aria-label="${escapeHtml(t("video_play"))}">
      <img class="video-poster" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="" />
      <span><svg viewBox="0 0 24 24" fill="currentColor" class="w-7 h-7 ml-1" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></span>
    </button>`;
  slot.querySelector(".video-play").addEventListener("click", () => {
    const lang = currentLang === "ja" ? "ja" : "en";
    slot.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&hl=${lang}&cc_lang_pref=${lang}" title="Book &amp; Chai" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  });
}

export function showYouTubeLink() {
  const item = document.getElementById("footer-youtube");
  const link = document.getElementById("footer-youtube-link");
  if (!item || !link || !/^https:\/\/(www\.)?youtube\.com\//.test(YOUTUBE_CHANNEL_URL)) return;
  link.href = YOUTUBE_CHANNEL_URL;
  item.classList.remove("hidden");
}
