/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "../web/src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        pearl: "#FFFFFF",
        crystal: "#F2F2F7",
        ice: "#E5E5EA",
        ink: "#000000",
        apple: {
          blue: "#0A84FF",
          green: "#30D158",
          orange: "#FF9F0A",
          red: "#FF453A",
          cyan: "#64D2FF",
          purple: "#BF5AF2",
        },
        slate: {
          50: "#FAFAFC",
          100: "#F2F2F7",
          200: "#E5E5EA",
          300: "#D1D1D6",
          400: "#AEAEB2",
          500: "#6E6E73",
          600: "#545458",
          700: "#3A3A3C",
          800: "#2C2C2E",
          900: "#1C1C1E",
          950: "#000000",
        },
        glacier: {
          50: "#EBF5FF",
          100: "#D6EBFF",
          200: "#ADD6FF",
          300: "#70B8FF",
          400: "#389CFF",
          500: "#0A84FF",
          600: "#0070E0",
          700: "#0058B3",
        },
        night: {
          950: "#000000",
          900: "#0B0B0D",
          800: "#1C1C1E",
          700: "#2C2C2E",
        },
        fluent: {
          50: "#EBF5FF",
          100: "#D6EBFF",
          500: "#0A84FF",
          600: "#0070E0",
          700: "#0058B3",
        },
      },
      fontFamily: {
        display: [
          "'SF Pro Display'",
          "-apple-system",
          "BlinkMacSystemFont",
          "'Manrope Variable'",
          "'Inter Variable'",
          "system-ui",
          "sans-serif",
        ],
        sans: [
          "'SF Pro Text'",
          "-apple-system",
          "BlinkMacSystemFont",
          "'Inter Variable'",
          "'Segoe UI Variable Text'",
          "system-ui",
          "sans-serif",
        ],
        mono: ["'SF Mono'", "'Cascadia Code'", "'JetBrains Mono'", "Consolas", "monospace"],
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgba(0, 0, 0, 0.04)",
        glass:
          "0 12px 32px -8px rgba(0, 0, 0, 0.08), 0 2px 8px -2px rgba(0, 0, 0, 0.04), inset 0 1px 0 0 rgba(255, 255, 255, 0.85)",
        "glass-dark":
          "0 16px 38px -10px rgba(0, 0, 0, 0.72), inset 0 1px 0 0 rgba(255, 255, 255, 0.09)",
        island:
          "0 22px 48px -10px rgba(0, 0, 0, 0.14), 0 4px 16px -2px rgba(10, 132, 255, 0.12), inset 0 1px 0 0 rgba(255, 255, 255, 0.9)",
        "island-dark":
          "0 26px 56px -10px rgba(0, 0, 0, 0.84), 0 4px 16px -2px rgba(10, 132, 255, 0.18), inset 0 1px 0 0 rgba(255, 255, 255, 0.11)",
      },
      transitionTimingFunction: {
        spring: "cubic-bezier(0.32, 0.72, 0, 1)",
      },
    },
  },
  plugins: [],
};
