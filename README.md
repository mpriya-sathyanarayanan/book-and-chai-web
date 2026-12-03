# Book & Chai

English reading circle across Japan. Static site (Vite + TypeScript + Tailwind) using Firebase, EmailJS and Formspree.

## Run locally

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:5173/book-and-chai/
```

Pages: `/book-and-chai/` (members) and `/book-and-chai/admin.html` (organizer).

## Build

```bash
npm run build && npm run preview
```

## Deploy (GitHub Pages)

1. Repo -> Settings -> Pages -> Source: **GitHub Actions**.
2. Repo -> Settings -> Secrets and variables -> Actions -> **Variables**: add every `VITE_*` name from `.env.example`.
3. Push to `main`.

Note: `VITE_*` values are bundled into the public site, so `.env` separates environments; it does not keep values secret.

## Layout

```
index.html, admin.html     page markup
src/main.ts, src/style.css member site logic and styles
src/admin.ts, src/admin.css organizer dashboard
```
