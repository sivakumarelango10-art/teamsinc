# Project Management Hub

The Project Management Hub adds a project portfolio to TeamSinc while reusing the existing public.tasks table.

## Features

- Project name, description, lifecycle status, priority, department, owner and delivery dates.
- Project team membership with a contributor role.
- Project milestones with due dates and completion status.
- Project-linked tasks that remain visible in the existing task system.
- Automatically calculated task completion and overdue indicators.
- Realtime refresh for project, membership, milestone and task changes.
- Project health (on track, at risk, off track) with the reasons behind it.
- Kanban board with drag and drop, task list, timelines for one project or the whole portfolio, and workload per person.
- Search, filters, sorting, CSV export and shareable links (`/projects?project=<id>&tab=tasks`).
- Editing of tasks and milestones, manager and contributor roles, project duplication, and group chat creation for the project team.
- Founder/Admin project administration; advisors can oversee visible projects; members see projects they own, belong to, or have tasks assigned in.

## Database deployment

1. Back up the Supabase database.
2. Apply supabase/migrations/010_project_management_hub.sql after migrations 001 through 009.
3. Confirm the migration succeeded and that the projects, project_members and project_milestones tables are present.
4. Deploy the application from main.

The migration adds a nullable project_id to existing tasks, so existing tasks remain valid and are not automatically moved into a project. Deleting a project removes its milestone and membership rows but leaves linked tasks in the workspace with project_id set to null.

## Permissions

RLS limits project reads to leadership, founding advisors, project owners, project members and users assigned to a task in the project. Creating, editing and deleting projects, managing project membership, and managing milestones are limited to Founder/Admin. Existing task update rules remain in place: a member can update the status of a task assigned to them, but cannot rewrite the task definition or move it between projects.

The application can compile before the migration is applied, but project data operations require migration 010 in Supabase.