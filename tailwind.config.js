/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: { neutral: { 750: '#333333', 850: '#1f1f1f' } },
      spacing: { 4.5: '1.125rem' },
      transitionDuration: { 250: '250ms', 400: '400ms' }
    }
  }
};
