# Project Management Hub

The Project Management Hub adds a project portfolio to TeamSinc while reusing the existing public.tasks table.

## Features

- Project name, description, lifecycle status, priority, departments, owner and delivery dates.
- A new project gets its team by department (everyone in one or more departments, minus the people you untick) or by choosing members one by one. People can be in any number of projects. Joining a department later does not add someone to its projects.
- Project team membership with a contributor role.
- Project milestones with due dates and completion status.
- Project-linked tasks that remain visible in the existing task system.
- Automatically calculated task completion and overdue indicators.
- Realtime refresh for project, membership, milestone and task changes.
- Project health (on track, at risk, off track) with the reasons behind it.
- Kanban board with drag and drop, task list, timelines for one project or the whole portfolio, and workload per person.
- Search, filters, sorting, CSV export and shareable links (`/projects?project=<id>&tab=tasks`).
- Editing of tasks and milestones, manager and contributor roles, and project duplication.
- A showcase per project: posts with photos, videos and links that the whole workspace can see.
- One group chat per project, created with it and shown on the project page.
- Founder/Admin project administration; everyone sees which projects exist and how far they are.

## Database deployment

1. Back up the Supabase database.
2. Apply supabase/migrations/010_project_management_hub.sql after migrations 001 through 009, without 008 (see the README).
3. Apply 011, 012 and 027. 027 moves the single department of each project to `project_departments` and adds `save_project`, which saves a project, its departments and its team in one step.
4. Apply 029: project visibility, task assignment rules and project chats. It also creates the chat of every existing project.
5. Apply 030: the showcase, its private `project-showcase` bucket and the file rules.
6. Deploy the application from main.

The migration adds a nullable project_id to existing tasks, so existing tasks remain valid and are not automatically moved into a project. Deleting a project removes its milestone and membership rows but leaves linked tasks in the workspace with project_id set to null.

## Permissions

| Who | Name, description, departments, status, dates, progress | Tasks | Milestones and team | Chat |
| --- | --- | --- | --- | --- |
| Founder | Yes | All | Yes | Always |
| Admin | Yes | All | Yes | As owner or on the team |
| Founding Advisor | Yes | All, read only | Yes, read only | As owner or on the team |
| Owner and project team | Yes | All of the project | Yes | Yes |
| Everyone else | Yes | Only their own | No | No |

Progress comes from `get_project_overview()`, which returns totals and never a task. The Founder and Admins can assign a task to any active person; that person does not join the project and sees only that task. The database records who assigned it.

Creating, editing and deleting projects, managing project membership, and managing milestones are limited to Founder/Admin. Existing task update rules remain in place: a member can update the status of a task assigned to them, but cannot rewrite the task definition or move it between projects.

The application can compile before the migration is applied, but project data operations require migrations 010, 027, 029 and 030 in Supabase.

## Showcase

- `project_posts` holds the posts. Everyone in the workspace can read them; tasks, milestones and the chat stay private.
- The project team, its owner, Admins and the Founder can publish. A Founding Advisor can when they are on the team.
- People change only their own posts, and only while they are on the team. The author, the project owner, Admins and the Founder can delete a post.
- A post holds up to 10 photos (JPG, PNG, WebP, GIF, 10 MB) and videos (MP4, WebM, MOV, 50 MB) and up to 5 `https://` links. SVG is refused because it can carry scripts.
- Files are stored as `<project id>/<profile id>/<file>` and are private to the uploader until a post names them. A post can name only files its author uploaded. Files taken out of a post, and those of a deleted post or project, are removed through the queue of 024.

## Project chat

- `chat_groups.project_id` is unique, so a project can never have two chats.
- Triggers on projects, project members and Founder profiles call `private.sync_project_chat()`. The participants are the owner, the project team and every active Founder. The chat cannot be left or deleted, and people are added or removed only through the project team.
- Renaming the project renames the chat, unless somebody gave the chat its own name.
- Deleting the project keeps the chat and its messages as an ordinary group.
