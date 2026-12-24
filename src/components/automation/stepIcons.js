import { Bell, Bot, CalendarPlus, CalendarClock, CheckSquare, CircleDot,  ClipboardCheck, ClipboardList, Clock, FileText, Flag, FolderCog, FolderPlus, GitFork, Globe, Mail, MailPlus, Plug, CircleAlert, MessageSquare, MessagesSquare, ShieldCheck, Siren, Target, Type, UserCheck, UserCog, UserPlus, Zap } from 'lucide-react';

const ICONS = {
  notify: Bell, send_message: MessageSquare, send_group_message: MessagesSquare, notify_manager: UserCog, send_email: Mail, create_task: CheckSquare, assign_task: UserCheck, set_task_status: CircleDot, create_checklist: ClipboardList, create_project: FolderPlus,
  update_project: FolderCog, add_project_member: UserPlus, create_milestone: Flag, update_goal: Target, create_meeting: CalendarPlus, create_request: ClipboardCheck, create_incident: Siren, create_report: FileText, ask_ai: Bot, make_text: Type, http_request: Globe,
  gmail_send: Mail, gmail_draft: MailPlus, calendar_event: CalendarClock, github_issue: CircleAlert, mcp_tool: Plug,
  BRANCH: GitFork, DELAY: Clock, APPROVAL: ShieldCheck, START: Zap
};
export const iconOf = ({ kind, type }) => ICONS[type] || ICONS[kind] || Zap;
