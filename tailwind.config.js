import plugin from 'tailwindcss/plugin.js';
import { themeColors, themeStyles } from './src/theme/palette.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      ...themeColors,
      spacing: { 4.5: '1.125rem' },
      transitionDuration: { 250: '250ms', 400: '400ms' }
    }
  },
  plugins: [plugin(({ addBase }) => addBase(themeStyles()))]
};
