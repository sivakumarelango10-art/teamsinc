import { useEffect, useState } from 'react';
import { tasksApi } from '../../api/tasksApi';
import { isOpenTask } from '../../utils/projectMetrics';
import { showError } from '../../utils/notices';

/** The unfinished tasks to choose from in a dialog. */
export function useOpenTasks({ assignedTo, enabled = true } = {}) {
  const [tasks, setTasks] = useState([]);

  useEffect(() => {
    if (!enabled) return undefined;
    let isCurrent = true;
    tasksApi.getTasks({ assigned_to: assignedTo })
      .then((rows) => { if (isCurrent) setTasks(rows.filter(isOpenTask)); })
      .catch((error) => showError(error, 'The tasks could not be loaded.'));
    return () => { isCurrent = false; };
  }, [assignedTo, enabled]);

  return tasks;
}
