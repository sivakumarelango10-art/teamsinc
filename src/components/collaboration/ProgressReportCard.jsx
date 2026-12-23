import React from 'react';
import { TrendingUp } from 'lucide-react';
import { format } from 'date-fns';
import { TaskStatusBadge } from '../tasks/TaskStatusBadge';
import { CardFrame, CardText, ProgressBar } from './CardFrame';

const ProgressReportCard = ({ report, onOpenTask }) => (
  <CardFrame
    icon={TrendingUp}
    kind="Progress report"
    badge={<TaskStatusBadge status={report.status} />}
    title={report.task?.title || 'Task'}
    author={report.reporter}
    createdAt={report.created_at}
    onOpenTask={onOpenTask && (() => onOpenTask(report.task_id))}
  >
    <ProgressBar label="Progress" percentage={report.progress_percentage || 0} />
    <p className="whitespace-pre-wrap break-words leading-relaxed">{report.summary}</p>
    <CardText label="Blockers" text={report.blockers} tone="text-red-300" />
    <CardText label="Help needed" text={report.assistance_required} tone="text-red-300" />
    <CardText label="Done so far" text={report.work_completed} />
    <CardText label="In progress" text={report.work_in_progress} />
    <CardText label="Next steps" text={report.next_steps} />
    <CardText label="Expected to be finished on" text={report.expected_completion_date && format(new Date(report.expected_completion_date.slice(0, 10) + 'T00:00:00'), 'MMM d, yyyy')} />
  </CardFrame>
);

export default ProgressReportCard;
