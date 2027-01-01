import type { Config } from "tailwindcss";
// The sky look: violet ink on white glass, rose for anything you can press. Every text colour here was measured against
// the clouds behind it and passes 4.5:1, on a card and on the bare sky. Going any lighter breaks that.
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#e6e6fb",
        surface: "#ffffff",
        surface2: "#f4f2fc",
        line: "#e5e1f4",
        line2: "#cdc7e8",
        fg: "#2b2946",
        muted: "#4f4c74",
        dim: "#5f5c85",
        accent: "#a8266b",
        accent2: "#891c56",
        accentSoft: "#fdeaf2",
        ok: "#17775f",
        okSoft: "#dbf5ee",
        warn: "#935a00",
        warnSoft: "#fff0d8",
        blush: "#e0568f", // an outline under the pointer, never text
        grape: "#7056bf", // the second badge colour, next to the accent
        bad: "#c02b3f",
        badSoft: "#fde7ea",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "system-ui", "sans-serif"],
        // One voice across the app. The typewriter face is for receipts only, and lives in globals.css as --font-mono.
        mono: ["var(--font-sans)", "Inter", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "Instrument Serif", "Georgia", "serif"],
      },
      borderRadius: { sm: "6px", DEFAULT: "8px", md: "10px", lg: "14px", xl: "20px", "2xl": "26px" },
      boxShadow: {
        card: "0 1px 1px rgba(91,79,150,.05), 0 12px 32px -18px rgba(91,79,150,.32)",
        pop: "0 24px 56px -18px rgba(72,60,130,.42), 0 0 0 1px rgba(255,255,255,.7)",
        focus: "0 0 0 3px rgba(224,86,148,.24)",
      },
      keyframes: {
        sweep: { "0%": { transform: "translateX(-100%)" }, "100%": { transform: "translateX(300%)" } },
      },
      animation: { sweep: "sweep 1.6s ease-in-out infinite" },
    },
  },
  plugins: [],
} satisfies Config;
