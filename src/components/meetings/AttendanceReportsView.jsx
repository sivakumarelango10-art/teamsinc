import React, { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { useRealtime } from '../../hooks/useRealtime';
import { downloadCsv } from '../../utils/downloadCsv';
import { describeError } from '../../utils/notices';
import { toDayString } from '../../utils/projectMetrics';
import Avatar from '../common/Avatar';
import LoadingSpinner from '../common/LoadingSpinner';
import { AttendanceCounts, AttendanceStatus, describeMethod, getStatusLabel } from './AttendanceStatus';

const FIELD = 'rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none focus:border-white';
const formatTime = (value) => format(parseISO(value), 'd MMM yyyy, HH:mm');

const Tally = ({ present, absent, unmarked, rate }) => (
  <span className="shrink-0 text-right text-xs text-neutral-400">
    <span className="block text-sm font-semibold tabular-nums text-white">{present + absent ? `${rate}%` : 'Not marked yet'}</span>
    {present} present, {absent} absent{unmarked > 0 && `, ${unmarked} open`}
  </span>
);

/** Attendance over all meetings. onOpenMeeting(id) shows the people and photos of one meeting. */
const AttendanceReportsView = ({ onOpenMeeting }) => {
  const [period, setPeriod] = useState({ fromDay: '', toDay: '' });
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('meetings');
  const [openPersonId, setOpenPersonId] = useState(null);

  const load = useCallback(async () => {
    try {
      setReport(await attendanceApi.getReports(period));
      setError('');
    } catch (err) {
      setError(describeError(err, 'The attendance report could not be loaded.'));
    }
  }, [period]);
  useEffect(() => { load(); }, [load]);
  useRealtime('meeting_attendance', load, { debounceMs: 500 });

  if (!report) return error ? <p role="alert" className="py-10 text-center text-sm text-red-300">{error}</p> : <LoadingSpinner text="Loading the report..." />;
  const { totals, meetings, people, records } = report;

  const exportCsv = () => downloadCsv(`attendance-${toDayString(new Date())}.csv`,
    ['Meeting', 'Started', 'Name', 'Email', 'Status', 'Recorded', 'How', 'Note'],
    records.map((r) => [r.title, formatTime(r.startTime), r.name, r.email, getStatusLabel(r.status), r.markedAt && formatTime(r.markedAt), describeMethod(r), r.note]));

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap items-end gap-3">
        {[['fromDay', 'From'], ['toDay', 'To']].map(([key, label]) => (
          <label key={key} className="text-xs text-neutral-400">
            <span className="mb-1 block">{label}</span>
            <input type="date" value={period[key]} onChange={(e) => setPeriod({ ...period, [key]: e.target.value })} className={FIELD} />
          </label>
        ))}
        <button type="button" onClick={exportCsv} disabled={!records.length} className="ml-auto flex items-center gap-2 rounded-lg border border-neutral-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50">
          <Download className="h-3.5 w-3.5" /> Download CSV
        </button>
      </div>

      <AttendanceCounts items={[['Sessions started', totals.sessions], ['Total present', totals.present], ['Total absent', totals.absent], ['Attendance', `${totals.rate}%`]]} />

      <div className="flex gap-6 border-b border-neutral-800">
        {[['meetings', 'Meetings', meetings.length], ['people', 'People', people.length]].map(([id, label, count]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`-mb-px border-b-2 pb-2 text-sm font-semibold transition ${tab === id ? 'border-white text-white' : 'border-transparent text-neutral-500 hover:text-white'}`}>
            {label} <span className="font-normal text-neutral-500">{count}</span>
          </button>
        ))}
      </div>

      {!records.length && <p className="py-10 text-center text-sm text-neutral-500">No attendance was taken in this period.</p>}
      <ul className="divide-y divide-neutral-900">
        {tab === 'meetings' && meetings.map((meeting) => (
          <li key={meeting.meetingId}>
            <button type="button" onClick={() => onOpenMeeting(meeting.meetingId)} className="flex w-full items-center gap-3 py-3 text-left transition hover:bg-neutral-950">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-white">{meeting.title}</span>
                <span className="block text-xs text-neutral-500">{formatTime(meeting.startTime)}{!meeting.startedAt && ', marked by hand'}</span>
              </span>
              <Tally {...meeting} />
              <ChevronRight className="h-4 w-4 shrink-0 text-neutral-500" />
            </button>
          </li>
        ))}
        {tab === 'people' && people.map((person) => {
          const isOpen = openPersonId === person.userId;
          return (
            <li key={person.userId}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpenPersonId(isOpen ? null : person.userId)} className="flex w-full items-center gap-3 py-3 text-left transition hover:bg-neutral-950">
                <Avatar src={person.avatarUrl} name={person.name} rounded="rounded-full" />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{person.name}</span>
                <Tally {...person} />
                <ChevronDown className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <ul className="mb-3 ml-12 space-y-2">
                  {records.filter((record) => record.userId === person.userId).map((record) => (
                    <li key={record.meetingId} className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate text-neutral-300">{record.title}, {formatTime(record.startTime)}</span>
                      <AttendanceStatus status={record.status} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default AttendanceReportsView;
