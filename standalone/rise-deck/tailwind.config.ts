import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { deck: '#0A0A0B', chrome: '#1F1F23', executing: '#8B5CF6', escrow: '#F0B429', settled: '#22C55E', failed: '#EF4444' },
      fontFamily: { mono: ['JetBrains Mono', 'ui-monospace', 'monospace'], sans: ['Inter', 'system-ui', 'sans-serif'] }
    }
  }
} satisfies Config;
