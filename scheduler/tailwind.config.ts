import type { Config } from 'tailwindcss';

// Same setup as cms-web (tlis.sk/dashboard): Inter via next/font, default Tailwind grays, TLIS red #96120F.
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui', 'sans-serif'] },
      colors: { tlis: '#96120F' },
    },
  },
  plugins: [],
} satisfies Config;
