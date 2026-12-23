import { showNotice } from '../utils/notices.js';
import { apiRequest } from './apiRequest.js';

/** The server picks the AI: the person's own key, or the workspace key for their role. */
const callGeminiApi = async (request) => {
  const { text, notice } = await apiRequest('/ai/generate', { method: 'POST', body: request });
  if (notice) showNotice(notice); // another AI had to step in
  return text;
};

/** Asks for JSON. Models sometimes wrap it in a code block. */
const askForJson = async (request) => {
  const text = await callGeminiApi({ ...request, responseJson: true });
  try {
    return JSON.parse(text.replace(/```(?:json)?/g, '').trim());
  } catch (cause) {
    throw new Error('The answer of the AI could not be read. Please try again.', { cause });
  }
};

export const geminiApi = {
  // ─── 1. AI Department Architect ───────────────────────────────────────────
  async generateDepartmentSuggestions({ prompt, currentDepartments = [] }) {
    const existingNames = currentDepartments.map(d => d.name).join(', ') || 'None';

    const systemInstruction = `You are an elite Enterprise Organizational Architect for TeamSinc.
Your task is to analyze the user's organization request and return a JSON array of optimized departments.
Current existing departments: [${existingNames}]. Do not duplicate existing department names unless improving them.
Return STRICT JSON format:
{
  "departments": [
    {
      "name": "Department Name (concise, 2-3 words)",
      "description": "Clear explanation of core responsibilities, key deliverables, and mission.",
      "suggestedHeadcount": 3,
      "keyRoles": ["Role 1", "Role 2", "Role 3"]
    }
  ],
  "strategicRationale": "Brief 1-2 sentence executive explanation of why this structure optimizes execution."
}`;

    const userPrompt = `Organization Goal / Request: ${prompt || 'Create standard high-velocity software engineering, design, and operations departments.'}`;

    return askForJson({ prompt: userPrompt, systemInstruction, temperature: 0.2 });
  },

  // ─── 2. AI Bug Triage & Intelligent Routing ───────────────────────────────
  /** `department` is one of the given departments, or null when none of them fits. */
  async classifyAndRouteBug({
    bugTitle,
    bugDescription,
    stepsToReproduce = '',
    departments = [],
    severity = 'MEDIUM'
  }) {
    const deptList = departments.map(d => ({ id: d.id, name: d.name, description: d.description || '' }));

    const systemInstruction = `You are the Automated Bug Triage & Intelligent Routing Engine for TeamSinc.
Analyze the reported issue and assign it to the most appropriate functional department.
Available departments: ${JSON.stringify(deptList)}.

Return STRICT JSON format:
{
  "suggestedDepartmentId": "matching department id or null",
  "suggestedDepartmentName": "Department name from the list, or null when none fits",
  "recommendedSeverity": "CRITICAL" | "HIGH" | "MEDIUM" | "LOW",
  "rootCauseSummary": "1-2 sentence technical summary of likely root cause",
  "actionableSteps": ["Step 1 for assignee", "Step 2 for assignee"]
}`;

    const userPrompt = `Bug Title: ${bugTitle}
Description: ${bugDescription}
Steps to reproduce: ${stepsToReproduce || 'None provided'}
Initial User Severity: ${severity}`;

    const triage = await askForJson({ prompt: userPrompt, systemInstruction, temperature: 0.1 });
    const department = departments.find(({ id, name }) => id === triage.suggestedDepartmentId
      || name.toLowerCase() === triage.suggestedDepartmentName?.toLowerCase());
    return { ...triage, department: department || null };
  }
};
