/**
 * The colours behind Tailwind's class names, per theme. Pages keep using bg-neutral-900 or
 * text-emerald-400; tailwind.config.js points those at CSS variables that change with
 * <html data-theme="...">. Any element can carry data-theme to keep a theme for its content.
 *
 * In the light theme black and white swap, so use always-black and always-white for what must not
 * change: text on coloured buttons, and layers over photos, videos and the page behind a dialog.
 */
import tailwind from 'tailwindcss/colors.js';

export const FAMILIES = ['red', 'orange', 'amber', 'emerald', 'sky', 'cyan', 'blue', 'indigo', 'violet', 'purple', 'rose'];

const TEXT_SHADES = [100, 200, 300, 400, 500];
const TINT_SHADES = [700, 800, 900, 950]; // backgrounds and borders of notices and badges

/** { family: { shade: hex } }, taking each shade's colour from the shade `from` names. */
const pick = (shades, from) => Object.fromEntries(FAMILIES.map((family) => [
  family, Object.fromEntries(shades.map((shade) => [shade, tailwind[family][from[shade] || shade]]))
]));

const darkColours = { tick: { sent: '#8696a0', read: '#53bdeb' },  text: pick(TEXT_SHADES, {}), tint: pick(TINT_SHADES, {}) };

const softText = pick(TEXT_SHADES, { 500: 400 });
const lightText = pick(TEXT_SHADES, { 100: 950, 200: 900, 300: 800, 400: 700, 500: 800 });

export const PALETTES = {
  default: {
    scheme: 'dark',
    neutral: { ...tailwind.neutral, 750: '#333333', 850: '#1f1f1f', black: '#000000', white: '#ffffff' },
    ...darkColours
  },
  dark: {
    scheme: 'dark',
    neutral: {
      black: '#1b1b1d', 950: '#222225', 900: '#2a2a2d', 850: '#313135', 800: '#3b3b40', 750: '#45454a', 700: '#505056',
      600: '#909098', 500: '#a3a3aa', 400: '#b8b8be', 300: '#d0d0d5', 200: '#e0e0e4', 100: '#ededf0', 50: '#f6f6f8', white: '#fafafa'
    },
    text: { ...softText, indigo: { ...softText.indigo, 400: '#8f9bfa' }, red: { ...softText.red, 400: '#fb9292' } }, // the originals are too dim on grey
    tint: darkColours.tint,
    tick: darkColours.tick
  },
  light: {
    scheme: 'light',
    neutral: {
      black: '#ffffff', 950: '#fafafa', 900: '#f4f4f4', 850: '#ededed', 800: '#e2e2e2', 750: '#d9d9d9', 700: '#cfcfcf',
      600: '#707070', 500: '#666666', 400: '#525252', 300: '#404040', 200: '#2e2e2e', 100: '#1f1f1f', 50: '#141414', white: '#0a0a0a'
    },
    text: { ...lightText, orange: { ...lightText.orange, 400: tailwind.orange[800] }, amber: { ...lightText.amber, 400: tailwind.amber[800] } },
    tint: pick(TINT_SHADES, { 700: 400, 800: 300, 900: 200, 950: 100 }),
    tick: { sent: '#5f6f79', read: '#0b76b5' } // ticks of chat messages
  }
};

const channels = (hex) => {
  const full = hex.length === 4 ? hex.replace(/\w/g, '$&$&') : hex;
  return [1, 3, 5].map((at) => parseInt(full.slice(at, at + 2), 16)).join(' ');
};
const flatten = (prefix, scale) => Object.fromEntries(Object.entries(scale).map(([shade, hex]) => [`--${prefix}-${shade}`, channels(hex)]));

/** CSS rules that set every variable. */
export function themeStyles() {
  return Object.fromEntries(Object.entries(PALETTES).map(([name, { scheme, neutral, text, tint, tick }]) => [
    name === 'default' ? ':root, [data-theme="default"]' : `[data-theme="${name}"]`,
    Object.assign({ 'color-scheme': scheme }, flatten('neutral', neutral), flatten('tick', tick),
      ...FAMILIES.flatMap((family) => [flatten(`text-${family}`, text[family]), flatten(`tint-${family}`, tint[family])]))
  ]));
}

const variables = (prefix, shades) => Object.fromEntries(shades.map((shade) => [shade, `rgb(var(--${prefix}-${shade}) / <alpha-value>)`]));
const forFamilies = (prefix, shades) => Object.fromEntries(FAMILIES.map((family) => [family, variables(`${prefix}-${family}`, shades)]));
const { black, white, ...neutral } = variables('neutral', Object.keys(PALETTES.default.neutral));

/** For theme.extend in tailwind.config.js. */
export const themeColors = {
  colors: { black, white, neutral, 'always-black': '#000000', 'always-white': '#ffffff', ...forFamilies('tint', TINT_SHADES) },
  textColor: { ...forFamilies('text', TEXT_SHADES), tick: variables('tick', ['sent', 'read']) }
};
