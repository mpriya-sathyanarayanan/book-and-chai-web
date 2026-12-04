/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./admin.html", "./src/**/*.{ts,js}"],
  theme: {
    extend: {
      colors: {
        cream: "#FFFFFF",
        creamAlt: "#F6F7FA",
        ink: "#161B26",
        sepia: "#5F6577",
        terracotta: "#B4532F",
        forest: "#1E2A4A",
        hairline: "#E4E6EE"
      },
      fontFamily: {
        editorial: ["Newsreader", "Georgia", "serif"],
        sans: ["Inter", "Noto Sans JP", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};
