import React, { useState } from 'react';
import { Award, BadgeCheck, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { skillsApi } from '../../api/skillsApi';
import { levelName, SKILL_KINDS } from '../../utils/skills';
import { ActionButton, Chip, FileList, Nothing, Panel, PRIMARY, QUIET, showDay } from '../workspace/ui';
import { AssessDialog, CertificateDialog, Level, OwnSkillDialog } from './SkillParts';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';

const SkillRow = ({ skill, profile, onEdit, onAssess, onChanged }) => (
  <li className="flex flex-wrap items-start gap-x-5 gap-y-2 px-4 py-3.5 text-xs">
    <div className="min-w-0 flex-1 basis-56">
      <p className="break-words text-sm font-semibold text-white">{skill.name}</p>
      {skill.verifiedAt && <p className="mt-1 text-neutral-400">Confirmed{skill.manager && ` by ${skill.manager.full_name}`} on {showDay(skill.verifiedAt)}{skill.selfLevel && skill.selfLevel !== skill.managerLevel && `. ${profile.isMe ? 'You wrote' : 'Own rating'}: ${levelName(skill.selfLevel).toLowerCase()}`}</p>}
      {skill.evidence && <p className="mt-1 max-w-prose whitespace-pre-wrap break-words leading-relaxed text-neutral-300">{skill.evidence}</p>}
      {skill.managerNote && <p className="mt-1 max-w-prose whitespace-pre-wrap break-words border-l-2 border-neutral-700 pl-2.5 leading-relaxed text-neutral-300">{skill.managerNote}</p>}
    </div>
    <div className="flex items-center gap-2"><Level value={skill.level} />{skill.verifiedAt && <BadgeCheck className="h-4 w-4 text-emerald-300" aria-label="Confirmed" />}</div>
    {profile.canAssess && <button type="button" className={QUIET} onClick={onAssess}>{skill.managerLevel ? 'Look again' : 'Confirm'}</button>}
    {profile.isMe && <div className="flex">
      <button type="button" className={ICON} onClick={onEdit} aria-label={`Change ${skill.name}`}><Pencil className="h-3.5 w-3.5" /></button>
      {skill.selfLevel && <ActionButton className={ICON} failure="The skill could not be removed." aria-label={`Remove ${skill.name}`} onAction={async () => { await skillsApi.removeOwn(skill.id); await onChanged(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>}
    </div>}
  </li>
);

const CertificateRow = ({ certificate, isMe, onEdit, onChanged }) => (
  <li className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
    <Award className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
    <div className="min-w-0 flex-1 basis-48 space-y-1.5">
      <p className="break-words text-sm font-semibold text-white">{certificate.title}</p>
      <p className="text-neutral-400">{[certificate.issuer, certificate.issuedOn && `issued ${showDay(certificate.issuedOn)}`, certificate.skillName].filter(Boolean).join(', ')}</p>
      {certificate.url && <a href={certificate.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-neutral-200 underline">Check it <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>}
      <FileList files={certificate.files} />
    </div>
    {certificate.expiresOn && <Chip tone={certificate.isExpired ? 'bad' : 'quiet'}>{certificate.isExpired ? 'Ended' : 'Valid until'} {showDay(certificate.expiresOn)}</Chip>}
    {isMe && <div className="flex">
      <button type="button" className={ICON} onClick={onEdit} aria-label={`Change ${certificate.title}`}><Pencil className="h-3.5 w-3.5" /></button>
      <ActionButton className={ICON} failure="The certificate could not be deleted." aria-label={`Delete ${certificate.title}`} onAction={async () => { await skillsApi.removeCertificate(certificate.id); await onChanged(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>
    </div>}
  </li>
);

/** The skills of one person: the own page, or somebody else's with only what the reader may see. */
export const SkillProfile = ({ profile, skills, reload }) => {
  const [dialog, setDialog] = useState(null);
  const { person, isMe, canAssess } = profile;
  const close = () => setDialog(null);
  const add = isMe ? <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'own' })}><Plus className="h-4 w-4" /> Add a skill</button> : canAssess && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'assess' })}><Plus className="h-4 w-4" /> Confirm a skill</button>;
  return (
    <div className="space-y-5">
      {profile.suggestions.length > 0 && (
        <div className="text-xs text-neutral-300">
          <p>These skills are in your profile without a level. Choose one to rate it:</p>
          <ul className="mt-2 flex flex-wrap gap-2">{profile.suggestions.map((name) => <li key={name}><button type="button" className="rounded-lg border border-dashed border-neutral-700 px-2.5 py-1.5 font-semibold text-neutral-200 transition hover:border-white" onClick={() => setDialog({ type: 'own', name })}>{name}</button></li>)}</ul>
        </div>
      )}
      {!profile.skills.length ? <Nothing icon={BadgeCheck} title={isMe ? 'Say what you can do' : `${person.full_name} has not written down any skills`} action={add}>{isMe && 'Colleagues find you when they need help, and your manager can confirm your level.'}</Nothing> : (
        Object.entries(SKILL_KINDS).map(([kind, label]) => ({ kind, label, own: profile.skills.filter((skill) => skill.kind === kind) })).filter(({ own }) => own.length).map(({ kind, label, own }, index) => (
          <Panel key={kind} title={label} actions={index === 0 && add}><ul className="divide-y divide-neutral-800">{own.map((skill) => <SkillRow key={skill.id} skill={skill} profile={profile} onChanged={reload} onEdit={() => setDialog({ type: 'own', skill })} onAssess={() => setDialog({ type: 'assess', skill })} />)}</ul></Panel>
        ))
      )}
      {(isMe || profile.certificates.length > 0) && (
        <Panel title="Certificates" actions={isMe && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'certificate' })}><Plus className="h-3.5 w-3.5" /> Certificate</button>}>
          {profile.certificates.length ? <ul className="divide-y divide-neutral-800">{profile.certificates.map((certificate) => <CertificateRow key={certificate.id} certificate={certificate} isMe={isMe} onChanged={reload} onEdit={() => setDialog({ type: 'certificate', certificate })} />)}</ul> : <p className="px-4 py-4 text-xs text-neutral-400">No certificates yet.</p>}
        </Panel>
      )}
      {dialog?.type === 'own' && <OwnSkillDialog skills={skills} skill={dialog.skill} name={dialog.name} onSaved={reload} onClose={close} />}
      {dialog?.type === 'assess' && <AssessDialog person={person} skills={skills} skill={dialog.skill} onSaved={reload} onClose={close} />}
      {dialog?.type === 'certificate' && <CertificateDialog certificate={dialog.certificate} skills={skills} onSaved={reload} onClose={close} />}
    </div>
  );
};
