import React, { useState, useCallback } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { tasksApi } from '../../api/tasksApi';
import { useLoaded } from '../../hooks/useLoaded';
import TaskCard from '../../components/tasks/TaskCard';
import TaskDetailsModal from '../../components/tasks/TaskDetailsModal';
import { Loaded } from '../../components/common/Loaded';
import { CardsSkeleton } from '../../components/common/loading';
import EmptyState from '../../components/common/EmptyState';
import { CheckSquare, Search } from 'lucide-react';
import { showError } from '../../utils/notices';
import { TASK_STATUSES } from '../../utils/projectMetrics';

const MyTasks = () => {
  const { profile } = useAuth();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedTask, setSelectedTask] = useState(null);

  const load = useCallback(() => tasksApi.getTasks({ assigned_to: profile.id }), [profile.id]);
  const { data, reload, setData: setTasks, ...state } = useLoaded(load, { tables: ['tasks'], failure: 'Your tasks could not be loaded.' });
  const tasks = data || [];

  const handleStatusChange = async (taskId, newStatus) => {
    // Shown at once, and taken back when it was refused.
    const show = (status) => setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, status } : task)));
    const previous = tasks.find(({ id }) => id === taskId).status;
    show(newStatus);
    try {
      await tasksApi.updateTaskStatus(taskId, newStatus);
      await reload();
    } catch (err) {
      show(previous);
      showError(err, 'The status could not be changed.');
    }
  };

  const filteredTasks = tasks.filter((t) => {
    const matchesSearch =
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.description && t.description.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
          <CheckSquare className="w-7 h-7 text-white" />
          My Tasks
        </h1>
        <p className="text-xs md:text-sm text-neutral-400 mt-1">
          Review deliverables assigned to you. Transition task cards to signal execution progress.
        </p>
      </div>

      {/* Filter Tabs & Search Bar */}
      <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3" />
          <input
            type="search"
            aria-label="Search my tasks"
            placeholder="Search my tasks..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-3.5 py-2 bg-black border border-neutral-800 rounded-xl text-white placeholder-neutral-600 text-xs focus:outline-none focus:border-white transition"
          />
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-black border border-neutral-800 w-full sm:w-auto overflow-x-auto">
          {[{ value: 'ALL', label: 'All' }, ...TASK_STATUSES].map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={statusFilter === value}
              onClick={() => setStatusFilter(value)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                statusFilter === value
                  ? 'bg-white text-black shadow-sm'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Task List */}
      <Loaded {...state} reload={reload} isEmpty={!data} skeleton={<CardsSkeleton label="your tasks" />}>
        {filteredTasks.length === 0 ? (
          <EmptyState
            icon={CheckSquare}
            title={tasks.length ? 'No task fits' : 'No tasks yet'}
            description={tasks.length ? 'Change the search or the filter.' : 'Tasks that are given to you appear here.'}
          />
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTasks.map((t) => (
            <TaskCard
              key={t.id}
              task={t}
              canManage={false}
              canUpdateStatus={true}
              onStatusChange={handleStatusChange}
              onClick={(task) => setSelectedTask(task)}
            />
          ))}
        </div>
        )}
      </Loaded>

      {selectedTask && <TaskDetailsModal task={selectedTask} onClose={() => setSelectedTask(null)} />}
    </div>
  );
};

export default MyTasks;
