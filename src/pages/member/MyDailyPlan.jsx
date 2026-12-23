import React, { useState, useEffect, useCallback } from 'react';
import { addDays, format } from 'date-fns';
import { Calendar } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { tasksApi } from '../../api/tasksApi';
import Avatar from '../../components/common/Avatar';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import PersonLink from '../../components/common/PersonLink';
import TaskCard from '../../components/tasks/TaskCard';
import { useAuth } from '../../hooks/useAuth';
import { useRealtime } from '../../hooks/useRealtime';
import { showError } from '../../utils/notices';
import { isInDayPlan, toDayString } from '../../utils/projectMetrics';

/** What the signed-in person has to do today and tomorrow, and who they work with. */
const MyDailyPlan = () => {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState([]);
  const [departments, setDepartments] = useState([]);

  const load = useCallback(async () => {
    try {
      const [myTasks, myDepartments, members] = await Promise.all([
        tasksApi.getTasks({ assigned_to: profile.id }),
        departmentsApi.getUserDepartments(profile.id),
        departmentsApi.getAllDepartmentMemberships()
      ]);
      setTasks(myTasks);
      setDepartments(myDepartments.map((department) => ({
        ...department,
        teammates: (members[department.id] || []).filter((person) => person.is_active && person.id !== profile.id)
      })));
    } catch (err) {
      showError(err, 'Your daily plan could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [profile.id]);
  useEffect(() => { load(); }, [load]);
  useRealtime(['tasks', 'department_members', 'departments'], load);

  const changeStatus = async (taskId, status) => {
    try {
      await tasksApi.updateTaskStatus(taskId, status);
      await load();
    } catch (err) {
      showError(err, 'The status could not be changed.');
    }
  };

  if (loading) return <LoadingSpinner text="Loading your daily plan..." size="large" />;

  const today = new Date();
  const days = [
    { title: 'Today', date: today, empty: 'Nothing is due today.' },
    { title: 'Tomorrow', date: addDays(today, 1), empty: 'Nothing is planned for tomorrow yet.' }
  ].map((day) => ({ ...day, tasks: tasks.filter((task) => isInDayPlan(task, toDayString(day.date))) }));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-white md:text-3xl">
          <Calendar className="h-7 w-7" /> My Daily Plan
        </h1>
        <p className="mt-1 text-xs text-neutral-400 md:text-sm">Your tasks for today and tomorrow. Late tasks and tasks without a date stay in today until they are done.</p>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        {days.map((day) => (
          <section key={day.title} aria-label={day.title} className="min-w-0">
            <div className="mb-4 flex items-baseline justify-between border-b border-neutral-800 pb-3">
              <h2 className="text-lg font-bold text-white">{day.title} <span className="text-sm font-normal text-neutral-500">{day.tasks.length}</span></h2>
              <span className="text-xs text-neutral-400">{format(day.date, 'EEEE, d MMM')}</span>
            </div>
            {day.tasks.length === 0
              ? <p className="py-6 text-sm text-neutral-500">{day.empty}</p>
              : <div className="space-y-4">{day.tasks.map((task) => <TaskCard key={task.id} task={task} canUpdateStatus onStatusChange={changeStatus} />)}</div>}
          </section>
        ))}
      </div>

      <section aria-label="Your departments">
        <h2 className="mb-4 border-b border-neutral-800 pb-3 text-lg font-bold text-white">Your departments</h2>
        {departments.length === 0 && <p className="text-sm text-neutral-500">You are not in a department yet. The Founder or an Admin can add you.</p>}
        <div className="grid gap-6 lg:grid-cols-2">
          {departments.map((department) => (
            <div key={department.id}>
              <h3 className="text-sm font-bold text-white">{department.name}</h3>
              {department.description && <p className="mt-1 text-xs text-neutral-400">{department.description}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {department.teammates.map((person) => (
                  <PersonLink key={person.id} person={person} className="flex items-center gap-2 rounded-full border border-neutral-800 py-1 pl-1 pr-3 text-xs text-neutral-200">
                    <Avatar src={person.avatar_url} name={person.full_name} size="xs" rounded="rounded-full" /> {person.full_name}
                  </PersonLink>
                ))}
                {department.teammates.length === 0 && <p className="text-xs text-neutral-500">You are the only person here.</p>}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default MyDailyPlan;
