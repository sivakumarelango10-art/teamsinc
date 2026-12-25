import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Building2, CalendarDays, CalendarRange, CheckCircle2, ChevronRight, Clock3, Copy,
  Download, Flag, FolderKanban, Images, LayoutGrid, ListChecks, Lock, MessagesSquare, Pencil, Plus, RefreshCw, Search,
  Target, Trash2, UserPlus, Users, X
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useRealtime } from '../../hooks/useRealtime';
import { projectsApi } from '../../api/projectsApi';
import { usersApi } from '../../api/usersApi';
import { departmentsApi } from '../../api/departmentsApi';
import { ErrorState } from '../../components/common/ErrorState';
import { CardsSkeleton, ChatSkeleton, SectionSkeleton } from '../../components/common/loading';
import Avatar from '../../components/common/Avatar';
import MemberPicker from '../../components/chat/MemberPicker';
import { MilestoneForm, ProjectForm, TaskForm } from '../../components/projects/ProjectForms';
import { ProjectShowcase } from '../../components/projects/ProjectShowcase';
import { ProjectTasks } from '../../components/projects/ProjectTasks';
import { Timeline, Workload } from '../../components/projects/ProjectInsights';
import {
  Badge, EmptyState, formatDate, inputClass, MILESTONE_STATUSES, Modal, Options, panelClass, primaryButton,
  PRIORITIES, ProgressBar, PROJECT_STATUSES, quietButton, selectClass, StatCard
} from '../../components/projects/ui';
import { failureKind } from '../../utils/failures';
import { describeError } from '../../utils/notices';
import { downloadCsv } from '../../utils/downloadCsv';
import { buildPortfolio, isOpenTask, isOverdueTask, isPastDue, selectProjects, toDayString } from '../../utils/projectMetrics';
import PersonLink from '../../components/common/PersonLink';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const TeamChat = lazyWithRetry(() => import('../chat/TeamChat'), 'TeamChat');

const TABS = [
  ['overview', 'Overview', LayoutGrid], ['showcase', 'Showcase', Images], ['tasks', 'Tasks', ListChecks], ['timeline', 'Timeline', CalendarRange],
  ['milestones', 'Milestones', Flag], ['members', 'Team', Users], ['chat', 'Chat', MessagesSquare]
];
const DEFAULT_FILTERS = { search: '', status: 'ALL', priority: 'ALL', health: 'ALL', mine: false, sort: 'newest' };
const HEALTH_TONES = { ON_TRACK: 'active', AT_RISK: 'warning', OFF_TRACK: 'danger', CLOSED: 'done' };
const EMPTY_DETAILS = { projectId: null, tasks: [], members: [], milestones: [] };

const departmentNames = (project) => project.departments.map((d) => d.name).join(', ');

const ProjectCard = React.memo(function ProjectCard({ project, onOpen }) {
  const { summary, health } = project;
  return (
    <button type="button" onClick={() => onOpen(project.id)} className={panelClass + ' group p-5 text-left transition hover:-translate-y-0.5 hover:border-neutral-600 hover:bg-neutral-900/60'}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="truncate text-base font-bold text-white">{project.name}</h3><p className="mt-1 line-clamp-2 min-h-8 text-xs leading-relaxed text-neutral-500">{project.description || 'No project description yet.'}</p></div>
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-neutral-600 transition group-hover:translate-x-1 group-hover:text-white" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge value={project.status} />
        <Badge value={project.priority} label={PRIORITIES.find((p) => p.value === project.priority)?.label + ' priority'} />
        {health.key !== 'CLOSED' && <Badge value={health.key} label={health.label} title={health.reasons.join('. ')} />}
      </div>
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between text-[11px]"><span className="text-neutral-500">{summary.completed} of {summary.total} tasks completed</span><span className="font-bold text-white">{summary.progress}%</span></div>
        <ProgressBar value={summary.progress} label={project.name + ' progress'} />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 pt-3 text-[11px] text-neutral-500">
        <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" />{departmentNames(project) || 'Workspace-wide'}</span>
        <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />Due {formatDate(project.due_date)}</span>
      </div>
    </button>
  );
});

export default function ProjectHub() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile, isFounder, isAdmin } = useAuth();
  const canManage = Boolean(isFounder || isAdmin);

  // The open project and tab live in the URL, so they can be shared, reloaded and undone with Back.
  const selectedProjectId = searchParams.get('project');

  const [projects, setProjects] = useState(null); // null until they are loaded
  const [overviews, setOverviews] = useState([]);
  const [departments, setDepartments] = useState([]); // each with its active members
  const [users, setUsers] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState(null); // the kind of the last failed load
  const [notice, setNotice] = useState('');
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [portfolioView, setPortfolioView] = useState('cards');
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [dialog, setDialog] = useState(null); // { type: 'project' | 'task' | 'milestone' | 'members', item? }
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const detailsRequestRef = useRef(0);
  const deferredSearch = useDeferredValue(filters.search);

  const portfolio = useMemo(() => buildPortfolio(projects || [], overviews), [projects, overviews]);
  const activeProject = portfolio.find((project) => project.id === selectedProjectId) || null;
  const detailLoading = Boolean(selectedProjectId) && details.projectId !== selectedProjectId;
  const { tasks, members, milestones } = detailLoading ? EMPTY_DETAILS : details;

  // Everyone can open a project page. The database gives people outside the team only their own tasks.
  const canOpen = Boolean(activeProject?.canOpen);
  const tabs = TABS.filter(([value]) => value === 'overview' || value === 'showcase'
    || (value === 'chat' ? activeProject?.chatGroupId : canOpen || (value === 'tasks' && tasks.length > 0)));
  const canPost = canManage || activeProject?.owner_id === profile?.id || members.some((m) => m.user_id === profile?.id);
  const requestedTab = searchParams.get('tab');
  const activeTab = tabs.some(([value]) => value === requestedTab) ? requestedTab : 'overview';

  const loadProjects = useCallback(async () => setProjects(await projectsApi.getProjects()), []);
  const loadOverviews = useCallback(async () => setOverviews(await projectsApi.getProjectOverviews()), []);
  const loadDetails = useCallback(async (projectId) => {
    const requestId = ++detailsRequestRef.current;
    if (!projectId) return;
    const [taskRows, memberRows, milestoneRows] = await Promise.all([
      projectsApi.getProjectTasks(projectId), projectsApi.getProjectMembers(projectId), projectsApi.getProjectMilestones(projectId)
    ]);
    // A slower answer for a project that is no longer open must not replace the current one.
    if (requestId === detailsRequestRef.current) setDetails({ projectId, tasks: taskRows, members: memberRows, milestones: milestoneRows });
  }, []);
  const report = useCallback((err) => {
    console.error('Project hub request failed:', err);
    setError(describeError(err, 'The projects could not be loaded or changed.'));
    setFailure(failureKind(err));
  }, []);

  useEffect(() => {
    Promise.all([loadProjects(), loadOverviews()]).catch(report);
  }, [loadProjects, loadOverviews, report]);

  // Only the management forms need these, so they neither delay the page nor reload with it.
  useEffect(() => {
    if (!canManage) return;
    Promise.all([departmentsApi.getDepartments(), departmentsApi.getAllDepartmentMemberships()])
      .then(([rows, members]) => setDepartments(rows.map((d) => ({ ...d, members: (members[d.id] || []).filter((m) => m.is_active) }))))
      .catch(report);
    usersApi.getUsers(true).then((rows) => setUsers((rows || []).filter((u) => u.is_active !== false))).catch(report);
  }, [canManage, report]);

  useEffect(() => {
    loadDetails(selectedProjectId).catch((err) => {
      report(err);
      setDetails({ ...EMPTY_DETAILS, projectId: selectedProjectId, hasFailed: true });
    });
  }, [selectedProjectId, loadDetails, report]);

  // Each table refreshes only what depends on it.
  const refreshDetails = () => loadDetails(selectedProjectId).catch(report);
  useRealtime('projects', () => Promise.all([loadProjects(), loadOverviews()]).catch(report));
  useRealtime('tasks', () => { loadOverviews().catch(report); refreshDetails(); }, { debounceMs: 400 });
  useRealtime(['project_members', 'project_milestones'], refreshDetails, { enabled: Boolean(selectedProjectId) });
  // Joining or leaving a team also changes one's own chats, and with them what may be opened.
  useRealtime('chat_group_members', () => loadOverviews().catch(report), { debounceMs: 400 });

  const visibleProjects = useMemo(
    () => selectProjects(portfolio, { ...filters, search: deferredSearch, mine: filters.mine }),
    [portfolio, filters, deferredSearch]
  );
  const stats = useMemo(() => ({
    active: portfolio.filter((p) => p.status === 'ACTIVE').length,
    attention: portfolio.filter((p) => p.health.key === 'AT_RISK' || p.health.key === 'OFF_TRACK').length,
    completed: portfolio.filter((p) => p.status === 'COMPLETED').length
  }), [portfolio]);
  const { summary, health } = activeProject || {};
  const upcomingMilestones = useMemo(() => milestones.filter((m) => m.status !== 'COMPLETED').slice(0, 4), [milestones]);
  const nextTasks = useMemo(() => tasks.filter(isOpenTask).sort((a, b) => String(a.deadline).localeCompare(String(b.deadline))).slice(0, 5), [tasks]);

  const openProject = useCallback((projectId, tab = null) => {
    setError('');
    setSearchParams(tab && tab !== 'overview' ? { project: projectId, tab } : { project: projectId });
  }, [setSearchParams]);
  const closeProject = () => { setError(''); setSearchParams({}); };

  const portfolioTimeline = useMemo(() => visibleProjects.map((p) => ({
    id: p.id, label: p.name, detail: p.summary.progress + '%', start: p.start_date, end: p.due_date, tone: HEALTH_TONES[p.health.key], onClick: () => openProject(p.id)
  })), [visibleProjects, openProject]);
  const projectTimeline = useMemo(() => [
    ...milestones.map((m) => ({ id: m.id, label: m.title, detail: 'Milestone', end: m.due_date, tone: m.status === 'COMPLETED' ? 'done' : 'milestone', isPoint: true })),
    ...tasks.filter((t) => t.status !== 'CANCELLED').map((t) => ({
      id: t.id, label: t.title, detail: t.assignee?.full_name, start: t.created_at, end: t.deadline,
      tone: t.status === 'COMPLETED' ? 'done' : isOverdueTask(t) ? 'danger' : t.status === 'TODO' ? 'neutral' : 'active'
    }))
  ], [milestones, tasks]);

  const setFilter = (patch) => setFilters((prev) => ({ ...prev, ...patch }));
  const hasFilters = Object.keys(DEFAULT_FILTERS).some((key) => key !== 'sort' && filters[key] !== DEFAULT_FILTERS[key]);

  const refreshAll = async () => {
    setRefreshing(true);
    setError('');
    await Promise.all([loadProjects(), loadOverviews(), loadDetails(selectedProjectId)]).catch(report);
    setRefreshing(false);
  };

  /** Saves from a dialog. Errors go back to the form, which shows them. */
  const save = async (action, message, reload) => {
    if (!profile?.id) throw new Error('Your workspace profile could not be resolved. Sign in again and retry.');
    setSaving(true);
    try {
      const result = await action();
      setDialog(null);
      setNotice(message);
      await reload().catch(report);
      return result;
    } finally {
      setSaving(false);
    }
  };
  /** Runs an action started from a button. Errors go to the page. */
  const act = async (action, message, reload) => {
    setError('');
    try {
      return await save(action, message, reload);
    } catch (err) {
      report(err);
      return null;
    }
  };
  const reloadTasks = () => Promise.all([loadOverviews(), loadDetails(selectedProjectId)]);
  const reloadDetails = () => loadDetails(selectedProjectId);

  const saveProject = async (values) => {
    const id = dialog.item?.id;
    const saved = await save(
      () => projectsApi.saveProject(id || null, values),
      id ? 'Project details updated.' : 'Project created, with a group chat for its team.',
      () => Promise.all([loadProjects(), loadOverviews()])
    );
    if (!id) openProject(saved.id);
  };
  const saveTask = (values) => {
    const id = dialog.item?.id;
    return save(
      () => (id
        ? projectsApi.updateProjectTask(id, values)
        : projectsApi.createProjectTask(activeProject.id, { ...values, department_id: activeProject.departments.length === 1 ? activeProject.departments[0].id : null, assigned_by: profile.id })),
      id ? 'Task updated.' : 'Project task created.',
      reloadTasks
    );
  };
  const saveMilestone = (values) => {
    const id = dialog.item?.id;
    return save(
      () => (id ? projectsApi.updateProjectMilestone(id, values) : projectsApi.createProjectMilestone(activeProject.id, { ...values, created_by: profile.id })),
      id ? 'Milestone updated.' : 'Milestone added.',
      reloadDetails
    );
  };

  /** Shows the new status at once and puts the old one back if the server refuses it. */
  const changeTaskStatus = useCallback(async (task, status) => {
    const apply = (value) => {
      setDetails((prev) => ({ ...prev, tasks: prev.tasks.map((row) => (row.id === task.id ? { ...row, status: value } : row)) }));
    };
    setError('');
    apply(status);
    try {
      await projectsApi.updateProjectTaskStatus(task.id, status);
    } catch (err) {
      apply(task.status);
      report(err);
      return;
    }
    loadOverviews().catch(report);
  }, [report, loadOverviews]);
  const editTask = useCallback((item) => setDialog({ type: 'task', item }), []);
  const deleteTask = (task) => {
    if (window.confirm('Delete task "' + task.title + '"?')) act(() => projectsApi.deleteProjectTask(task.id), 'Task deleted.', reloadTasks);
  };
  const deleteMilestone = (milestone) => {
    if (window.confirm('Delete milestone "' + milestone.title + '"?')) act(() => projectsApi.deleteProjectMilestone(milestone.id), 'Milestone deleted.', reloadDetails);
  };
  const removeMember = (member) => {
    if (window.confirm('Remove ' + (member.profile?.full_name || 'this member') + ' from this project?')) act(() => projectsApi.removeProjectMember(member.id), 'Member removed.', reloadDetails);
  };
  const removeProject = (project) => {
    if (!window.confirm('Delete "' + project.name + '"? Its milestones, member records and showcase, with all photos and videos, will be removed. Linked tasks will remain in the workspace, but will no longer belong to this project. Its chat stays as an ordinary group.')) return;
    const deleteAndClose = async () => {
      await projectsApi.deleteProject(project.id);
      closeProject();
    };
    act(deleteAndClose, 'Project deleted.', () => Promise.all([loadProjects(), loadOverviews()]));
  };
  const duplicateProject = async (project) => {
    if (!window.confirm('Duplicate "' + project.name + '"? The copy includes its team, milestones and tasks, with everything set back to not started. Assignees will see the new tasks.')) return;
    const copy = await act(() => projectsApi.duplicateProject(project, profile.id), 'Project duplicated. Dates now start from today.', () => Promise.all([loadProjects(), loadOverviews()]));
    if (copy) openProject(copy.id);
  };

  const exportProjects = () => downloadCsv(`projects-${toDayString(new Date())}.csv`,
    ['Project', 'Status', 'Priority', 'Health', 'Progress %', 'Tasks', 'Overdue tasks', 'Owner', 'Departments', 'Start', 'Due'],
    visibleProjects.map((p) => [p.name, p.status, p.priority, p.health.label, p.summary.progress, p.summary.total, p.summary.overdue, p.owner?.full_name, departmentNames(p), p.start_date, p.due_date]));
  const exportTasks = (rows) => downloadCsv(`${activeProject.name.replace(/[^\w-]+/g, '-')}-tasks.csv`,
    ['Task', 'Status', 'Priority', 'Assignee', 'Due', 'Details'],
    rows.map((t) => [t.title, t.status, t.priority, t.assignee?.full_name, t.deadline, t.description]));

  // The person who creates a project owns it and needs no place in the team.
  const otherUsers = useMemo(() => users.filter((u) => u.id !== profile?.id), [users, profile?.id]);
  const availableMembers = useMemo(() => {
    const present = new Set([activeProject?.owner_id, ...members.map((m) => m.user_id)]);
    return users.filter((u) => !present.has(u.id));
  }, [users, members, activeProject?.owner_id]);

  if (!projects) return error ? <ErrorState kind={failure} onRetry={refreshAll}>{error}</ErrorState> : <CardsSkeleton label="the projects" />;

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-6 pb-10">
      {notice && <div role="status" className={panelClass + ' flex items-center justify-between px-4 py-3 text-xs text-neutral-200'}><span>{notice}</span><button type="button" onClick={() => setNotice('')} className="text-neutral-500 hover:text-white">Dismiss</button></div>}
      {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-900/50 bg-red-950/20 px-4 py-3 text-xs text-red-300"><span>{error}</span><button type="button" onClick={refreshAll} className="shrink-0 font-semibold underline">Try again</button></div>}

      {!selectedProjectId ? (
        <>
          <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <h1 className="flex items-center gap-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl"><FolderKanban className="h-7 w-7" /> Project Management Hub</h1>
              <p className="mt-2 max-w-2xl text-sm text-neutral-400">Plan initiatives, organise delivery teams, track milestones and keep project work connected to your existing tasks.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={refreshAll} disabled={refreshing} className={quietButton}><RefreshCw className={'h-3.5 w-3.5 ' + (refreshing ? 'animate-spin' : '')} /> Refresh</button>
              <button type="button" onClick={exportProjects} disabled={!visibleProjects.length} className={quietButton}><Download className="h-3.5 w-3.5" /> CSV</button>
              {canManage && <button type="button" onClick={() => setDialog({ type: 'project' })} className={primaryButton}><Plus className="h-4 w-4" /> New project</button>}
            </div>
          </header>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="All projects" value={projects.length} detail="In the workspace" icon={FolderKanban} />
            <StatCard label="Active" value={stats.active} detail="Currently in delivery" icon={Clock3} />
            <StatCard label="Need attention" value={stats.attention} detail="At risk or off track" icon={AlertTriangle} />
            <StatCard label="Completed" value={stats.completed} detail="Successfully delivered" icon={CheckCircle2} />
          </div>

          <div className={panelClass + ' flex flex-wrap items-center gap-2 p-3'}>
            <div className="relative min-w-[200px] flex-1"><Search className="absolute left-3.5 top-3 h-4 w-4 text-neutral-500" /><input type="search" aria-label="Search projects" className={inputClass + ' pl-10'} value={filters.search} onChange={(e) => setFilter({ search: e.target.value })} placeholder="Search projects, owners or departments..." /></div>
            <select aria-label="Filter by status" className={selectClass} value={filters.status} onChange={(e) => setFilter({ status: e.target.value })}><option value="ALL">All statuses</option><Options items={PROJECT_STATUSES} /></select>
            <select aria-label="Filter by priority" className={selectClass} value={filters.priority} onChange={(e) => setFilter({ priority: e.target.value })}><option value="ALL">Any priority</option><Options items={PRIORITIES} /></select>
            <select aria-label="Filter by health" className={selectClass} value={filters.health} onChange={(e) => setFilter({ health: e.target.value })}><option value="ALL">Any health</option><option value="ON_TRACK">On track</option><option value="AT_RISK">At risk</option><option value="OFF_TRACK">Off track</option></select>
            <select aria-label="Sort projects" className={selectClass} value={filters.sort} onChange={(e) => setFilter({ sort: e.target.value })}><option value="newest">Newest first</option><option value="due">Due soonest</option><option value="priority">Highest priority</option><option value="health">Needs attention first</option><option value="progress">Most progress</option><option value="name">Name</option></select>
            <label className="flex items-center gap-2 px-1 text-xs text-neutral-300"><input type="checkbox" className="accent-white" checked={filters.mine} onChange={(e) => setFilter({ mine: e.target.checked })} />My projects</label>
            <button type="button" aria-pressed={portfolioView === 'timeline'} onClick={() => setPortfolioView((v) => (v === 'cards' ? 'timeline' : 'cards'))} className={quietButton}>{portfolioView === 'cards' ? <><CalendarRange className="h-3.5 w-3.5" /> Timeline</> : <><LayoutGrid className="h-3.5 w-3.5" /> Cards</>}</button>
          </div>

          {visibleProjects.length === 0 ? (
            <div className={panelClass}>
              <EmptyState icon={FolderKanban} title={projects.length ? 'No matching projects' : 'No projects yet'}>
                {projects.length ? 'Change the search or filters to see more.' : canManage ? 'Create your first project, set a target date and bring the right people together.' : 'Projects appear here as soon as they are created.'}
              </EmptyState>
              {(hasFilters || (canManage && !projects.length)) && (
                <div className="flex justify-center pb-10">
                  {hasFilters
                    ? <button type="button" onClick={() => setFilters((prev) => ({ ...DEFAULT_FILTERS, sort: prev.sort }))} className={quietButton}>Clear filters</button>
                    : <button type="button" onClick={() => setDialog({ type: 'project' })} className={primaryButton}><Plus className="h-4 w-4" /> Create a project</button>}
                </div>
              )}
            </div>
          ) : portfolioView === 'timeline' ? (
            <Timeline rows={portfolioTimeline} emptyText="Give projects a start or target date to see them here." />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">{visibleProjects.map((project) => <ProjectCard key={project.id} project={project} onOpen={openProject} />)}</div>
          )}
        </>
      ) : !activeProject ? (
        <div className={panelClass + ' p-8 text-center'}><p className="text-sm text-neutral-400">This project is no longer available or you do not have access to it.</p><button type="button" onClick={closeProject} className="mt-3 text-xs font-bold text-white underline">Return to projects</button></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={closeProject} className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-400 hover:text-white"><ArrowLeft className="h-4 w-4" /> All projects</button>
            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setDialog({ type: 'project', item: activeProject })} className={quietButton}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                <button type="button" disabled={saving} onClick={() => duplicateProject(activeProject)} className={quietButton}><Copy className="h-3.5 w-3.5" /> Duplicate</button>
                <button type="button" disabled={saving} onClick={() => removeProject(activeProject)} className="inline-flex items-center gap-2 rounded-xl border border-red-900/50 bg-red-950/20 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /> Delete</button>
              </div>
            )}
          </div>

          <section className={panelClass + ' p-5 sm:p-6'}>
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
              <div className="min-w-0 max-w-3xl">
                <div className="mb-3 flex flex-wrap items-center gap-2"><Badge value={activeProject.status} /><Badge value={activeProject.priority} label={PRIORITIES.find((p) => p.value === activeProject.priority)?.label + ' priority'} />{health && health.key !== 'CLOSED' && <Badge value={health.key} label={health.label} />}</div>
                <h1 className="break-words text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{activeProject.name}</h1>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400">{activeProject.description || 'No project description has been added.'}</p>
                {health?.reasons.length > 0 && <p className="mt-3 flex items-start gap-2 text-xs text-amber-200"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{health.reasons.join('. ')}.</p>}
              </div>
              <dl className="grid min-w-[220px] grid-cols-2 gap-3 text-xs">
                <div className="col-span-2"><dt className="text-neutral-500">Departments</dt><dd className="mt-1 font-semibold text-white">{departmentNames(activeProject) || 'Workspace-wide'}</dd></div>
                <div><dt className="text-neutral-500">Start date</dt><dd className="mt-1 font-semibold text-white">{formatDate(activeProject.start_date)}</dd></div>
                <div><dt className="text-neutral-500">Target date</dt><dd className={'mt-1 font-semibold ' + (isPastDue(activeProject.due_date) && health?.key !== 'CLOSED' ? 'text-red-300' : 'text-white')}>{formatDate(activeProject.due_date)}</dd></div>
              </dl>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-neutral-800 pt-4 sm:grid-cols-4">
              {[['Task progress', summary.progress + '%'], ['Open tasks', summary.open], ['Milestones', `${milestones.filter((m) => m.status === 'COMPLETED').length}/${milestones.length}`], ['Team members', new Set([activeProject.owner_id, ...members.map((m) => m.user_id)]).size]].slice(0, canOpen ? 4 : 2).map(([label, value]) => (
                <div key={label}><dt className="text-[11px] text-neutral-500">{label}</dt><dd className="mt-1 text-xl font-bold text-white">{detailLoading ? '–' : value}</dd></div>
              ))}
            </dl>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800">
            <nav className="flex max-w-full gap-1 overflow-x-auto" aria-label="Project sections">
              {tabs.map(([value, label, Icon]) => <button key={value} type="button" aria-current={activeTab === value ? 'page' : undefined} onClick={() => openProject(activeProject.id, value)} className={'inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-semibold transition ' + (activeTab === value ? 'border-white text-white' : 'border-transparent text-neutral-500 hover:text-neutral-200')}><Icon className="h-3.5 w-3.5" />{label}</button>)}
            </nav>
            {canManage && (
              <div className="pb-2">
                {activeTab === 'tasks' && <button type="button" onClick={() => setDialog({ type: 'task' })} className={primaryButton}><Plus className="h-3.5 w-3.5" /> Add task</button>}
                {activeTab === 'milestones' && <button type="button" onClick={() => setDialog({ type: 'milestone' })} className={primaryButton}><Plus className="h-3.5 w-3.5" /> Add milestone</button>}
                {activeTab === 'members' && <button type="button" onClick={() => { setSelectedMemberIds([]); setDialog({ type: 'members' }); }} className={primaryButton}><UserPlus className="h-3.5 w-3.5" /> Add members</button>}
              </div>
            )}
          </div>

          {detailLoading ? <SectionSkeleton label="the project" /> : details.hasFailed ? <ErrorState kind={failure || undefined} onRetry={refreshAll}>The tasks, the team and the milestones of this project could not be loaded.</ErrorState> : (
            <>
              {!canOpen && (
                <p className={panelClass + ' flex items-start gap-2.5 p-4 text-xs leading-relaxed text-neutral-400'}>
                  <Lock className="mt-px h-3.5 w-3.5 shrink-0" />
                  <span>You are not on this team, so its tasks, milestones and chat are private. You can see its showcase.{tasks.length > 0 && ' You see the tasks you were given.'} {activeProject.owner && <>Ask <PersonLink person={activeProject.owner} className="font-semibold text-white">{activeProject.owner.full_name}</PersonLink> if you want to join.</>}</span>
                </p>
              )}
              {activeTab === 'overview' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <section className={panelClass + ' p-5'}>
                    <h2 className="mb-4 flex items-center justify-between text-sm font-bold text-white">Delivery progress <Target className="h-5 w-5 text-neutral-500" /></h2>
                    <div className="mb-2 flex items-end justify-between"><span className="text-3xl font-extrabold text-white">{summary.progress}%</span><span className="text-[11px] text-neutral-500">{summary.completed} of {summary.total} tasks done</span></div>
                    <ProgressBar value={summary.progress} />
                    {summary.overdue > 0 && <p className="mt-3 text-xs text-red-300">{summary.overdue} overdue</p>}
                  </section>
                  {canOpen && <section className={panelClass + ' p-5'}>
                    <h2 className="mb-4 flex items-center justify-between text-sm font-bold text-white">Upcoming milestones <Flag className="h-5 w-5 text-neutral-500" /></h2>
                    {upcomingMilestones.length ? <ul className="space-y-3">{upcomingMilestones.map((m) => <li key={m.id} className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-xs font-semibold text-white">{m.title}</p><p className={'mt-1 text-[11px] ' + (isPastDue(m.due_date) ? 'text-red-300' : 'text-neutral-500')}>{formatDate(m.due_date)}</p></div><Badge value={m.status} /></li>)}</ul> : <p className="py-6 text-center text-xs text-neutral-500">No open milestones.</p>}
                  </section>}
                  {(canOpen || tasks.length > 0) && <section className={panelClass + ' p-5'}>
                    <h2 className="mb-4 flex items-center justify-between text-sm font-bold text-white">{canOpen ? 'Due next' : 'Your tasks'} <button type="button" onClick={() => openProject(activeProject.id, 'tasks')} className="text-[11px] font-semibold text-neutral-400 hover:text-white">All tasks</button></h2>
                    {nextTasks.length ? <ul className="space-y-3">{nextTasks.map((task) => <li key={task.id} className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate text-xs font-semibold text-white">{task.title}</p><p className={'mt-1 text-[11px] ' + (isOverdueTask(task) ? 'text-red-300' : 'text-neutral-500')}>{task.assignee?.full_name || 'Unassigned'} · {formatDate(task.deadline)}</p></div><Badge value={task.status} /></li>)}</ul> : <p className="py-6 text-center text-xs text-neutral-500">No open tasks.</p>}
                  </section>}
                  {canOpen && <section className={panelClass + ' p-5'}>
                    <h2 className="mb-4 flex items-center justify-between text-sm font-bold text-white">Workload <Users className="h-5 w-5 text-neutral-500" /></h2>
                    <Workload tasks={tasks} />
                  </section>}
                </div>
              )}

              {activeTab === 'showcase' && (
                <ProjectShowcase key={activeProject.id} projectId={activeProject.id} currentUserId={profile?.id} canPost={canPost} canModerate={canManage || activeProject.owner_id === profile?.id} />
              )}
              {activeTab === 'tasks' && <ProjectTasks key={activeProject.id} tasks={tasks} canManage={canManage} currentUserId={profile?.id} onStatus={changeTaskStatus} onEdit={editTask} onDelete={deleteTask} onExport={exportTasks} />}
              {activeTab === 'timeline' && <Timeline rows={projectTimeline} emptyText="Add tasks or milestones with dates to see the plan." />}

              {activeTab === 'milestones' && (
                <section className={panelClass}>
                  {milestones.length ? (
                    <ul className="divide-y divide-neutral-800/80">{milestones.map((m) => (
                      <li key={m.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-white">{m.title}</p>{m.description && <p className="mt-1 text-xs text-neutral-500">{m.description}</p>}<p className={'mt-2 text-[11px] ' + (m.status !== 'COMPLETED' && isPastDue(m.due_date) ? 'text-red-300' : 'text-neutral-500')}>Target: {formatDate(m.due_date)}</p></div>
                        {canManage ? (
                          <div className="flex items-center gap-1">
                            <select aria-label={'Status for ' + m.title} disabled={saving} className="rounded-lg border border-neutral-800 bg-black px-2 py-1.5 text-[11px] text-neutral-200" value={m.status} onChange={(e) => act(() => projectsApi.updateProjectMilestone(m.id, { status: e.target.value }), 'Milestone updated.', reloadDetails)}><Options items={MILESTONE_STATUSES} /></select>
                            <button type="button" onClick={() => setDialog({ type: 'milestone', item: m })} aria-label={'Edit ' + m.title} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => deleteMilestone(m)} aria-label={'Delete ' + m.title} className="rounded-lg p-1.5 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        ) : <Badge value={m.status} />}
                      </li>
                    ))}</ul>
                  ) : <EmptyState icon={Flag} title="No milestones planned">Add checkpoints to make delivery easier to follow.</EmptyState>}
                </section>
              )}

              {activeTab === 'chat' && (
                <React.Suspense fallback={<ChatSkeleton label="the chat" />}>
                  <TeamChat key={activeProject.chatGroupId} groupId={activeProject.chatGroupId} />
                </React.Suspense>
              )}

              {activeTab === 'members' && (
                <section className={panelClass}>
                  <ul className="divide-y divide-neutral-800/80">
                    <li className="flex items-center gap-3 p-4"><Avatar src={activeProject.owner?.avatar_url} name={activeProject.owner?.full_name || 'Owner'} rounded="rounded-full" /><div className="min-w-0 flex-1"><PersonLink person={activeProject.owner} className="block truncate text-xs font-semibold text-white">{activeProject.owner?.full_name || 'Project owner'}</PersonLink><p className="truncate text-[11px] text-neutral-500">{activeProject.owner?.email}</p></div><Badge value="ACTIVE" label="Owner" /></li>
                    {members.filter((m) => m.user_id !== activeProject.owner_id).map((m) => (
                      <li key={m.id} className="flex items-center gap-3 p-4">
                        <Avatar src={m.profile?.avatar_url} name={m.profile?.full_name || 'User'} rounded="rounded-full" />
                        <div className="min-w-0 flex-1"><PersonLink person={m.profile} className="block truncate text-xs font-semibold text-white">{m.profile?.full_name || 'Team member'}</PersonLink><p className="truncate text-[11px] text-neutral-500">{m.profile?.email}</p></div>
                        {canManage ? (
                          <>
                            <select aria-label={'Project role for ' + (m.profile?.full_name || 'member')} disabled={saving} className="rounded-lg border border-neutral-800 bg-black px-2 py-1.5 text-[11px] text-neutral-200" value={m.member_role} onChange={(e) => act(() => projectsApi.updateProjectMemberRole(m.id, e.target.value), 'Project role updated.', reloadDetails)}><option value="CONTRIBUTOR">Contributor</option><option value="MANAGER">Manager</option></select>
                            <button type="button" onClick={() => removeMember(m)} aria-label={'Remove ' + (m.profile?.full_name || 'member')} className="rounded-lg p-1.5 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><X className="h-3.5 w-3.5" /></button>
                          </>
                        ) : <Badge value={m.member_role} />}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}

      {dialog?.type === 'project' && <Modal title={dialog.item ? 'Edit project' : 'Create a project'} description="Define the scope, the target dates and who works on it." onClose={() => setDialog(null)}><ProjectForm initial={dialog.item} departments={departments} people={otherUsers} saving={saving} onCancel={() => setDialog(null)} onSubmit={saveProject} /></Modal>}
      {activeProject && dialog?.type === 'task' && <Modal title={dialog.item ? 'Edit task' : 'Add project task'} description={dialog.item ? undefined : 'Create a deliverable linked to ' + activeProject.name + '.'} onClose={() => setDialog(null)}><TaskForm initial={dialog.item} people={users} saving={saving} onCancel={() => setDialog(null)} onSubmit={saveTask} /></Modal>}
      {activeProject && dialog?.type === 'milestone' && <Modal title={dialog.item ? 'Edit milestone' : 'Add milestone'} onClose={() => setDialog(null)}><MilestoneForm initial={dialog.item} saving={saving} onCancel={() => setDialog(null)} onSubmit={saveMilestone} /></Modal>}
      {activeProject && dialog?.type === 'members' && (
        <Modal title="Add project members" description="Members can see everything in this project and join its chat." onClose={() => setDialog(null)}>
          <MemberPicker people={availableMembers} selectedIds={selectedMemberIds} onChange={setSelectedMemberIds} disabled={saving} autoFocus emptyText="Everyone is already on this project." />
          <div className="mt-4 flex justify-end gap-2 border-t border-neutral-800 pt-4"><button type="button" onClick={() => setDialog(null)} className={quietButton}>Cancel</button><button type="button" disabled={saving || !selectedMemberIds.length} onClick={() => act(() => projectsApi.addProjectMembers(activeProject.id, selectedMemberIds), 'Project members added.', reloadDetails)} className={primaryButton}>{saving ? 'Adding...' : `Add ${selectedMemberIds.length || ''}`}</button></div>
        </Modal>
      )}
    </div>
  );
}
