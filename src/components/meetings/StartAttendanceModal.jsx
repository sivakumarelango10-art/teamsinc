import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { departmentsApi } from '../../api/departmentsApi';
import { usersApi } from '../../api/usersApi';
import { canBeMarked, choosePeople } from '../../utils/attendanceAudience';
import { describeError } from '../../utils/notices';
import { ROLE_LABELS } from '../../utils/roles';
import MemberPicker from '../chat/MemberPicker';
import Avatar from '../common/Avatar';
import { Field, FIELD, FormDialog } from '../common/FormDialog';
import LoadingSpinner from '../common/LoadingSpinner';
import { DepartmentPicker } from './DepartmentPicker';
import FounderAttendanceVerificationModal from './FounderAttendanceVerificationModal';

const countPeople = (number) => (number === 1 ? '1 person' : `${number} people`);

/**
 * Starts attendance: the Founder verifies, chooses who is expected, checks the list and starts.
 * With `meeting` ({ id, title, people }) for a planned meeting, otherwise for a discussion that is happening now.
 */
export const StartAttendanceModal = ({ meeting = null, onClose, onStarted }) => {
  const [isVerifying, setIsVerifying] = useState(true);
  const [isVerified, setIsVerified] = useState(false);
  const [team, setTeam] = useState(null); // { people, departments, memberships }
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState(meeting ? 'MEETING' : 'ALL');
  const [memberIds, setMemberIds] = useState([]);
  const [departmentIds, setDepartmentIds] = useState([]);
  const [removedIds, setRemovedIds] = useState([]);
  const [isReviewing, setIsReviewing] = useState(false);
  const verifiedAgain = useRef(null);

  const load = () => {
    setLoadError('');
    Promise.all([usersApi.getUsers(true), departmentsApi.getDepartments(), departmentsApi.getAllDepartmentMemberships()])
      .then(([people, departments, memberships]) => setTeam({ people, departments, memberships }))
      .catch((error) => setLoadError(describeError(error, 'The team could not be loaded.')));
  };
  useEffect(load, []);

  const audience = { type, ids: type === 'MEMBERS' ? memberIds : type === 'DEPARTMENTS' ? departmentIds : [] };
  const chosen = !team ? [] : type === 'MEETING' ? meeting.people : choosePeople(audience, team.people, team.memberships);
  const expected = chosen.filter((person) => !removedIds.includes(person.id));

  const send = () => {
    // The server works out the people again. A list that was changed by hand is sent as it is shown.
    const choice = removedIds.length ? { type: 'MEMBERS', ids: expected.map((person) => person.id) } : audience;
    return meeting
      ? attendanceApi.startSession(meeting.id, choice.type === 'MEETING' ? undefined : choice)
      : attendanceApi.startDiscussion({ title: title.trim(), audience: choice });
  };
  const submit = async () => {
    if (!isReviewing) {
      setRemovedIds([]);
      setIsReviewing(true);
      return false;
    }
    let result;
    try {
      result = await send();
    } catch (error) {
      if (error.code !== 'FOUNDER_MFA_REQUIRED') throw error;
      // Choosing took longer than the verification lasts: verify again and keep the choice.
      const isConfirmed = await new Promise((resolve) => {
        verifiedAgain.current = resolve;
        setIsVerifying(true);
      });
      if (!isConfirmed) throw new Error('Your verification has expired. Verify again to start attendance.', { cause: error });
      result = await send();
    }
    onStarted(result.meetingId);
    return undefined;
  };

  const endVerification = (isConfirmed) => {
    setIsVerifying(false);
    if (verifiedAgain.current) {
      verifiedAgain.current(isConfirmed);
      verifiedAgain.current = null;
    } else if (isConfirmed) setIsVerified(true);
    else onClose();
  };
  const verification = <FounderAttendanceVerificationModal isOpen={isVerifying} onClose={() => endVerification(false)} onVerified={() => endVerification(true)} />;
  if (!isVerified) return verification;

  const options = [
    meeting && ['MEETING', 'Everyone invited'],
    ['ALL', meeting ? 'Whole team' : 'Everyone'],
    ['MEMBERS', 'Single people'],
    ['DEPARTMENTS', 'Departments']
  ].filter(Boolean);

  return (
    <>
      <FormDialog
        title={isReviewing ? 'Check the list' : 'Who is expected?'}
        submitLabel={isReviewing ? `Start attendance for ${countPeople(expected.length)}` : `Review ${countPeople(expected.length)}`}
        failure="Attendance could not be started."
        canSubmit={expected.length > 0 && Boolean(meeting || title.trim())}
        onSubmit={submit}
        onClose={onClose}
      >
        {isReviewing ? (
          <>
            <button type="button" onClick={() => setIsReviewing(false)} className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white"><ArrowLeft className="h-4 w-4" /> Change the choice</button>
            <p className="text-sm text-neutral-300">
              <span className="font-semibold text-white">{meeting?.title || title.trim()}</span>. {countPeople(expected.length)} will have five minutes to mark themselves present with a photo.
            </p>
            <ul className="divide-y divide-neutral-900 rounded-xl border border-neutral-800">
              {expected.map((person) => (
                <li key={person.id} className="flex items-center gap-3 px-3 py-2">
                  <Avatar src={person.avatar_url} name={person.full_name} size="sm" rounded="rounded-full" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-white">{person.full_name}</span>
                    <span className="block truncate text-xs text-neutral-400">{ROLE_LABELS[person.role]}</span>
                  </span>
                  <button type="button" disabled={expected.length === 1} onClick={() => setRemovedIds([...removedIds, person.id])} aria-label={`Remove ${person.full_name}`} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white disabled:opacity-30"><X className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          </>
        ) : loadError ? (
          <div role="alert" className="space-y-3 py-6 text-center text-sm text-red-300">{loadError} <button type="button" onClick={load} className="font-semibold text-white underline">Try again</button></div>
        ) : !team ? <LoadingSpinner text="Loading the team..." /> : (
          <>
            {!meeting && <Field label="What is it about?"><input data-autofocus autoFocus required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Launch planning" className={FIELD} /></Field>}
            <div role="radiogroup" aria-label="Who is expected?" className={`grid gap-2 ${meeting ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {options.map(([value, label]) => (
                <label key={value} className={`cursor-pointer rounded-xl border px-3 py-2.5 text-center text-xs font-semibold transition focus-within:outline focus-within:outline-2 focus-within:outline-white ${type === value ? 'border-white bg-neutral-900 text-white' : 'border-neutral-800 text-neutral-300 hover:border-neutral-600'}`}>
                  <input type="radio" name="audience" value={value} checked={type === value} onChange={() => setType(value)} className="sr-only" />
                  {label}
                </label>
              ))}
            </div>
            {type === 'MEMBERS' && <MemberPicker people={team.people.filter(canBeMarked)} selectedIds={memberIds} onChange={setMemberIds} emptyText="There are no active Members or Admins." />}
            {type === 'DEPARTMENTS' && <DepartmentPicker departments={team.departments} people={team.people} memberships={team.memberships} selectedIds={departmentIds} onChange={setDepartmentIds} />}
            <p className="text-xs text-neutral-400" aria-live="polite">
              {expected.length ? `${countPeople(expected.length)} chosen.` : 'Nobody chosen yet.'} Attendance is for active Members and Admins; someone in several departments counts once.
            </p>
          </>
        )}
      </FormDialog>
      {verification}
    </>
  );
};
