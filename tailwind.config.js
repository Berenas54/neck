/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Светлая палитра салона. Акцент — тёплый taupe со скриншотов.
        bg: '#F2F2F2',
        card: '#FFFFFF',
        accent: {
          DEFAULT: '#6E5854',
          dark: '#5A4642',
          light: '#8A736E',
          soft: '#F0EAE8',
        },
        ink: {
          DEFAULT: '#14100F',
          muted: '#8A8A8E',
          soft: '#B5B5BA',
        },
        line: '#EDEDED',
        chip: '#EFEFEF',
        danger: '#C2413B',
        success: '#3E8E63',
      },
      borderRadius: {
        card: '14px',
        pill: '10px',
      },
      boxShadow: {
        sheet: '0 -8px 32px rgba(0, 0, 0, 0.12)',
        bar: '0 -1px 0 #EDEDED',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
}
