/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070C17',
          900: '#0B1220',
          800: '#131E35',
        },
      },
    },
  },
  plugins: [],
};
