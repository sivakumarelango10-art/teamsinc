import React, { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarOff, Plus } from 'lucide-react';
import { leaveApi } from '../../api/leaveApi';
import { AvailabilityCalendar } from '../../components/leave/AvailabilityCalendar';
import { ApplyDialog, WithdrawDialog } from '../../components/leave/LeaveForms';
import { LeavePolicies } from '../../components/leave/LeavePolicies';
import { ActionButton, Chip, Loaded, Nothing, Page, Panel, Person, PRIMARY, QUIET, Select, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showNotice } from '../../utils/notices';

const LEAVE_STATUS = {
  PENDING: { label: 'Waiting', tone: 'info' }, APPROVED: { label: 'Approved', tone: 'good' }, REJECTED: { label: 'Rejected', tone: 'bad' },
  CANCELLED: { label: 'Cancelled', tone: 'quiet' }, WITHDRAWAL_REQUESTED: { label: 'Withdrawal requested', tone: 'warn' }
};
const PARTS = { FULL: '', MORNING: ', morning', AFTERNOON: ', afternoon' };
const period = ({ startsOn, endsOn, part }) => `${startsOn === endsOn ? showDay(startsOn) : `${showDay(startsOn, 'd MMM')} to ${showDay(endsOn)}`}${PARTS[part]}`;

const LeaveList = ({ leaves, showPerson, today, onWithdraw }) => (
  <ul className="divide-y divide-neutral-800">
    {leaves.map((leave) => (
      <li key={leave.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
        <span className="min-w-0 flex-1 basis-52">
          <span className="block text-sm font-semibold text-white">{leave.category.name}</span>
          <span className="text-neutral-400">{period(leave)}, {leave.days} {leave.days === 1 ? 'day' : 'days'}</span>
        </span>
        {showPerson && <Person person={leave.person} />}
        <Chip tone={LEAVE_STATUS[leave.status].tone}>{LEAVE_STATUS[leave.status].label}</Chip>
        {leave.requestId && <Link to={`/requests?request=${leave.requestId}`} className="font-semibold text-sky-300 hover:underline">Open request</Link>}
        {leave.isMine && (leave.status === 'PENDING' || (leave.status === 'APPROVED' && leave.endsOn >= today)) && (leave.status === 'PENDING'
          ? <ActionButton failure="The leave could not be cancelled." done="The request is cancelled." onAction={() => onWithdraw(leave)}>Cancel</ActionButton>
          : <button type="button" className={QUIET} onClick={() => onWithdraw(leave)}>Withdraw</button>)}
      </li>
    ))}
  </ul>
);

const Leave = () => {
  const { isFounder, isAdmin } = useAuth();
  const canManage = isFounder || isAdmin;
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'mine';
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => leaveApi.getOverview(year), [year]);
  const state = useLoaded(load, { tables: ['leaves', 'holidays'], failure: 'Your leave could not be loaded.' });
  const loadOthers = useCallback(() => (view === 'team' ? leaveApi.getLeaves({ who: 'others', from: `${year}-01-01`, to: `${year}-12-31` }) : Promise.resolve([])), [view, year]);
  const others = useLoaded(loadOthers, { tables: ['leaves'], failure: 'The leave of the others could not be loaded.' });
  const { today, balances = [], categories = [], mine = [], holidays = [] } = state.data || {};
  const withBalance = balances.filter(({ allocated, used, pending }) => allocated !== null || used || pending);

  const reload = () => Promise.all([state.reload(), others.reload()]);
  const withdraw = async (leave) => {
    if (leave.status !== 'PENDING') { setDialog({ type: 'withdraw', leave }); return false; }
    await leaveApi.withdraw(leave.id);
    await reload();
    return true;
  };

  return (
    <Page
      title="Leave and availability" description="Ask for days off or a day at home, and see who is available before you plan."
      actions={<button type="button" className={PRIMARY} disabled={!categories.length} title={state.data && !categories.length ? 'An Admin has to add a kind of leave first' : undefined} onClick={() => setDialog({ type: 'apply' })}><Plus className="h-4 w-4" /> Apply for leave</button>}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs label="Leave" value={view} onChange={(value) => setParams({ view: value })} tabs={[['mine', 'My leave'], ['calendar', 'Who is available'], ['team', 'People I manage'], ...(canManage ? [['rules', 'Rules']] : [])]} />
        {view !== 'calendar' && <Select label="Year" value={year} onChange={(value) => setYear(Number(value))} options={[-1, 0, 1].map((step) => { const y = new Date().getFullYear() + step; return [y, String(y)]; })} />}
      </div>

      {view === 'mine' && (
        <Loaded {...state} isEmpty={!state.data} empty={null}>
          {withBalance.length > 0 && (
            <Panel title={`Days in ${year}`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-xs">
                  <thead><tr className="text-left text-[11px] text-neutral-400">{['Kind', 'Allocated', 'Used', 'Waiting', 'Left'].map((name) => <th key={name} scope="col" className="px-4 py-2 font-medium">{name}</th>)}</tr></thead>
                  <tbody>
                    {withBalance.map((row) => (
                      <tr key={row.categoryId} className="border-t border-neutral-900 tabular-nums text-neutral-200">
                        <th scope="row" className="px-4 py-2.5 text-left font-semibold text-white">{row.name}{row.basis && <span className="block text-[11px] font-normal text-neutral-400">Based on: {row.basis}{row.setBy && `, entered by ${row.setBy}`}</span>}</th>
                        <td className="px-4">{row.allocated ?? 'Not set'}</td><td className="px-4">{row.used}</td><td className="px-4">{row.pending}</td><td className="px-4 font-bold text-white">{row.remaining ?? 'Not set'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
          {mine.length ? <Panel title="My requests"><LeaveList leaves={mine} today={today} onWithdraw={withdraw} /></Panel> : <Nothing icon={CalendarOff} title={`No leave in ${year}`}>Apply here. Your department manager or an Admin decides, and you hear about it.</Nothing>}
          {holidays.length > 0 && <p className="text-xs leading-relaxed text-neutral-400">Holidays: {holidays.map(({ day, name }) => `${name} (${showDay(day, 'd MMM')})`).join(', ')}.</p>}
        </Loaded>
      )}
      {view === 'calendar' && <AvailabilityCalendar />}
      {view === 'team' && (
        <Loaded {...others} isEmpty={!others.data?.length} empty={<Nothing icon={CalendarOff} title="Nothing to show">Leave of the people whose department you manage appears here. The Founder and Admins see everybody.</Nothing>}>
          <Panel><LeaveList leaves={others.data || []} showPerson today={today} onWithdraw={withdraw} /></Panel>
        </Loaded>
      )}
      {view === 'rules' && canManage && <LeavePolicies year={year} categories={categories} holidays={holidays} onChanged={state.reload} />}

      {dialog?.type === 'apply' && <ApplyDialog categories={categories} balances={balances} today={today} onSaved={async () => { showNotice('Your request was sent.'); await reload(); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'withdraw' && <WithdrawDialog leave={dialog.leave} onSaved={async () => { showNotice('Your request was sent.'); await reload(); }} onClose={() => setDialog(null)} />}
    </Page>
  );
};

export default Leave;
