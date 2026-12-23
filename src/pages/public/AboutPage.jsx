import React from 'react';
import { Link } from 'react-router-dom';
import { FounderLink, SincLink } from '../../components/common/SincCredit';
import { CONTACT } from '../legal/legalDetails';
import { SINC } from './pageList';
import { FOCUS, Heading, Lead, LINK } from './parts';

const TEXT = 'text-[15px] leading-relaxed text-neutral-300';

/** The real app with invented people. Small screens get the picture of the app on a phone. */
const Shot = ({ name, alt, height = 1000, phoneHeight = 1200, isFirst = false }) => (
  <picture>
    <source media="(max-width: 639px)" srcSet={`/screens/${name}-phone.webp`} width="780" height={phoneHeight} />
    <img src={`/screens/${name}.webp`} alt={alt} width="1600" height={height} loading={isFirst ? 'eager' : 'lazy'} decoding="async" className="h-auto w-full rounded-xl border border-neutral-800" />
  </picture>
);

const DAY = [
  {
    time: '9:30', title: 'Attendance', shot: { name: 'attendance', alt: 'Dashboard of a member with a bar at the top: attendance is open, 4:55 minutes left, button Mark attendance' },
    text: 'The Founder opens attendance for everybody, for single people or for whole departments. Everybody who is expected sees a bar on every page and has five minutes to answer with a photo from the camera.',
    points: ['Opening attendance needs a second confirmation from the Founder.', 'If the camera is blocked or missing, the page says what to do.', 'Only the Founder can see the photos. No software compares faces.', 'Everybody sees their own history. The Founder and Admins see the figures and can download them.']
  },
  {
    time: '9:45', title: 'Daily plan', shot: { name: 'plan', alt: 'Daily plan with one card for each person: their department, their tasks for today and how much is done' },
    text: 'The Founder and Admins give out the work of the day. Each card is one person, with the tasks for that date and how much of them is done.',
    points: ['Members have their own page with today and tomorrow.', 'Late tasks stay in today until they are done.', 'When somebody is away, a task can be handed over. The other person has to accept it.']
  },
  {
    time: '10:00', title: 'Tasks', shot: { name: 'tasks', alt: 'Task list with six cards that show priority, department, person, due date and status, and filters above them' },
    text: 'A task has one responsible person, a priority and a due date. That person moves it from open to in progress to done, and the team sees the change right away.',
    points: ['A task can also be on hold, blocked or in review, so a problem is visible early.', 'A progress report says what is done, what is in the way and what comes next.', 'The list can be searched and filtered by status, priority, department and person.']
  },
  {
    time: '11:20', title: 'Chat', shot: { name: 'chat', alt: 'Team chat with a list of channels, groups and direct messages on the left and a conversation about a sign-up form on the right' },
    text: 'There is a channel for the whole team, one for the leadership, private groups, and chats between two people. Messages can carry files, voice messages, polls, shared notes and mentions.',
    points: ['A group has its own owner, admins and rules for who may write and invite.', 'A private chat, its files and its calls open only for its members.', 'Voice and video calls start from the chat and run in the browser, with screen sharing.']
  },
  {
    time: '14:05', title: 'Copilot', shot: { name: 'copilot', height: 938, alt: 'The Copilot after the sentence: Create a task for Ravi. It shows the new task with person, deadline and priority, marked as done' },
    text: 'Say what you need in your own words. The Copilot answers from live data, sends messages, and creates or changes tasks, projects, meetings and bug reports. It then shows what was done, what failed and why.',
    points: ['It has exactly your rights and sees no more than you do.', 'It asks first when several people are affected or a name fits more than one person.', 'It cannot change roles or accounts, delete data or change attendance.', 'You can add your own keys for Google Gemini, Groq and OpenRouter. They are stored encrypted and never shown again.']
  },
  {
    time: '15:00', title: 'Projects', shot: { name: 'project', alt: 'Page of the project New website: marked as at risk because 67 percent of the time is used and 40 percent of the tasks are done, with milestones below' },
    text: 'A project brings together a lead, a team, milestones, its tasks and its own chat. TeamSinc compares the time that has passed with the work that is done, and marks a project that falls behind.',
    points: ['The timeline shows tasks and milestones side by side.', 'The workload shows how much each person has to do.', 'In the showcase, the team posts pictures, videos and links about its results.']
  },
  {
    time: '15:30', title: 'Bug reports', shot: { name: 'bugs', alt: 'Bug reports with counters for open, assigned and resolved, and two reports with severity, steps and the person who reported them' },
    text: 'Whoever finds a problem describes it, with the steps and a screenshot. The Founder and Admins sort the reports and turn them into tasks.',
    points: ['AI can suggest the department that should look at it.', 'Members see what became of their own reports.']
  },
  {
    time: '16:30', title: 'Meetings', shot: { name: 'calendar', height: 1170, phoneHeight: 1240, alt: 'Calendar for one month with meetings such as a weekly review and a design review on their days' },
    text: 'The Founder and Admins plan meetings and invite people, who accept or decline. The calendar shows the whole month.',
    points: ['Everybody invited is notified, also when the time changes or the meeting is cancelled.', 'Attendance can be taken for any meeting.', 'Every meeting carries its link, so joining takes one click.']
  }
];

const PHONE = [
  ['phone-plan', 'Your own daily plan, in the Default theme', 'Daily plan of one member on a phone, with one task for today and nothing planned for tomorrow'],
  ['phone-chat', 'The team chat, in the Dark theme', 'Team chat on a phone in dark grey, with messages about a sign-up form'],
  ['phone-copilot', 'The Copilot, in the Light theme', 'Copilot on a phone in light colours, answering the question what is late with a small table']
];

const ROLES = [
  ['Founder', 'Runs the workspace. Manages people and departments, opens attendance, reads the reports, and can do everything an Admin can.'],
  ['Admin', 'Plans the work. Registers people, creates tasks, projects, daily plans and meetings, and sorts bug reports.'],
  ['Founding Advisor', 'Follows the work of the whole team and advises. Sees tasks and projects without managing them.'],
  ['Member', 'Works on their own tasks and daily plan, reports progress and problems, and takes part in projects, chats and meetings.']
];

const Block = ({ id, title, children }) => (
  <section aria-labelledby={id} className="grid gap-5 border-t border-neutral-800 py-10 lg:grid-cols-[13rem_1fr] lg:gap-10">
    <Heading id={id}>{title}</Heading>
    <div className={`max-w-2xl space-y-4 ${TEXT}`}>{children}</div>
  </section>
);

const ON_THIS_PAGE = [['day', 'What a day looks like'], ['phone', 'On the phone'], ['roles', 'Four roles'], ['private', 'What stays private'], ['built', 'How it is built'], ['contact', 'Contact']];

/** Explains the whole app. The start page is only the sign-in screen. */
const About = () => (
  <>
    <Lead title="About TeamSinc">TeamSinc is the workspace that the SINC team builds for itself. Tasks, daily plans, projects, meetings, attendance and chat sit next to each other, so nobody has to ask where something is.</Lead>
    <nav aria-label="On this page" className="mt-8">
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {ON_THIS_PAGE.map(([id, label]) => <li key={id}><a href={`#${id}`} className={`text-neutral-300 underline-offset-4 hover:text-white hover:underline ${FOCUS}`}>{label}</a></li>)}
      </ul>
    </nav>

    <figure className="mb-16 mt-12 sm:mb-20">
      <Shot name="overview" isFirst alt="Dashboard of an Admin: numbers of tasks by status, shortcuts to the parts of the app, and the latest tasks" />
      <figcaption className="mt-3 text-sm text-neutral-400">The dashboard of an Admin. All pictures on this page show the real app. The people, projects and messages in them are invented.</figcaption>
    </figure>

    <Block id="sinc" title="A product of SINC">
      <p><SincLink />, the {SINC.fullName}, is a technology community in Bengaluru where developers, designers and founders build together. TeamSinc is the workspace of its team. To learn about the community or to join it, visit <SincLink>sincommunity.in</SincLink>.</p>
    </Block>
    <Block id="founder" title="Founder and development">
      <p><FounderLink /> is the founder of SINC. TeamSinc is developed by {SINC.founder.name} and SINC.</p>
    </Block>
    <Block id="who" title="Who it is for">
      <p>TeamSinc is used inside SINC. It is not sold, and there is no public sign-up or price list. If you were invited, <Link to="/login" reloadDocument className={LINK}>sign in</Link> with the Google account you were registered with.</p>
    </Block>

    <section aria-labelledby="day" className="border-t border-neutral-800 pt-16 sm:pt-20">
      <Heading id="day">What a day looks like</Heading>
      <p className={`mt-3 max-w-2xl ${TEXT}`}>One working day shows every part of the app. The <Link to="/features" className={LINK}>features page</Link> lists the details.</p>
      <ol className="mt-10">
        {DAY.map(({ time, title, text, points, shot }) => (
          <li key={time} className="grid gap-x-10 gap-y-4 border-t border-neutral-800 py-10 lg:grid-cols-[13rem_1fr] lg:py-14">
            <p className="font-[Outfit] text-5xl font-medium tabular-nums leading-none tracking-tight text-white lg:text-6xl">{time}</p>
            <div>
              <h3 className="text-xl font-semibold text-white">{title}</h3>
              <p className={`mt-2 max-w-2xl ${TEXT}`}>{text}</p>
              <ul className={`mb-7 mt-4 max-w-2xl list-disc space-y-1.5 pl-5 marker:text-neutral-500 ${TEXT}`}>
                {points.map((point) => <li key={point}>{point}</li>)}
              </ul>
              <Shot {...shot} />
            </div>
          </li>
        ))}
      </ol>
    </section>

    <section aria-labelledby="phone" className="border-t border-neutral-800 py-16 sm:py-20">
      <Heading id="phone">On the phone</Heading>
      <p className={`mt-3 max-w-2xl ${TEXT}`}>The same app runs in the browser of a phone and can be added to the home screen. Notifications arrive in the app and, if you allow it, as push messages. Everybody chooses one of three themes.</p>
      <ul className="mt-10 grid gap-10 sm:grid-cols-3 sm:gap-6 lg:gap-10">
        {PHONE.map(([name, caption, alt]) => (
          <li key={name}>
            <figure className="mx-auto max-w-[17rem]">
              <img src={`/screens/${name}.webp`} alt={alt} width="640" height="1385" loading="lazy" decoding="async" className="h-auto w-full rounded-3xl border border-neutral-800" />
              <figcaption className="mt-3 text-sm text-neutral-400">{caption}</figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </section>

    <section aria-labelledby="roles" className="grid gap-5 border-t border-neutral-800 py-10 lg:grid-cols-[13rem_1fr] lg:gap-10">
      <Heading id="roles">Four roles</Heading>
      <dl className="divide-y divide-neutral-800">
        {ROLES.map(([name, text]) => (
          <div key={name} className="grid gap-1 py-4 first:pt-0 last:pb-0 sm:grid-cols-[11rem_1fr]">
            <dt className="font-semibold text-white">{name}</dt>
            <dd className={TEXT}>{text}</dd>
          </div>
        ))}
      </dl>
    </section>

    <Block id="private" title="What stays private">
      <p>The server and the database check every request against the role and the groups of the person. Access ends at once when an account is deactivated.</p>
      <p>Connections are encrypted, and personal AI keys are encrypted again before they are stored. In their profile, people decide who sees their phone number, links, background and resume.</p>
      <p>Everything behind the sign-in is kept out of search engines. The <Link to="/privacy" className={LINK}>privacy notice</Link> says what is stored and who else handles it.</p>
    </Block>
    <Block id="built" title="How it is built">
      <p>The pages are written in React and run in the browser. The server uses Node.js and Express. Both are on Vercel.</p>
      <p>Supabase, in Tokyo, provides the PostgreSQL database, the sign-in with Google, the storage for files, and the connection that shows changes on every open screen without reloading.</p>
      <p>AI requests go to Google Gemini, Groq or OpenRouter, depending on what the person chose. The code is public on <a href="https://github.com/sivakumarelango10-art/teamsinc" className={LINK}>GitHub</a>.</p>
    </Block>
    <Block id="contact" title="Contact">
      {CONTACT.startsWith('[')
        ? <p>People with an account can ask the Founder or an Admin in the chat, or send a bug report from the app.</p>
        : <p>Write to {CONTACT}. People with an account can also ask the Founder or an Admin in the chat.</p>}
    </Block>
  </>
);

export default About;
