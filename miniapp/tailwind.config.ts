import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--nc-bg)',
        surface: 'var(--nc-card)',
        ink: 'var(--nc-text)',
        muted: 'var(--nc-muted)',
        divider: 'var(--nc-line)',
        field: 'var(--nc-field-line)',
        tint: 'var(--nc-tint)',
        subdued: 'var(--nc-disabled)',
        accent: 'var(--nc-accent)',
        'on-accent': 'var(--nc-on-accent)',
        'accent-hover': 'var(--nc-accent-hover)',
        danger: 'var(--nc-danger)',
        'danger-line': 'var(--nc-danger-line)',
        success: 'var(--nc-success)',
        info: 'var(--nc-info)',
        warning: 'var(--nc-warning)',
        stopped: 'var(--nc-stopped)',
        occupied: 'var(--nc-occupied)',
        'danger-soft': 'color-mix(in srgb, var(--nc-danger) 13%, var(--nc-card))',
        'success-soft': 'color-mix(in srgb, var(--nc-success) 13%, var(--nc-card))',
        'info-soft': 'color-mix(in srgb, var(--nc-info) 13%, var(--nc-card))',
        'warning-soft': 'color-mix(in srgb, var(--nc-warning) 13%, var(--nc-card))',
        'occupied-soft': 'color-mix(in srgb, var(--nc-occupied) 13%, var(--nc-card))',
        'stopped-soft': 'color-mix(in srgb, var(--nc-stopped) 13%, var(--nc-card))',
      },
    },
  },
  plugins: [],
} satisfies Config;
