/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./admin.html", "./src/**/*.{ts,js}"],
  theme: {
    extend: {
      colors: {
        cream: "#F8F6F1",
        creamAlt: "#F2EFE8",
        ink: "#1E1D1B",
        sepia: "#686259",
        terracotta: "#A84A2F",
        forest: "#233934",
        hairline: "#E3DDD2"
      },
      fontFamily: {
        editorial: ["Newsreader", "Georgia", "serif"],
        sans: ["Inter", "Noto Sans JP", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};
