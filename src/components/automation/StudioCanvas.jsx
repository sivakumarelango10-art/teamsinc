import React, { memo, useMemo } from 'react';
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { entityOf } from '../../utils/workflowCatalog';
import { canConnect, edgesOf, KINDS, wayName, waysOf } from '../../utils/workflowGraph';
import { describeStep, describeTrigger } from '../../utils/workflowRules';
import { iconOf } from './stepIcons';

export const STEP_DRAG = 'application/x-teamsinc-step';
const STATES = { DONE: ['Done', 'border-emerald-500/60'], WAITING: ['Waiting', 'border-amber-500/60'], FAILED: ['Failed', 'border-red-500/70'], SKIPPED: ['Not reached', 'border-dashed border-neutral-800 opacity-60'], TRIED: ['Would run', 'border-emerald-500/60'] };
const HANDLE = '!h-3.5 !w-3.5 !rounded-full !border-2 !border-neutral-950 !bg-neutral-400 hover:!bg-white';

/** One step as a card. Each way out has its own dot with a name, so nobody has to remember which line means what. */
const StepCard = memo(({ data: { title, text, icon: Icon, ways, state, problem, isStart, isFixed }, selected }) => (
  <div className={`w-64 rounded-2xl border bg-neutral-950 text-left shadow-lg shadow-black/20 ${selected ? 'border-white' : state ? STATES[state][1] : problem ? 'border-amber-500/60' : 'border-neutral-700'}`}>
    {!isStart && <Handle type="target" position={Position.Top} className={HANDLE} isConnectable={!isFixed} />}
    <div className="flex items-start gap-2.5 p-3">
      <span className="mt-0.5 rounded-lg border border-neutral-800 bg-neutral-900 p-1.5 text-neutral-200"><Icon className="h-4 w-4" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-neutral-400">{title}{state && <span className="font-semibold text-neutral-200">, {STATES[state][0].toLowerCase()}</span>}</p>
        <p className="line-clamp-3 break-words text-xs font-semibold leading-snug text-white">{text}</p>
        {problem && !state && <p className="mt-1 text-[11px] text-amber-300">{problem}</p>}
      </div>
    </div>
    {ways.length > 0 && <div className="flex border-t border-neutral-800">
      {ways.map(([way, name]) => <div key={way} className="relative min-w-0 flex-1 px-1 pb-2.5 pt-1.5 text-center text-[10px] font-semibold text-neutral-300"><span className="block truncate">{name}</span><Handle type="source" id={way} position={Position.Bottom} className={HANDLE} isConnectable={!isFixed} /></div>)}
    </div>}
  </div>
));
const NODE_TYPES = { step: StepCard };
const edgeId = ({ from, way, to }) => `${from}|${way}|${to}`;
const readEdge = ({ source, sourceHandle, target }) => ({ from: source, way: sourceHandle, to: target });
const WORDS = {
  'node.a11yDescription.default': 'Press Enter to open this step. When it is open, the arrow keys move it and Delete removes it.', 'node.a11yDescription.keyboardDisabled': 'Press Enter to open this step.',
  'edge.a11yDescription.default': 'Press Enter to select this connection and Delete to remove it.', 'controls.ariaLabel': 'View', 'controls.zoomIn.ariaLabel': 'Zoom in', 'controls.zoomOut.ariaLabel': 'Zoom out', 'controls.fitView.ariaLabel': 'Show everything', 'minimap.ariaLabel': 'Overview'
};

/** `states` shows a run or a test: what became of each step. Without `onChange` nothing can be moved or connected. */
const Canvas = ({ workflow, names, selected, onSelect, states, problems = {}, onMove, onConnect, onDelete, onDrop }) => {
  const { screenToFlowPosition } = useReactFlow();
  const isFixed = !onMove;
  const entity = entityOf(workflow.trigger);
  const nodes = useMemo(() => [
    { id: 'start', type: 'step', position: { x: 0, y: 0 }, draggable: false, deletable: false, selected: selected === 'start', ariaLabel: `Start: ${describeTrigger(workflow)}`, data: { title: 'Start', text: describeTrigger(workflow), icon: iconOf({ kind: 'START' }), ways: [['start', 'Then']], isStart: true, isFixed } },
    ...workflow.steps.map((step) => ({
      id: step.id, type: 'step', position: { x: step.x ?? 0, y: step.y ?? 0 }, selected: selected === step.id, draggable: !isFixed, deletable: !isFixed, ariaLabel: `${KINDS[step.kind]}: ${describeStep(step, entity, names)}`,
      data: { title: `${KINDS[step.kind]} ${step.id}`, text: describeStep(step, entity, names), icon: iconOf(step), ways: waysOf(step).map((way) => [way, wayName(step, way)]), state: states && (states[step.id]?.state || 'SKIPPED'), problem: problems[step.id], isFixed }
    }))
  ], [workflow, names, selected, states, problems, entity, isFixed]);
  const edges = useMemo(() => edgesOf(workflow).map((edge) => {
    const isTaken = states && (edge.from === 'start' || (['DONE', 'TRIED'].includes(states[edge.from]?.state) && states[edge.from].way === edge.way));
    return { id: edgeId(edge), source: edge.from, sourceHandle: edge.way, target: edge.to, deletable: !isFixed, style: { stroke: `rgb(var(--neutral-${isTaken ? '200' : '600'}))`, strokeWidth: isTaken ? 2.5 : 1.5, ...(states && !isTaken && { strokeDasharray: '4 4' }) } };
  }), [workflow, states, isFixed]);

  const changeNodes = (changes) => {
    const moved = changes.getByType('position').filter(({ position }) => position);
    if (moved.length && onMove) onMove(Object.fromEntries(moved.map(({ id, position }) => [id, { x: Math.round(position.x), y: Math.round(position.y) }])));
    const chosen = changes.getByType('select').find(({ selected: isOn }) => isOn);
    if (chosen) onSelect?.(chosen.id);
  };
  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} onNodesChange={changeNodes} onDelete={({ nodes: gone, edges: cut }) => onDelete?.(gone.map(({ id }) => id), cut.map(readEdge))}
      onConnect={(connection) => onConnect?.(readEdge(connection))} isValidConnection={(connection) => canConnect(workflow, readEdge(connection))} onPaneClick={() => onSelect?.(null)}
      onDragOver={(e) => { if (onDrop && e.dataTransfer.types.includes(STEP_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { const key = e.dataTransfer.getData(STEP_DRAG); if (!key || !onDrop) return; e.preventDefault(); const { x, y } = screenToFlowPosition({ x: e.clientX, y: e.clientY }); onDrop(key, { x: Math.round(x - 128), y: Math.round(y - 30) }); }}
      nodesConnectable={!isFixed} zoomOnScroll={!isFixed} preventScrolling={!isFixed} deleteKeyCode={isFixed ? null : ['Delete', 'Backspace']} multiSelectionKeyCode={null} selectionKeyCode={null} snapToGrid snapGrid={[10, 10]} minZoom={0.25} maxZoom={1.75} fitView fitViewOptions={{ maxZoom: 1, padding: '8%' }} ariaLabelConfig={WORDS} proOptions={{ hideAttribution: false }}
    >
      <Background color="rgb(var(--neutral-700))" gap={22} size={1.2} />
      <Controls showInteractive={false} position="bottom-left" />
      {!isFixed && workflow.steps.length > 6 && <MiniMap pannable zoomable position="bottom-right" className="hidden lg:block" nodeColor="rgb(var(--neutral-600))" maskColor="rgb(var(--neutral-black) / 0.5)" />}
    </ReactFlow>
  );
};
const StudioCanvas = (props) => <ReactFlowProvider><div className="studio-canvas h-full w-full"><Canvas {...props} /></div></ReactFlowProvider>;
export default StudioCanvas;
