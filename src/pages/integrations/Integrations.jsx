import React, { useCallback, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { integrationsApi } from '../../api/integrationsApi';
import ConfirmModal from '../../components/common/ConfirmModal';
import { ActivityList } from '../../components/integrations/ActivityList';
import { CalendarTools } from '../../components/integrations/CalendarTools';
import { ConnectDialog } from '../../components/integrations/ConnectDialog';
import { ConnectionSettings } from '../../components/integrations/ConnectionSettings';
import { DriveTools } from '../../components/integrations/DriveTools';
import { GithubTools } from '../../components/integrations/GithubTools';
import { MailTools } from '../../components/integrations/MailTools';
import { McpServers } from '../../components/integrations/McpServers';
import { ServiceLogo } from '../../components/integrations/ServiceLogo';
import { ActionButton, Ago, Chip, Loaded, Page, PANEL, PRIMARY, QUIET, Select, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { SCOPES, SERVICES } from '../../utils/integrationCatalog';
import { showError, showNotice } from '../../utils/notices';

const TOOLS = { gmail: MailTools, calendar: CalendarTools, drive: DriveTools, github: GithubTools };
const kindOf = ({ scope, department }) => (scope === 'DEPARTMENT' ? `${SCOPES[scope]}: ${department}` : SCOPES[scope]);
const isUsable = ({ status, isPaused, myRights }) => status === 'ACTIVE' && !isPaused && myRights.length > 0;
/** Connected in another place of TeamSinc. The page says where. */
const othersOf = ({ canSendMail }, leads) => [
  { key: 'email', name: 'Workspace email', category: 'Communication', description: 'Sends the emails of automations and notices from one address of the workspace.', operations: ['Send emails of automations'], isOn: canSendMail, state: canSendMail ? 'Connected for everybody' : 'Not set up', hint: !canSendMail && leads && 'Add RESEND_API_KEY and MAIL_FROM to the server.' },
  { key: 'ai', name: 'AI providers', category: 'AI providers', description: 'Google Gemini, OpenAI, Anthropic, Groq and more, with your own key or the one of the workspace.', operations: ['Copilot', 'Summaries and reviews', 'Web research'], to: '/settings#ai-keys', toLabel: 'Open the AI settings' },
  { key: 'webhook', name: 'Webhooks', category: 'Automation', description: 'Another service starts an automation by calling a secret address, and automations call other services.', operations: ['Start an automation from outside', 'Call another service'], to: '/automation', toLabel: 'Open Automations' },
  { key: 'mcp', name: 'MCP servers', category: 'Custom MCP servers', description: 'Tools of other providers for the Copilot and automations, allowed one by one.', operations: ['Find tools', 'Use allowed tools'], to: '/integrations?tab=mcp', toLabel: 'Open MCP servers' }
];

const Card = ({ card: { key: logo, name, category, description, operations }, children }) => (
  <article className={`${PANEL} flex flex-col p-5`}>
    <div className="flex items-start gap-3.5">
      <ServiceLogo service={logo} className="mt-0.5 h-6 w-6 shrink-0 text-white" />
      <div className="min-w-0"><h2 className="text-sm font-bold text-white">{name}</h2><p className="mt-0.5 text-[11px] text-neutral-400">{category}</p></div>
    </div>
    <p className="mt-3 text-xs leading-relaxed text-neutral-300">{description}</p>
    <ul aria-label={`What ${name} does here`} className="mb-4 mt-3 list-disc space-y-1 pl-4 text-xs text-neutral-400 marker:text-neutral-600">{operations.map((one) => <li key={one}>{one}</li>)}</ul>
    <div className="mt-auto space-y-3 border-t border-neutral-800 pt-4">{children}</div>
  </article>
);

const ConnectionRow = ({ connection, onOpen, onConfigure, onConnectAgain, onDisconnect, onSynced }) => {
  const { provider, account, status, isPaused, isMine, canManage, myRights, owner, lastSyncedAt, lastUsedAt, settings, error } = connection;
  const isLost = status !== 'ACTIVE';
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone={isLost || isPaused ? 'warn' : 'good'}>{isLost ? 'Connect again' : isPaused ? 'Paused' : 'Connected'}</Chip><Chip>{kindOf(connection)}</Chip>
      </div>
      <dl className="space-y-1 text-xs text-neutral-400">
        <div className="flex gap-1.5"><dt>Account:</dt><dd className="min-w-0 break-all text-neutral-200">{account}{!isMine && owner && ` (${owner.full_name})`}</dd></div>
        <div className="flex gap-1.5"><dt className="shrink-0">You may:</dt><dd className="text-neutral-200">{myRights.length ? myRights.map((right) => SERVICES[provider].rights[right][0].toLowerCase()).join(', ') : 'nothing, it is not shared'}</dd></div>
        <div className="flex gap-1.5"><dt className="shrink-0">Last synchronised:</dt><dd className="text-neutral-200">{lastSyncedAt ? <Ago at={lastSyncedAt} /> : lastUsedAt ? <>only when used, <Ago at={lastUsedAt} /></> : 'never'}</dd></div>
      </dl>
      {isLost && error && <p className="text-xs text-amber-300">{error}</p>}
      {isPaused && <p className="text-xs text-amber-300">The account of its owner is not active.</p>}
      <div className="flex flex-wrap gap-2">
        {isUsable(connection) && <button type="button" className={PRIMARY} onClick={onOpen}>Open</button>}
        {isLost && isMine && <button type="button" className={PRIMARY} onClick={onConnectAgain}>Connect again</button>}
        {canManage && <button type="button" className={QUIET} onClick={onConfigure}>Configure</button>}
        {isMine && settings.syncMeetings && !isLost && <ActionButton onAction={async () => { const changes = await integrationsApi.syncNow(connection.id); showNotice(changes ? `${changes} ${changes === 1 ? 'event' : 'events'} changed.` : 'Everything is up to date.'); await onSynced(); }} failure="The calendar could not be synchronised."><RefreshCw className="h-3.5 w-3.5" /> Synchronise now</ActionButton>}
        {canManage && <button type="button" className={QUIET} onClick={onDisconnect}>Disconnect</button>}
      </div>
    </div>
  );
};

const Services = ({ setup, connections, leads, reload, onOpen }) => {
  const [category, setCategory] = useState('');
  const [dialog, setDialog] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const cards = [...Object.entries(SERVICES).map(([key, service]) => ({ key, ...service, isService: true })), ...othersOf(setup, leads)];
  const categories = [...new Set(cards.map((card) => card.category))];
  const close = () => setDialog(null);
  const disconnect = async () => {
    const { connection } = dialog;
    setIsBusy(true);
    try {
      const { isRevoked, reason } = await integrationsApi.disconnect(connection.id);
      const { name } = SERVICES[connection.provider];
      showNotice(isRevoked ? `${name} is disconnected and the access was withdrawn.` : reason === 'shared' ? `${name} is disconnected here. Google keeps the access of this account, because another service of TeamSinc still uses it.` : `${name} is disconnected here. Please also remove TeamSinc in the security settings of the account.`, isRevoked ? 'success' : 'info');
      close();
      await reload();
    } catch (err) { showError(err, 'The service could not be disconnected.'); } finally { setIsBusy(false); }
  };
  return <>
    <Select label="Category" value={category} onChange={setCategory} options={[['', 'Every category'], ...categories.map((one) => [one, one])]} />
    {!setup.canKeepSecrets && leads && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">The server has no AI_KEYS_SECRET yet, so it cannot keep an access. Add it before anything is connected.</p>}
    <div className="grid gap-4 md:grid-cols-2">
      {cards.filter((card) => !category || card.category === category).map((card) => {
        if (!card.isService) return (
          <Card key={card.key} card={card}>
            {card.state && <p><Chip tone={card.isOn ? 'good' : 'quiet'}>{card.state}</Chip></p>}
            {card.hint && <p className="text-xs text-neutral-400">{card.hint}</p>}
            {card.to && <Link to={card.to} className={QUIET}>{card.toLabel}</Link>}
          </Card>
        );
        const own = connections.filter(({ provider }) => provider === card.key);
        const { isSetUp, needs } = setup.providers[card.key];
        const hasMine = own.some(({ isMine, scope }) => isMine && scope === 'PERSONAL');
        return (
          <Card key={card.key} card={card}>
            {own.map((connection) => <ConnectionRow key={connection.id} connection={connection} onOpen={() => onOpen(connection)} onSynced={reload} onConfigure={() => setDialog({ kind: 'settings', connection })} onConnectAgain={() => setDialog({ kind: 'connect', service: card.key, connection })} onDisconnect={() => setDialog({ kind: 'disconnect', connection })} />)}
            {!own.length && <p><Chip>{isSetUp ? 'Not connected' : 'Not set up'}</Chip></p>}
            {isSetUp ? (!hasMine || setup.canShare) && <button type="button" className={own.length ? QUIET : PRIMARY} onClick={() => setDialog({ kind: 'connect', service: card.key, isForOthers: hasMine })}>{hasMine ? 'Connect one for the team' : own.length ? 'Connect my own account' : 'Connect'}</button>
              : <p className="text-xs leading-relaxed text-neutral-400">{leads ? `The server needs ${needs.join(' and ')} first. docs/integrations.md says how to get them.` : 'The Founder or an Admin has to set this up first.'}</p>}
          </Card>
        );
      })}
    </div>
    {dialog?.kind === 'connect' && <ConnectDialog service={dialog.service} current={dialog.connection} isForOthers={dialog.isForOthers} onClose={close} />}
    {dialog?.kind === 'settings' && <ConnectionSettings connection={dialog.connection} onSaved={reload} onConnectAgain={() => setDialog({ kind: 'connect', service: dialog.connection.provider, connection: dialog.connection })} onClose={close} />}
    <ConfirmModal isOpen={dialog?.kind === 'disconnect'} title={`Disconnect ${SERVICES[dialog?.connection?.provider]?.name}?`} message={dialog?.connection && `TeamSinc deletes its access to ${dialog.connection.account}. Automations and the synchronisation that use it stop.${dialog.connection.scope !== 'PERSONAL' ? ' It is also gone for the others.' : ''}`} confirmText="Disconnect" loading={isBusy} onConfirm={disconnect} onCancel={close} />
  </>;
};

const TABS = [['services', 'Services'], ['mcp', 'MCP servers'], ['activity', 'Activity']];

const Integrations = () => {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const leads = ['FOUNDER', 'ADMIN'].includes(profile.role);
  const service = Object.hasOwn(SERVICES, params.get('service') || '') ? params.get('service') : '';
  const tab = TABS.some(([key]) => key === params.get('tab')) ? params.get('tab') : 'services';
  const state = useLoaded(integrationsApi.getAll, { tables: ['integrations'], failure: 'The connections could not be loaded.' });
  const loadActivity = useCallback(() => integrationsApi.getActivity({ limit: 100 }), []);
  const usable = (state.data?.connections || []).filter((one) => one.provider === service && isUsable(one));
  const connection = usable.find(({ id }) => id === params.get('connection')) || usable[0];
  const Tools = TOOLS[service];

  if (service) return (
    <Page title={SERVICES[service].name} description={connection && `${connection.account}, ${kindOf(connection).toLowerCase()}`} actions={<>
      {usable.length > 1 && <Select label="Account" value={connection.id} onChange={(id) => setParams({ service, connection: id })} options={usable.map((one) => [one.id, `${one.account} (${kindOf(one)})`])} />}
      <Link to="/integrations" className={QUIET}><ArrowLeft className="h-3.5 w-3.5" /> All integrations</Link>
    </>}>
      <Loaded {...state} isEmpty={!connection} empty={<p className="text-sm text-neutral-300">{SERVICES[service].name} is not connected, or not shared with you. <Link to="/integrations" className="font-semibold text-white underline underline-offset-4">Connect it</Link></p>}>
        {connection && <Tools key={connection.id} connection={connection} />}
      </Loaded>
    </Page>
  );
  return (
    <Page title="Integrations & MCP" description="Connect Google, GitHub and other tools. Automations and the Copilot use the same connections, and only with the rights you give.">
      <Tabs label="Integrations" value={tab} onChange={(next) => setParams(next === 'services' ? {} : { tab: next })} tabs={TABS} />
      {tab === 'services' && <Loaded {...state} isEmpty={!state.data} empty={null}>{state.data && <Services {...state.data} leads={leads} reload={state.reload} onOpen={({ id, provider }) => setParams({ service: provider, connection: id })} />}</Loaded>}
      {tab === 'mcp' && <McpServers leads={leads} />}
      {tab === 'activity' && <><p className="max-w-2xl text-xs leading-relaxed text-neutral-400">{leads ? 'What you did, and what happened through shared connections and servers.' : 'What was done through your connections.'} The content of emails, files and answers is never written down.</p><ActivityList load={loadActivity} /></>}
    </Page>
  );
};

export default Integrations;
