import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LaptopMinimal, Plus, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { lifecycleApi } from '../../api/lifecycleApi';
import ConfirmModal from '../../components/common/ConfirmModal';
import { Journey } from '../../components/lifecycle/Journey';
import { AssetDialog, LeavingDialog, MemberDialog, StartDialog, useActivePeople } from '../../components/lifecycle/LifecycleForms';
import { ASSET_LABELS, ASSET_STATE_LABELS, STATUS_LABELS, STATUS_TONES } from '../../components/lifecycle/lifecycleText';
import { Templates } from '../../components/lifecycle/Templates';
import { Bar, Chip, Loaded, Nothing, Page, PANEL, Panel, Person, PRIMARY, QUIET, RecordDialog, SearchField, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';

const TABLES = ['journeys', 'journey_items'];
const KIND_OF = { joining: 'ONBOARDING', leaving: 'OFFBOARDING' };

/** Loads one journey and keeps it up to date. The steps also follow tasks, profiles and equipment. */
const JourneyLoader = ({ id, onChanged, children }) => {
  const load = useCallback(() => lifecycleApi.getJourney(id), [id]);
  const loaded = useLoaded(load, { tables: [...TABLES, 'tasks', 'assets'], failure: 'This could not be loaded.' });
  const [answer, setAnswer] = useState(null); // what the last change answered, until the next load
  const journey = answer && (!loaded.data || answer.from === loaded.data) ? answer.journey : loaded.data;
  return children(loaded, journey, (changed) => { setAnswer({ journey: changed, from: loaded.data }); onChanged(); });
};

const JourneyDialog = ({ id, onChanged, onClose }) => (
  <JourneyLoader id={id} onChanged={onChanged}>{(loaded, journey, change) => (
    <RecordDialog wide title={journey ? `${journey.fullName} ${journey.kind === 'ONBOARDING' ? 'joins' : 'leaves'}` : 'Loading'} onClose={onClose}>
      <Loaded {...loaded} isEmpty={!journey}>{journey && <Journey journey={journey} onChanged={change} />}</Loaded>
    </RecordDialog>
  )}</JourneyLoader>
);

const Equipment = ({ canManage }) => {
  const list = useLoaded(lifecycleApi.getAssets, { tables: ['assets'], failure: 'The equipment could not be loaded.' });
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const all = list.data || [];
  const words = search.trim().toLowerCase();
  const assets = all.filter(({ name, tag, holder }) => [name, tag, holder?.full_name].some((text) => text?.toLowerCase().includes(words)) || !words);
  const remove = async () => { try { await lifecycleApi.deleteAsset(deleting.id); await list.reload(); } catch (err) { showError(err, 'The equipment could not be deleted.'); } setDeleting(null); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {all.length > 5 && <SearchField label="Search equipment and people" value={search} onChange={setSearch} />}
        {canManage && <button type="button" className={PRIMARY} onClick={() => setEditing({})}><Plus className="h-4 w-4" /> Add equipment</button>}
      </div>
      <Loaded {...list} isEmpty={!assets.length} empty={<Nothing icon={LaptopMinimal} title={words ? 'Nothing found' : 'No equipment'}>{words ? 'Try other words.' : canManage ? 'Write down laptops, phones, keys and licences, and who has them.' : 'Nothing is written down for you.'}</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">{assets.map((asset) => (
          <li key={asset.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
            <div className="min-w-0 flex-1 basis-48"><p className="break-words text-sm font-semibold text-white">{asset.name}</p><p className="mt-0.5 break-words text-neutral-400">{ASSET_LABELS[asset.kind]}{asset.tag && `, ${asset.tag}`}{asset.note && `, ${asset.note}`}</p></div>
            {asset.state !== 'IN_ORDER' && <Chip tone={asset.state === 'RETIRED' ? 'quiet' : 'warn'}>{ASSET_STATE_LABELS[asset.state]}</Chip>}
            <span className="flex items-center gap-2 text-neutral-400"><Person person={asset.holder} fallback="Not given out" />{asset.heldSince && <span>since {showDay(asset.heldSince)}</span>}</span>
            {canManage && <button type="button" className={QUIET} onClick={() => setEditing(asset)}>Change</button>}
            {canManage && !asset.holder && <button type="button" onClick={() => setDeleting(asset)} aria-label={`Delete ${asset.name}`} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><Trash2 className="h-4 w-4" /></button>}
          </li>
        ))}</ul></Panel>
      </Loaded>
      {editing && <AssetDialog asset={editing.id ? editing : null} onSaved={list.reload} onClose={() => setEditing(null)} />}
      <ConfirmModal isOpen={Boolean(deleting)} title={`Delete "${deleting?.name}"?`} message="It disappears from the list. Use the condition Retired to keep it." confirmText="Delete" cancelText="Keep it" onConfirm={remove} onCancel={() => setDeleting(null)} />
    </div>
  );
};

const JourneyList = ({ journeys, isJoining, onOpen }) => (
  <Panel><ul className="divide-y divide-neutral-800">{journeys.map((journey) => (
    <li key={journey.id} className="relative flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
      <div className="min-w-0 flex-1 basis-48">
        <button type="button" onClick={() => onOpen(journey.id)} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{journey.fullName}</button>
        <p className="mt-0.5 text-neutral-400">{[journey.department?.name, `${isJoining ? 'first' : 'last'} day ${showDay(journey.day)}`].filter(Boolean).join(', ')}</p>
      </div>
      {journey.status === 'ACTIVE' && journey.progress.total > 0 && <div className="w-32 space-y-1"><p className="tabular-nums text-neutral-400">{journey.progress.done} of {journey.progress.total} steps</p><Bar value={journey.progress.percent} label={`Steps of ${journey.fullName}`} /></div>}
      <Chip tone={STATUS_TONES[journey.status]}>{STATUS_LABELS[journey.status]}</Chip>
    </li>
  ))}</ul></Panel>
);

const Checklists = ({ departments }) => <Templates list={useLoaded(lifecycleApi.getTemplates, { failure: 'The checklists could not be loaded.' })} departments={departments} />;

const Lifecycle = () => {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'joining';
  const openId = params.get('journey');
  const [form, setForm] = useState(null); // 'member', 'start' or 'leaving'
  const list = useLoaded(lifecycleApi.getOverview, { tables: TABLES, failure: 'The list could not be loaded.' });
  const { journeys = [], departments = [], canManage = false, canPropose = false, myPeople = [] } = list.data || {};
  const people = useActivePeople();
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });
  const kind = KIND_OF[tab];
  const shown = journeys.filter((journey) => journey.kind === kind);
  const mine = shown.find(({ person, status }) => person?.id === profile.id && status === 'ACTIVE');
  const others = shown.filter(({ id }) => id !== mine?.id);
  const open = async ({ id, kind: saved }) => { await list.reload(); change({ tab: saved === 'OFFBOARDING' ? 'leaving' : '', journey: id }); };
  const waiting = (wanted) => journeys.filter(({ kind: own, status }) => own === wanted && ['REQUESTED', 'ACTIVE'].includes(status)).length;
  const isLeaving = tab === 'leaving';
  const askedAlready = journeys.some(({ kind: own, person, status }) => own === 'OFFBOARDING' && person?.id === profile.id && ['REQUESTED', 'ACTIVE'].includes(status));
  const mayLeave = people.filter(({ id }) => canManage || id === profile.id || myPeople.includes(id));
  const mayAskForOthers = canManage || departments.length > 0;

  return (
    <Page title="Joining and leaving" description="The first steps of new members, what has to be done before somebody leaves, and who has which equipment."
      actions={<>
        {tab === 'joining' && canManage && <button type="button" className={QUIET} onClick={() => setForm('start')}>For somebody already here</button>}
        {tab === 'joining' && canPropose && <button type="button" className={PRIMARY} onClick={() => setForm('member')}><UserPlus className="h-4 w-4" /> {canManage ? 'Add a member' : 'Propose a member'}</button>}
        {isLeaving && (mayAskForOthers || !askedAlready) && <button type="button" className={mayAskForOthers ? PRIMARY : QUIET} onClick={() => setForm('leaving')}><UserMinus className="h-4 w-4" /> {mayAskForOthers ? 'Somebody leaves' : 'I want to leave'}</button>}
      </>}>
      <Tabs label="Joining and leaving" value={tab} onChange={(value) => change({ tab: value === 'joining' ? '' : value, journey: '' })} tabs={[['joining', 'Joining', waiting('ONBOARDING')], ['leaving', 'Leaving', waiting('OFFBOARDING')], ['equipment', 'Equipment'], ...(canManage ? [['checklists', 'Checklists']] : [])]} />
      {tab === 'equipment' && <Equipment canManage={canManage} />}
      {tab === 'checklists' && canManage && <Checklists departments={departments} />}
      {kind && (
        <Loaded {...list} isEmpty={!shown.length} empty={<Nothing icon={isLeaving ? UserMinus : UserPlus} title={isLeaving ? 'Nobody leaves' : 'Nobody new right now'}>{isLeaving ? 'When somebody leaves, the handover, the equipment and the access appear here.' : 'New members get their steps here, with a mentor and the articles worth reading.'}</Nothing>}>
          {mine && <JourneyLoader key={mine.id} id={mine.id} onChanged={list.reload}>{(loaded, journey, update) => (
            <Loaded {...loaded} isEmpty={!journey}>{journey && <section className={`${PANEL} space-y-4 p-5`}><h2 className="text-lg font-bold text-white">{isLeaving ? 'Your last steps' : 'Your first steps'}</h2><Journey journey={journey} onChanged={update} /></section>}</Loaded>
          )}</JourneyLoader>}
          {others.length > 0 && <JourneyList journeys={others} isJoining={!isLeaving} onOpen={(id) => change({ journey: id })} />}
        </Loaded>
      )}
      {form === 'member' && <MemberDialog departments={departments} canManage={canManage} isFounder={profile.role === 'FOUNDER'} onSaved={open} onClose={() => setForm(null)} />}
      {form === 'start' && <StartDialog onSaved={open} onClose={() => setForm(null)} />}
      {form === 'leaving' && <LeavingDialog me={profile} people={mayAskForOthers ? mayLeave : []} startsAtOnce={profile.role === 'FOUNDER'} onSaved={open} onClose={() => setForm(null)} />}
      {openId && openId !== mine?.id && <JourneyDialog key={openId} id={openId} onChanged={list.reload} onClose={() => change({ journey: '' })} />}
    </Page>
  );
};

export default Lifecycle;
