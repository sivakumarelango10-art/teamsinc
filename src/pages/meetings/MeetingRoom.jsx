import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Users, Video } from 'lucide-react';
import { integrationsApi } from '../../api/integrationsApi';
import { meetingRoomApi } from '../../api/meetingRoomApi';
import { projectsApi } from '../../api/projectsApi';
import { usersApi } from '../../api/usersApi';
import MemberPicker from '../../components/chat/MemberPicker';
import MarkdownRenderer from '../../components/common/MarkdownRenderer';
import { FIELD, Field, FormDialog } from '../../components/common/FormDialog';
import { LiveCountdown } from '../../components/meetings/LiveCountdown';
import { MeetingItems } from '../../components/meetings/MeetingItems';
import { ReviewButton } from '../../components/meetings/MeetingReview';
import { SharedNotes } from '../../components/meetings/SharedNotes';
import { InlineLoader } from '../../components/common/loading';
import { ActionButton, Chip, FileList, FilePicker, Loaded, Page, Panel, Person, PRIMARY, QUIET, showDay, showTime } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { formatMeetingTime } from '../../utils/meetings';
import { showError } from '../../utils/notices';

const ANSWERS = { INVITED: 'No answer', ACCEPTED: 'Going', TENTATIVE: 'Maybe', DECLINED: "Can't come" };

const FrameDialog = ({ room, onSaved, onClose }) => {
  const [values, setValues] = useState({ objectives: room.objectives, projectId: room.project?.id || '', previousMeetingId: room.previous?.id || '' });
  const [projects, setProjects] = useState([]);
  useEffect(() => { projectsApi.getProjects().then(setProjects).catch((err) => showError(err, 'The projects could not be loaded.')); }, []);
  const set = (field) => (event) => setValues({ ...values, [field]: event.target.value });
  return (
    <FormDialog title="Prepare this meeting" submitLabel="Save" failure="The preparation could not be saved." onSubmit={async () => onSaved(await meetingRoomApi.saveFrame(room.meeting.id, values))} onClose={onClose}>
      <Field label="What should be clear at the end?" optional><textarea data-autofocus rows={4} maxLength={4000} value={values.objectives} onChange={set('objectives')} className={FIELD} /></Field>
      <Field label="Project" optional><select value={values.projectId} onChange={set('projectId')} className={FIELD}><option value="">None</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="The meeting before this one" optional><select value={values.previousMeetingId} onChange={set('previousMeetingId')} className={FIELD}><option value="">None</option>{[...(room.previous && !room.earlier.some(({ id }) => id === room.previous.id) ? [room.previous] : []), ...room.earlier].map(({ id, title, startTime }) => <option key={id} value={id}>{title}, {showDay(startTime)}</option>)}</select></Field>
      <p className="text-xs leading-relaxed text-neutral-400">What stayed open in that meeting is shown here. New tasks go to the project.</p>
    </FormDialog>
  );
};
const PeopleDialog = ({ room, people, onSaved, onClose }) => {
  const [ids, setIds] = useState(() => room.invited.map(({ person }) => person.id));
  return (
    <FormDialog title="Who is invited" submitLabel="Save people" failure="The people could not be saved." onSubmit={async () => onSaved(await meetingRoomApi.setParticipants(room.meeting.id, ids))} onClose={onClose}>
      <MemberPicker people={people} selectedIds={ids} onChange={setIds} />
      <p className="text-xs leading-relaxed text-neutral-400">New people get a notification. Answers of the others stay.</p>
    </FormDialog>
  );
};

const MeetingRoom = () => {
  const { id } = useParams();
  const { profile } = useAuth();
  const load = useCallback(() => meetingRoomApi.getRoom(id), [id]);
  const state = useLoaded(load, { tables: ['meeting_workspaces', 'meeting_items', 'meetings', 'meeting_participants', 'tasks'], failure: 'The meeting could not be opened.' });
  const [people, setPeople] = useState([]);
  const [dialog, setDialog] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  useEffect(() => { usersApi.getUsers().then((all) => setPeople(all.filter((person) => person.is_active !== false))).catch((err) => showError(err, 'The people could not be loaded.')); }, []);
  const room = state.data?.meeting.id === id ? state.data : null;
  const { reload } = state;
  const lists = { room, people, profile, onChanged: reload };

  return (
    <Page wide title={room?.meeting.title || 'Meeting'}
      description={room && `${new Date(room.meeting.startTime).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${formatMeetingTime(room.meeting)}`}
      actions={<>
        <Link to="/meetings" className={QUIET}><ArrowLeft className="h-3.5 w-3.5" /> Meetings</Link>
        {room?.canOrganise && <button type="button" className={QUIET} onClick={() => setDialog('frame')}><Pencil className="h-3.5 w-3.5" /> Prepare</button>}
        {room && !room.meeting.meetingLink && ['FOUNDER', 'ADMIN'].includes(profile.role) && room.meeting.status === 'SCHEDULED' && new Date(room.meeting.endTime) > new Date() && <ActionButton onAction={async () => { await integrationsApi.addMeetLink(id); await reload(); }} done="The meeting has a Google Meet link now." failure="The Google Meet link could not be made."><Video className="h-3.5 w-3.5" /> Add a Google Meet link</ActionButton>}
        {room?.meeting.meetingLink && room.meeting.status !== 'CANCELLED' && new Date(room.meeting.endTime) > new Date() && <a href={room.meeting.meetingLink} target="_blank" rel="noopener noreferrer" className={PRIMARY}><Video className="h-4 w-4" /> Join</a>}
      </>}>
      <Loaded {...state} isEmpty={!room} empty={null}>
        {room && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-5">
              {(room.objectives || room.meeting.agenda) && (
                <Panel><div className="space-y-4 p-4 text-sm leading-relaxed text-neutral-200">
                  {room.objectives && <div><p className="mb-1 text-xs font-bold text-white">What should be clear at the end</p><p className="whitespace-pre-wrap break-words">{room.objectives}</p></div>}
                  {room.meeting.agenda && <div><p className="mb-1 text-xs font-bold text-white">Agenda from the invitation</p><p className="whitespace-pre-wrap break-words">{room.meeting.agenda}</p></div>}
                </div></Panel>
              )}
              <SharedNotes key={id} room={room} />
              {room.canOrganise && <ReviewButton room={room} people={people} onChanged={reload} />}
              {room.summary && <Panel title="Summary"><div className="p-4"><MarkdownRenderer content={room.summary} className="article-text break-words" /><p className="mt-3 text-xs text-neutral-400">Checked and saved by {room.summaryBy?.full_name || 'a former member'}, {showTime(room.summaryAt)}</p></div></Panel>}
              <div className="grid gap-5 xl:grid-cols-2">
                <MeetingItems {...lists} kind="DISCUSSION" title="Discussion" placeholder="A point that was discussed" />
                <MeetingItems {...lists} kind="DECISION" title="Decisions" placeholder="What was decided" />
              </div>
              <MeetingItems {...lists} kind="ACTION" title="Action items" placeholder="What has to be done" />
              <MeetingItems {...lists} kind="QUESTION" title="Open questions" placeholder="What is still unclear" />
            </div>
            <aside className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-center gap-2"><LiveCountdown startTime={room.meeting.startTime} endTime={room.meeting.endTime} status={room.meeting.status} />{room.project && <Link to={`/projects?project=${room.project.id}`} className="text-xs font-semibold text-sky-300 hover:underline">{room.project.name}</Link>}</div>
              <MeetingItems {...lists} kind="AGENDA" title="Agenda" placeholder="A topic for the agenda" />
              <MeetingItems {...lists} kind="PREPARATION" title="Before the meeting" placeholder="What to prepare" />
              {room.previous && (
                <Panel title="Still open from last time"><div className="space-y-2 p-4 text-xs text-neutral-200">
                  <Link to={`/meetings/${room.previous.id}`} className="font-semibold text-sky-300 hover:underline">{room.previous.title}, {showDay(room.previous.startTime)}</Link>
                  {room.openBefore.length ? <ul className="list-disc space-y-1 pl-4">{room.openBefore.map((item) => <li key={item.id}>{item.body}{item.owner && ` (${item.owner.full_name})`}</li>)}</ul> : <p className="text-neutral-400">Nothing stayed open.</p>}
                </div></Panel>
              )}
              {room.relatedTasks.length > 0 && <Panel title="Open tasks of the project"><ul className="space-y-2 p-4 text-xs text-neutral-200">{room.relatedTasks.map((task) => <li key={task.id}>{task.title}<span className="block text-neutral-400">{task.assignee?.full_name}, by {showDay(task.deadline, 'd MMM')}</span></li>)}</ul></Panel>}
              {(room.canOrganise || room.invited.length > 0) && (
                <Panel title="People" actions={room.canOrganise && <button type="button" className="text-xs font-semibold text-sky-300 hover:underline" onClick={() => setDialog('people')}><Users className="mr-1 inline h-3.5 w-3.5" />Change</button>}>
                  {room.invited.length ? <ul className="space-y-2 p-4 text-xs">{room.invited.map(({ person, status }) => <li key={person.id} className="flex items-center justify-between gap-2"><Person person={person} /><Chip tone={status === 'ACCEPTED' ? 'good' : 'quiet'}>{ANSWERS[status] || status}</Chip></li>)}</ul> : <p className="p-4 text-xs text-neutral-400">Nobody is invited by name. The audience of the meeting can open this page.</p>}
                </Panel>
              )}
              <Panel title="Files"><div className="space-y-3 p-4">
                <FileList files={room.files} onRemove={async (file) => { await meetingRoomApi.removeFile(id, file.id); await reload(); }} />
                <FilePicker files={[]} onChange={async (files) => { setIsUploading(true); try { await meetingRoomApi.addFiles(id, files); await reload(); } catch (err) { showError(err, 'The files could not be added.'); } finally { setIsUploading(false); } }} />
                {isUploading && <InlineLoader>Adding the files</InlineLoader>}
              </div></Panel>
            </aside>
          </div>
        )}
      </Loaded>
      {dialog === 'frame' && <FrameDialog room={room} onSaved={reload} onClose={() => setDialog('')} />}
      {dialog === 'people' && <PeopleDialog room={room} people={people} onSaved={reload} onClose={() => setDialog('')} />}
    </Page>
  );
};

export default MeetingRoom;
