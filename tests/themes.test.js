import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import tailwind from 'tailwindcss/colors.js';
import { createTestDatabase } from './helpers/testDatabase.js';
import { FAMILIES, PALETTES, themeStyles } from '../src/theme/palette.js';
import { DEFAULT_THEME, THEMES } from '../src/theme/themes.js';

const DENIED = /permission denied|row-level security/i;

for (const liveLike of [false, true]) {
  describe(`Saved theme (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, founder, ann, ben;
    const save = (user, theme, owner = user) => t.as(user,
      `INSERT INTO public.user_settings (profile_id, theme) VALUES ($1, $2)
       ON CONFLICT (profile_id) DO UPDATE SET profile_id = EXCLUDED.profile_id, theme = EXCLUDED.theme`, [owner.id, theme]);
    const read = async (user) => (await t.as(user, 'SELECT profile_id, theme FROM public.user_settings')).rows;

    before(async () => {
      t = await createTestDatabase({ liveLike });
      founder = await t.createUser('Fay', 'FOUNDER');
      ann = await t.createUser('Ann');
      ben = await t.createUser('Ben');
    });
    after(() => t.close());

    it('keeps one choice per person, readable only by that person', async () => {
      for (const { value } of THEMES) await save(ann, value);
      await save(ben, 'dark');
      assert.deepEqual(await read(ann), [{ profile_id: ann.id, theme: THEMES.at(-1).value }]);
      assert.deepEqual(await read(ben), [{ profile_id: ben.id, theme: 'dark' }]);
      assert.deepEqual(await read(founder), [], 'settings are nobody else\'s business');
    });

    it('refuses unknown themes, other people\'s settings and visitors', async () => {
      await assert.rejects(save(ann, 'neon'), /check constraint/);
      await assert.rejects(save(ann, 'dark', founder), DENIED);
      await assert.rejects(save(founder, 'dark', ben), DENIED);
      await assert.rejects(t.as(ann, 'UPDATE public.user_settings SET profile_id = $1', [founder.id]), DENIED);
      await assert.rejects(t.as(null, 'SELECT 1 FROM public.user_settings'), DENIED);
    });

    it('stops with a deactivated account and goes with a deleted one', async () => {
      await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [ben.id]);
      assert.deepEqual(await read(ben), []);
      await t.query('DELETE FROM public.profiles WHERE id = $1', [ann.id]);
      assert.equal((await t.query('SELECT 1 FROM public.user_settings WHERE profile_id = $1', [ann.id])).rows.length, 0);
    });
  });
}

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const luminance = (color) => {
  const [r, g, b] = color.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one, two) => {
  const [low, high] = [luminance(rgb(one)), luminance(rgb(two))].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

describe('Theme colours', () => {
  it('offers the three themes, each with a palette', () => {
    assert.deepEqual(THEMES.map((theme) => theme.value), ['default', 'dark', 'light']);
    assert.deepEqual(Object.keys(PALETTES), ['default', 'dark', 'light']);
    assert.equal(DEFAULT_THEME, 'default');
  });

  it('leaves the default theme as it was', () => {
    const { neutral, text, tint } = PALETTES.default;
    assert.equal(neutral.black, '#000000');
    assert.equal(neutral.white, '#ffffff');
    assert.deepEqual([neutral[750], neutral[850]], ['#333333', '#1f1f1f']);
    for (const shade of [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]) assert.equal(neutral[shade], tailwind.neutral[shade]);
    for (const family of FAMILIES) {
      for (const [shade, hex] of [...Object.entries(text[family]), ...Object.entries(tint[family])]) assert.equal(hex, tailwind[family][shade], `${family}-${shade}`);
    }
  });

  it('gives every theme the same variables', () => {
    const names = Object.values(themeStyles()).map((block) => Object.keys(block).sort());
    assert.deepEqual(names[1], names[0]);
    assert.deepEqual(names[2], names[0]);
  });

  for (const theme of ['dark', 'light']) {
    it(`keeps text readable in ${theme}`, () => {
      const { neutral, text, tint } = PALETTES[theme];
      const surfaces = ['black', 950, 900, 850].map((shade) => [shade, neutral[shade]]);
      const check = (label, color, background, least = 4.5) => {
        const value = contrast(color, background);
        assert.ok(value >= least, `${label}: ${value.toFixed(2)} is below ${least}`);
      };
      for (const [surface, background] of surfaces) {
        for (const shade of ['white', 100, 200, 300, 400, 500]) check(`neutral-${shade} on ${surface}`, neutral[shade], background);
        check(`icons on ${surface}`, neutral[600], background, 3);
        for (const family of FAMILIES) for (const shade of [200, 300, 400]) check(`${family}-${shade} on ${surface}`, text[family][shade], background);
      }
      for (const family of FAMILIES) for (const shade of [200, 300]) check(`${family}-${shade} on its tint`, text[family][shade], tint[family][950]);
      check('white on hovered surfaces', neutral.white, neutral[700]);
      check('primary button', neutral.black, neutral.white);
      check('hovered primary button', neutral.black, neutral[200]);
    });
  }
});

describe('Pages follow the theme', () => {
  const files = fs.readdirSync('src', { recursive: true }).filter((file) => /\.jsx?$/.test(file)).map((file) => path.join('src', file));
  const strings = files.flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g)].map(([text]) => ({ file, text })));

  // Black and white swap places in the light theme; these would become unreadable or stop dimming the page.
  it('uses fixed colours on coloured buttons and behind dialogs', () => {
    const solid = /(?:^|[\s"'`])bg-(?:red|blue|emerald|amber|purple|violet|indigo|orange|sky|cyan|rose)-(?:400|500|600|700)(?:\/90)?(?=[\s"'`])/;
    const wrong = strings.filter(({ text }) => (solid.test(text) && /(?:^|[\s"'`])text-(?:white|black)(?=[\s"'`])/.test(text) && !/\$\{/.test(text))
      || (/fixed inset-0/.test(text) && /\bbg-black\/\d/.test(text)));
    assert.deepEqual(wrong.map(({ file, text }) => `${file}: ${text.slice(0, 120)}`), []);
  });
});
