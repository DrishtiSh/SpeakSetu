/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // "Setu teal" — brand-600 is the exact brand hex (#0F766E).
        brand: {
          50: "#f0faf9",
          100: "#ddf3f1",
          200: "#aef5ef",
          300: "#77eee5",
          400: "#38e6d8",
          500: "#17b5a9",
          600: "#0f766e",
          700: "#0d645d",
          800: "#0a4d48",
          900: "#073633",
          950: "#04201e",
        },
        // "Saffron" accent — exactly Tailwind's amber-500.
        accent: {
          50: "#fffbeb",
          100: "#fef3c7",
          200: "#fde68a",
          300: "#fcd34d",
          400: "#fbbf24",
          500: "#f59e0b",
          600: "#d97706",
          700: "#b45309",
          800: "#92400e",
          900: "#78350f",
          950: "#451a03",
        },
        // Neutral scale interpolated between the brand's "Mist" (50) and
        // "Deep ink" (950) surface colors, so text/borders stay on-tint
        // instead of the generic blue-grey of an off-the-shelf neutral.
        ink: {
          50: "#E6F4F1",
          100: "#e6efee",
          200: "#d4dedc",
          300: "#bac5c3",
          400: "#9aa7a5",
          500: "#7b8a88",
          600: "#61706e",
          700: "#4d5c5a",
          800: "#354643",
          900: "#1f3330",
          950: "#0B1F1E",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        display: ["Baloo 2", "Inter", "-apple-system", "sans-serif"],
      },
      boxShadow: {
        soft: "0 1px 2px rgba(11, 31, 30, 0.05), 0 4px 16px -4px rgba(11, 31, 30, 0.10)",
        popover: "0 8px 24px -4px rgba(11, 31, 30, 0.22)",
      },
      keyframes: {
        "pulse-ring": {
          "0%": { boxShadow: "0 0 0 0 rgba(244, 63, 94, 0.45)" },
          "70%": { boxShadow: "0 0 0 8px rgba(244, 63, 94, 0)" },
          "100%": { boxShadow: "0 0 0 0 rgba(244, 63, 94, 0)" },
        },
        "fade-in": {
          from: { opacity: 0, transform: "translateY(4px)" },
          to: { opacity: 1, transform: "translateY(0)" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-8px)" },
        },
        "rise-fade": {
          "0%": { transform: "translateY(0) scale(1)", opacity: 1 },
          "100%": { transform: "translateY(-90px) scale(1.4)", opacity: 0 },
        },
      },
      animation: {
        "pulse-ring": "pulse-ring 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "fade-in": "fade-in 0.2s ease-out",
        float: "float 5s ease-in-out infinite",
        "rise-fade": "rise-fade 1.8s ease-out forwards",
      },
      backgroundImage: {
        "grid-light":
          "linear-gradient(to right, rgb(11 31 30 / 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgb(11 31 30 / 0.06) 1px, transparent 1px)",
      },
    },
  },
  plugins: [],
};
