import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import BrandLogo from '../../components/common/BrandLogo';
import { CookieSettingsButton } from '../../components/common/CookieChoice';
import { DemoBar } from '../../components/common/DemoBar';
import { LegalLinks } from '../../components/common/LegalLinks';
import { SincCredit } from '../../components/common/SincCredit';
import { CONTACT, IS_DRAFT, JURISDICTION, LAST_UPDATED, ORGANISATION, PHOTO_RETENTION } from './legalDetails';

const Value = ({ children }) => (children.startsWith('[') ? <mark className="rounded bg-amber-500/20 px-1 text-amber-300">{children}</mark> : children);

const Part = ({ title, children }) => (
  <section className="space-y-3">
    <h2 className="text-lg font-bold text-white">{title}</h2>
    {children}
  </section>
);

const List = ({ items }) => (
  <ul className="list-disc space-y-2 pl-5 marker:text-neutral-500">
    {items.map(([name, text]) => <li key={name}><strong className="font-semibold text-white">{name}:</strong> {text}</li>)}
  </ul>
);

const Terms = () => (
  <>
    <Part title="Who these terms are between">
      <p>TeamSinc is a team workspace run by <Value>{ORGANISATION}</Value> (“we”). These terms apply to everybody who has an account.</p>
    </Part>
    <Part title="Who may use it">
      <p>Only people whom the organisation has registered. You cannot create an account yourself. An account belongs to one person and must not be shared.</p>
    </Part>
    <Part title="Keeping your account safe">
      <p>You sign in with your Google account, so protect that account and turn on its two-step verification. Tell us at once if somebody else may have used your account, or if you lost a device you were signed in on.</p>
    </Part>
    <Part title="What is not allowed">
      <p>Do not look for ways around access rules, use data for anything but your work, upload harmful or unlawful files, harass others, mark attendance for another person, or record a call without telling everybody in it.</p>
      <p>You can report a message, a profile or a Copilot answer that breaks these rules. The Founder and Admins decide about it.</p>
    </Part>
    <Part title="AI features">
      <p>The Copilot and the resume reader use outside AI services. Their answers can be wrong or incomplete. Check them before you rely on them, above all for decisions about people. The Copilot sends messages and creates or changes tasks, projects, meetings and bug reports in your name when you ask it to. It asks first when several people are affected or something is unclear. You are responsible for what you ask it to do.</p>
      <p>If you add your own AI key, the terms and prices of that provider apply to you.</p>
    </Part>
    <Part title="Content and rights">
      <p>The software and its design belong to us or to our licensors. What you write or upload for work is used to run the workspace. Only upload what you are allowed to share.</p>
    </Part>
    <Part title="Outside services">
      <p>TeamSinc depends on other companies, named in the <Link to="/privacy" className="text-white underline underline-offset-4">privacy notice</Link>. When one of them fails, parts of TeamSinc may not work. We do not promise uninterrupted service.</p>
    </Part>
    <Part title="Ending access">
      <p>The organisation can deactivate an account when somebody leaves, or when these terms are broken. A deactivated account cannot read or change anything. Work you contributed stays in the workspace.</p>
    </Part>
    <Part title="Law and contact">
      <p>Governing law: <Value>{JURISDICTION}</Value>. Questions: <Value>{CONTACT}</Value>.</p>
    </Part>
  </>
);

const Privacy = () => (
  <>
    <Part title="Who is responsible">
      <p><Value>{ORGANISATION}</Value>. Contact for privacy: <Value>{CONTACT}</Value>.</p>
    </Part>
    <Part title="What we store">
      <List items={[
        ['Account', 'your name, e-mail address, role, departments, and when you were last active.'],
        ['Profile', 'what you choose to add, such as a picture, phone number, education, experience and resume. You decide who sees each part.'],
        ['Work', 'tasks, daily plans, projects, bug reports, meetings, notes and polls.'],
        ['Joining and leaving', 'your first and last day, the steps in between, equipment you were given, and documents you hand in. Only you, the Founder and Admins can open those documents.'],
        ['Clients', 'names and contact details of the people at a client, notes about conversations, deals, and what was shared with them. Those who look after the client, the Founder and Admins can read it. A client who signs in to the portal sees only what was shared with their own organisation, and the names of the people who look after them.'],
        ['Skills and learning', 'skills with your own rating, the level and note of a manager, certificates, and how far you are with learning paths. Everybody in the workspace sees the skill and its level. The rest is for you, the manager of your department, the Founder and Admins.'],
        ['Expenses', 'what you paid for the work, the receipts, the decision and when you got the money back. A draft is only for you. After you send it, the manager of the department, the owner of the project, those who decide, the Founder and Admins can read it. We store no bank or card details.'],
        ['Leave, time and requests', 'your leave and its reason, working hours, the time you record yourself, timesheets, requests and their decisions. Colleagues see that you are away, not why. Nothing records what you do on your device.'],
        ['Knowledge, goals and incidents', 'articles and their versions, comments, which articles you opened, what was searched for (counted without your name), goals, check-ins and reports of incidents.'],
        ['Recognition and surveys', 'thanks, suggestions and answers. Anonymous suggestions and answers are stored without your name and without a time. We only keep that you took part in a survey, so that nobody answers twice.'],
        ['Automations', 'rules, what started them and what they did.'],
        ['Connected services', 'when you connect Gmail, Google Calendar, Google Drive or GitHub: the account, the rights you gave, the encrypted access, and when it was used for what. The content of emails, events and files is shown to you and not stored, unless you import or save it yourself. Your personal connection is never open to anybody else.'],
        ['Messages', 'chats, voice messages and files, which the members of that chat can open.'],
        ['Reports of content', 'who reported what and why, with a copy of the message or Copilot answer, and the decision. The Founder and Admins can read it, except the person it is about. You can read the reports you sent.'],
        ['Attendance', 'when you were asked and answered, your photo, and the decision of the Founder. Only the Founder can open the photo after you have marked your attendance. No software compares faces.'],
        ['Notifications', 'the address your browser gives us for push messages, with the name of the browser, if you turn them on.'],
        ['AI use', 'which model answered, when, and how much was used. Copilot chats are not saved. What the Copilot did for you is recorded: the kind of action, its target, the result and the time, but not the text of messages. Your own AI keys are stored encrypted and never shown again.'],
        ['Problems', 'errors and slow requests, after e-mail addresses, ids and tokens were removed.']
      ]} />
    </Part>
    <Part title="Why we use it">
      <p>To run the workspace, organise work, confirm attendance, keep accounts safe and fix problems. We do not sell data or show advertising. The legal basis depends on the country and on your relationship with the organisation. We follow <Value>{JURISDICTION}</Value>.</p>
    </Part>
    <Part title="Who else handles data">
      <List items={[
        ['Supabase', 'database, sign-in and files, stored in Tokyo, Japan.'],
        ['Vercel', 'runs the website and its server, and counts page visits if you allow it. Server logs contain technical data such as IP addresses.'],
        ['Google', 'confirms who you are when you sign in, delivers the fonts of the page and helps calls to connect. It receives your IP address for this.'],
        ['Google Gemini, Groq and OpenRouter', 'answer AI requests. They receive your question and the workspace data needed for the answer, or your resume when you ask to read it.'],
        ['Google and GitHub, when you connect them', 'receive what you or your automations do there, for example an email you send. TeamSinc uses what it reads there only for what you asked for, never for advertising or to train AI models. If you ask the Copilot about it, the AI provider receives the part needed for the answer.'],
        ['MCP servers', 'services that the Founder or an Admin added. They receive what somebody enters when a tool is used.'],
        ['The maker of your browser', 'delivers push messages.'],
        ['Resend', 'delivers e-mails that automations send, only if this workspace has set up e-mail. It receives the address and the text.'],
        ['People in a call', 'calls run directly between devices where possible, so the others can see your IP address.']
      ]} />
      <p>Some of these companies work outside your country.</p>
    </Part>
    <Part title="How long we keep it">
      <p>Work, messages and attendance stay until somebody deletes them or the organisation closes the workspace. Deleting a message, a meeting or a picture also deletes its files. If a message was reported, the copy in the report stays until 90 days after the decision. Attendance photos: <Value>{PHOTO_RETENTION}</Value>. Deactivating an account does not delete what the person contributed.</p>
    </Part>
    <Part title="Your choices and rights">
      <p>You can change or delete your profile, decide who sees it, turn off notifications, remove your AI keys and change your <Link to="/cookies" className="text-white underline underline-offset-4">cookie settings</Link> yourself. To get a copy of your data, or to have it corrected or deleted, write to the contact above. Depending on where you live you may have further rights, including a complaint to a data protection authority.</p>
    </Part>
    <Part title="Security">
      <p>Connections are encrypted. Every request is checked against your role, and files of private chats open only for their members. No system is completely safe, so please report anything that looks wrong.</p>
    </Part>
  </>
);

const STORED = [
  ['Your session', 'Local storage, “sb-…-auth-token”', 'Keeps you signed in.', 'Until you sign out'],
  ['Theme', 'Local storage, “teamsync_theme”', 'Shows the colours you chose without a flash.', 'Until you clear it'],
  ['Notification device', 'Local storage, “teamsync_device_id” and “teamsync_push_sub_endpoint”', 'Sends push messages to this browser once.', 'The address goes when you sign out, the id when you clear it'],
  ['Closed notification question', 'Local storage, “teamsync_push_prompt_dismissed”', 'Does not ask you again.', 'Until you clear it'],
  ['Cookie choice', 'Local storage, “teamsync_cookie_choice”', 'Remembers what you chose here, and when.', 'Until you clear it, or this page changes'],
  ['Page you wanted', 'Session storage, “teamsync_wanted_path”', 'Opens the page you wanted once you have signed in.', 'Until you are signed in, or close the tab'],
  ['Reload marker', 'Session storage, “teamsync_reload_…” and “teamsync_preload_reload”', 'Stops the page from reloading again and again after an update.', 'Up to 30 seconds'],
  ['Offline page', 'Cache storage, “teamsinc-offline-…”', 'Shows a page of TeamSinc when there is no internet. It holds no data of yours.', 'Until you clear it']
];

const Cookies = () => (
  <>
    <Part title="In short">
      <p>TeamSinc itself sets no cookies. It keeps a few entries in the storage of your browser. All but the page statistics are necessary for something you use. While you sign in, Google and Supabase use cookies on their own addresses.</p>
      <CookieSettingsButton className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-neutral-200" />
    </Part>
    <Part title="Necessary entries">
      <dl className="divide-y divide-neutral-800 border-y border-neutral-800">
        {STORED.map(([name, place, purpose, duration]) => (
          <div key={name} className="grid gap-1 py-4 sm:grid-cols-3 sm:gap-6">
            <dt className="font-semibold text-white">{name}</dt>
            <dd className="space-y-1 sm:col-span-2">
              <p>{purpose}</p>
              <p className="break-words text-xs text-neutral-400">{place}. {duration}.</p>
            </dd>
          </div>
        ))}
      </dl>
    </Part>
    <Part title="Page statistics, only if you agree">
      <p>Vercel Web Analytics counts which kinds of pages are opened, with the country, browser and device type. We remove ids and searches from the address first. It sets no cookie, and nothing is loaded or sent before you agree. You can withdraw your agreement at any time with the button above.</p>
      <p>If your browser sends the “Global Privacy Control” signal, we take it as a no and do not ask.</p>
    </Part>
  </>
);

const PAGES = {
  terms: { title: 'Terms of use', Content: Terms },
  privacy: { title: 'Privacy notice', Content: Privacy },
  cookies: { title: 'Cookies and storage', Content: Cookies }
};

const LegalPages = ({ page }) => {
  const { title, Content } = PAGES[page];
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} | TeamSinc`;
    window.scrollTo(0, 0);
    return () => { document.title = previous; };
  }, [title]);

  return (
    <div className="min-h-screen bg-black text-neutral-300">
      <DemoBar />
      <header className="border-b border-neutral-800">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
          <Link to="/" aria-label="TeamSinc start page"><BrandLogo size="default" /></Link>
          <LegalLinks />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-10 px-5 pb-40 pt-10 text-[15px] leading-relaxed">
        <div className="space-y-3">
          <h1 className="text-3xl font-bold text-white">{title}</h1>
          <p className="text-sm text-neutral-400">Last updated {LAST_UPDATED}</p>
          {IS_DRAFT && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-neutral-200">
              This is a draft. It describes how TeamSinc works today, but the marked details are still missing and a lawyer has not checked it.
            </p>
          )}
        </div>
        <Content />
        <SincCredit className="border-t border-neutral-800 pt-6 text-sm" />
      </main>
    </div>
  );
};

export default LegalPages;
