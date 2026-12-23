import React, { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { attendanceApi } from '../../api/attendanceApi';
import { useRealtime } from '../../hooks/useRealtime';
import { describeError } from '../../utils/notices';
import LoadingSpinner from '../common/LoadingSpinner';
import { AttendanceCounts, AttendanceStatus, describeMethod } from './AttendanceStatus';

const MyAttendanceView = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await attendanceApi.getMyAttendance());
      setError('');
    } catch (err) {
      setError(describeError(err, 'Your attendance could not be loaded.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useRealtime('meeting_attendance', load);

  if (!data) return error ? <p role="alert" className="py-10 text-center text-sm text-red-300">{error}</p> : <LoadingSpinner text="Loading your attendance..." />;
  const { counts, history } = data;

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <AttendanceCounts items={[['Meetings', counts.total], ['Present', counts.present], ['Absent', counts.absent], ['Attendance', `${counts.rate}%`]]} />
      {history.length === 0 && <p className="py-10 text-center text-sm text-neutral-500">Meetings appear here once attendance has been taken.</p>}
      <ul className="divide-y divide-neutral-900">
        {history.map((record) => (
          <li key={record.meetingId} className="flex items-center gap-3 py-3">
            {record.photoUrl && <img src={record.photoUrl} alt="Your attendance photo" className="h-12 w-16 shrink-0 rounded-lg object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{record.title}</p>
              <p className="text-xs text-neutral-500">{[format(parseISO(record.startTime), 'd MMM yyyy, HH:mm'), describeMethod(record)].filter(Boolean).join(', ')}</p>
              {record.note && <p className="mt-0.5 text-xs text-neutral-400">{record.note}</p>}
            </div>
            <AttendanceStatus status={record.status} />
          </li>
        ))}
      </ul>
    </div>
  );
};

export default MyAttendanceView;
