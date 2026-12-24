import React, { useEffect, useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { timeApi } from '../../api/timeApi';
import { showHours } from '../../utils/calendarDays';
import { FIELD } from '../common/FormDialog';
import { ActionButton, PANEL, PRIMARY, QUIET } from '../workspace/ui';
import { readTarget, TargetSelect } from './TimeForms';

/** Counts on from what the server knows, so a reload or another device shows the same time. */
const useElapsed = (timer) => {
  const [now, setNow] = useState(Date.now);
  const isRunning = timer?.timer === 'RUNNING';
  useEffect(() => {
    if (!isRunning) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning]);
  if (!timer) return 0;
  return timer.seconds + (isRunning ? Math.max(0, Math.floor((now - new Date(timer.runningSince).getTime()) / 1000)) : 0);
};

export const TimerBar = ({ timer, targets, onChanged }) => {
  const [target, setTarget] = useState('');
  const [description, setDescription] = useState('');
  const elapsed = useElapsed(timer);
  const step = (name) => async () => { await timeApi.changeTimer(name); await onChanged(); };

  return (
    <section aria-label="Timer" className={`${PANEL} flex flex-col gap-3 p-4 sm:flex-row sm:items-center`}>
      {timer ? (
        <>
          <p className="font-mono text-3xl font-bold tabular-nums text-white" role="timer">{showHours(elapsed)}<span className="text-base text-neutral-400">:{String(elapsed % 60).padStart(2, '0')}</span></p>
          <p className="min-w-0 flex-1 text-xs text-neutral-300"><span className="block truncate text-sm font-semibold text-white">{timer.taskTitle || timer.projectName || 'Other work'}</span>{timer.timer === 'PAUSED' ? 'Paused' : 'Running'}{timer.description && `, ${timer.description}`}</p>
          <div className="flex gap-2">
            {timer.timer === 'RUNNING'
              ? <ActionButton className={QUIET} failure="The timer could not be paused." onAction={step('pause')}><Pause className="h-3.5 w-3.5" /> Pause</ActionButton>
              : <ActionButton className={QUIET} failure="The timer could not go on." onAction={step('resume')}><Play className="h-3.5 w-3.5" /> Go on</ActionButton>}
            <ActionButton className={PRIMARY} failure="The timer could not be stopped." done="Your time was saved." onAction={step('stop')}><Square className="h-3.5 w-3.5" /> Stop</ActionButton>
          </div>
        </>
      ) : (
        <>
          <TargetSelect label="What you work on" value={target} onChange={setTarget} targets={targets} className={`${FIELD} sm:max-w-xs`} />
          <input value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="What are you doing? (optional)" className={`${FIELD} min-w-0 flex-1`} />
          <ActionButton className={`${PRIMARY} shrink-0`} failure="The timer could not be started." onAction={async () => { await timeApi.startTimer({ ...readTarget(target), description }); setDescription(''); await onChanged(); }}><Play className="h-3.5 w-3.5" /> Start timer</ActionButton>
        </>
      )}
    </section>
  );
};
