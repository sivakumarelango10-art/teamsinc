import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FolderKanban, Plus, Search, ArrowLeft, CalendarDays, Users, CheckCircle2,
  Clock3, AlertTriangle, CircleDot, Flag, Building2, ListChecks, Pencil,
  Trash2, X, UserPlus, RefreshCw, LayoutGrid, Target, ChevronRight
} from 'lucide-react';
import { format } from 'date-fns';
import { useAuth } from '../../hooks/useAuth';
import { useRealtime, broadcastRealtimeEvent } from '../../hooks/useRealtime';
import { projectsApi } from '../../api/projectsApi';
import { usersApi } from '../../api/usersApi';
import { departmentsApi } from '../../api/departmentsApi';
import LoadingSpinner from '../../components/common/LoadingSpinner';

const PROJECT_STATUSES = [
  { value: 'PLANNING', label: 'Planning' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' }
];
const TASK_STATUSES = [
  { value: 'TODO', label: 'To do' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' }
];
const MILESTONE_STATUSES = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' }
];

const statusStyles = {
  PLANNING: 'bg-slate-500/10 text-slate-300 border-slate-500/30',
  ACTIVE: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  ON_HOLD: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  COMPLETED: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
  CANCELLED: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
  TODO: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/30',
  IN_PROGRESS: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  PENDING: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/30'
};

const inputClass = 'w-full rounded-xl border border-neutral-800 bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-neutral-600 outline-none transition focus:border-neutral-500';
const labelClass = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400';

function formatDate(value) {
  if (!value) return 'Not set';
  const date = new Date(value + (String(value).length === 10 ? 'T00:00:00' : ''));
  return Number.isNaN(date.getTime()) ? 'Not set' : format(date, 'MMM d, yyyy');
}

function isPastDue(value) {
  if (!value) return false;
  const due = new Date(value + (String(value).length === 10 ? 'T23:59:59' : ''));
  return !Number.isNaN(due.getTime()) && due.getTime() < Date.now();
}

function Badge({ value, label }) {
  return (
    <span className={'inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold ' + (statusStyles[value] || statusStyles.PLANNING)}>
      {label || String(value || '').replaceAll('_', ' ')}
    </span>
  );
}

function ProgressBar({ value = 0 }) {
  const safeValue = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
      <div className="h-full rounded-full bg-white transition-all duration-500" style={{ width: safeValue + '%' }} />
    </div>
  );
}

function Modal({ title, description, onClose, children, wide = false }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={'my-auto w-full rounded-2xl border border-neutral-800 bg-neutral-950 p-5 shadow-2xl sm:p-6 ' + (wide ? 'max-w-2xl' : 'max-w-lg')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">{title}</h2>
            {description && <p className="mt-1 text-xs leading-relaxed text-neutral-400">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-900 hover:text-white" aria-label="Close dialog"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

function StatCard({ label, value, detail, icon: Icon }) {
  return (
    <div className="rounded-2xl border border-neutral-800 bg-neutral-950 p-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">{label}</span>
        <Icon className="h-4 w-4 text-neutral-500" />
      </div>
      <div className="mt-3 text-2xl font-bold tracking-tight text-white">{value}</div>
      <p className="mt-1 text-[11px] text-neutral-500">{detail}</p>
    </div>
  );
}

function ProjectForm({ initial, departments, saving, onCancel, onSubmit }) {
  const [form, setForm] = useState(() => ({
    name: initial?.name || '',
    description: initial?.description || '',
    department_id: initial?.department_id || '',
    status: initial?.status || 'PLANNING',
    priority: initial?.priority || 'MEDIUM',
    start_date: initial?.start_date || format(new Date(), 'yyyy-MM-dd'),
    due_date: initial?.due_date || ''
  }));
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    if (form.name.trim().length < 2) return setError('Enter a project name with at least 2 characters.');
    if (form.start_date && form.due_date && form.due_date < form.start_date) return setError('The due date cannot be earlier than the start date.');
    setError('');
    try {
      await onSubmit({ ...form, name: form.name.trim(), department_id: form.department_id || null, due_date: form.due_date || null });
    } catch (err) {
      setError(err.message || 'Unable to save this project.');
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <p className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">{error}</p>}
      <div>
        <label className={labelClass}>Project name *</label>
        <input autoFocus className={inputClass} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Website redesign" required />
      </div>
      <div>
        <label className={labelClass}>Description</label>
        <textarea className={inputClass} rows={3} maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What is this project intended to deliver?" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Department</label>
          <select className={inputClass} value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
            <option value="">No department</option>
            {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass}>Status</label>
          <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {PROJECT_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass}>Priority</label>
          <select className={inputClass} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
            <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Start date</label>
          <input className={inputClass} type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass}>Target completion date</label>
          <input className={inputClass} type="date" min={form.start_date || undefined} value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
        <button type="button" onClick={onCancel} className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-900">Cancel</button>
        <button type="submit" disabled={saving} className="rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black hover:bg-neutral-200 disabled:opacity-50">{saving ? 'Saving...' : initial ? 'Save changes' : 'Create project'}</button>
      </div>
    </form>
  );
}

function TaskForm({ project, members, saving, onCancel, onSubmit }) {
  const [form, setForm] = useState({
    title: '', description: '', assigned_to: '', priority: 'MEDIUM',
    deadline: format(new Date(), 'yyyy-MM-dd'), status: 'TODO'
  });
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (!form.title.trim() || !form.assigned_to || !form.deadline) {
      setError('Task title, assignee and due date are required.');
      return;
    }
    setError('');
    try {
      await onSubmit({ ...form, title: form.title.trim(), department_id: project.department_id || null });
    } catch (err) {
      setError(err.message || 'Unable to create task.');
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <p className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">{error}</p>}
      <div><label className={labelClass}>Task title *</label><input className={inputClass} autoFocus maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Describe the deliverable" /></div>
      <div><label className={labelClass}>Details</label><textarea className={inputClass} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Add context or acceptance criteria" /></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><label className={labelClass}>Assign to *</label><select className={inputClass} value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}><option value="">Choose a team member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.full_name} · {member.role}</option>)}</select></div>
        <div><label className={labelClass}>Priority</label><select className={inputClass} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></div>
        <div><label className={labelClass}>Due date *</label><input className={inputClass} type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></div>
        <div><label className={labelClass}>Initial status</label><select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{TASK_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
      </div>
      <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4"><button type="button" onClick={onCancel} className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300">Cancel</button><button type="submit" disabled={saving} className="rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black disabled:opacity-50">{saving ? 'Creating...' : 'Add task'}</button></div>
    </form>
  );
}

function MilestoneForm({ saving, onCancel, onSubmit }) {
  const [form, setForm] = useState({ title: '', description: '', due_date: '' });
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (form.title.trim().length < 2) return setError('Enter a milestone title with at least 2 characters.');
    setError('');
    try { await onSubmit({ ...form, title: form.title.trim(), due_date: form.due_date || null }); }
    catch (err) { setError(err.message || 'Unable to create milestone.'); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <p className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">{error}</p>}
      <div><label className={labelClass}>Milestone title *</label><input className={inputClass} autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={140} placeholder="e.g. Design approval" /></div>
      <div><label className={labelClass}>Description</label><textarea className={inputClass} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What marks this milestone as complete?" /></div>
      <div><label className={labelClass}>Target date</label><input className={inputClass} type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></div>
      <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4"><button type="button" onClick={onCancel} className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300">Cancel</button><button type="submit" disabled={saving} className="rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black disabled:opacity-50">{saving ? 'Adding...' : 'Add milestone'}</button></div>
    </form>
  );
}

export default function ProjectHub() {
  const { profile, isFounder, isAdmin } = useAuth();
  const canManage = Boolean(isFounder || isAdmin);
  const [projects, setProjects] = useState([]);
  const [taskSummaries, setTaskSummaries] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [projectTasks, setProjectTasks] = useState([]);
  const [projectMembers, setProjectMembers] = useState([]);
  const [milestones, setMilestones] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [projectModal, setProjectModal] = useState(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [milestoneModalOpen, setMilestoneModalOpen] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const activeProject = projects.find((project) => project.id === selectedProjectId) || null;

  const loadWorkspace = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      setError('');
      const [projectRows, taskRows, departmentRows, userRows] = await Promise.all([
        projectsApi.getProjects(),
        projectsApi.getProjectTaskSummaries(),
        departmentsApi.getDepartments(),
        usersApi.getUsers(true)
      ]);
      setProjects(projectRows || []);
      setTaskSummaries(taskRows || []);
      setDepartments(departmentRows || []);
      setUsers((userRows || []).filter((user) => user.is_active !== false));
    } catch (err) {
      console.error('Project hub load failed:', err);
      setError(err.message || 'Unable to load projects. Check your connection and database migration.');
    } finally {
      if (!silent) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadProjectDetails = useCallback(async (projectId, silent = false) => {
    if (!projectId) return;
    try {
      if (!silent) setDetailLoading(true);
      const [tasks, members, projectMilestones] = await Promise.all([
        projectsApi.getProjectTasks(projectId),
        projectsApi.getProjectMembers(projectId),
        projectsApi.getProjectMilestones(projectId)
      ]);
      setProjectTasks(tasks || []);
      setProjectMembers(members || []);
      setMilestones(projectMilestones || []);
    } catch (err) {
      console.error('Project detail load failed:', err);
      setError(err.message || 'Unable to load this project.');
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => { loadWorkspace(false); }, [loadWorkspace]);

  useEffect(() => {
    if (selectedProjectId) loadProjectDetails(selectedProjectId);
    else {
      setProjectTasks([]);
      setProjectMembers([]);
      setMilestones([]);
    }
  }, [selectedProjectId, loadProjectDetails]);

  useRealtime(
    ['projects', 'project_members', 'project_milestones', 'tasks'],
    () => {
      loadWorkspace(true);
      if (selectedProjectId) loadProjectDetails(selectedProjectId, true);
    },
    { channelPrefix: 'project_hub', broadcastChannel: 'teamsync_bc_projects' }
  );

  const projectStats = useMemo(() => projects.map((project) => {
    const rows = taskSummaries.filter((task) => task.project_id === project.id);
    const completed = rows.filter((task) => task.status === 'COMPLETED').length;
    const overdue = rows.filter((task) => task.status !== 'COMPLETED' && isPastDue(task.deadline)).length;
    const progress = rows.length ? Math.round((completed / rows.length) * 100) : 0;
    const projectOverdue = project.status !== 'COMPLETED' && project.status !== 'CANCELLED' && isPastDue(project.due_date);
    return { ...project, taskCount: rows.length, completedCount: completed, overdueCount: overdue, progress, isAtRisk: projectOverdue || overdue > 0 };
  }), [projects, taskSummaries]);

  const visibleProjects = useMemo(() => projectStats.filter((project) => {
    const matchesQuery = !query.trim() || [project.name, project.description, project.department?.name]
      .some((value) => String(value || '').toLowerCase().includes(query.trim().toLowerCase()));
    const matchesStatus = statusFilter === 'ALL' || project.status === statusFilter;
    return matchesQuery && matchesStatus;
  }), [projectStats, query, statusFilter]);

  const currentStats = {
    total: projects.length,
    active: projects.filter((project) => project.status === 'ACTIVE').length,
    atRisk: projectStats.filter((project) => project.isAtRisk).length,
    completed: projects.filter((project) => project.status === 'COMPLETED').length
  };

  const refreshAll = async () => {
    setRefreshing(true);
    await loadWorkspace(true);
    if (selectedProjectId) await loadProjectDetails(selectedProjectId, true);
  };

  const openProject = (project) => {
    setSelectedProjectId(project.id);
    setActiveTab('overview');
    setError('');
  };

  const saveProject = async (values) => {
    if (!profile?.id) throw new Error('Your workspace profile could not be resolved. Sign in again and retry.');
    setSaving(true);
    try {
      if (projectModal?.id) {
        await projectsApi.updateProject(projectModal.id, values);
        setNotice('Project details updated.');
      } else {
        const created = await projectsApi.createProject({ ...values, owner_id: profile.id });
        setSelectedProjectId(created.id);
        setActiveTab('overview');
        setNotice('Project created. You can now add tasks, milestones and members.');
      }
      setProjectModal(null);
      await loadWorkspace(true);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'PROJECT_SAVED' });
    } finally {
      setSaving(false);
    }
  };

  const removeProject = async (project) => {
    if (!canManage || !window.confirm('Delete "' + project.name + '"? Its milestones and member records will be removed. Linked tasks will remain in the workspace, but will no longer belong to this project.')) return;
    try {
      await projectsApi.deleteProject(project.id);
      setSelectedProjectId(null);
      setNotice('Project deleted.');
      await loadWorkspace(true);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'PROJECT_DELETED' });
    } catch (err) { setError(err.message || 'Unable to delete project.'); }
  };

  const createTask = async (values) => {
    if (!profile?.id || !activeProject) throw new Error('Your profile or project could not be resolved.');
    setSaving(true);
    try {
      await projectsApi.createProjectTask(activeProject.id, { ...values, assigned_by: profile.id });
      setTaskModalOpen(false);
      setNotice('Project task created.');
      await Promise.all([loadProjectDetails(activeProject.id, true), loadWorkspace(true)]);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'TASK_CREATED', projectId: activeProject.id });
    } finally { setSaving(false); }
  };

  const createMilestone = async (values) => {
    if (!profile?.id || !activeProject) throw new Error('Your profile or project could not be resolved.');
    setSaving(true);
    try {
      await projectsApi.createProjectMilestone(activeProject.id, { ...values, created_by: profile.id });
      setMilestoneModalOpen(false);
      setNotice('Milestone added.');
      await loadProjectDetails(activeProject.id, true);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'MILESTONE_CREATED', projectId: activeProject.id });
    } finally { setSaving(false); }
  };

  const changeTaskStatus = async (task, status) => {
    try {
      await projectsApi.updateProjectTaskStatus(task.id, status);
      await Promise.all([loadProjectDetails(activeProject.id, true), loadWorkspace(true)]);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'TASK_STATUS_UPDATED', projectId: activeProject.id });
    } catch (err) { setError(err.message || 'Unable to update task status.'); }
  };

  const changeMilestoneStatus = async (milestone, status) => {
    try {
      await projectsApi.updateProjectMilestone(milestone.id, { status });
      await loadProjectDetails(activeProject.id, true);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'MILESTONE_UPDATED', projectId: activeProject.id });
    } catch (err) { setError(err.message || 'Unable to update milestone.'); }
  };

  const deleteTask = async (task) => {
    if (!canManage || !window.confirm('Delete task "' + task.title + '"?')) return;
    try {
      await projectsApi.deleteProjectTask(task.id);
      await Promise.all([loadProjectDetails(activeProject.id, true), loadWorkspace(true)]);
    } catch (err) { setError(err.message || 'Unable to delete task.'); }
  };

  const deleteMilestone = async (milestone) => {
    if (!canManage || !window.confirm('Delete milestone "' + milestone.title + '"?')) return;
    try {
      await projectsApi.deleteProjectMilestone(milestone.id);
      await loadProjectDetails(activeProject.id, true);
    } catch (err) { setError(err.message || 'Unable to delete milestone.'); }
  };

  const openMemberManager = () => {
    setSelectedMemberIds([]);
    setMemberModalOpen(true);
  };

  const addMembers = async () => {
    if (!activeProject || selectedMemberIds.length === 0) return;
    setSaving(true);
    try {
      await projectsApi.addProjectMembers(activeProject.id, selectedMemberIds);
      setMemberModalOpen(false);
      setSelectedMemberIds([]);
      await loadProjectDetails(activeProject.id, true);
      setNotice('Project members updated.');
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'MEMBERS_UPDATED', projectId: activeProject.id });
    } catch (err) { setError(err.message || 'Unable to add project members.'); }
    finally { setSaving(false); }
  };

  const removeMember = async (member) => {
    const name = member.profile?.full_name || 'this member';
    if (!canManage || !window.confirm('Remove ' + name + ' from this project?')) return;
    try {
      await projectsApi.removeProjectMember(member.id);
      await loadProjectDetails(activeProject.id, true);
      broadcastRealtimeEvent('teamsync_bc_projects', { action: 'MEMBER_REMOVED', projectId: activeProject.id });
    } catch (err) { setError(err.message || 'Unable to remove member.'); }
  };

  if (loading) return <LoadingSpinner text="Loading project workspace..." size="large" />;

  const availableMembers = users.filter((user) =>
    user.id !== activeProject?.owner_id &&
    !projectMembers.some((member) => member.user_id === user.id)
  );

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-6 pb-10">
      {!selectedProjectId ? (
        <>
          <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <div className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Workspace / Delivery</div>
              <h1 className="flex items-center gap-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl"><FolderKanban className="h-7 w-7" /> Project Management Hub</h1>
              <p className="mt-2 max-w-2xl text-sm text-neutral-400">Plan initiatives, organise delivery teams, track milestones and keep project work connected to your existing tasks.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={refreshAll} disabled={refreshing} className="inline-flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-900 disabled:opacity-50"><RefreshCw className={'h-3.5 w-3.5 ' + (refreshing ? 'animate-spin' : '')} /> Refresh</button>
              {canManage && <button type="button" onClick={() => setProjectModal({})} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black hover:bg-neutral-200"><Plus className="h-4 w-4" /> New project</button>}
            </div>
          </header>

          {notice && <div className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-950 px-4 py-3 text-xs text-neutral-200"><span>{notice}</span><button onClick={() => setNotice('')} className="text-neutral-500 hover:text-white">Dismiss</button></div>}
          {error && <div className="rounded-xl border border-amber-900/60 bg-amber-950/20 px-4 py-3 text-xs leading-relaxed text-amber-200"><div className="font-bold">Project workspace needs attention</div><p className="mt-1">{error}</p><p className="mt-1 text-amber-300/70">Confirm that migration 010_project_management_hub.sql has been applied to the connected Supabase project.</p></div>}

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="All projects" value={currentStats.total} detail="Visible in your workspace" icon={FolderKanban} />
            <StatCard label="Active" value={currentStats.active} detail="Currently in delivery" icon={Clock3} />
            <StatCard label="At risk" value={currentStats.atRisk} detail="Overdue project or tasks" icon={AlertTriangle} />
            <StatCard label="Completed" value={currentStats.completed} detail="Successfully delivered" icon={CheckCircle2} />
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border border-neutral-800 bg-neutral-950 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm"><Search className="absolute left-3.5 top-3 h-4 w-4 text-neutral-500" /><input className={inputClass + ' pl-10'} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects or departments..." /></div>
            <div className="flex flex-wrap items-center gap-2">
              <select className="rounded-xl border border-neutral-800 bg-black px-3 py-2.5 text-xs text-neutral-200 outline-none focus:border-neutral-500" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="ALL">All statuses</option>{PROJECT_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
              <span className="text-[11px] text-neutral-500">{visibleProjects.length} project{visibleProjects.length === 1 ? '' : 's'}</span>
            </div>
          </div>

          {visibleProjects.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-neutral-800 bg-neutral-950/70 px-6 py-16 text-center">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-neutral-800 bg-neutral-900"><FolderKanban className="h-6 w-6 text-neutral-400" /></div>
              <h2 className="text-lg font-bold text-white">{projects.length ? 'No matching projects' : 'Your project portfolio starts here'}</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-neutral-500">{projects.length ? 'Try changing the search term or status filter.' : canManage ? 'Create your first project, set a delivery target and bring the right people together.' : 'Projects you own or have been assigned to will appear here.'}</p>
              {canManage && projects.length === 0 && <button type="button" onClick={() => setProjectModal({})} className="mt-5 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black hover:bg-neutral-200"><Plus className="mr-1 inline h-4 w-4" /> Create your first project</button>}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {visibleProjects.map((project) => (
                <button key={project.id} type="button" onClick={() => openProject(project)} className="group rounded-2xl border border-neutral-800 bg-neutral-950 p-5 text-left transition hover:-translate-y-0.5 hover:border-neutral-600 hover:bg-neutral-900/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-neutral-800 bg-neutral-900 text-white"><FolderKanban className="h-5 w-5" /></div>
                      <div className="min-w-0"><h3 className="truncate text-base font-bold text-white">{project.name}</h3><p className="mt-1 line-clamp-2 min-h-8 text-xs leading-relaxed text-neutral-500">{project.description || 'No project description yet.'}</p></div>
                    </div>
                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-neutral-600 transition group-hover:translate-x-1 group-hover:text-white" />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2"><Badge value={project.status} /> <Badge value={project.priority} label={project.priority + ' priority'} />{project.isAtRisk && <span className="inline-flex items-center gap-1 rounded-full border border-red-900/60 bg-red-950/30 px-2.5 py-1 text-[10px] font-bold text-red-300"><AlertTriangle className="h-3 w-3" /> At risk</span>}</div>
                  <div className="mt-5">
                    <div className="mb-2 flex items-center justify-between text-[11px]"><span className="text-neutral-500">Task progress · {project.completedCount}/{project.taskCount} completed</span><span className="font-bold text-white">{project.progress}%</span></div>
                    <ProgressBar value={project.progress} />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 pt-3 text-[11px] text-neutral-500">
                    <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" />{project.department?.name || 'Workspace-wide'}</span>
                    <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />Due {formatDate(project.due_date)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        activeProject ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => { setSelectedProjectId(null); setError(''); }} className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-400 hover:text-white"><ArrowLeft className="h-4 w-4" /> All projects</button>
              {canManage && <div className="flex items-center gap-2"><button type="button" onClick={() => setProjectModal(activeProject)} className="inline-flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs font-semibold text-neutral-300 hover:bg-neutral-900"><Pencil className="h-3.5 w-3.5" /> Edit project</button><button type="button" onClick={() => removeProject(activeProject)} className="inline-flex items-center gap-2 rounded-xl border border-red-900/50 bg-red-950/20 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /> Delete</button></div>}
            </div>

            <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                <div className="max-w-3xl">
                  <div className="mb-3 flex flex-wrap items-center gap-2"><Badge value={activeProject.status} /><Badge value={activeProject.priority} label={activeProject.priority + ' priority'} /></div>
                  <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{activeProject.name}</h1>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-400">{activeProject.description || 'No project description has been added.'}</p>
                </div>
                <div className="grid min-w-[220px] grid-cols-2 gap-3">
                  <div className="rounded-xl border border-neutral-800 bg-black/60 p-3"><span className="text-[10px] uppercase tracking-wide text-neutral-500">Start date</span><p className="mt-1 text-xs font-semibold text-white">{formatDate(activeProject.start_date)}</p></div>
                  <div className="rounded-xl border border-neutral-800 bg-black/60 p-3"><span className="text-[10px] uppercase tracking-wide text-neutral-500">Target date</span><p className={'mt-1 text-xs font-semibold ' + (isPastDue(activeProject.due_date) && activeProject.status !== 'COMPLETED' ? 'text-red-300' : 'text-white')}>{formatDate(activeProject.due_date)}</p></div>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3 border-t border-neutral-800 pt-4 sm:grid-cols-4">
                <div><span className="text-[10px] uppercase tracking-wide text-neutral-500">Task progress</span><p className="mt-1 text-xl font-bold text-white">{projectTasks.length ? Math.round((projectTasks.filter((task) => task.status === 'COMPLETED').length / projectTasks.length) * 100) : 0}%</p></div>
                <div><span className="text-[10px] uppercase tracking-wide text-neutral-500">Open tasks</span><p className="mt-1 text-xl font-bold text-white">{projectTasks.filter((task) => task.status !== 'COMPLETED').length}</p></div>
                <div><span className="text-[10px] uppercase tracking-wide text-neutral-500">Milestones</span><p className="mt-1 text-xl font-bold text-white">{milestones.filter((item) => item.status === 'COMPLETED').length}/{milestones.length}</p></div>
                <div><span className="text-[10px] uppercase tracking-wide text-neutral-500">Team members</span><p className="mt-1 text-xl font-bold text-white">{projectMembers.length + 1}</p></div>
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800">
              <div className="flex flex-wrap gap-1">
                {[['overview', 'Overview', LayoutGrid], ['tasks', 'Tasks', ListChecks], ['milestones', 'Milestones', Flag], ['members', 'Team', Users]].map(([value, label, Icon]) => <button key={value} type="button" onClick={() => setActiveTab(value)} className={'inline-flex items-center gap-2 border-b-2 px-3 py-3 text-xs font-semibold transition ' + (activeTab === value ? 'border-white text-white' : 'border-transparent text-neutral-500 hover:text-neutral-200')}><Icon className="h-3.5 w-3.5" />{label}</button>)}
              </div>
              <div className="flex items-center gap-2 pb-2">
                {activeTab === 'tasks' && canManage && <button type="button" onClick={() => setTaskModalOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[11px] font-bold text-black"><Plus className="h-3.5 w-3.5" /> Add task</button>}
                {activeTab === 'milestones' && canManage && <button type="button" onClick={() => setMilestoneModalOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[11px] font-bold text-black"><Plus className="h-3.5 w-3.5" /> Add milestone</button>}
                {activeTab === 'members' && canManage && <button type="button" onClick={openMemberManager} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[11px] font-bold text-black"><UserPlus className="h-3.5 w-3.5" /> Add members</button>}
              </div>
            </div>

            {error && <div className="rounded-xl border border-red-900/50 bg-red-950/20 px-4 py-3 text-xs text-red-300">{error}</div>}
            {detailLoading ? <LoadingSpinner text="Loading project details..." /> : (
              <>
                {activeTab === 'overview' && (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5">
                      <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-bold text-white">Delivery progress</h2><p className="mt-1 text-[11px] text-neutral-500">Completion based on linked tasks</p></div><Target className="h-5 w-5 text-neutral-500" /></div>
                      <div className="mb-2 flex items-end justify-between"><span className="text-3xl font-extrabold text-white">{projectTasks.length ? Math.round((projectTasks.filter((task) => task.status === 'COMPLETED').length / projectTasks.length) * 100) : 0}%</span><span className="text-[11px] text-neutral-500">{projectTasks.filter((task) => task.status === 'COMPLETED').length} of {projectTasks.length} tasks done</span></div>
                      <ProgressBar value={projectTasks.length ? (projectTasks.filter((task) => task.status === 'COMPLETED').length / projectTasks.length) * 100 : 0} />
                      <div className="mt-5 grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-xl bg-black p-3"><p className="text-lg font-bold text-white">{projectTasks.filter((task) => task.status === 'TODO').length}</p><p className="text-[10px] text-neutral-500">To do</p></div>
                        <div className="rounded-xl bg-black p-3"><p className="text-lg font-bold text-amber-300">{projectTasks.filter((task) => task.status === 'IN_PROGRESS').length}</p><p className="text-[10px] text-neutral-500">In progress</p></div>
                        <div className="rounded-xl bg-black p-3"><p className="text-lg font-bold text-emerald-300">{projectTasks.filter((task) => task.status === 'COMPLETED').length}</p><p className="text-[10px] text-neutral-500">Completed</p></div>
                      </div>
                    </section>
                    <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5">
                      <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-bold text-white">Upcoming milestones</h2><p className="mt-1 text-[11px] text-neutral-500">Next delivery checkpoints</p></div><Flag className="h-5 w-5 text-neutral-500" /></div>
                      {milestones.length ? <div className="space-y-3">{milestones.slice(0, 4).map((milestone) => <div key={milestone.id} className="flex items-start justify-between gap-3 border-b border-neutral-800/70 pb-3 last:border-0 last:pb-0"><div className="min-w-0"><p className="truncate text-xs font-semibold text-white">{milestone.title}</p><p className="mt-1 text-[11px] text-neutral-500">{formatDate(milestone.due_date)}</p></div><Badge value={milestone.status} /></div>)}</div> : <p className="py-8 text-center text-xs text-neutral-500">No milestones created yet.</p>}
                    </section>
                    <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 lg:col-span-2">
                      <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-bold text-white">Recently updated tasks</h2><p className="mt-1 text-[11px] text-neutral-500">Work linked to this project</p></div><button type="button" onClick={() => setActiveTab('tasks')} className="text-[11px] font-semibold text-neutral-400 hover:text-white">View all <ChevronRight className="ml-1 inline h-3 w-3" /></button></div>
                      {projectTasks.length ? <div className="space-y-2">{projectTasks.slice(0, 5).map((task) => <div key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-black/60 px-3.5 py-3"><div className="min-w-0"><p className="truncate text-xs font-semibold text-white">{task.title}</p><p className="mt-1 text-[11px] text-neutral-500">{task.assignee?.full_name || 'Unassigned'} · Due {formatDate(task.deadline)}</p></div><Badge value={task.status} /></div>)}</div> : <p className="py-8 text-center text-xs text-neutral-500">No tasks linked to this project yet.</p>}
                    </section>
                  </div>
                )}

                {activeTab === 'tasks' && (
                  <section className="overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950">
                    <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3"><div><h2 className="text-sm font-bold text-white">Project tasks</h2><p className="mt-1 text-[11px] text-neutral-500">{projectTasks.length} linked deliverables</p></div><ListChecks className="h-5 w-5 text-neutral-500" /></div>
                    {projectTasks.length ? <div className="divide-y divide-neutral-800/80">{projectTasks.map((task) => {
                      const canUpdate = canManage || task.assigned_to === profile?.id;
                      return <div key={task.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-white">{task.title}</p>{task.description && <p className="mt-1 line-clamp-2 text-xs text-neutral-500">{task.description}</p>}<div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500"><span>{task.assignee?.full_name || 'Unassigned'}</span><span>·</span><span>{task.priority} priority</span><span>·</span><span className={isPastDue(task.deadline) && task.status !== 'COMPLETED' ? 'text-red-300' : ''}>Due {formatDate(task.deadline)}</span></div></div><div className="flex items-center gap-2"><select aria-label={'Status for ' + task.title} disabled={!canUpdate} className="rounded-lg border border-neutral-800 bg-black px-2.5 py-2 text-[11px] text-neutral-200 disabled:opacity-50" value={task.status} onChange={(e) => changeTaskStatus(task, e.target.value)}>{TASK_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>{canManage && <button type="button" onClick={() => deleteTask(task)} aria-label={'Delete ' + task.title} className="rounded-lg p-2 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>}</div></div>;
                    })}</div> : <div className="p-12 text-center"><ListChecks className="mx-auto h-8 w-8 text-neutral-600" /><p className="mt-3 text-sm font-semibold text-white">No project tasks yet</p><p className="mt-1 text-xs text-neutral-500">Add the first deliverable to start tracking progress.</p></div>}
                  </section>
                )}

                {activeTab === 'milestones' && (
                  <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5">
                    <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-bold text-white">Project milestones</h2><p className="mt-1 text-[11px] text-neutral-500">Track important checkpoints and delivery dates</p></div><Flag className="h-5 w-5 text-neutral-500" /></div>
                    {milestones.length ? <div className="space-y-3">{milestones.map((milestone, index) => <div key={milestone.id} className="flex flex-col gap-3 rounded-xl border border-neutral-800 bg-black/50 p-4 sm:flex-row sm:items-center"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-900 text-xs font-bold text-neutral-300">{index + 1}</div><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-white">{milestone.title}</p>{milestone.description && <p className="mt-1 text-xs text-neutral-500">{milestone.description}</p>}<p className="mt-2 text-[11px] text-neutral-500">Target: {formatDate(milestone.due_date)}</p></div><div className="flex items-center gap-2">{canManage ? <select className="rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-2 text-[11px] text-neutral-200" value={milestone.status} onChange={(e) => changeMilestoneStatus(milestone, e.target.value)}>{MILESTONE_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select> : <Badge value={milestone.status} />}{canManage && <button type="button" onClick={() => deleteMilestone(milestone)} aria-label={'Delete ' + milestone.title} className="rounded-lg p-2 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>}</div></div>)}</div> : <div className="py-12 text-center"><Flag className="mx-auto h-8 w-8 text-neutral-600" /><p className="mt-3 text-sm font-semibold text-white">No milestones planned</p><p className="mt-1 text-xs text-neutral-500">Add checkpoints to make project delivery easier to follow.</p></div>}
                  </section>
                )}

                {activeTab === 'members' && (
                  <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5">
                    <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-bold text-white">Project team</h2><p className="mt-1 text-[11px] text-neutral-500">People assigned to deliver this project</p></div><Users className="h-5 w-5 text-neutral-500" /></div>
                    <div className="mb-3 flex items-center gap-3 rounded-xl border border-neutral-800 bg-black/50 p-3.5"><div className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-800 text-xs font-bold text-white">{activeProject.owner?.full_name?.slice(0, 1) || 'O'}</div><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-white">{activeProject.owner?.full_name || 'Project owner'}</p><p className="text-[11px] text-neutral-500">Project owner · {activeProject.owner?.email || ''}</p></div><Badge value="MANAGER" label="Owner" /></div>
                    {projectMembers.length ? <div className="space-y-2">{projectMembers.map((member) => <div key={member.id} className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-black/40 p-3"><div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-neutral-800 text-xs font-bold text-white">{member.profile?.avatar_url ? <img src={member.profile.avatar_url} alt="" className="h-full w-full object-cover" /> : member.profile?.full_name?.slice(0, 1) || 'U'}</div><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold text-white">{member.profile?.full_name || 'Team member'}</p><p className="text-[11px] text-neutral-500">{member.profile?.email || member.profile?.role}</p></div><Badge value="CONTRIBUTOR" label="Contributor" />{canManage && <button type="button" onClick={() => removeMember(member)} aria-label={'Remove ' + (member.profile?.full_name || 'member')} className="rounded-lg p-2 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><X className="h-3.5 w-3.5" /></button>}</div>)}</div> : <p className="py-8 text-center text-xs text-neutral-500">No additional members assigned yet.</p>}
                  </section>
                )}
              </>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-neutral-800 bg-neutral-950 p-8 text-center"><p className="text-sm text-neutral-400">This project is no longer available or you do not have access to it.</p><button onClick={() => setSelectedProjectId(null)} className="mt-3 text-xs font-bold text-white underline">Return to projects</button></div>
        )
      )}

      {projectModal && <Modal title={projectModal.id ? 'Edit project' : 'Create a project'} description="Define the project scope, ownership and target delivery dates." onClose={() => setProjectModal(null)}><ProjectForm initial={projectModal.id ? projectModal : null} departments={departments} saving={saving} onCancel={() => setProjectModal(null)} onSubmit={saveProject} /></Modal>}
      {taskModalOpen && activeProject && <Modal title="Add project task" description={'Create a deliverable linked to ' + activeProject.name + '.'} onClose={() => setTaskModalOpen(false)}><TaskForm project={activeProject} members={users.filter((user) => user.is_active !== false)} saving={saving} onCancel={() => setTaskModalOpen(false)} onSubmit={createTask} /></Modal>}
      {milestoneModalOpen && activeProject && <Modal title="Add milestone" description="Add a checkpoint to the project delivery plan." onClose={() => setMilestoneModalOpen(false)}><MilestoneForm saving={saving} onCancel={() => setMilestoneModalOpen(false)} onSubmit={createMilestone} /></Modal>}
      {memberModalOpen && activeProject && <Modal title="Add project members" description="Choose active workspace users who should be able to view this project and its tasks." onClose={() => setMemberModalOpen(false)} wide>
        {availableMembers.length ? <div className="max-h-[55vh] space-y-2 overflow-y-auto">{availableMembers.map((member) => <label key={member.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-neutral-800 bg-black/50 p-3 hover:bg-neutral-900"><input type="checkbox" checked={selectedMemberIds.includes(member.id)} onChange={(e) => setSelectedMemberIds((prev) => e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id))} className="h-4 w-4 accent-white" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-white">{member.full_name}</p><p className="text-[11px] text-neutral-500">{member.email}</p></div><span className="rounded-full border border-neutral-800 px-2 py-1 text-[9px] font-bold text-neutral-400">{member.role}</span></label>)}</div> : <p className="rounded-xl border border-neutral-800 p-6 text-center text-xs text-neutral-500">All active users are already assigned to this project.</p>}
        <div className="mt-4 flex justify-end gap-2 border-t border-neutral-800 pt-4"><button type="button" onClick={() => setMemberModalOpen(false)} className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300">Cancel</button><button type="button" onClick={addMembers} disabled={saving || selectedMemberIds.length === 0} className="rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black disabled:opacity-50">{saving ? 'Adding...' : 'Add ' + selectedMemberIds.length + ' member(s)'}</button></div>
      </Modal>}
    </div>
  );
}
