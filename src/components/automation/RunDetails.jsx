import React, { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { automationApi } from '../../api/automationApi';
import { useLoaded } from '../../hooks/useLoaded';
import { ActionButton, Chip, Facts, Loaded, PRIMARY, RecordDialog, showTime } from '../workspace/ui';
import { CATEGORY_LABELS, RUN_LABELS, RUN_TONES, STEP_LABELS, STEP_TONES } from './automationText';
import StudioCanvas from './StudioCanvas';

/** The step at which a failed run stopped has no state of its own, so it is read from the record. */
const statesOf = ({ states, status, steps }) => { const failed = status === 'FAILED' && steps.findLast((step) => step.status === 'FAILED')?.step; return failed ? { ...states, [failed]: { state: 'FAILED' } } : states; };

/** One run with everything that happened, step by step. */
export const RunDetails = ({ id, onClose, onChanged }) => {
  const load = useCallback(() => automationApi.getRun(id), [id]);
  const { data: run, reload, ...state } = useLoaded(load, { tables: ['workflow_runs'], failure: 'This run could not be loaded.' });
  const act = (action) => async () => { await action(id); await reload(); onChanged(); };
  const isOpen = run && ['QUEUED', 'RUNNING', 'WAITING'].includes(run.status);
  return (
    <RecordDialog wide title={run?.workflow.name || 'Run'} subtitle={run?.subject} onClose={onClose} footer={run && (isOpen || run.status === 'FAILED') && <>
      {isOpen && <ActionButton failure="The run could not be cancelled." done="Cancelled." onAction={act(automationApi.cancelRun)}>Cancel this run</ActionButton>}
      {run.status === 'FAILED' && <ActionButton className={PRIMARY} failure="The run could not be repeated." done="It continues with the step that failed." onAction={act(automationApi.repeatRun)}>Try again</ActionButton>}
    </>}>
      <Loaded {...state} reload={reload} isEmpty={!run} empty={null}>
        {run && <>
          <Facts items={[['Result', <Chip key="s" tone={RUN_TONES[run.status]}>{RUN_LABELS[run.status]}</Chip>], ['Started', showTime(run.createdAt)], ['Finished', run.finishedAt && showTime(run.finishedAt)], ['Next try', run.status === 'QUEUED' && run.attempts > 0 ? showTime(run.tryAt) : ''], ['Record', run.link && <Link key="l" to={run.link} className="underline">{run.subject || 'Open'}</Link>]]} />
          {run.definition.steps.length > 0 && <div className="h-72 overflow-hidden rounded-2xl border border-neutral-800 bg-black"><StudioCanvas workflow={run.definition} names={run.names} states={statesOf(run)} /></div>}
          <ol className="space-y-4 border-l border-neutral-800 pl-4">
            {run.steps.map((step) => (
              <li key={step.id} className="relative text-xs leading-relaxed text-neutral-300">
                <span aria-hidden="true" className="absolute -left-[1.31rem] top-1.5 h-2 w-2 rounded-full bg-neutral-600" />
                <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-white">{step.title}</span><Chip tone={STEP_TONES[step.status]}>{STEP_LABELS[step.status]}</Chip></div>
                {step.detail && <p className="mt-1 whitespace-pre-line break-words">{step.detail}</p>}
                <p className="mt-0.5 text-[11px] text-neutral-400">{showTime(step.at)}{step.durationMs > 0 && `, took ${(step.durationMs / 1000).toFixed(1)} s`}{step.category && `, ${CATEGORY_LABELS[step.category].toLowerCase()}`}{step.link && <>, <Link to={step.link} className="underline">open</Link></>}</p>
              </li>
            ))}
          </ol>
        </>}
      </Loaded>
    </RecordDialog>
  );
};
