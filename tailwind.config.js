/** @type {import('tailwindcss').Config} */
// Design system (Dec 27, 2026): green / black / grey chrome cyberpunk.
// Legacy class names are remapped at the palette level so every panel
// shifts together: amber/orange render acid green, violet/purple/blue/
// pink render chrome grey, cyan renders emerald. Red stays red — it is
// the loss/danger semantic in a trading cockpit. New code should use
// lime/emerald/zinc names directly.
const acid = {
  50: '#f7fee7', 100: '#ecfccb', 200: '#d9f99d', 300: '#bef264',
  400: '#a3e635', 500: '#84cc16', 600: '#65a30d', 700: '#4d7c0f',
  800: '#3f6212', 900: '#365314', 950: '#1a2e05',
};
const chrome = {
  50: '#fafafa', 100: '#f4f4f5', 200: '#e4e4e7', 300: '#d4d4d8',
  400: '#a1a1aa', 500: '#71717a', 600: '#52525b', 700: '#3f3f46',
  800: '#27272a', 900: '#18181b', 950: '#09090b',
};
const emerald = {
  50: '#ecfdf5', 100: '#d1fae5', 200: '#a7f3d0', 300: '#6ee7b7',
  400: '#34d399', 500: '#10b981', 600: '#059669', 700: '#047857',
  800: '#065f46', 900: '#064e3b', 950: '#022c22',
};

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}', './private-collectibles/**/*.{html,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        amber: acid,
        orange: acid,
        yellow: acid,
        violet: chrome,
        purple: chrome,
        indigo: chrome,
        blue: chrome,
        sky: chrome,
        pink: chrome,
        fuchsia: chrome,
        cyan: emerald,
        teal: emerald,
      },
    },
  },
  plugins: [],
};
