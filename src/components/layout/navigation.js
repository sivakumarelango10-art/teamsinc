import {
  Activity, Award, BarChart3, BookOpen, Bug, Building2, Calendar, CalendarOff, CheckSquare, ClipboardCheck, Flag, FolderKanban, Gauge, GraduationCap, Handshake, LayoutDashboard, MessageSquare, Plug,
  PlusCircle, Receipt, Telescope, Settings, Target, Timer, User, UserPlus, Users, Video, Workflow
} from 'lucide-react';

/** Pages that exist once for everybody. The server decides what each person sees there. */
const goals = { to: '/goals', label: 'Goals', icon: Target };
const time = { to: '/time', label: 'Time', icon: Timer };
const capacity = { to: '/capacity', label: 'Capacity', icon: Gauge };
const projects = { to: '/projects', label: 'Projects', icon: FolderKanban };
const clients = { to: '/clients', label: 'Clients', icon: Handshake };
const chats = { to: '/chat', label: 'Chats', icon: MessageSquare };
const meetings = { to: '/meetings', label: 'Meetings', icon: Video };
const leave = { to: '/leave', label: 'Leave and availability', icon: CalendarOff };
const lifecycle = { to: '/lifecycle', label: 'Joining and leaving', icon: UserPlus };
const skills = { to: '/skills', label: 'Skills and learning', icon: GraduationCap };
const recognition = { to: '/recognition', label: 'Recognition and surveys', icon: Award };
const knowledge = { to: '/knowledge', label: 'Knowledge base', icon: BookOpen };
const expenses = { to: '/expenses', label: 'Expenses', icon: Receipt };
const contentReports = { to: '/content-reports', label: 'Reported content', icon: Flag };
const requests = { to: '/requests', label: 'Requests', icon: ClipboardCheck };
const automation = { to: '/automation', label: 'Automations', icon: Workflow };
const integrations = { to: '/integrations', label: 'Integrations & MCP', icon: Plug };
const incidents = { to: '/incidents', label: 'Incidents', icon: Activity };
const insights = { to: '/insights', label: 'Leadership overview', icon: Telescope };
const you = [{ to: '/profile', label: 'My profile', icon: User }, { to: '/settings', label: 'Settings', icon: Settings }];

const PARTS = {
  FOUNDER: {
    home: { to: '/founder/dashboard', label: 'Founder dashboard', icon: LayoutDashboard },
    work: [{ to: '/admin/tasks', label: 'All tasks', icon: CheckSquare, end: true }, { to: '/admin/daily-planning', label: 'Daily task allocation', icon: Calendar }],
    people: [{ to: '/founder/users', label: 'User management', icon: Users }, { to: '/founder/departments', label: 'Departments', icon: Building2 }],
    operations: [{ to: '/founder/bugs', label: 'Bug reports', icon: Bug }, { to: '/founder/reports', label: 'Reports', icon: BarChart3 }, contentReports]
  },
  ADMIN: {
    home: { to: '/admin/dashboard', label: 'Admin dashboard', icon: LayoutDashboard },
    work: [{ to: '/admin/tasks', label: 'Task management', icon: CheckSquare, end: true }, { to: '/admin/tasks/new', label: 'Assign new task', icon: PlusCircle }, { to: '/admin/daily-planning', label: 'Daily task allocation', icon: Calendar }],
    people: [{ to: '/admin/users', label: 'User management', icon: Users }],
    operations: [{ to: '/admin/bugs', label: 'Bug reports', icon: Bug }, contentReports]
  },
  FOUNDING_ADVISOR: {
    home: { to: '/founding-advisor/dashboard', label: 'Overview', icon: LayoutDashboard },
    work: [{ to: '/founding-advisor/tasks', label: 'Tasks', icon: CheckSquare }],
    people: [{ to: '/founding-advisor/users', label: 'People', icon: Users }],
    operations: []
  },
  MEMBER: {
    home: { to: '/member/dashboard', label: 'My dashboard', icon: LayoutDashboard },
    work: [{ to: '/member/tasks', label: 'My tasks', icon: CheckSquare }, { to: '/member/daily-plan', label: 'My daily plan', icon: Calendar }],
    people: [{ to: '/member/users', label: 'People', icon: Users }],
    operations: [{ to: '/member/bugs', label: 'My reported bugs', icon: Bug }]
  }
};

/** The menu of a role as [heading, links]. Hiding a link is only tidiness; every page checks the rights itself. */
export function getNavigation(role) {
  const { home, work, people, operations } = PARTS[role] || PARTS.MEMBER;
  const leads = ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'].includes(role);
  return [
    ['Work', [home, ...(leads ? [insights] : []), ...work, projects, goals, time, capacity]],
    ['Communication', [chats, meetings]],
    ['People', [...people, leave, lifecycle, recognition]],
    ['Knowledge', [knowledge, skills]],
    ['Business', [clients, expenses, requests]],
    ['Automation', [automation, integrations]],
    ['Operations', [incidents, ...operations]],
    ['You', you]
  ];
}

/** These are open from the start. The others open with a click, and when one of their pages is shown. */
export const OPEN_GROUPS = ['Work', 'Communication'];
export const isWithin = (address, { to }) => address === to || address.startsWith(`${to}/`);
