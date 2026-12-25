import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Crown, Loader2, LogOut, Pencil, ShieldCheck, Trash2, UserMinus, UserPlus, X } from 'lucide-react';
import { groupChatApi, getGroupPermissions, validateGroupDetails } from '../../api/groupChatApi';
import { useDialog } from '../../hooks/useDialog';
import { usePresence } from '../../context/PresenceContext';
import Avatar from '../common/Avatar';
import GroupAvatar from './GroupAvatar';
import GroupDetailsFields from './GroupDetailsFields';
import MemberPicker from './MemberPicker';
import { describeError } from '../../utils/notices';

const ROLE_BADGES = {
  OWNER: { label: 'Owner', className: 'border-amber-800 bg-amber-950/60 text-amber-300' },
  ADMIN: { label: 'Group admin', className: 'border-violet-800 bg-violet-950/60 text-violet-300' }
};
const SETTINGS = [
  { key: 'who_can_edit', label: 'Edit group details' },
  { key: 'who_can_send', label: 'Send messages' },
  { key: 'who_can_add', label: 'Add people' }
];
const quietButton = 'rounded-xl border border-neutral-800 px-4 py-2 text-xs font-semibold text-neutral-300 hover:bg-neutral-900 disabled:opacity-50';
const primaryButton = 'inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black hover:bg-neutral-200 disabled:opacity-50';

const GroupInfoPanel = ({ isOpen, onClose, group, currentUserId, users = [], membersVersion, onChanged, onClosed }) => {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('view'); // 'view' | 'edit' | 'add'
  const [details, setDetails] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirming, setConfirming] = useState(null); // { text, label, run }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { isUserOnline } = usePresence();
  const dialogRef = useDialog(isOpen, () => { if (!busy) onClose(); });

  const groupId = group?.id;
  const permissions = getGroupPermissions(group);

  const loadMembers = useCallback(async () => {
    if (!groupId) return;
    try {
      setMembers(await groupChatApi.getMembers(groupId));
    } catch (err) {
      setError(describeError(err, 'Participants could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (!isOpen) return;
    setMode('view');
    setConfirming(null);
    setError('');
    setNotice('');
    setMembers([]);
    setLoading(true);
  }, [isOpen, groupId]);

  useEffect(() => { if (isOpen) loadMembers(); }, [isOpen, loadMembers, membersVersion]);

  // Losing the right to do something while its form is open must close the form.
  useEffect(() => {
    if ((mode === 'edit' && !permissions.canEdit) || (mode === 'add' && !permissions.canAdd)) setMode('view');
  }, [mode, permissions.canEdit, permissions.canAdd]);

  const addable = useMemo(() => {
    const present = new Set(members.map((m) => m.user_id));
    return users.filter((u) => u.id && u.is_active !== false && !present.has(u.id));
  }, [users, members]);

  if (!isOpen || !group) return null;

  const run = async (action, successMessage) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setMode('view');
      setNotice(successMessage);
      await Promise.all([loadMembers(), onChanged()]);
    } catch (err) {
      setError(describeError(err, 'That did not work.'));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const saveDetails = (event) => {
    event.preventDefault();
    const problem = validateGroupDetails(details);
    if (problem) {
      setError(problem);
      return;
    }
    run(async () => {
      const avatarUrl = details.photo ? await groupChatApi.uploadPhoto(details.photo) : details.avatarUrl;
      await groupChatApi.updateGroup(groupId, { ...details, avatarUrl });
    }, 'Group details saved.');
  };

  // Leaving and deleting both end with this group gone from the person's chats.
  const closeGroup = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action(groupId);
      onClosed();
    } catch (err) {
      setError(describeError(err, 'That did not work.'));
      setConfirming(null);
    } finally {
      setBusy(false);
    }
  };

  const setRole = (member, role, message) => run(() => groupChatApi.setMemberRole(groupId, member.user_id, role), message);
  const startEdit = () => {
    setDetails({ name: group.name, description: group.description || '', avatarUrl: group.avatar_url, photo: null });
    setError('');
    setMode('edit');
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-always-black/70 backdrop-blur-sm animate-fadeIn" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <aside ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="group-info-title" tabIndex={-1} className="flex h-dvh w-full max-w-md flex-col border-l border-neutral-800 bg-neutral-950 shadow-2xl outline-none">
        <header className="flex items-center justify-between border-b border-neutral-800 p-4">
          <h2 id="group-info-title" className="text-sm font-bold text-white">Group details</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close group details" className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-900 hover:text-white"><X className="h-4 w-4" /></button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {error && <p role="alert" className="rounded-xl border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">{error}</p>}
          {notice && <p role="status" className="rounded-xl border border-emerald-900/60 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300">{notice}</p>}

          {mode === 'edit' ? (
            <form onSubmit={saveDetails} noValidate className="space-y-4">
              <GroupDetailsFields value={details} onChange={setDetails} onError={setError} disabled={busy} />
              <div className="flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => setMode('view')} className={quietButton}>Cancel</button>
                <button type="submit" disabled={busy} className={primaryButton}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save</button>
              </div>
            </form>
          ) : (
            <section className="flex items-start gap-4">
              <GroupAvatar src={group.avatar_url} size="xl" />
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-base font-bold text-white">{group.name}</h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-neutral-400">{group.description || 'No description yet.'}</p>
                {permissions.canEdit && (
                  <button type="button" onClick={startEdit} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 hover:text-violet-200"><Pencil className="h-3.5 w-3.5" /> Edit details</button>
                )}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-neutral-200">Participants ({group.member_count})</h3>
              {permissions.canAdd && mode !== 'add' && (
                <button type="button" onClick={() => { setSelectedIds([]); setError(''); setMode('add'); }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 hover:text-violet-200"><UserPlus className="h-3.5 w-3.5" /> Add people</button>
              )}
            </div>

            {mode === 'add' && (
              <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/30 p-3">
                <MemberPicker people={addable} selectedIds={selectedIds} onChange={setSelectedIds} disabled={busy} />
                <div className="flex justify-end gap-2">
                  <button type="button" disabled={busy} onClick={() => setMode('view')} className={quietButton}>Cancel</button>
                  <button type="button" disabled={busy || selectedIds.length === 0} onClick={() => run(() => groupChatApi.addMembers(groupId, selectedIds), selectedIds.length === 1 ? 'Participant added.' : 'Participants added.')} className={primaryButton}>
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Add {selectedIds.length || ''}
                  </button>
                </div>
              </div>
            )}

            {group.project_id && (
              <p className="text-xs leading-relaxed text-neutral-400">
                The project team and the Founder are in this chat. Change the team in <Link to={`/projects?project=${group.project_id}&tab=members`} onClick={onClose} className="font-semibold text-white underline underline-offset-4">the project</Link>.
              </p>
            )}

            {loading ? (
              <div className="flex justify-center py-8" role="status" aria-label="Loading participants"><Loader2 className="h-5 w-5 animate-spin text-neutral-500" /></div>
            ) : (
              <ul className="space-y-1">
                {members.map((member) => {
                  const person = member.profile || {};
                  const name = person.full_name || 'Former user';
                  const isMe = member.user_id === currentUserId;
                  const badge = ROLE_BADGES[member.role];
                  const online = isUserOnline(member.user_id) || isUserOnline(person.email);
                  return (
                    <li key={member.id} className="flex items-center gap-3 rounded-xl p-2 hover:bg-neutral-900/60">
                      <Link to={`/profile/${member.user_id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg" title={`View ${name}'s profile`}>
                        <Avatar src={person.avatar_url} name={name} size="md" rounded="rounded-full" showStatus status={online ? 'online' : 'offline'} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-white">{name}{isMe && <span className="font-normal text-neutral-500"> (you)</span>}</span>
                          {badge
                            ? <span className={`mt-0.5 inline-block rounded-full border px-1.5 text-[10px] font-semibold ${badge.className}`}>{badge.label}</span>
                            : <span className="block truncate text-[11px] text-neutral-500">{person.email}</span>}
                        </span>
                      </Link>
                      {!isMe && permissions.canChangeRoles && (
                        <>
                          <button type="button" disabled={busy} onClick={() => setRole(member, member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN', member.role === 'ADMIN' ? `${name} is no longer a group admin.` : `${name} is now a group admin.`)} title={member.role === 'ADMIN' ? 'Remove as group admin' : 'Make group admin'} aria-label={member.role === 'ADMIN' ? `Remove ${name} as group admin` : `Make ${name} a group admin`} className={`rounded-lg p-1.5 hover:bg-neutral-800 ${member.role === 'ADMIN' ? 'text-violet-300' : 'text-neutral-500 hover:text-violet-300'}`}><ShieldCheck className="h-4 w-4" /></button>
                          <button type="button" disabled={busy} onClick={() => setConfirming({ text: `Make ${name} the owner? You will become a group admin.`, label: 'Transfer ownership', run: () => setRole(member, 'OWNER', `${name} now owns this group.`) })} title="Make owner" aria-label={`Make ${name} the owner`} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-amber-300"><Crown className="h-4 w-4" /></button>
                        </>
                      )}
                      {!isMe && permissions.canRemove(member) && (
                        <button type="button" disabled={busy} onClick={() => setConfirming({ text: `Remove ${name} from this group? They will lose access to its messages.`, label: 'Remove', run: () => run(() => groupChatApi.removeMember(groupId, member.user_id), `${name} was removed.`) })} title="Remove from group" aria-label={`Remove ${name} from group`} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-red-300"><UserMinus className="h-4 w-4" /></button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {permissions.canManage && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-neutral-200">Group permissions</h3>
              {SETTINGS.filter(({ key }) => !group.project_id || key !== 'who_can_add').map(({ key, label }) => (
                <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-neutral-800 px-3 py-2 text-xs text-neutral-300">
                  {label}
                  <select
                    value={group[key]}
                    disabled={busy}
                    onChange={(event) => run(() => groupChatApi.updateSettings(groupId, { ...group, [key]: event.target.value }), 'Group permissions saved.')}
                    className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <option value="EVERYONE">Everyone</option>
                    <option value="ADMINS">Only admins</option>
                  </select>
                </label>
              ))}
            </section>
          )}
        </div>

        {permissions.canLeave && <footer className="border-t border-neutral-800 p-4">
          {confirming ? (
            <div role="alertdialog" aria-label={confirming.label} className="space-y-3">
              <p className="text-xs text-neutral-200">{confirming.text}</p>
              <div className="flex justify-end gap-2">
                <button type="button" autoFocus disabled={busy} onClick={() => setConfirming(null)} className={quietButton}>Cancel</button>
                <button type="button" disabled={busy} onClick={confirming.run} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-always-white hover:bg-red-500 disabled:opacity-50">{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{confirming.label}</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming({
                text: group.my_role === 'OWNER' && group.member_count > 1
                  ? 'Leave this group? Ownership passes to the longest-standing group admin, or participant if there is none.'
                  : group.member_count > 1
                    ? 'Leave this group? You will lose access to its messages.'
                    : 'Leave this group? You are the last participant, so the group and its messages will be deleted.',
                label: 'Leave group',
                run: () => closeGroup(groupChatApi.leaveGroup)
              })}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-900/60 px-4 py-2.5 text-xs font-bold text-red-300 hover:bg-red-950/30"
            >
              <LogOut className="h-4 w-4" /> Leave group
            </button>
            {permissions.canDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming({
                  text: `Delete "${group.name}" for everyone? Its messages, files, polls and call history will be permanently deleted.`,
                  label: 'Delete group',
                  run: () => closeGroup(groupChatApi.deleteGroup)
                })}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-always-white hover:bg-red-500 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> Delete group
              </button>
            )}
            </div>
          )}
        </footer>}
      </aside>
    </div>,
    document.body
  );
};

export default GroupInfoPanel;
