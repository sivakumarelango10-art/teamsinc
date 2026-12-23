import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { Building2, Camera, ExternalLink, FileText, ImagePlus, Loader2, Mail, MessageSquare, Pencil, Phone, Play, Trash2 } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { validatePicture } from '../../api/pictureApi';
import { MEDIA_ACCEPT, profileApi, RESUME_ACCEPT } from '../../api/profileApi';
import Avatar from '../../components/common/Avatar';
import ConfirmModal from '../../components/common/ConfirmModal';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { EditProfileModal } from '../../components/profile/EditProfileModal';
import ImageCropperModal from '../../components/profile/ImageCropperModal';
import { MediaViewer } from '../../components/profile/MediaViewer';
import { usePresence } from '../../context/PresenceContext';
import { useAuth } from '../../hooks/useAuth';
import { describeError, showError, showNotice } from '../../utils/notices';
import { NETWORKS, profileLink } from '../../utils/profileFields';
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
const FileButton = ({ accept, multiple, onFiles, className, children, ...rest }) => {
  const inputRef = useRef(null);
  return (
    <>
      <button type="button" onClick={() => inputRef.current.click()} className={className} {...rest}>{children}</button>
      <input ref={inputRef} type="file" accept={accept} multiple={multiple} hidden onChange={(event) => {
        const files = [...event.target.files];
        event.target.value = ''; // so the same file can be chosen again
        if (files.length) onFiles(files);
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
  const [status, setStatus] = useState('loading'); // loading | ready | missing | the reason it failed
  const [busy, setBusy] = useState(''); // what is being saved
  const [isEditing, setIsEditing] = useState(false);
  const [cropSource, setCropSource] = useState(null);
  const [viewer, setViewer] = useState(null); // { items, index }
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

  useEffect(() => {
    setStatus('loading');
    setViewer(null);
    load().catch((err) => setStatus(describeError(err, 'The profile could not be loaded.')));
  }, [load]);

  useEffect(() => () => { if (cropSource) URL.revokeObjectURL(cropSource); }, [cropSource]);

  if (status === 'loading') return <LoadingSpinner text="Loading profile..." size="large" />;
  if (status !== 'ready') {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h1 className="text-lg font-bold text-white">{status === 'missing' ? 'This profile does not exist' : 'Something went wrong'}</h1>
        <p className="mt-1 text-sm text-neutral-400">{status === 'missing' ? 'The person may have left the team.' : status}</p>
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

  const choosePicture = ([file]) => {
    const problem = validatePicture(file);
    if (problem) showNotice(problem, 'error');
    else setCropSource(URL.createObjectURL(file));
  };
  const savePicture = async (file) => {
    const isSaved = await run('picture', async () => profileApi.updateProfile(me.id, { avatar_url: await profileApi.uploadAvatar(file) }), { failed: 'The picture could not be saved.' });
    if (isSaved) setCropSource(null);
  };
  const addMedia = (files) => run('media', async () => {
    for (const file of files) await profileApi.addMedia(me.id, file);
  }, { failed: 'Not everything could be uploaded.' }).then((isSaved) => { if (!isSaved) load().catch(() => {}); });
  const confirmed = async () => {
    await confirm.run();
    setConfirm(null);
  };
  const askToDelete = (item) => {
    setViewer(null);
    setConfirm({
      title: `Delete this ${item.media_type === 'video' ? 'video' : 'photo'}?`, message: 'It is removed from your profile and from storage.',
      run: () => run('delete', () => profileApi.deleteMedia(item.id), { failed: 'It could not be deleted.' })
    });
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
            onClick={() => setViewer({ items: [{ id: 'avatar', url: person.avatar_url, media_type: 'image' }], index: 0 })}
            aria-label={`View ${person.full_name}'s picture`}
            className="block rounded-full"
          >
            <Avatar key={person.avatar_url} src={person.avatar_url} name={person.full_name} size="w-28 h-28 sm:w-40 sm:h-40 text-4xl" rounded="rounded-full" />
          </button>
          {isOwn && (
            <FileButton accept="image/png,image/jpeg,image/webp" onFiles={choosePicture} aria-label="Change picture" className="absolute bottom-0 right-0 rounded-full border-2 border-black bg-white p-2.5 text-black transition hover:bg-neutral-200 sm:bottom-1 sm:right-1">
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
          </div>
        </div>
      </header>

      <dl className="mt-8 divide-y divide-neutral-900 border-y border-neutral-800">
        <Row icon={Mail} label="Email"><a href={`mailto:${person.email}`} className="break-all hover:underline">{person.email}</a></Row>
        {person.phone && <Row icon={Phone} label="Phone"><a href={`tel:${person.phone.replace(/[^+\d]/g, '')}`} className="hover:underline">{person.phone}</a></Row>}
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
              <span className="flex gap-2">
                <FileButton accept={RESUME_ACCEPT} disabled={Boolean(busy)} className={BUTTON} onFiles={([file]) => run('resume', () => profileApi.saveResume(me.id, file), { done: 'Resume saved.', failed: 'The resume could not be saved.' })}>
                  {busy === 'resume' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{person.resume ? 'Replace' : 'Upload PDF or Word'}
                </FileButton>
                {person.resume && (
                  <button type="button" aria-label="Delete resume" disabled={Boolean(busy)} className={BUTTON} onClick={() => setConfirm({
                    title: 'Delete your resume?', message: 'The file is removed from storage.',
                    run: () => run('delete', () => profileApi.removeResume(me.id), { failed: 'The resume could not be deleted.' })
                  })}><Trash2 className="h-3.5 w-3.5" /></button>
                )}
              </span>
            )}
          </Row>
        )}
      </dl>

      <section className="mt-8" aria-labelledby="media-title">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="media-title" className="text-base font-bold text-white">Photos and videos</h2>
          {isOwn && (
            <FileButton accept={MEDIA_ACCEPT} multiple disabled={Boolean(busy)} onFiles={addMedia} className={BUTTON}>
              {busy === 'media' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} Add
            </FileButton>
          )}
        </div>
        {person.media.length === 0
          ? <p className="border-t border-neutral-900 py-10 text-center text-sm text-neutral-500">{isOwn ? 'Add photos or videos up to 25 MB each.' : 'Nothing shared yet.'}</p>
          : (
            <ul className="-mx-3 grid grid-cols-3 gap-0.5 sm:mx-0 sm:gap-1">
              {person.media.map((item, index) => (
                <li key={item.id} className="relative aspect-square bg-neutral-900">
                  <button type="button" onClick={() => setViewer({ items: person.media, index })} aria-label={`Open ${item.media_type === 'video' ? 'video' : 'photo'} ${index + 1}`} className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white">
                    {item.media_type === 'video'
                      ? <><video src={`${item.url}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover" /><Play className="absolute right-2 top-2 h-4 w-4 fill-white text-white" /></>
                      : <img src={item.url} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
      </section>

      <p className="mt-8 text-xs text-neutral-500">In the team since {format(parseISO(person.created_at), 'MMMM yyyy')}</p>

      {isEditing && <EditProfileModal person={person} onClose={() => setIsEditing(false)} onSaved={load} />}
      <ImageCropperModal isOpen={Boolean(cropSource)} imageSrc={cropSource} onCancel={() => setCropSource(null)} onSave={savePicture} saving={busy === 'picture'} />
      {viewer && (
        <MediaViewer
          items={viewer.items}
          index={viewer.index}
          label={`Shared by ${person.full_name}`}
          onIndexChange={(index) => setViewer((prev) => ({ ...prev, index }))}
          onClose={() => setViewer(null)}
          onDelete={isOwn && viewer.items === person.media ? askToDelete : undefined}
        />
      )}
      <ConfirmModal isOpen={Boolean(confirm)} title={confirm?.title} message={confirm?.message} confirmText={confirm?.confirmText} onConfirm={confirmed} onCancel={() => setConfirm(null)} loading={busy === 'delete'} />
    </div>
  );
};

export default Profile;
