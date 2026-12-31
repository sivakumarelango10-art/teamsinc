import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { Building2, Camera, ExternalLink, FileText, Flag, Loader2, Mail, MessageSquare, Pencil, Phone, Trash2 } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { validatePicture } from '../../api/pictureApi';
import { profileApi, RESUME_ACCEPT } from '../../api/profileApi';
import { AiChoice } from '../../components/ai/AiPicker';
import Avatar from '../../components/common/Avatar';
import ConfirmModal from '../../components/common/ConfirmModal';
import { ErrorState } from '../../components/common/ErrorState';
import ReportDialog from '../../components/common/ReportDialog';
import { SectionSkeleton } from '../../components/common/loading';
import { EditProfileModal } from '../../components/profile/EditProfileModal';
import ImageCropperModal from '../../components/profile/ImageCropperModal';
import { MediaViewer } from '../../components/profile/MediaViewer';
import { ProfileBackground } from '../../components/profile/ProfileBackground';
import { ResumeReviewModal } from '../../components/profile/ResumeReviewModal';
import { usePresence } from '../../context/PresenceContext';
import { useAuth } from '../../hooks/useAuth';
import { failureKind } from '../../utils/failures';
import { describeError, showError, showNotice } from '../../utils/notices';
import { NETWORKS, profileLink } from '../../utils/profileFields';
import { formatPhone } from '../../utils/phone';
import { ROLE_LABELS } from '../../utils/roles';

const BUTTON = 'inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';
const PRIMARY = 'inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';

const Row = ({ icon: Icon, label, children }) => (
  <div className="flex items-center gap-3 py-3">
    <Icon className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
    <dt className="w-24 shrink-0 text-xs text-neutral-400">{label}</dt>
    <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm text-white">{children}</dd>
  </div>
);

/** A button that opens the file picker. */
const FileButton = ({ accept, onFile, className, children, ...rest }) => {
  const inputRef = useRef(null);
  return (
    <>
      <button type="button" onClick={() => inputRef.current.click()} className={className} {...rest}>{children}</button>
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(event) => {
        const [file] = event.target.files;
        event.target.value = ''; // so the same file can be chosen again
        if (file) onFile(file);
      }} />
    </>
  );
};

/** Your own profile without an id in the address, a colleague's with one. */
const Profile = () => {
  const { profile: me } = useAuth();
  const { profileId = me.id } = useParams();
  const { isUserOnline } = usePresence();
  const isOwn = profileId === me.id;

  const [person, setPerson] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | missing | failed
  const [failure, setFailure] = useState(null); // { text, kind }
  const [busy, setBusy] = useState(''); // what is being saved
  const [isEditing, setIsEditing] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const [cropSource, setCropSource] = useState(null);
  const [isPictureOpen, setIsPictureOpen] = useState(false);
  const [found, setFound] = useState(null); // what was read in the resume, to be reviewed
  const [readProblem, setReadProblem] = useState(''); // stays on the page, a short message is easily missed
  const [confirm, setConfirm] = useState(null); // { title, message, run }
  const shownIdRef = useRef(profileId);
  shownIdRef.current = profileId;

  const load = useCallback(async () => {
    const [found, theirDepartments] = await Promise.all([profileApi.getProfile(profileId), departmentsApi.getUserDepartments(profileId)]);
    if (shownIdRef.current !== profileId) return; // another profile was opened meanwhile
    setPerson(found);
    setDepartments(theirDepartments);
    setStatus(found ? 'ready' : 'missing');
  }, [profileId]);

  const open = useCallback(() => {
    setStatus('loading');
    return load().catch((err) => {
      if (shownIdRef.current !== profileId) return;
      setFailure({ text: describeError(err, 'The profile could not be loaded.'), kind: failureKind(err) });
      setStatus('failed');
    });
  }, [load, profileId]);

  useEffect(() => {
    setIsPictureOpen(false);
    setReadProblem('');
    open();
  }, [open]);

  useEffect(() => () => { if (cropSource) URL.revokeObjectURL(cropSource); }, [cropSource]);

  if (status === 'loading') return <SectionSkeleton label="the profile" rows={5} />;
  if (status === 'failed') return <ErrorState kind={failure.kind} onRetry={open}>{failure.text}</ErrorState>;
  if (status === 'missing') {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h1 className="text-lg font-bold text-white">This profile does not exist</h1>
        <p className="mt-1 text-sm text-neutral-400">The person may have left the team.</p>
        <Link to="/chat" className={`${BUTTON} mt-5`}>Go to chats</Link>
      </div>
    );
  }

  const run = async (name, action, { done, failed }) => {
    setBusy(name);
    try {
      await action();
      await load();
      if (done) showNotice(done, 'success');
      return true;
    } catch (err) {
      showError(err, failed);
      return false;
    } finally {
      setBusy('');
    }
  };

  const choosePicture = (file) => {
    const problem = validatePicture(file);
    if (problem) showNotice(problem, 'error');
    else setCropSource(URL.createObjectURL(file));
  };
  const savePicture = async (file) => {
    const isSaved = await run('picture', async () => profileApi.updateProfile(me.id, { avatar_url: await profileApi.uploadAvatar(file) }), { failed: 'The picture could not be saved.' });
    if (isSaved) setCropSource(null);
  };
  const readResume = async () => {
    setBusy('reading');
    setReadProblem('');
    try {
      const result = await profileApi.readResume();
      if (result.notice) showNotice(result.notice); // another AI had to step in
      setFound(result);
    } catch (err) {
      console.error('The resume could not be read.', err);
      setReadProblem(describeError(err, 'The resume could not be read.'));
    } finally {
      setBusy('');
    }
  };
  const saveResume = async (file) => {
    setReadProblem('');
    const isSaved = await run('resume', () => profileApi.saveResume(me.id, file), { done: 'Resume saved.', failed: 'The resume could not be saved.' });
    if (isSaved) await readResume();
  };
  const confirmed = async () => {
    await confirm.run();
    setConfirm(null);
  };

  const isOnline = isUserOnline(person.email);
  const lastSeen = person.last_seen_at && `Last seen ${formatDistanceToNow(parseISO(person.last_seen_at), { addSuffix: true })}`;
  const links = Object.keys(NETWORKS).filter((network) => person[network]);

  return (
    <div className="mx-auto w-full max-w-3xl pb-10">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-center sm:gap-10">
        <div className="relative w-fit">
          <button
            type="button"
            disabled={!person.avatar_url}
            onClick={() => setIsPictureOpen(true)}
            aria-label={`View ${person.full_name}'s picture`}
            className="block rounded-full"
          >
            <Avatar key={person.avatar_url} src={person.avatar_url} name={person.full_name} size="w-28 h-28 sm:w-40 sm:h-40 text-4xl" rounded="rounded-full" />
          </button>
          {isOwn && (
            <FileButton accept="image/png,image/jpeg,image/webp" onFile={choosePicture} aria-label="Change picture" className="absolute bottom-0 right-0 rounded-full border-2 border-black bg-white p-2.5 text-black transition hover:bg-neutral-200 sm:bottom-1 sm:right-1">
              <Camera className="h-4 w-4" />
            </FileButton>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h1 className="break-words text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{person.full_name}</h1>
          <p className="mt-1 text-sm text-neutral-400">
            {ROLE_LABELS[person.role]}{!person.is_active && ', account deactivated'}
          </p>
          {!isOwn && person.is_active && (isOnline || lastSeen) && (
            <p className={`mt-1 text-xs ${isOnline ? 'text-emerald-400' : 'text-neutral-500'}`}>{isOnline ? 'Online now' : lastSeen}</p>
          )}
          {person.bio && <p className="mt-3 max-w-prose whitespace-pre-line break-words text-sm leading-relaxed text-neutral-200">{person.bio}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {isOwn && <button type="button" onClick={() => setIsEditing(true)} className={PRIMARY}><Pencil className="h-3.5 w-3.5" /> Edit profile</button>}
            {isOwn && person.avatar_url && (
              <button type="button" className={BUTTON} onClick={() => setConfirm({
                title: 'Remove your picture?', message: 'Your initial is shown instead.', confirmText: 'Remove',
                run: () => run('delete', () => profileApi.updateProfile(me.id, { avatar_url: null }), { failed: 'The picture could not be removed.' })
              })}>Remove picture</button>
            )}
            {!isOwn && person.is_active && <Link to={`/chat?dm=${person.id}`} className={PRIMARY}><MessageSquare className="h-3.5 w-3.5" /> Message</Link>}
            {!isOwn && <button type="button" onClick={() => setIsReporting(true)} className={BUTTON}><Flag className="h-3.5 w-3.5" /> Report</button>}
          </div>
        </div>
      </header>

      <dl className="mt-8 divide-y divide-neutral-900 border-y border-neutral-800">
        <Row icon={Mail} label="Email"><a href={`mailto:${person.email}`} className="break-all hover:underline">{person.email}</a></Row>
        {person.phone && <Row icon={Phone} label="Phone"><a href={`tel:${person.phone}`} className="hover:underline">{formatPhone(person.phone)}</a></Row>}
        <Row icon={Building2} label="Departments">{departments.map((d) => d.name).join(', ') || <span className="text-neutral-500">None yet</span>}</Row>
        {links.length > 0 && (
          <Row icon={ExternalLink} label="Links">
            {links.map((network) => (
              <a key={network} href={profileLink(network, person[network])} target="_blank" rel="noopener noreferrer" className={BUTTON}>{NETWORKS[network].label}</a>
            ))}
          </Row>
        )}
        {(person.resume || isOwn) && (
          <Row icon={FileText} label="Resume">
            {person.resume && <a href={person.resume.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate underline underline-offset-4 hover:text-neutral-300">{person.resume.name}</a>}
            {isOwn && (
              <span className="flex flex-wrap gap-2">
                {person.resume && (
                  <button type="button" disabled={Boolean(busy)} onClick={readResume} className={BUTTON}>
                    {busy === 'reading' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Fill profile from resume
                  </button>
                )}
                <FileButton accept={RESUME_ACCEPT} disabled={Boolean(busy)} className={BUTTON} onFile={saveResume}>
                  {busy === 'resume' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{person.resume ? 'Replace' : 'Upload PDF or Word'}
                </FileButton>
                {person.resume && (
                  <button type="button" aria-label="Delete resume" disabled={Boolean(busy)} className={BUTTON} onClick={() => setConfirm({
                    title: 'Delete your resume?', message: 'The file is removed from storage.',
                    run: () => run('delete', async () => { await profileApi.removeResume(me.id); setReadProblem(''); }, { failed: 'The resume could not be deleted.' })
                  })}><Trash2 className="h-3.5 w-3.5" /></button>
                )}
              </span>
            )}
            {isOwn && (
              <p role="status" className="w-full text-xs text-neutral-500">
                {busy === 'reading'
                  ? 'Reading your resume. This can take up to a minute.'
                  : 'The AI chosen here reads your resume to fill in your profile. You check everything before it is saved.'}
              </p>
            )}
            {isOwn && <div className="w-full max-w-md"><AiChoice disabled={Boolean(busy)} /></div>}
            {isOwn && readProblem && <p role="alert" className="w-full text-sm text-red-400">{readProblem}</p>}
          </Row>
        )}
      </dl>

      <ProfileBackground background={person.background} isOwn={isOwn} />

      <p className="mt-8 text-xs text-neutral-500">In the team since {format(parseISO(person.created_at), 'MMMM yyyy')}</p>

      {isReporting && <ReportDialog subject={{ kind: 'PROFILE', subjectId: person.id }} onClose={() => setIsReporting(false)} />}
      {isEditing && <EditProfileModal person={person} onClose={() => setIsEditing(false)} onSaved={load} />}
      <ImageCropperModal isOpen={Boolean(cropSource)} imageSrc={cropSource} onCancel={() => setCropSource(null)} onSave={savePicture} saving={busy === 'picture'} />
      {isPictureOpen && <MediaViewer items={[{ id: 'avatar', url: person.avatar_url }]} index={0} label={`Picture of ${person.full_name}`} onClose={() => setIsPictureOpen(false)} />}
      {isOwn && found && <ResumeReviewModal person={person} found={found} onClose={() => setFound(null)} onSaved={load} />}
      <ConfirmModal isOpen={Boolean(confirm)} title={confirm?.title} message={confirm?.message} confirmText={confirm?.confirmText} onConfirm={confirmed} onCancel={() => setConfirm(null)} loading={busy === 'delete'} />
    </div>
  );
};

export default Profile;
