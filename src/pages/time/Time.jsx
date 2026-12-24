import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Lock, Pencil, Plus, Send, Timer, Trash2 } from 'lucide-react';
import { timeApi } from '../../api/timeApi';
import { EntryDialog, ReasonDialog } from '../../components/time/TimeForms';
import { TimeReport } from '../../components/time/TimeReport';
import { TimerBar } from '../../components/time/TimerBar';
import { ActionButton, Chip, Loaded, Nothing, Page, Panel, Person, PRIMARY, QUIET, showDay, showTime, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays, daysBetween, mondayOf, showHours, today as dayOfViewer } from '../../utils/calendarDays';
import { showError, showNotice } from '../../utils/notices';

const SHEET_STATUS = {
  SUBMITTED: { label: 'Waits for approval', tone: 'info' }, APPROVED: { label: 'Approved', tone: 'good' }, REJECTED: { label: 'Rejected', tone: 'bad' },
  CORRECTION: { label: 'Open for correction', tone: 'warn' }, WITHDRAWN: { label: 'Taken back', tone: 'quiet' }
};
const CHANGES = { INSERT: 'Added', UPDATE: 'Changed', DELETE: 'Removed' };
const describe = (value) => value && `${showDay(value.day, 'd MMM')}, ${showHours(value.seconds)} h${value.description ? `, ${value.description}` : ''}`;

const Week = ({ params, setParams, targets }) => {
  const { profile } = useAuth();
  const week = params.get('week') || '';
  const person = params.get('person') || '';
  const sheet = params.get('sheet') || '';
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => timeApi.getWeek({ week, person, sheet }), [week, person, sheet]);
  // Whose sheet an opened request belongs to is only known after loading.
  const rows = sheet && !person ? '' : `?profile_id=eq.${person || profile.id}`;
  const state = useLoaded(load, { tables: [`time_entries${rows}`, `timesheets${rows}`], failure: 'This week could not be loaded.' });
  const { data } = state;
  const go = (values) => setParams({ ...(person && { person }), ...values });
  if (!data) return <Loaded {...state} isEmpty empty={null} />;

  const { weekStart, weekEnd, entries, sheet: saved, isMine, today, changes } = data;
  const total = entries.reduce((sum, { seconds }) => sum + seconds, 0);
  const isLocked = ['SUBMITTED', 'APPROVED'].includes(saved?.status);
  const awaitsCorrection = saved?.status === 'APPROVED' && ['PENDING', 'CHANGES_REQUESTED'].includes(saved.requestStatus);
  const canEdit = isMine && !isLocked;

  return (
    <div className="space-y-4">
      {!isMine && data.person && <p className="flex items-center gap-2 text-xs text-neutral-300">Timesheet of <Person person={data.person} /></p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={QUIET} aria-label="Previous week" onClick={() => go({ week: addDays(weekStart, -7) })}><ChevronLeft className="h-4 w-4" /></button>
        <h2 className="min-w-44 text-center text-sm font-bold text-white" aria-live="polite">{showDay(weekStart, 'd MMM')} to {showDay(weekEnd)}</h2>
        <button type="button" className={QUIET} aria-label="Next week" disabled={weekStart >= mondayOf(today)} onClick={() => go({ week: addDays(weekStart, 7) })}><ChevronRight className="h-4 w-4" /></button>
        <span className="text-sm tabular-nums text-neutral-300">{showHours(total)} h</span>
        {saved && <Chip tone={SHEET_STATUS[saved.status].tone}>{SHEET_STATUS[saved.status].label}</Chip>}
        <span className="flex flex-1 justify-end gap-2">
          {isMine && saved?.status === 'SUBMITTED' && <ActionButton failure="The week could not be taken back." done="You can change this week again." onAction={async () => { await timeApi.reopenWeek(weekStart); await state.reload(); }}>Take back</ActionButton>}
          {isMine && saved?.status === 'APPROVED' && !awaitsCorrection && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'reopen' })}>Ask for a correction</button>}
          {canEdit && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'entry', day: weekStart <= today && today <= weekEnd ? today : weekStart })}><Plus className="h-3.5 w-3.5" /> Add time</button>}
          {canEdit && total > 0 && <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'submit' })}><Send className="h-3.5 w-3.5" /> Send for approval</button>}
        </span>
      </div>
      {isLocked && isMine && <p className="flex items-center gap-2 text-xs text-neutral-400"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> {awaitsCorrection ? 'You asked for a correction. The week opens when it is approved.' : 'This week was sent and cannot be changed.'}{saved.requestId && <Link to={`/requests?request=${saved.requestId}`} className="font-semibold text-sky-300 hover:underline">Open the request</Link>}</p>}

      <Loaded {...state} isEmpty={!entries.length} empty={<Nothing icon={Timer} title="No time in this week">{isMine ? 'Start the timer above or add time yourself.' : 'Nothing was recorded, or you may not see it.'}</Nothing>}>
        <div className="space-y-3">
          {daysBetween(weekStart, weekEnd).map((day) => {
            const ofDay = entries.filter(({ workDate }) => workDate === day);
            if (!ofDay.length) return null;
            return (
              <Panel key={day} title={showDay(day, 'EEEE, d MMMM')} actions={<span className="text-xs tabular-nums text-neutral-300">{showHours(ofDay.reduce((sum, { seconds }) => sum + seconds, 0))} h</span>}>
                <ul className="divide-y divide-neutral-900">
                  {ofDay.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-3 px-4 py-3 text-xs">
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-white">{entry.taskTitle || entry.projectName || 'Other work'}</span><span className="block break-words text-neutral-400">{[entry.taskTitle && entry.projectName, entry.description].filter(Boolean).join(', ')}</span></span>
                      {entry.isBillable && <Chip>Billable</Chip>}{entry.timer && <Chip tone="info">{entry.timer === 'RUNNING' ? 'Running' : 'Paused'}</Chip>}
                      <span className="w-12 text-right text-sm font-semibold tabular-nums text-white">{showHours(entry.seconds)}</span>
                      {canEdit && !entry.timer && (
                        <span className="flex">
                          <button type="button" aria-label="Change this entry" onClick={() => setDialog({ type: 'entry', entry })} className="rounded p-1.5 text-neutral-400 hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>
                          <ActionButton aria-label="Remove this entry" className="rounded p-1.5 text-neutral-400 hover:text-white" failure="The entry could not be removed." done="Removed." onAction={async () => { await timeApi.removeEntry(entry.id); await state.reload(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Panel>
            );
          })}
        </div>
      </Loaded>
      {changes.length > 0 && (
        <Panel title="Changed after it was sent">
          <ul className="space-y-2 p-4 text-xs text-neutral-300">{changes.map((change) => <li key={change.id}><span className="font-semibold text-white">{CHANGES[change.action]}</span> on {showTime(change.at)}: {[describe(change.before), describe(change.after)].filter(Boolean).join(' became ')}</li>)}</ul>
        </Panel>
      )}

      {dialog?.type === 'entry' && <EntryDialog entry={dialog.entry} day={dialog.day} today={today} targets={targets} onSaved={state.reload} onClose={() => setDialog(null)} />}
      {dialog?.type === 'submit' && <ReasonDialog title="Send this week for approval" label="Note" submitLabel="Send" text={`${showHours(total)} hours go to your department manager or an Admin. After that the week is closed. You can take it back until somebody decides.`} onSubmit={async (note) => { await timeApi.submitWeek(weekStart, note); showNotice('Your timesheet was sent.'); await state.reload(); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'reopen' && <ReasonDialog title="Ask for a correction" label="What has to be corrected" required submitLabel="Send" text="The week is approved. It opens again when your approver agrees, and every change stays visible." onSubmit={async (reason) => { await timeApi.reopenWeek(weekStart, reason); showNotice('Your request was sent.'); await state.reload(); }} onClose={() => setDialog(null)} />}
    </div>
  );
};

const Sheets = ({ onOpen }) => {
  const load = useCallback(() => timeApi.getSheets(), []);
  const state = useLoaded(load, { tables: ['timesheets'], failure: 'The timesheets could not be loaded.' });
  return (
    <Loaded {...state} isEmpty={!state.data?.length} empty={<Nothing icon={Timer} title="No timesheets of others">Weeks that your people send appear here. You approve them under Requests.</Nothing>}>
      <Panel>
        <ul className="divide-y divide-neutral-800">
          {state.data?.map((sheet) => (
            <li key={sheet.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs">
              <span className="min-w-0 flex-1 basis-40"><Person person={sheet.person} /></span>
              <span className="text-neutral-300">Week of {showDay(sheet.weekStart)}</span><span className="tabular-nums text-neutral-300">{showHours(sheet.seconds)} h</span>
              <Chip tone={SHEET_STATUS[sheet.status].tone}>{SHEET_STATUS[sheet.status].label}</Chip>
              <button type="button" className={QUIET} onClick={() => onOpen(sheet.id)}>Open week</button>
            </li>
          ))}
        </ul>
      </Panel>
    </Loaded>
  );
};

const Time = () => {
  const { profile, isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'week';
  const [targets, setTargets] = useState({ tasks: [], projects: [] });
  const loadTimer = useCallback(() => timeApi.getTimer(), []);
  const timer = useLoaded(loadTimer, { tables: [`time_entries?profile_id=eq.${profile.id}`], failure: 'Your timer could not be loaded.' });
  useEffect(() => { timeApi.getTargets(profile.id, isFounder || isAdmin || isFoundingAdvisor).then(setTargets).catch((err) => showError(err, 'Your tasks and projects could not be loaded.')); }, [profile.id, isFounder, isAdmin, isFoundingAdvisor]);
  const [version, setVersion] = useState(0);

  return (
    <Page title="Time" description={`Record what you worked on, with a timer or by hand. Only what you start or write is recorded. Today is ${showDay(dayOfViewer(), 'EEEE, d MMMM')}.`}>
      {timer.error && <Loaded {...timer} isEmpty={false} />}
      {!timer.loading && <TimerBar timer={timer.data} targets={targets} onChanged={async () => { await timer.reload(); setVersion((count) => count + 1); }} />}
      <Tabs label="Time" value={view} onChange={(value) => setParams(value === 'week' ? {} : { view: value })} tabs={[['week', 'Week'], ['report', 'Reports'], ['sheets', 'Timesheets of others']]} />
      {view === 'week' && <Week key={version} params={params} setParams={setParams} targets={targets} />}
      {view === 'report' && <TimeReport />}
      {view === 'sheets' && <Sheets onOpen={(sheet) => setParams({ sheet })} />}
    </Page>
  );
};

export default Time;
