import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#17171f",
        lilac: {
          50: "#f6f3ff",
          100: "#efe9ff",
          200: "#ddd2ff",
          300: "#c3b0ff",
          400: "#a187ff",
          500: "#7f5cff",
          600: "#6541f0",
          700: "#5534cd",
          800: "#472ca8",
          900: "#3b2786"
        }
      },
      boxShadow: {
        panel: "0 18px 50px rgba(83, 66, 148, 0.12)",
        soft: "0 10px 30px rgba(99, 82, 175, 0.12)"
      },
      backgroundImage: {
        aurora:
          "radial-gradient(circle at top left, rgba(146, 121, 255, 0.18), transparent 28%), radial-gradient(circle at top right, rgba(89, 145, 255, 0.12), transparent 26%), linear-gradient(180deg, #fbfbff 0%, #f6f4ff 100%)"
      },
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};

export default config;
