import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        cyber: {
          bg:      "#030712",
          panel:   "#0a0f1e",
          border:  "#1a2540",
          accent:  "#00d4ff",
          green:   "#00ff88",
          red:     "#ff3366",
          yellow:  "#ffcc00",
          purple:  "#a855f7",
          glow:    "rgba(0, 212, 255, 0.15)",
        },
      },
      fontFamily: {
        mono: ["JetBrains Mono", "Fira Code", "Consolas", "monospace"],
      },
      animation: {
        "pulse-glow":  "pulseGlow 2s ease-in-out infinite",
        "scan-line":   "scanLine 3s linear infinite",
        "ticker":      "ticker 20s linear infinite",
        "fade-in":     "fadeIn 0.3s ease-in",
        "slide-up":    "slideUp 0.3s ease-out",
        "number-flip": "numberFlip 0.4s ease-out",
      },
      keyframes: {
        pulseGlow: {
          "0%, 100%": { boxShadow: "0 0 5px rgba(0,212,255,0.3)" },
          "50%":      { boxShadow: "0 0 20px rgba(0,212,255,0.8), 0 0 40px rgba(0,212,255,0.3)" },
        },
        scanLine: {
          "0%":   { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100%)" },
        },
        ticker: {
          "0%":   { transform: "translateX(0)" },
          "100%": { transform: "translateX(-50%)" },
        },
        fadeIn: {
          "0%":   { opacity: "0" },
          "100%": { opacity: "1" },
        },
        slideUp: {
          "0%":   { transform: "translateY(10px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        numberFlip: {
          "0%":   { transform: "translateY(-10px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
      },
      backgroundImage: {
        "grid-cyber": "linear-gradient(rgba(0,212,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(0,212,255,0.05) 1px, transparent 1px)",
        "gradient-cyber": "linear-gradient(135deg, #030712 0%, #0a0f1e 50%, #030712 100%)",
      },
      backgroundSize: {
        "grid": "40px 40px",
      },
      boxShadow: {
        "cyber":    "0 0 20px rgba(0,212,255,0.2), inset 0 0 20px rgba(0,212,255,0.05)",
        "cyber-sm": "0 0 10px rgba(0,212,255,0.15)",
        "green":    "0 0 15px rgba(0,255,136,0.3)",
        "red":      "0 0 15px rgba(255,51,102,0.3)",
      },
    },
  },
  plugins: [],
};

export default config;
