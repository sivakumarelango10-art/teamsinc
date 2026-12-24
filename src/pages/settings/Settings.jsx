import React from 'react';
import { Check } from 'lucide-react';
import { CookieSettingsButton } from '../../components/common/CookieChoice';
import { LegalLinks } from '../../components/common/LegalLinks';
import { AiKeysSection } from '../../components/settings/AiKeysSection';
import { NotificationSettings } from '../../components/settings/NotificationSettings';
import { WorkspaceSettings } from '../../components/settings/WorkspaceSettings';
import { useAuth } from '../../hooks/useAuth';
import { useTheme } from '../../context/ThemeContext';
import { THEMES } from '../../theme/themes';

/** A small page in the theme's own colours. */
const Preview = ({ theme }) => (
  <span data-theme={theme} aria-hidden="true" className="flex h-28 gap-2 rounded-xl border border-neutral-800 bg-black p-2.5">
    <span className="flex w-1/4 flex-col gap-1.5 border-r border-neutral-800 pr-2">
      <span className="h-3 rounded bg-white" />
      <span className="h-1.5 w-4/5 rounded-full bg-neutral-600" />
      <span className="h-1.5 w-3/5 rounded-full bg-neutral-600" />
    </span>
    <span className="flex flex-1 flex-col justify-between rounded-lg border border-neutral-800 bg-neutral-950 p-2.5">
      <span className="space-y-1.5">
        <span className="block text-xs font-bold leading-none text-white">Aa</span>
        <span className="block h-1.5 w-4/5 rounded-full bg-neutral-500" />
      </span>
      <span className="flex items-center justify-between">
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">Active</span>
        <span className="h-4 w-9 rounded-md bg-white" />
      </span>
    </span>
  </span>
);

const Settings = () => {
  const { theme, chooseTheme } = useTheme();
  const { role } = useAuth();
  // The space below keeps the Copilot button off the last controls.
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 pb-20">
      <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
        <h2 id="appearance" className="text-lg font-bold text-white">Appearance</h2>
        <p className="mt-1 text-xs leading-relaxed text-neutral-400">Your choice applies at once, only to you, and on every device you sign in to.</p>
        <div role="radiogroup" aria-labelledby="appearance" className="mt-5 grid gap-4 sm:grid-cols-3">
          {THEMES.map(({ value, label, description }) => (
            <label key={value} className={'relative block cursor-pointer rounded-2xl border p-3 transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-white ' + (theme === value ? 'border-white' : 'border-neutral-800 hover:border-neutral-600')}>
              <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => chooseTheme(value)} className="sr-only" />
              <Preview theme={value} />
              <span className="mt-3 flex items-center justify-between text-sm font-bold text-white">{label}{theme === value && <Check className="h-4 w-4" aria-hidden="true" />}</span>
              <span className="mt-1 block text-xs leading-relaxed text-neutral-400">{description}</span>
            </label>
          ))}
        </div>
      </section>
      <NotificationSettings />
      <AiKeysSection />
      {['FOUNDER', 'ADMIN'].includes(role) && <WorkspaceSettings />}
      <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-white">Privacy</h2>
        <p className="mt-1 text-xs leading-relaxed text-neutral-400">What this device may store, and what TeamSinc does with your data.</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
          <CookieSettingsButton className="rounded-xl border border-neutral-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900" />
          <LegalLinks />
        </div>
      </section>
    </div>
  );
};

export default Settings;
