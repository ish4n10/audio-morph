import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#1F1C17",
        muted: "#7A7165",
        cream: "#FFF7EA",
        ivory: "#FFFCF7",
        sand: "#E7D7BD",
        mint: "#E7F3EF",
        lilac: {
          50: "#E7F3EF",
          100: "#d5ebe4",
          200: "#b7ddd3",
          300: "#8fc9bb",
          400: "#54a895",
          500: "#0F766E",
          600: "#0F766E",
          700: "#0B5F59",
          800: "#0B4F4A",
          900: "#083c38"
        }
      },
      boxShadow: {
        panel: "0 18px 50px rgba(15, 118, 110, 0.10)",
        soft: "0 10px 30px rgba(11, 79, 74, 0.10)"
      },
      backgroundImage: {
        aurora:
          "radial-gradient(circle at top left, rgba(15, 118, 110, 0.12), transparent 28%), radial-gradient(circle at top right, rgba(11, 79, 74, 0.10), transparent 24%), linear-gradient(180deg, #fffdf8 0%, #fff7ea 100%)"
      },
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};

export default config;
