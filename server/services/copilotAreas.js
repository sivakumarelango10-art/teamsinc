/**
 * The AI chooses better and answers faster with few tools. The tools of a module are added when the words of the person point
 * to it, and the AI can open any other area itself with `open_area`. This decides only what is offered, never what is allowed.
 */
import { input, oneOf, text } from './copilotInput.js';

const AREAS = {
  leave: [/\b(leaves?|vacations?|holidays?|days? off|time off|sick|absen\w*|availab\w*|away|out of office|work(ing)? from home|wfh|remote)\b/i, 'leave, holidays and who is available'],
  time: [/\b(timers?|time ?sheets?|time track\w*|track\w* time|log(ged)? (time|hours?|\d)|hours|minutes|billable|weekly report)\b/i, 'timer, recorded hours and timesheets'],
  capacity: [/\b(capacit\w*|work ?loads?|over ?load\w*|over ?allocat\w*|over ?book\w*|free time|has time|availab\w*|busy|who (can|could) (take|do)|suggest\w*)\b/i, 'workload, free capacity and who could take a task'],
  knowledge: [/\b(knowledge|articles?|documentation|docs?|guides?|polic(y|ies)|process(es)?|procedures?|how (do|to|does|can)|onboarding|outdated|handbook|wiki)\b/i, 'the knowledge base: how things are done here'],
  goals: [/\b(goals?|okrs?|objectives?|key results?|targets?|at risk|check-?ins?|quarter\w*)\b/i, 'goals (OKRs), key results and check-ins'],
  meetings: [/\b(meetings?|minutes|agendas?|decisions?|decided|action items?|follow-?ups?|notes?)\b/i, 'notes, decisions and action items of meetings'],
  requests: [/\b(requests?|approv\w*|reject\w*|req-?\d+|budget|equipment|purchase|access|transfer)\b/i, 'requests and approvals'],
  incidents: [/\b(incidents?|inc-?\d+|outages?|down|post-?mortems?|root cause|severity|p[0-3]|deploy\w*)\b/i, 'incidents of the app and services'],
  recognition: [/\b(kudos|recogni\w*|appreciat\w*|thanks?|praise|surveys?|celebrat\w*)\b/i, 'recognition and surveys'],
  services: [/\b(e-?mails?|gmail|inbox|mailbox|google|calendars?|events?|drive|documents?|files?|github|repo(sitor(y|ies))?|commits?|issues?|workflow runs?|mcp|connectors?|connections?|integrations?)\b/i, 'Gmail, Google Calendar and Meet, Google Drive, GitHub and tools of MCP servers'],
  lifecycle: [/\b(on-?boarding|off-?boarding|join(s|ed|ing|ers?)?|leaving|leaver|resign\w*|new (member|hire|colleague)s?|first (day|week)|last day|hand-?over|mentors?|checklists?)\b/i, 'people who join or leave, their checklists and the handover'],
  clients: [/\b(clients?|customers?|crm|deals?|leads?|pipeline|proposals?|negotiat\w*|follow-?ups?|contacts?)\b/i, 'clients, deals, notes about conversations and follow-ups'],
  learning: [/\b(skills?|learn\w*|certificat\w*|certifi(ed|cations?)|courses?|trainings?|expert\w*|knows?|missing|gaps?|mentors?)\b/i, 'skills, what teams are missing, certificates and learning paths'],
  expenses: [/\b(expenses?|receipts?|reimburs\w*|paid|pay back|spent|spend\w*|budgets?|costs?)\b/i, 'expenses, receipts, money to be paid back and budgets'],
  overview: [/\b(briefing|overview|organi[sz]ation\w*|company|leadership|daily report|risks?|what (has )?changed|status of everything)\b/i, 'the overview of the whole organization, for the leadership'],
  automation: [/\b(automat\w*|workflows?|whenever|every (day|week|month|monday|tuesday|wednesday|thursday|friday)|triggers?|runs?|each time)\b/i, 'automations: rules that work by themselves']
};
const NAMES = Object.keys(AREAS);

/** The areas that the person wrote about. */
export const areasIn = (turns) => NAMES.filter((name) => turns.some(({ role, text: said }) => role === 'user' && AREAS[name][0].test(said)));

/** `opened` is the set of areas of the question so far. */
export const openAreaTool = (opened) => ({
  name: 'open_area', label: 'More of TeamSinc', isNames: true,
  description: `Gives you the tools of another area. Areas: ${NAMES.map((name) => `${name} (${AREAS[name][1]})`).join('; ')}. Use it before you say that something is not possible or not known.`,
  parameters: input({ area: text('The area', NAMES) }, ['area']),
  async run({ area }) {
    opened.add(oneOf(area, NAMES, 'area') || NAMES[0]);
    return { opened: area, note: 'You have its tools from now on.' };
  }
});
export const isOffered = (opened) => ({ area }) => !area || opened.has(area);
