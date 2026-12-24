import React, { useCallback, useState } from 'react';
import { BookPlus, ExternalLink, FileText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { integrationsApi } from '../../api/integrationsApi';
import { knowledgeApi } from '../../api/knowledgeApi';
import { useLoaded } from '../../hooks/useLoaded';
import { formatFileSize } from '../../utils/fileSize';
import { Field, FIELD, FormDialog } from '../common/FormDialog';
import { Loaded, Nothing, Panel, QUIET, SearchField, showDay } from '../workspace/ui';

const TYPES = { 'application/vnd.google-apps.document': 'Google document', 'application/vnd.google-apps.spreadsheet': 'Google sheet', 'application/vnd.google-apps.presentation': 'Google slides', 'application/pdf': 'PDF', 'text/plain': 'Text', 'text/markdown': 'Markdown', 'text/csv': 'CSV' };

const ImportDialog = ({ connection, file, onClose }) => {
  const navigate = useNavigate();
  const load = useCallback(async () => (await knowledgeApi.getSpaces()).filter(({ canEdit }) => canEdit), []);
  const spaces = useLoaded(load, { failure: 'The spaces could not be loaded.' });
  const [spaceId, setSpaceId] = useState('');
  const save = async () => { const { id } = await integrationsApi.importDocument({ fileId: file.id, integrationId: connection.id, spaceId }); navigate(`/knowledge?article=${id}`); };
  return (
    <FormDialog title={`Import: ${file.name}`} submitLabel="Create the draft" failure="The document could not be imported." canSubmit={Boolean(spaceId)} onSubmit={save} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-300">The text becomes a draft in the knowledge base. Nobody reads it before it is published there. Pictures are left out, and later changes in Google Drive are not copied.</p>
      <Loaded {...spaces} isEmpty={!spaces.data?.length} empty={<p className="text-xs text-amber-300">There is no space where you may write.</p>}>
        <Field label="Space"><select data-autofocus value={spaceId} onChange={(e) => setSpaceId(e.target.value)} className={FIELD}><option value="">Choose a space</option>{spaces.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <p className="text-[11px] text-neutral-400">After it is published, everybody who can read this space can read the text.</p>
      </Loaded>
    </FormDialog>
  );
};

export const DriveTools = ({ connection }) => {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [file, setFile] = useState(null);
  const load = useCallback(() => integrationsApi.use('drive', 'search', { query }, connection.id), [query, connection.id]);
  const list = useLoaded(load, { failure: 'The files could not be loaded.' });
  const files = list.data || [];
  return <>
    <form onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); }} className="flex flex-wrap gap-2"><SearchField label="Search names and contents" value={search} onChange={setSearch} /><button type="submit" className={QUIET}>Search</button></form>
    <Loaded {...list} isEmpty={!files.length} empty={<Nothing icon={FileText} title={query ? 'No file fits this search' : 'There are no files'} />}>
      <Panel><ul className={`divide-y divide-neutral-800 ${list.loading ? 'opacity-60' : ''}`}>
        {files.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
            <div className="min-w-0 flex-1 basis-56">
              <a href={one.link} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-white hover:underline"><span className="min-w-0 break-words">{one.name}</span><ExternalLink className="h-3 w-3 shrink-0 text-neutral-400" aria-label="opens Google Drive" /></a>
              <p className="mt-0.5 text-neutral-400">{[TYPES[one.type] || 'File', one.size && formatFileSize(one.size), one.owner && `owned by ${one.owner}`, `changed ${showDay(one.changedAt)}`].filter(Boolean).join(', ')}</p>
            </div>
            {one.canImport && <button type="button" className={QUIET} onClick={() => setFile(one)}><BookPlus className="h-4 w-4" /> Import</button>}
          </li>
        ))}
      </ul></Panel>
      <p className="text-[11px] text-neutral-400">Google documents and text files can be imported. Other files only open in Google Drive.</p>
    </Loaded>
    {file && <ImportDialog connection={connection} file={file} onClose={() => setFile(null)} />}
  </>;
};
