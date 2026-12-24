import React, { useCallback, useEffect, useState } from 'react';
import { Play, Plug, Plus, RefreshCw } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { integrationsApi } from '../../api/integrationsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { MCP_ACCESS } from '../../utils/integrationCatalog';
import { showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { ActionButton, Ago, Chip, DANGER, Facts, Heading, Loaded, Nothing, Panel, PRIMARY, QUIET, RecordDialog } from '../workspace/ui';
import { ActivityList } from './ActivityList';
import { ServiceLogo } from './ServiceLogo';

const HEALTH = { OK: ['Answers', 'good'], FAILED: ['Does not answer', 'bad'] };
const readersOf = ({ access, department }) => (access === 'DEPARTMENT' ? `People of ${department || 'a deleted department'}` : MCP_ACCESS[access]);
const titleOf = ({ title, name }) => title || name;

const ServerDialog = ({ server, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: server?.name || '', description: server?.description || '', url: '', header: '', secret: '', access: server?.access || 'LEADERS', departmentId: server?.departmentId || '' });
  const [isMoving, setIsMoving] = useState(!server);
  const [departments, setDepartments] = useState([]);
  useEffect(() => { departmentsApi.getDepartments().then(setDepartments).catch((err) => showError(err, 'The departments could not be loaded.')); }, []);
  const set = (key) => (e) => setValues((prev) => ({ ...prev, [key]: e.target.value }));
  const save = async () => {
    const { url, header, secret, ...rest } = values;
    await integrationsApi.saveServer(server?.id, { ...rest, departmentId: rest.access === 'DEPARTMENT' ? rest.departmentId : null, ...(isMoving && { url, header, secret }) });
    showNotice(server ? 'The server was changed.' : 'The server was added. Choose its tools, then switch it on.');
    await onSaved();
  };
  return (
    <FormDialog title={server ? `Change ${server.name}` : 'Add an MCP server'} submitLabel={server ? 'Save changes' : 'Connect and look at its tools'} failure="The server could not be saved." canSubmit={Boolean(values.name.trim() && (!isMoving || values.url.trim()) && (values.access !== 'DEPARTMENT' || values.departmentId))} onSubmit={save} onClose={onClose}>
      <Field label="Name"><input data-autofocus maxLength={80} value={values.name} onChange={set('name')} className={FIELD} /></Field>
      <Field label="What it is for" optional><input maxLength={500} value={values.description} onChange={set('description')} className={FIELD} /></Field>
      <Field label="Who may use its tools"><select value={values.access} onChange={set('access')} className={FIELD}>{Object.entries(MCP_ACCESS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      {values.access === 'DEPARTMENT' && <Field label="Department"><select value={values.departmentId} onChange={set('departmentId')} className={FIELD}><option value="">Choose a department</option>{departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {isMoving ? <>
        <Field label="Address"><input type="url" pattern="https://.+" title="An address that starts with https://" placeholder="https://" value={values.url} onChange={set('url')} className={FIELD} /></Field>
        <Field label="Key" optional><input type="password" autoComplete="off" value={values.secret} onChange={set('secret')} className={FIELD} /></Field>
        <Field label="Header of the key" optional><input placeholder="Authorization" value={values.header} onChange={set('header')} className={FIELD} /></Field>
        <p className="text-[11px] leading-relaxed text-neutral-400">Add only servers you trust. The address and the key are kept encrypted and never shown again.{server && ' With a new address, all tools have to be allowed again.'}</p>
      </> : <button type="button" onClick={() => setIsMoving(true)} className="text-xs font-semibold text-white underline underline-offset-4">Change the address or the key</button>}
    </FormDialog>
  );
};

/** A field for each simple value of the schema. Everything else is entered as JSON; the server checks both the same way. */
const simpleFields = (schema) => {
  const fields = Object.entries(schema?.properties || {});
  return fields.length && fields.every(([, field]) => field && ['string', 'number', 'integer', 'boolean'].includes(field.type)) ? fields : null;
};
const UseTool = ({ tool, onClose }) => {
  const fields = simpleFields(tool.inputSchema);
  const hasInput = Object.keys(tool.inputSchema?.properties || {}).length > 0;
  const [values, setValues] = useState({});
  const [text, setText] = useState('{}');
  const [result, setResult] = useState(null);
  const run = async () => {
    let input;
    if (fields) input = Object.fromEntries(fields.flatMap(([key, { type }]) => { const value = values[key]; if (type === 'boolean') return value === undefined ? [] : [[key, value]]; return value ? [[key, type === 'string' ? value : Number(value)]] : []; }));
    else try { input = JSON.parse(text); } catch { throw new Error('The input is not valid JSON.'); }
    setResult(await integrationsApi.useTool(tool.id, input, tool.needsConfirmation));
    return false;
  };
  return (
    <FormDialog title={`Use ${titleOf(tool)}`} submitLabel={tool.needsConfirmation ? 'Yes, use it now' : 'Use it'} failure="The tool could not be used." onSubmit={run} onClose={onClose}>
      {tool.description && <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-neutral-300">{tool.description}</p>}
      {fields?.map(([key, { type, description, enum: choices }]) => (type === 'boolean'
        ? <CheckField key={key} label={key} hint={typeof description === 'string' ? description.slice(0, 300) : ''} checked={values[key] === true} onChange={(value) => setValues((prev) => ({ ...prev, [key]: value }))} />
        : <Field key={key} label={key} optional={!tool.inputSchema.required?.includes(key)}>
          {Array.isArray(choices) ? <select value={values[key] ?? ''} onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))} className={FIELD}><option value="">Choose</option>{choices.map((one) => <option key={String(one)} value={String(one)}>{String(one)}</option>)}</select>
            : <input type={type === 'string' ? 'text' : 'number'} step={type === 'integer' ? 1 : 'any'} value={values[key] ?? ''} onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))} placeholder={typeof description === 'string' ? description.slice(0, 120) : ''} className={FIELD} />}
        </Field>))}
      {!fields && hasInput && <Field label="Input as JSON"><textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} className={`${FIELD} font-mono`} /></Field>}
      {tool.needsConfirmation && <p className="text-[11px] text-amber-300">This tool may change something outside TeamSinc.</p>}
      {result && <div role="status" className="space-y-1.5"><Heading>{result.isError ? 'The server reports a problem' : 'Answer of the server'}</Heading><p className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-xs text-neutral-200">{result.text || 'The answer is empty.'}</p></div>}
    </FormDialog>
  );
};

const ToolSettings = ({ tool, onChanged }) => {
  const change = async (values) => { await integrationsApi.changeTool(tool.id, values); await onChanged(); };
  return (
    <li className="space-y-2.5 px-4 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56"><p className="break-words text-sm font-semibold text-white">{titleOf(tool)}</p>{tool.title && tool.title !== tool.name && <p className="break-words font-mono text-[11px] text-neutral-400">{tool.name}</p>}</div>
        <div className="flex flex-wrap gap-1.5">{tool.hasChanged && <Chip tone="warn">Changed, please check</Chip>}{tool.isGone && <Chip tone="bad">Not there any more</Chip>}{!tool.isGone && <Chip tone={tool.isEnabled ? 'good' : 'quiet'}>{tool.isEnabled ? 'Allowed' : 'Not allowed'}</Chip>}</div>
      </div>
      {tool.description && <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-neutral-300">{tool.description}</p>}
      <details className="text-xs text-neutral-300"><summary className="cursor-pointer font-semibold text-neutral-200">Input it takes</summary><pre className="mt-2 max-h-64 overflow-auto rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-[11px]">{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>
      {!tool.isGone && <div className="flex flex-wrap items-center gap-2">
        <ActionButton onAction={() => change({ isEnabled: !tool.isEnabled })} failure="The tool could not be changed.">{tool.isEnabled ? 'Do not allow' : 'Allow'}</ActionButton>
        <ActionButton onAction={() => change({ needsConfirmation: !tool.needsConfirmation })} failure="The tool could not be changed.">{tool.needsConfirmation ? 'Use without asking' : 'Ask before each use'}</ActionButton>
        <span className="text-[11px] text-neutral-400">{tool.needsConfirmation ? 'Asks before each use, so automations cannot use it.' : 'Used without asking, also by automations.'}{tool.saysReadOnly && ' The server says that it only reads.'}</span>
      </div>}
    </li>
  );
};

const ServerDetails = ({ server, onChanged, onEdit, onClose }) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const isOn = server.status === 'ACTIVE';
  const loadActivity = useCallback(() => integrationsApi.getActivity({ server: server.id, limit: 20 }), [server.id]);
  const remove = async () => {
    setBusy(true);
    try { await integrationsApi.deleteServer(server.id); showNotice('The server was removed.'); onClose(); await onChanged(); } catch (err) { showError(err, 'The server could not be removed.'); setBusy(false); }
  };
  return (
    <RecordDialog wide title={server.name} subtitle={server.description} onClose={onClose} footer={<>
      <button type="button" className={DANGER} onClick={() => setIsDeleting(true)}>Remove</button>
      <button type="button" className={QUIET} onClick={onEdit}>Change</button>
      <ActionButton onAction={async () => { try { await integrationsApi.checkServer(server.id); } finally { await onChanged(); } }} done="The server answers." failure="The server could not be checked."><RefreshCw className="h-3.5 w-3.5" /> Check now</ActionButton>
      <ActionButton className={isOn ? QUIET : PRIMARY} onAction={async () => { await integrationsApi.switchServer(server.id, !isOn); await onChanged(); }} failure="The server could not be switched.">{isOn ? 'Switch off' : 'Switch on'}</ActionButton>
    </>}>
      <Facts items={[['Address', server.host], ['Says it is', server.identity], ['Key', server.hasSecret ? 'Saved' : 'None'], ['Who may use it', readersOf(server)], ['Last check', server.checkedAt && <Ago at={server.checkedAt} />], ['Added by', server.createdBy?.full_name], ['Last problem', server.health === 'FAILED' ? server.error : '']]} />
      <Panel title="Tools"><p className="border-b border-neutral-800 px-4 py-3 text-[11px] leading-relaxed text-neutral-400">The texts below come from the server and are only its own words. A tool that changes on the server is switched off until you allow it again.</p>
        {server.tools.length ? <ul className="divide-y divide-neutral-800">{server.tools.map((tool) => <ToolSettings key={tool.id} tool={tool} onChanged={onChanged} />)}</ul> : <p className="px-4 py-6 text-xs text-neutral-400">This server offers no tools.</p>}
      </Panel>
      <div className="space-y-2"><Heading>Last use</Heading><ActivityList load={loadActivity} /></div>
      <ConfirmModal isOpen={isDeleting} title={`Remove ${server.name}?`} message="Its key, tools and settings are deleted. Automations that use its tools stop." confirmText="Remove" loading={busy} onConfirm={remove} onCancel={() => setIsDeleting(false)} />
    </RecordDialog>
  );
};

export const McpServers = ({ leads }) => {
  const list = useLoaded(integrationsApi.getServers, { tables: ['mcp_servers', 'mcp_tools'], failure: 'The servers could not be loaded.' });
  const [openId, setOpenId] = useState('');
  const [dialog, setDialog] = useState('');
  const [tool, setTool] = useState(null);
  const servers = list.data || [];
  const open = servers.find(({ id }) => id === openId);
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className="max-w-2xl text-xs leading-relaxed text-neutral-400">Servers with the Model Context Protocol (MCP) give the Copilot and automations more tools. {leads ? 'You decide which servers and tools exist here, and who may use them.' : 'The Founder and Admins decide which ones you can use.'}</p>
      {leads && <button type="button" className={PRIMARY} onClick={() => setDialog('new')}><Plus className="h-4 w-4" /> Add a server</button>}
    </div>
    <Loaded {...list} isEmpty={!servers.length} empty={<Nothing icon={Plug} title="No MCP servers">{leads ? 'Add a server you trust. Its tools stay off until you allow them.' : 'The Founder or an Admin can add one.'}</Nothing>}>
      <div className="space-y-4">
        {servers.map((server) => {
          const usable = server.tools.filter(({ isEnabled, isGone }) => isEnabled && !isGone);
          const [health, tone] = HEALTH[server.health] || ['Not checked', 'quiet'];
          return (
            <Panel key={server.id}>
              <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4">
                <ServiceLogo service="mcp" className="mt-0.5 h-5 w-5 shrink-0 text-white" />
                <div className="min-w-0 flex-1 basis-56">
                  <h2 className="break-words text-sm font-bold text-white">{server.name}</h2>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-neutral-400">{server.description || server.host}</p>
                  <p className="mt-1.5 text-[11px] text-neutral-400">{readersOf(server)}, {usable.length} {usable.length === 1 ? 'tool' : 'tools'} allowed{server.checkedAt && <>, checked <Ago at={server.checkedAt} /></>}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">{leads && server.tools.some(({ hasChanged }) => hasChanged) && <Chip tone="warn">A tool changed</Chip>}<Chip tone={server.status === 'ACTIVE' ? 'good' : 'quiet'}>{server.status === 'ACTIVE' ? 'On' : 'Off'}</Chip><Chip tone={tone}>{health}</Chip></div>
                {leads && <button type="button" className={QUIET} onClick={() => setOpenId(server.id)}>Configure</button>}
              </div>
              {server.status === 'ACTIVE' && usable.length > 0 && <ul className="divide-y divide-neutral-800 border-t border-neutral-800">
                {usable.map((one) => (
                  <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-xs">
                    <div className="min-w-0 flex-1 basis-56"><p className="break-words font-semibold text-neutral-100">{titleOf(one)}</p>{one.description && <p className="mt-0.5 line-clamp-2 break-words text-neutral-400">{one.description}</p>}</div>
                    <button type="button" className={QUIET} onClick={() => setTool(one)}><Play className="h-3.5 w-3.5" /> Use</button>
                  </li>
                ))}
              </ul>}
            </Panel>
          );
        })}
      </div>
    </Loaded>
    {open && dialog !== 'edit' && <ServerDetails server={open} onChanged={list.reload} onEdit={() => setDialog('edit')} onClose={() => setOpenId('')} />}
    {(dialog === 'new' || (dialog === 'edit' && open)) && <ServerDialog server={dialog === 'edit' ? open : null} onSaved={list.reload} onClose={() => setDialog('')} />}
    {tool && <UseTool tool={tool} onClose={() => setTool(null)} />}
  </>;
};
