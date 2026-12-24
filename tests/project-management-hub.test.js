import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getNavigation } from '../src/components/layout/navigation.js';

const migration = readFileSync(new URL('../supabase/migrations/010_project_management_hub.sql', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api/projectsApi.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/pages/projects/ProjectHub.jsx', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../src/routes/AppRoutes.jsx', import.meta.url), 'utf8');

test('project schema supports portfolio, team membership, milestones and task linkage', () => {
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS public.projects'));
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS public.project_members'));
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS public.project_milestones'));
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.projects'));
  assert.match(migration, /idx_tasks_project/);
});

test('project access is enforced with authenticated RLS policies', () => {
  assert.ok(migration.includes('CREATE OR REPLACE FUNCTION public.can_access_project'));
  assert.match(migration, /projects_select_accessible/);
  assert.match(migration, /projects_insert_leadership/);
  assert.match(migration, /project_members_insert_leadership/);
  assert.match(migration, /project_milestones_insert_leadership/);
  assert.match(migration, /tasks_project_members_select/);
  assert.match(migration, /Only Administrators and Founders can change a task project/);
});

test('project API exposes CRUD for projects, project tasks, members and milestones', () => {
  for (const method of [
    'getProjects', 'saveProject', 'deleteProject',
    'getProjectTasks', 'createProjectTask', 'updateProjectTaskStatus',
    'getProjectMembers', 'addProjectMembers', 'removeProjectMember',
    'getProjectMilestones', 'createProjectMilestone', 'updateProjectMilestone',
    'deleteProjectMilestone'
  ]) assert.ok(api.includes(method), 'Missing API method: ' + method);
});

test('Project Hub is routed and present in each workspace role navigation', () => {
  assert.ok(routes.includes('path="/projects"'));
  assert.match(routes, /path="\/projects"\s+element=\{\s+<ProtectedRoute>/);
  for (const role of ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR', 'MEMBER']) assert.ok(getNavigation(role).some(([, links]) => links.some(({ to }) => to === '/projects')), role);
  assert.match(page, /Project Management Hub/);
  assert.match(page, /createProjectTask/);
  assert.match(page, /createProjectMilestone/);
});