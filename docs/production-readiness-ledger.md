# Inspection ledger, 25 December 2026

One row for each tracked file. It belongs to the [production readiness report](production-readiness-report.md), which explains the numbers of the findings (F fixed, O open). It shows the state of that day and is not kept up to date.

- **Complete**: read from the first to the last line. Added files were written during this work and reviewed in the difference.
- **Partial**: not every line was read. For the migrations 004 to 057 the result was inspected instead: every policy, function, trigger and grant of the finished database, and a search for statements that destroy data. For older tests a search showed that every file has assertions and that nothing is skipped; all of them ran. Of the source of the launch video, the large files were read in part.
- **Excluded**: images and the video (binary), and the lock file (written by npm, checked with `npm ls` and `npm audit`).
- **Pass** means that nothing is known to be open in that file. It is not a proof that it has no defect.

## Totals

| | |
| --- | --- |
| Files | 696 |
| Read completely | 508 |
| Read in part | 125 |
| Excluded | 63 |
| Added / changed / deleted | 22 / 111 / 1 (`src/components/common/LoadingSpinner.jsx`) |
| Not changed, because nothing needed it | 563 |
| Needs attention | 6 |

| Part | Files | Complete | Partial | Excluded |
| --- | --- | --- | --- | --- |
| Page (`src`) | 339 | 339 | 0 | 0 |
| Server (`server`, `api`) | 110 | 110 | 0 | 0 |
| Migrations | 57 | 3 | 54 | 0 |
| Database functions and schema | 4 | 4 | 0 | 0 |
| Tests | 76 | 9 | 67 | 0 |
| Documentation | 16 | 16 | 0 | 0 |
| Everything else | 94 | 27 | 4 | 63 |

Not in Git and not inspected: `node_modules`, `.git`, build output, caches. Ignored local files (`.env`, a local backup of the database and private reports) were searched for secrets, but their content is not described here.

## Files

| File | Category | Inspection | Findings | Change | Validation | Status |
| --- | --- | --- | --- | --- | --- | --- |
| .env.example | Configuration | Complete | – | None | Build, CI | Pass |
| .github/workflows/quality-and-security.yml | CI | Complete | – | None | Build, CI | Pass |
| .github/workflows/smoke.yml | CI | Complete | – | None | Build, CI | Pass |
| .github/workflows/uptime.yml | CI | Complete | – | None | Build, CI | Pass |
| .gitignore | Configuration | Complete | – | None | Build, CI | Pass |
| .gitleaks.toml | Configuration | Complete | – | None | Build, CI | Pass |
| CHANGELOG.md | Documentation | Complete | – | Changed | Compared with the code | Pass |
| CLAUDE.md | Documentation | Complete | – | None | Compared with the code | Pass |
| README.md | Documentation | Complete | – | Changed | Compared with the code | Pass |
| api/index.js | Backend, entry | Complete | – | None | Lint, full suite | Pass |
| artifacts/teamSINC-launch/ATTRIBUTION.md | Launch video, source | Complete | – | None | Not run | Pass |
| artifacts/teamSINC-launch/README.md | Launch video, source | Complete | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/assets.py | Launch video, source | Complete | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/data.js | Launch video, source | Partial | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/film.html | Launch video, source | Partial | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/film.js | Launch video, source | Partial | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/music.py | Launch video, source | Partial | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/render.mjs | Launch video, source | Complete | – | None | Not run | Pass |
| artifacts/teamSINC-launch/source/screens/answer.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/article.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/articles.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/ask.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/attention.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/calendar.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/canvas.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/chart.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/chat.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/client.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/clients.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/deals.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/drive.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/gap.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/github.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/gmail.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/goals.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/join0.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/join1.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/join2.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/join3.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/mcp.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/path.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/plan.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/project.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/projects.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/room.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/row-domain.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/row-hotel.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/row-snacks.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/row-train.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/steps.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/task.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/source/screens/totals.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/teamSINC-launch.mp4 | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/thumbnail.png | Image or video | Excluded | – | None | None (binary) | Not judged |
| artifacts/teamSINC-launch/whatsapp-caption.txt | Launch video, source | Complete | – | None | Not run | Pass |
| build/publicPages.js | Build | Complete | F68 | Changed | Build, CI | Pass |
| docs/ai-keys.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/architecture.md | Documentation | Complete | – | Changed | Compared with the code | Pass |
| docs/attendance.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/clients.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/copilot.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/group-chat.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/integrations.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/operations.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/production-readiness-ledger.md | Documentation | Complete | – | Added | Compared with the code | Pass |
| docs/production-readiness-report.md | Documentation | Complete | – | Added | Compared with the code | Pass |
| docs/project-management-hub.md | Documentation | Complete | – | Changed | Compared with the code | Pass |
| docs/themes.md | Documentation | Complete | – | None | Compared with the code | Pass |
| docs/workspace-modules.md | Documentation | Complete | – | None | Compared with the code | Pass |
| eslint.config.js | Configuration | Complete | – | None | Build, CI | Pass |
| index.html | Configuration | Complete | F68 | Changed | Build, CI | Pass |
| package-lock.json | Configuration | Excluded | – | None | npm ls, npm audit | Not judged |
| package.json | Configuration | Complete | – | None | Build, CI | Pass |
| postcss.config.js | Configuration | Complete | – | None | Build, CI | Pass |
| public/404.html | Public file | Complete | – | None | Build, CI | Pass |
| public/ai-logo.png | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/apple-touch-icon.png | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/favicon.png | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/llms.txt | Public file | Complete | – | None | Build, CI | Pass |
| public/logo.png | Image or video | Excluded | O3 | None | None (binary) | Needs attention |
| public/og-image.png | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/robots.txt | Public file | Complete | – | None | Build, CI | Pass |
| public/screens/attendance-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/attendance.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/bugs-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/bugs.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/calendar-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/calendar.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/chat-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/chat.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/copilot-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/copilot.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/overview-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/overview.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/phone-chat.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/phone-copilot.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/phone-plan.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/plan-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/plan.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/project-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/project.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/tasks-phone.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/screens/tasks.webp | Image or video | Excluded | – | None | None (binary) | Not judged |
| public/sitemap.xml | Public file | Complete | – | None | Build, CI | Pass |
| public/start.js | Public file | Complete | – | None | Build, CI | Pass |
| public/sw.js | Public file | Complete | – | None | Build, CI | Pass |
| scripts/checkMigrations.js | Script | Complete | – | None | Build, CI | Pass |
| scripts/smoke.js | Script | Complete | – | None | Build, CI | Pass |
| server/app.js | Backend, root | Complete | – | None | Lint, full suite | Pass |
| server/certs/supabaseCa.js | Backend, certs | Complete | – | None | Lint, full suite | Pass |
| server/db.js | Backend, root | Complete | – | None | Lint, full suite | Pass |
| server/env.js | Backend, root | Complete | – | None | Lint, full suite | Pass |
| server/index.js | Backend, root | Complete | – | None | Lint, full suite | Pass |
| server/middleware/auth.js | Backend, middleware | Complete | F6 | Changed | Lint, full suite | Pass |
| server/middleware/rateLimiter.js | Backend, middleware | Complete | – | None | Lint, full suite | Pass |
| server/middleware/requestReference.js | Backend, middleware | Complete | – | None | Lint, full suite | Pass |
| server/middleware/validate.js | Backend, middleware | Complete | – | None | Lint, full suite | Pass |
| server/routes/aiRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/attendanceRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/callsRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/capacityRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/clientRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/collaborationRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/expenseRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/goalRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/hookRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/incidentRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/insightRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/integrationRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/jobRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/knowledgeRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/leaveRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/lifecycleRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/meetingRoomRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/meetingsRoutes.js | Backend, routes | Complete | F2 | Changed | Lint, full suite | Pass |
| server/routes/portalRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/recognitionRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/requestRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/searchRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/skillRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/systemRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/ticketsRoutes.js | Backend, routes | Complete | F2 | Changed | Lint, full suite | Pass |
| server/routes/timeRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/workflowRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/routes/workspaceRoutes.js | Backend, routes | Complete | – | None | Lint, full suite | Pass |
| server/services/aiKeyCipher.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/aiKeyService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/aiModelLists.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/aiProviders.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/aiText.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/aiUsageService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/attendanceService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/calendarSync.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/capacityService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/clientService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/connectorService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/connectors/github.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/connectors/google.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/connectors/oauth.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotActionTools.js | Backend, services | Complete | F5 | Changed | Lint, full suite | Pass |
| server/services/copilotAreas.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotEngine.js | Backend, services | Complete | O5 | None | Lint, full suite | Needs attention |
| server/services/copilotFinders.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotInput.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotModuleActions.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotModuleTools.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotNames.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotOrganization.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/copilotServices.js | Backend, services | Complete | F5 | Changed | Lint, full suite | Pass |
| server/services/copilotTools.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/diagnosticTools.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/driveImport.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/expenseService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/goalService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/handoverService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/incidentService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/insightService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/issueService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/jobService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/knowledgeService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/learningService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/leaveService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/lifecycleService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/mailService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/mcpService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/meetingRoomService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/meetingService.js | Backend, services | Complete | F1 | Changed | Lint, full suite | Pass |
| server/services/portalService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/recognitionService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/requestService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/resumeService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/searchService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/serviceJobs.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/skillService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/surveyService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/ticketService.js | Backend, services | Complete | F2, O6 | Changed | Lint, full suite | Pass (corrected 31 December) |
| server/services/timeService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/webhookService.js | Backend, services | Complete | F4, O1 | None | Lint, full suite | Pass (corrected 31 December) |
| server/services/workflowActions.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/workflowEngine.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/workflowFacts.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/workflowService.js | Backend, services | Complete | F3 | Changed | Lint, full suite | Pass |
| server/services/workflowWriter.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/workspaceAi.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/services/workspaceService.js | Backend, services | Complete | – | None | Lint, full suite | Pass |
| server/utils/answer.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/briefing.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/capacity.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/fields.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/goalProgress.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/httpError.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/safeFetch.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/secretBox.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/textSimilarity.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/toolSchema.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| server/utils/workdays.js | Backend, utils | Complete | – | None | Lint, full suite | Pass |
| src/App.jsx | Frontend, root | Complete | – | None | Lint, full suite, build | Pass |
| src/api/aiKeysApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/apiRequest.js | Frontend, api | Complete | F7 | Changed | Lint, full suite, build | Pass |
| src/api/attendanceApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/authApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/automationApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/bugsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/callApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/chatApi.js | Frontend, api | Complete | F23 | Changed | Lint, full suite, build | Pass |
| src/api/chatOutbox.js | Frontend, api | Complete | – | Added | Lint, full suite, build | Pass |
| src/api/clientsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/collaborationApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/copilotApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/deleteRow.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/departmentsApi.js | Frontend, api | Complete | F26 | Changed | Lint, full suite, build | Pass |
| src/api/directChatApi.js | Frontend, api | Complete | F23 | Changed | Lint, full suite, build | Pass |
| src/api/expensesApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/founderVerificationApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/geminiApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/goalsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/groupChatApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/incidentsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/insightsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/integrationsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/knowledgeApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/leaveApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/lifecycleApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/meetingRoomApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/meetingsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/notificationsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/pictureApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/portalApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/privateChannel.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/profileApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/projectsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/recognitionApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/requestsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/roomMessages.js | Frontend, api | Complete | F23 | Changed | Lint, full suite, build | Pass |
| src/api/searchApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/settingsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/showcaseApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/skillsApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/storageCleanupApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/supabase.js | Frontend, api | Complete | F7 | Changed | Lint, full suite, build | Pass |
| src/api/tasksApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/timeApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/usersApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/api/workspaceApi.js | Frontend, api | Complete | – | None | Lint, full suite, build | Pass |
| src/components/ai/AICopilotDrawer.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/ai/ActionCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/ai/AiPicker.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/ai/ModelPicker.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/ai/WorkspaceModelDialog.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/ActionFields.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/Conditions.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/RunDetails.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/StartFields.jsx | Frontend, components | Complete | F64 | Changed | Lint, full suite, build | Pass |
| src/components/automation/StepLibrary.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/StepPanel.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/StudioCanvas.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/WorkflowStudio.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/automationText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/automation/stepIcons.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/bugs/ConvertBugToTaskModal.jsx | Frontend, components | Complete | F67 | Changed | Lint, full suite, build | Pass |
| src/components/bugs/ReportBugModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/call/ActiveCallBanner.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/call/CallHistoryModal.jsx | Frontend, components | Complete | F66 | Changed | Lint, full suite, build | Pass |
| src/components/call/InCallChatDrawer.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/call/InCallFilesDrawer.jsx | Frontend, components | Complete | F65 | Changed | Lint, full suite, build | Pass |
| src/components/call/InCallParticipantsDrawer.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/call/ParticipantTile.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/call/VideoCallModal.jsx | Frontend, components | Complete | F25 | Changed | Lint, full suite, build | Pass |
| src/components/chat/ChatMessageItem.jsx | Frontend, components | Complete | F25, F46 | Changed | Lint, full suite, build | Pass |
| src/components/chat/CreateGroupModal.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/chat/GroupAvatar.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/chat/GroupDetailsFields.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/chat/GroupInfoPanel.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/chat/MemberPicker.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/chat/MentionSuggestions.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/chat/NewChatModal.jsx | Frontend, components | Complete | F21 | Changed | Lint, full suite, build | Pass |
| src/components/chat/VoiceNotePlayer.jsx | Frontend, components | Complete | O2 | None | Lint, full suite, build | Pass (corrected 31 December) |
| src/components/chat/VoiceRecorderBar.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/chat/WhatsAppCheck.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/clients/ClientForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/clients/ClientView.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/clients/PortalParts.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/clients/clientText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/CardFrame.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/CreateNoteModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/CreatePollModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/CreateProgressReportModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/NoteCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/PollCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/ProgressReportCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/TaskTransferCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/TaskTransferModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/TextListField.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/useLiveCard.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/collaboration/useOpenTasks.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/Avatar.jsx | Frontend, components | Complete | F12 | Changed | Lint, full suite, build | Pass |
| src/components/common/BrandLogo.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/ChunkErrorBoundary.jsx | Frontend, components | Complete | F13 | Changed | Lint, full suite, build | Pass |
| src/components/common/ConfirmModal.jsx | Frontend, components | Complete | F27 | Changed | Lint, full suite, build | Pass |
| src/components/common/CookieChoice.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/EmptyState.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/ErrorBoundary.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/common/ErrorState.jsx | Frontend, components | Complete | – | Added | Lint, full suite, build | Pass |
| src/components/common/FormDialog.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/LegalLinks.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/Loaded.jsx | Frontend, components | Complete | – | Added | Lint, full suite, build | Pass |
| src/components/common/MarkdownRenderer.jsx | Frontend, components | Complete | F14 | Changed | Lint, full suite, build | Pass |
| src/components/common/Notices.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/OfflineBar.jsx | Frontend, components | Complete | – | Added | Lint, full suite, build | Pass |
| src/components/common/PersonLink.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/ProtectedRoute.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/common/SignInScreen.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/SincCredit.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/StatCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/common/loading.jsx | Frontend, components | Complete | – | Added | Lint, full suite, build | Pass |
| src/components/departments/AIDepartmentModal.jsx | Frontend, components | Complete | F15 | Changed | Lint, full suite, build | Pass |
| src/components/departments/DepartmentMembersModal.jsx | Frontend, components | Complete | F26 | Changed | Lint, full suite, build | Pass |
| src/components/expenses/ExpenseForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/expenses/ExpenseLists.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/expenses/ExpenseReport.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/expenses/ExpenseRules.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/expenses/ExpenseView.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/goals/GoalDetails.jsx | Frontend, components | Complete | F27 | Changed | Lint, full suite, build | Pass |
| src/components/goals/GoalForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/goals/goalText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/incidents/IncidentDetails.jsx | Frontend, components | Complete | F27 | Changed | Lint, full suite, build | Pass |
| src/components/incidents/IncidentForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/incidents/incidentText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/insights/Briefing.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/insights/InsightPanels.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/ActivityList.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/CalendarTools.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/ConnectDialog.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/ConnectionSettings.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/DriveTools.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/GithubTools.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/MailTools.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/McpServers.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/integrations/ServiceLogo.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/ArticleEditor.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/ArticleReader.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/ArticleText.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/Insights.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/SpaceForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/knowledge/knowledgeText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/layout/DashboardLayout.jsx | Frontend, components | Complete | F18 | Changed | Lint, full suite, build | Pass |
| src/components/layout/GlobalSearch.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/layout/Navbar.jsx | Frontend, components | Complete | F71 | Changed | Lint, full suite, build | Pass |
| src/components/layout/NotificationsMenu.jsx | Frontend, components | Complete | F17 | Changed | Lint, full suite, build | Pass |
| src/components/layout/Sidebar.jsx | Frontend, components | Complete | F18 | Changed | Lint, full suite, build | Pass |
| src/components/layout/navigation.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/leave/AvailabilityCalendar.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/leave/AwayHint.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/leave/LeaveForms.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/leave/LeavePolicies.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/lifecycle/Journey.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/lifecycle/LifecycleForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/lifecycle/Templates.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/lifecycle/lifecycleText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/ActiveAttendanceBanner.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/AttendanceCaptureModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/AttendanceReportsView.jsx | Frontend, components | Complete | F29 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/AttendanceStatus.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/DepartmentPicker.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/FounderAttendanceVerificationModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/LiveCountdown.jsx | Frontend, components | Complete | F30 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/MeetingAttendance.jsx | Frontend, components | Complete | F29 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/MeetingCalendarView.jsx | Frontend, components | Complete | F31 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/MeetingDetailModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/MeetingFormModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/MeetingItems.jsx | Frontend, components | Complete | F32 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/MeetingReview.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/meetings/MyAttendanceView.jsx | Frontend, components | Complete | F29 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/SharedNotes.jsx | Frontend, components | Complete | F33 | Changed | Lint, full suite, build | Pass |
| src/components/meetings/StartAttendanceModal.jsx | Frontend, components | Complete | F29 | Changed | Lint, full suite, build | Pass |
| src/components/notifications/PushPermissionPrompt.jsx | Frontend, components | Complete | F34, F70 | Changed | Lint, full suite, build | Pass |
| src/components/planning/DailyTaskAllocation.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/EditProfileModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/ImageCropperModal.jsx | Frontend, components | Complete | F35 | Changed | Lint, full suite, build | Pass |
| src/components/profile/MediaViewer.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/PhoneField.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/ProfileBackground.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/ProfileFieldEditor.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/profile/ResumeReviewModal.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ProjectForms.jsx | Frontend, components | Complete | F36 | Changed | Lint, full suite, build | Pass |
| src/components/projects/ProjectInsights.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ProjectShowcase.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/projects/ProjectTasks.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ProjectTeamFields.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ShowcaseMedia.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ShowcasePostForm.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/projects/ui.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/recognition/Kudos.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/recognition/Suggestions.jsx | Frontend, components | Complete | F37 | Changed | Lint, full suite, build | Pass |
| src/components/recognition/Surveys.jsx | Frontend, components | Complete | F27 | Changed | Lint, full suite, build | Pass |
| src/components/reports/GoalSummaryCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/reports/StorageCheckCard.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/requests/RequestDialog.jsx | Frontend, components | Complete | F27 | Changed | Lint, full suite, build | Pass |
| src/components/requests/RequestForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/requests/requestText.js | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/settings/AiKeyDialog.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/settings/AiKeysSection.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/settings/AiUsage.jsx | Frontend, components | Complete | F38 | Changed | Lint, full suite, build | Pass |
| src/components/settings/NotificationSettings.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/settings/WorkspaceSettings.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/skills/Directory.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/skills/Learning.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/skills/PathEditor.jsx | Frontend, components | Complete | F39 | Changed | Lint, full suite, build | Pass |
| src/components/skills/SkillParts.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/skills/SkillProfile.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/skills/TeamSkills.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/tasks/TaskCard.jsx | Frontend, components | Complete | F41 | Changed | Lint, full suite, build | Pass |
| src/components/tasks/TaskDetailsModal.jsx | Frontend, components | Complete | F40 | Changed | Lint, full suite, build | Pass |
| src/components/tasks/TaskForm.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/tasks/TaskStatusBadge.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/time/TimeForms.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/time/TimeReport.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/time/TimerBar.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/users/UserForm.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/users/UserTable.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/components/workspace/Columns.jsx | Frontend, components | Complete | – | None | Lint, full suite, build | Pass |
| src/components/workspace/ui.jsx | Frontend, components | Complete | – | Changed | Lint, full suite, build | Pass |
| src/context/AuthContext.jsx | Frontend, context | Complete | F8 | Changed | Lint, full suite, build | Pass |
| src/context/CallNotificationContext.jsx | Frontend, context | Complete | F10 | Changed | Lint, full suite, build | Pass |
| src/context/PresenceContext.jsx | Frontend, context | Complete | – | None | Lint, full suite, build | Pass |
| src/context/ThemeContext.jsx | Frontend, context | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useAuth.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useChatGroups.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useCopilotChat.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useCountdown.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useDialog.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/hooks/useLoaded.js | Frontend, hooks | Complete | – | Changed | Lint, full suite, build | Pass |
| src/hooks/useRealtime.js | Frontend, hooks | Complete | F19 | Changed | Lint, full suite, build | Pass |
| src/hooks/useWebRTC.js | Frontend, hooks | Complete | – | None | Lint, full suite, build | Pass |
| src/index.css | Frontend, root | Complete | F9 | Changed | Lint, full suite, build | Pass |
| src/main.jsx | Frontend, root | Complete | F68, F74 | Changed | Lint, full suite, build | Pass |
| src/pages/admin/AdminDashboard.jsx | Frontend, pages | Complete | F42, F44 | Changed | Lint, full suite, build | Pass |
| src/pages/admin/DailyPlanning.jsx | Frontend, pages | Complete | F42 | Changed | Lint, full suite, build | Pass |
| src/pages/admin/Tasks.jsx | Frontend, pages | Complete | F42, F43 | Changed | Lint, full suite, build | Pass |
| src/pages/advisor/AdvisorDashboard.jsx | Frontend, pages | Complete | F42, F44 | Changed | Lint, full suite, build | Pass |
| src/pages/advisor/AdvisorTasks.jsx | Frontend, pages | Complete | F42, F43 | Changed | Lint, full suite, build | Pass |
| src/pages/auth/Login.jsx | Frontend, pages | Complete | F47, F69 | Changed | Lint, full suite, build | Pass |
| src/pages/automation/Automation.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/bugs/BugManagement.jsx | Frontend, pages | Complete | F42, F45, F46 | Changed | Lint, full suite, build | Pass |
| src/pages/bugs/MyReportedBugs.jsx | Frontend, pages | Complete | F42, F45, F46 | Changed | Lint, full suite, build | Pass |
| src/pages/capacity/Capacity.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/chat/TeamChat.jsx | Frontend, pages | Complete | F19, F21, F22, F23, F24 | Changed | Lint, full suite, build | Pass |
| src/pages/clients/Clients.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/common/NotFound.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/common/StatusPage.jsx | Frontend, pages | Complete | – | Changed | Lint, full suite, build | Pass |
| src/pages/expenses/Expenses.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/founder/Departments.jsx | Frontend, pages | Complete | F42, F49, F50 | Changed | Lint, full suite, build | Pass |
| src/pages/founder/FounderDashboard.jsx | Frontend, pages | Complete | F42, F44, F49 | Changed | Lint, full suite, build | Pass |
| src/pages/founder/Reports.jsx | Frontend, pages | Complete | F42 | Changed | Lint, full suite, build | Pass |
| src/pages/founder/Users.jsx | Frontend, pages | Complete | F42, F48 | Changed | Lint, full suite, build | Pass |
| src/pages/goals/Goals.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/incidents/Incidents.jsx | Frontend, pages | Complete | F53 | Changed | Lint, full suite, build | Pass |
| src/pages/insights/Insights.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/integrations/Integrations.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/integrations/SignInReturn.jsx | Frontend, pages | Complete | – | Changed | Lint, full suite, build | Pass |
| src/pages/knowledge/Knowledge.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/leave/Leave.jsx | Frontend, pages | Complete | F52 | Changed | Lint, full suite, build | Pass |
| src/pages/legal/LegalPages.jsx | Frontend, pages | Complete | F69 | Changed | Lint, full suite, build | Pass |
| src/pages/legal/legalDetails.js | Frontend, pages | Complete | O4 | Changed | Lint, full suite, build | Needs attention |
| src/pages/lifecycle/Lifecycle.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/meetings/MeetingHub.jsx | Frontend, pages | Complete | F54, F55 | Changed | Lint, full suite, build | Pass |
| src/pages/meetings/MeetingRoom.jsx | Frontend, pages | Complete | F56 | Changed | Lint, full suite, build | Pass |
| src/pages/member/MemberDashboard.jsx | Frontend, pages | Complete | F42 | Changed | Lint, full suite, build | Pass |
| src/pages/member/MyDailyPlan.jsx | Frontend, pages | Complete | F42 | Changed | Lint, full suite, build | Pass |
| src/pages/member/MyTasks.jsx | Frontend, pages | Complete | F42, F43 | Changed | Lint, full suite, build | Pass |
| src/pages/portal/Portal.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/profile/Profile.jsx | Frontend, pages | Complete | F58 | Changed | Lint, full suite, build | Pass |
| src/pages/projects/ProjectHub.jsx | Frontend, pages | Complete | F42, F60 | Changed | Lint, full suite, build | Pass |
| src/pages/public/AboutPage.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/public/PublicPage.jsx | Frontend, pages | Complete | F61 | Changed | Lint, full suite, build | Pass |
| src/pages/public/pageList.js | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/public/parts.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/public/prerender.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/recognition/Recognition.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/requests/Requests.jsx | Frontend, pages | Complete | F62 | Changed | Lint, full suite, build | Pass |
| src/pages/settings/Settings.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/skills/Skills.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/tasks/TaskPage.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/pages/time/Time.jsx | Frontend, pages | Complete | – | None | Lint, full suite, build | Pass |
| src/routes/AppRoutes.jsx | Frontend, routes | Complete | F8, F16, F69 | Changed | Lint, full suite, build | Pass |
| src/routes/lazyPage.jsx | Frontend, routes | Complete | – | Added | Lint, full suite, build | Pass |
| src/theme/palette.js | Frontend, theme | Complete | – | None | Lint, full suite, build | Pass |
| src/theme/themes.js | Frontend, theme | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/aiKeys.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/aiModels.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/analytics.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/attendanceAudience.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/calendarDays.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/callMesh.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/callRecorder.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/chatMessages.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/clients.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/cookieChoice.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/copilotMessages.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/downloadCsv.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/errorReporter.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/expenses.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/failures.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/fetchInTime.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/fileSize.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/founderVerification.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/imageCrop.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/integrationCatalog.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/lazyWithRetry.js | Frontend, utils | Complete | F74 | Changed | Lint, full suite, build | Pass |
| src/utils/lifecycle.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/markdownParser.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/mediaRecording.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/meetings.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/mentions.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/notices.js | Frontend, utils | Complete | F11 | Changed | Lint, full suite, build | Pass |
| src/utils/notificationService.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/phone.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/profileFields.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/profileForm.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/projectMetrics.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/projectTeam.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/pushSubscriptionManager.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/roles.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/schedule.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/showcase.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/signInAddress.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/skills.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/speakingDetector.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/textDiff.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/textMerge.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/wantedPath.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/webAddress.js | Frontend, utils | Complete | – | Added | Lint, full suite, build | Pass |
| src/utils/workflowCatalog.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/workflowGraph.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| src/utils/workflowRules.js | Frontend, utils | Complete | – | None | Lint, full suite, build | Pass |
| supabase/functions/deno.json | Database, functions | Complete | – | None | Read only; not run here | Pass |
| supabase/functions/send-push/deno.json | Database, functions | Complete | – | None | Read only; not run here | Pass |
| supabase/functions/send-push/index.ts | Database, functions | Complete | – | None | Read only; not run here | Pass |
| supabase/migrations/001_create_tickets_system.sql | Migration | Complete | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/002_create_meetings_system.sql | Migration | Complete | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/003_create_direct_messages_system.sql | Migration | Complete | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/004_create_collaboration_system.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/005_create_weekly_meeting_attendance.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/006_live_weekly_photo_attendance.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/007_harden_collaboration_rls.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/008_harden_meetings_and_tickets_rls.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/009_harden_auth_identity_and_roles.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/010_project_management_hub.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/011_project_hub_api_realtime_access.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/012_harden_workspace_security_functions.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/013_complete_profile_identity_hardening.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/014_group_chat.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/015_harden_messaging_storage_and_profiles.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/016_harden_meetings_and_tickets_rls_fixed.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/017_fix_task_transfers_and_meeting_types.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/018_private_chat_attachments.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/019_enable_group_push.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/020_fix_push_subscription_owner.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/021_group_settings_mentions_and_private_realtime.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/022_extended_profiles.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/023_attendance_for_any_meeting.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/024_storage_cleanup.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/025_sign_in_links_and_bug_report_owner.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/026_collaboration_through_the_server.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/027_project_departments.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/028_profile_background_and_phone_format.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/029_project_visibility_and_chats.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/030_project_showcase.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/031_user_settings.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/032_personal_ai_keys.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/033_active_accounts_and_cleanup.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/034_ai_keys_usage_and_issues.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/035_sessions_pictures_and_references.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/036_copilot_actions_and_models.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/037_attendance_photos_founder_only.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/038_approvals_and_shared_base.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/039_leave_and_availability.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/040_time_and_capacity.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/041_knowledge_base.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/042_goals.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/043_meeting_notes_and_incidents.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/044_recognition_and_surveys.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/045_automation.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/046_push_for_notifications.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/047_faster_task_access.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/048_workflow_studio.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/049_integrations.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/050_joining_and_leaving.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/051_clients_and_portal.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/052_knowledge_quality.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/053_skills_and_learning.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/054_expenses.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/055_faster_clients.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/056_plan_background_job_again.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/migrations/057_faster_group_chats.sql | Migration | Partial | – | None | check:migrations; all applied in tests, except 008 | Pass |
| supabase/schema.sql | Database, functions | Complete | F73 | Changed | Full suite builds on it | Pass |
| tailwind.config.js | Configuration | Complete | – | None | Build, CI | Pass |
| tests/active-accounts.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/ai-keys.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/ai-model-picker.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/ai-models.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/attendance-audience.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/attendance.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/automations.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/base-schema.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/bug-triage.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/chat-outbox.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/chat-utils.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/chunk-loading-recovery.test.js | Test | Complete | – | Changed | Run in the full suite | Pass |
| tests/clients.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/collaboration-access.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/copilot-engine.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/copilot-modules.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/copilot-page.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/copilot.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/department-members.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/direct-chat.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/error-answers.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/evaluations/copilot.eval.mjs | Test | Partial | – | None | Run in the full suite | Pass |
| tests/expenses.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/failures.test.js | Test | Complete | F72 | Added | Run in the full suite | Pass |
| tests/founder-meeting-hub.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/founder-verification.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/goals.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/group-chat-app.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/group-chat.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/helpers/resumeFiles.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/helpers/testAi.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/helpers/testApi.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/helpers/testDatabase.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/helpers/testServices.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/image-crop.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/incidents.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/insights.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/integrations.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/knowledge.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/leave.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/lifecycle.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/markdown-table.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/mcp.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/meeting-access.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/meeting-room.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/profile-fields.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/profile-update.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/project-access.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/project-management-hub.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/project-metrics.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/project-showcase.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/project-team.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/public-pages.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/realtime-channel-lifecycle.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/recognition.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/reliability.test.js | Test | Partial | – | Changed | Run in the full suite | Pass |
| tests/requests.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/resume-reading.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/resume-upload.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/return-path.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/safe-fetch.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/search.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/security-headers.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/security-middleware.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/sign-in-address.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/skills.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/text-diff.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/themes.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/ticket-requests.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/time-capacity.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/web-address.test.js | Test | Complete | – | Added | Run in the full suite | Pass |
| tests/webrtc-calling.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/workflow-rules.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/workflow-studio.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/workspace-lifecycle.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| tests/workspace-security.test.js | Test | Partial | – | None | Run in the full suite | Pass |
| vercel.json | Configuration | Complete | – | None | Build, CI | Pass |
| vite.config.js | Configuration | Complete | – | None | Build, CI | Pass |
