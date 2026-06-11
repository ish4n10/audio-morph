import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#F4EFE6",
        muted: "#A99E91",
        cream: "#111A18",
        ivory: "#172421",
        sand: "#2D403A",
        mint: "#10302C",
        accent: "#14B8A6",
        "accent-dark": "#0F8E81",
        wave: "#6EE7D8",
        gold: "#E7C16A",
        "main-text": "#F4EFE6",
        "warm-gray": "#A99E91",
        "soft-mint": "#10302C",
        lilac: {
          50: "#0D1715",
          100: "#10201D",
          200: "#13332F",
          300: "#16665D",
          400: "#1AAE9D",
          500: "#14B8A6",
          600: "#14B8A6",
          700: "#119B8D",
          800: "#0D7A70",
          900: "#0A5E57"
        }
      },
      boxShadow: {
        panel: "0 28px 80px rgba(0, 0, 0, 0.34)",
        soft: "0 14px 32px rgba(0, 0, 0, 0.22)"
      },
      backgroundImage: {
        aurora:
          "radial-gradient(circle at top left, rgba(20, 184, 166, 0.18), transparent 28%), radial-gradient(circle at top right, rgba(110, 231, 216, 0.10), transparent 24%), linear-gradient(180deg, #0b1311 0%, #08110f 100%)"
      },
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};

export default config;
