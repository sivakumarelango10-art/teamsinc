import React, { useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ListTodo } from 'lucide-react';
import { tasksApi } from '../../api/tasksApi';
import TaskDetailsModal from '../../components/tasks/TaskDetailsModal';
import { Loaded, Nothing } from '../../components/workspace/ui';
import { useLoaded } from '../../hooks/useLoaded';

/** The address of one task, for links in notifications, messages and emails. Closing leads to the start page of the role. */
const TaskPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const load = useCallback(() => tasksApi.getTaskById(id), [id]);
  const { data: task, ...state } = useLoaded(load, { failure: 'This task was deleted, or you may not see it.' });
  return (
    <Loaded {...state} isEmpty={!task} empty={<Nothing icon={ListTodo} title="No task" />}>
      {task && <TaskDetailsModal task={task} onClose={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'))} />}
    </Loaded>
  );
};
export default TaskPage;
