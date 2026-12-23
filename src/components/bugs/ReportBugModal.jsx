import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { bugsApi } from '../../api/bugsApi';
import { useAuth } from '../../hooks/useAuth';
import { showNotice } from '../../utils/notices';
import { FIELD, Field, FormDialog } from '../common/FormDialog';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const ReportBugModal = ({ onClose, onSuccess, initialDescription = '' }) => {
  const { profile } = useAuth();
  const [bug, setBug] = useState({ title: '', description: initialDescription, stepsToReproduce: '', severity: 'MEDIUM' });
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const change = (name) => (event) => setBug((prev) => ({ ...prev, [name]: event.target.value }));

  const preview = useMemo(() => (file?.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const chooseFile = (event) => {
    const [chosen] = event.target.files;
    event.target.value = '';
    if (!chosen) return;
    const isTooLarge = chosen.size > MAX_FILE_BYTES;
    setFileError(isTooLarge ? 'The file must be smaller than 10 MB.' : '');
    if (!isTooLarge) setFile(chosen);
  };

  const submit = async () => {
    await bugsApi.reportBug({ ...bug, screenshotFile: file, reporter: profile });
    showNotice('Your bug report was sent to the Founder and the Admins.');
    onSuccess?.();
  };

  return (
    <FormDialog title="Report a bug" submitLabel="Send report" failure="The bug report could not be sent." canSubmit={Boolean(bug.title.trim() && bug.description.trim())} onSubmit={submit} onClose={onClose}>
      <Field label="What is wrong?"><input data-autofocus required maxLength={200} placeholder="Call audio is muted when I switch tabs" value={bug.title} onChange={change('title')} className={FIELD} /></Field>
      <Field label="Severity">
        <select value={bug.severity} onChange={change('severity')} className={FIELD}>
          <option value="LOW">Low</option>
          <option value="MEDIUM">Medium</option>
          <option value="HIGH">High</option>
          <option value="CRITICAL">Critical</option>
        </select>
      </Field>
      <Field label="What happened, and what did you expect?"><textarea required rows={3} value={bug.description} onChange={change('description')} className={FIELD} /></Field>
      <Field label="How can we see it ourselves?" optional><textarea rows={2} value={bug.stepsToReproduce} onChange={change('stepsToReproduce')} className={FIELD} /></Field>
      {file ? (
        <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-3">
          {preview ? <img src={preview} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <FileText className="h-5 w-5 shrink-0 text-neutral-300" />}
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} aria-label="Remove the file" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-800 hover:text-white"><X className="h-4 w-4" /></button>
        </div>
      ) : (
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-neutral-700 p-4 text-xs font-semibold text-neutral-300 transition focus-within:border-white hover:border-neutral-500 hover:text-white">
          <Upload className="h-4 w-4" /> Add a screenshot or log file
          <input type="file" accept="image/*,.pdf,.txt,.log" onChange={chooseFile} className="sr-only" />
        </label>
      )}
      {fileError && <p role="alert" className="text-xs font-medium text-red-300">{fileError}</p>}
    </FormDialog>
  );
};

export default ReportBugModal;
