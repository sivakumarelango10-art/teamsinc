import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Loader2, Search, UserMinus } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { usersApi } from '../../api/usersApi';
import { useAuth } from '../../hooks/useAuth';
import { useCountdown } from '../../hooks/useCountdown';
import { useRealtime } from '../../hooks/useRealtime';
import { canBeMarked } from '../../utils/attendanceAudience';
import { describeError, showError } from '../../utils/notices';
import MemberPicker from '../chat/MemberPicker';
import Avatar from '../common/Avatar';
import ConfirmModal from '../common/ConfirmModal';
import { FormDialog } from '../common/FormDialog';
import LoadingSpinner from '../common/LoadingSpinner';
import PersonLink from '../common/PersonLink';
import { MediaViewer } from '../profile/MediaViewer';
import { AttendanceCounts, AttendanceStatus, describeMethod, getStatusLabel } from './AttendanceStatus';
import { StartAttendanceModal } from './StartAttendanceModal';

const FILTERS = ['ALL', 'PRESENT', 'ABSENT', 'UNMARKED'];
const FIELD = 'rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none focus:border-white disabled:opacity-50';

const AddPeopleDialog = ({ sessionId, listed, onAdded, onClose }) => {
  const [people, setPeople] = useState([]);
  const [ids, setIds] = useState([]);
  useEffect(() => {
    usersApi.getUsers(true).then((team) => setPeople(team.filter((p) => canBeMarked(p) && !listed.includes(p.id)))).catch((error) => showError(error, 'The team could not be loaded.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the list as it was when the dialog opened
  }, []);
  return (
    <FormDialog title="Add people" submitLabel="Add to attendance" failure="They could not be added." canSubmit={ids.length > 0} onSubmit={async () => { onAdded(await attendanceApi.changePeople(sessionId, { add: ids })); }} onClose={onClose}>
      <p className="text-sm text-neutral-400">They get a message and can answer until the window closes.</p>
      <MemberPicker people={people} selectedIds={ids} onChange={setIds} emptyText="Everyone is already in this list." />
    </FormDialog>
  );
};

/** The attendance of one meeting: start or stop the photo window, change who is in it, see who is present, mark people on their behalf. */
export const MeetingAttendance = ({ meetingId }) => {
  const { profile, isFounder } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null); // { person, status, note }
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState(null); // 'start' | 'add' | 'stop'
  const [photoOf, setPhotoOf] = useState(null); // a person id: the list changes while photos come in

  const load = useCallback(async () => {
    try {
      setData(await attendanceApi.getMeetingAttendance(meetingId));
      setError('');
    } catch (err) {
      setError(describeError(err, 'Attendance could not be loaded.'));
    }
  }, [meetingId]);
  useEffect(() => { load(); }, [load]);
  useRealtime(['meeting_attendance', 'meeting_attendance_sessions'], load);

  const session = data?.session;
  const isOpen = session?.status === 'OPEN';
  const { label: timeLeft } = useCountdown(isOpen ? session.secondsLeft : 0, session?.id, load);

  const photos = useMemo(() => (data?.people || []).filter((p) => p.photoUrl).map((p) => ({ id: p.id, url: p.photoUrl, name: p.full_name })), [data]);
  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return (data?.people || []).filter((p) => (filter === 'ALL' || p.status === filter) && (!text || `${p.full_name} ${p.email}`.toLowerCase().includes(text)));
  }, [data, filter, search]);

  if (!data) return error ? <p role="alert" className="py-8 text-center text-sm text-red-300">{error}</p> : <LoadingSpinner text="Loading attendance..." />;

  const save = async (action, failed) => {
    setSaving(true);
    try {
      await action();
      await load();
      return true;
    } catch (err) {
      showError(err, failed);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const remove = (person) => save(() => attendanceApi.changePeople(session.id, { remove: [person.id] }), `${person.full_name} could not be removed.`);
  const stop = async () => {
    await save(() => attendanceApi.stopSession(session.id), 'Attendance could not be stopped.');
    setDialog(null);
  };
  const mark = async (event) => {
    event.preventDefault();
    const { person, status, note } = editing;
    if (await save(() => attendanceApi.markAttendance(meetingId, [{ userId: person.id, status, note }]), 'The change could not be saved.')) setEditing(null);
  };
  const { counts, meeting } = data;
  const photoIndex = photos.findIndex((photo) => photo.id === photoOf);

  return (
    <div className="space-y-5">
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <AttendanceCounts items={[['Expected', counts.total], ['Present', counts.present], ['Absent', counts.absent], ['Not marked', counts.unmarked]]} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-300">
          {isOpen && <>Open for <span role="timer" className="font-semibold tabular-nums text-white">{timeLeft}</span></>}
          {session && !isOpen && `Taken ${format(parseISO(session.startedAt), 'd MMM yyyy, HH:mm')}`}
          {!session && (meeting.isOn && meeting.status !== 'CANCELLED' ? 'Attendance has not been started.' : 'Photo attendance runs from 15 minutes before a meeting until it ends.')}
        </p>
        {isFounder && !session && meeting.isOn && meeting.status !== 'CANCELLED' && (
          <button type="button" disabled={saving} onClick={() => setDialog('start')} className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Start attendance
          </button>
        )}
        {isFounder && isOpen && (
          <div className="flex gap-2">
            <button type="button" disabled={saving} onClick={() => setDialog('add')} className="rounded-xl border border-neutral-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50">Add people</button>
            <button type="button" disabled={saving} onClick={() => setDialog('stop')} className="rounded-xl border border-neutral-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50">Stop now</button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="relative flex-1">
          <span className="sr-only">Search people</span>
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" className={`w-full pl-9 ${FIELD}`} />
        </label>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show" className={FIELD}>
          {FILTERS.map((value) => <option key={value} value={value}>{value === 'ALL' ? 'Everyone' : getStatusLabel(value)}</option>)}
        </select>
      </div>

      <ul className="divide-y divide-neutral-900 border-y border-neutral-800">
        {shown.map((person) => {
          const index = photos.findIndex((photo) => photo.id === person.id);
          const time = person.submittedAt || person.markedAt;
          return (
            <li key={person.id} className="py-3">
              <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
                {index >= 0
                  ? <button type="button" onClick={() => setPhotoOf(person.id)} aria-label={`Open the photo of ${person.full_name}`} className="shrink-0"><img src={person.photoUrl} alt="" className="h-12 w-16 rounded-lg object-cover" /></button>
                  : <Avatar src={person.avatar_url} name={person.full_name} rounded="rounded-full" />}
                <div className="min-w-[60%] flex-1 sm:min-w-0">
                  <PersonLink person={person} className="block truncate text-sm font-semibold text-white">{person.full_name}</PersonLink>
                  <p className="truncate text-xs text-neutral-500">
                    {[describeMethod(person), person.status !== 'UNMARKED' && time && format(parseISO(time), 'd MMM, HH:mm:ss')].filter(Boolean).join(', ')}
                  </p>
                  {person.note && <p className="mt-0.5 text-xs text-neutral-400">{person.note}</p>}
                </div>
                <AttendanceStatus status={person.status} />
                {isFounder && isOpen && person.status === 'UNMARKED' && counts.total > 1 && (
                  <button type="button" disabled={saving} onClick={() => remove(person)} aria-label={`Remove ${person.full_name} from this attendance`} title="Remove from this attendance" className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white disabled:opacity-50"><UserMinus className="h-4 w-4" /></button>
                )}
                {person.id !== profile.id && (
                  <button type="button" disabled={saving} onClick={() => setEditing({ person, status: person.status === 'PRESENT' ? 'ABSENT' : 'PRESENT', note: '' })} aria-label={`Change attendance of ${person.full_name}`} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-neutral-900">Change</button>
                )}
              </div>
              {editing?.person.id === person.id && (
                <form onSubmit={mark} className="mt-3 flex flex-wrap gap-2">
                  <select autoFocus aria-label="Status" value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value })} className={FIELD}>
                    {FILTERS.slice(1).map((value) => <option key={value} value={value}>{getStatusLabel(value)}</option>)}
                  </select>
                  <input aria-label="Reason" placeholder="Reason (optional)" maxLength={500} value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} className={`min-w-0 flex-1 ${FIELD}`} />
                  <button type="submit" disabled={saving} className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-black disabled:opacity-50">Save</button>
                  <button type="button" onClick={() => setEditing(null)} className="px-2 text-xs text-neutral-400 hover:text-white">Cancel</button>
                </form>
              )}
            </li>
          );
        })}
        {!shown.length && <li className="py-8 text-center text-sm text-neutral-500">Nobody matches.</li>}
      </ul>

      {dialog === 'start' && <StartAttendanceModal meeting={{ id: meetingId, title: meeting.title, people: data.people }} onClose={() => setDialog(null)} onStarted={load} />}
      {dialog === 'add' && <AddPeopleDialog sessionId={session.id} listed={data.people.map((p) => p.id)} onAdded={load} onClose={() => setDialog(null)} />}
      <ConfirmModal isOpen={dialog === 'stop'} title="Stop attendance now?" message={counts.unmarked ? `${counts.unmarked === 1 ? 'One person has' : `${counts.unmarked} people have`} not answered yet and will be recorded as absent. You can still correct single people afterwards.` : 'Everyone has a result already.'} confirmText="Stop attendance" onConfirm={stop} onCancel={() => setDialog(null)} loading={saving} />
      {photoIndex >= 0 && <MediaViewer items={photos} index={photoIndex} label={`Attendance photo of ${photos[photoIndex].name}`} onIndexChange={(next) => setPhotoOf(photos[next].id)} onClose={() => setPhotoOf(null)} />}
    </div>
  );
};
