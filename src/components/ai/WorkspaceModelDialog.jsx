import React, { useMemo, useState } from 'react';
import { Field, FIELD, FormDialog } from '../common/FormDialog';
import { EffortPicker, ModelPicker, useModels } from './ModelPicker';

const SOURCE = { provider: 'gemini' };

/** The model of the shared AI, only for the person who chooses it. */
export const WorkspaceModelDialog = ({ workspace, onSave, onClose }) => {
  const [isOwnChoice, setIsOwnChoice] = useState(Boolean(workspace.model));
  const current = useMemo(() => ({ id: workspace.model || workspace.defaultModel, label: workspace.model || workspace.defaultModel, modes: workspace.modes, context: null, price: null, created: null, inputs: null, reasoning: null, tools: null }), [workspace]);
  const [model, setModel] = useState(current);
  const [mode, setMode] = useState(workspace.mode);
  const list = useModels(SOURCE);
  const usedMode = model.modes.includes(mode) ? mode : 'normal';
  return (
    <FormDialog title="Model of the workspace AI" submitLabel="Save" failure="The model could not be saved." onSubmit={() => onSave(isOwnChoice ? { workspaceModel: model.id, workspaceMode: usedMode } : { workspaceModel: null })} onClose={onClose}>
      <Field label="Choose">
        <select value={isOwnChoice ? 'own' : 'automatic'} onChange={(e) => setIsOwnChoice(e.target.value === 'own')} className={FIELD}>
          <option value="automatic">Automatic: a fast model, another one when it is busy</option>
          <option value="own">A model of my choice</option>
        </select>
      </Field>
      {isOwnChoice && (
        <>
          <ModelPicker list={list} current={current} recommended={workspace.defaultModel} providerName="Google Gemini" value={model.id} onChange={setModel} />
          <EffortPicker modes={model.modes} value={usedMode} onChange={setMode} />
        </>
      )}
      <p className="text-xs leading-relaxed text-neutral-400">This applies to your own AI requests. They count against the limits of the workspace key. When your model does not answer, another one does and the answer says so, unless you chose to see the error.</p>
    </FormDialog>
  );
};
