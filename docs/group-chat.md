# Group chat

Private group conversations next to the existing channels and one-to-one chats. Group messages are stored in the existing `public.messages` table (`channel = 'group'` plus `group_id`), so attachments, voice notes, polls and calls work the same way everywhere.

## Permissions

Chat roles belong to one group and are independent of the workspace roles. A Founder who is not in a group cannot read it.

| Action | Owner | Admin | Member |
| --- | --- | --- | --- |
| Read and send messages, leave | Yes | Yes | Yes |
| Rename, change description or image | Yes | Yes | No |
| Add people, remove members | Yes | Yes | No |
| Remove admins, change roles, hand over ownership | Yes | No | No |
| Delete other people's messages | Yes | Yes | No |

When the owner leaves, ownership passes to another participant. Groups and memberships can only be changed through the `SECURITY DEFINER` functions in migration 014; direct writes are refused by row level security.

## Database deployment

Apply after migrations 001 to 013, in this order. Each one runs in a transaction and deletes no data.

1. `014_group_chat.sql`: groups, memberships, functions and policies.
2. `015_harden_messaging_storage_and_profiles.sql`: limits direct messages, call history, profiles and stored files to the right people.
3. `016_harden_meetings_and_tickets_rls_fixed.sql`: a corrected copy of 008, which contains invalid SQL and cannot be applied.
4. `017_fix_task_transfers_and_meeting_types.sql`: lets the API reassign a task when a transfer is accepted.
5. `018_private_chat_attachments.sql`: makes the attachments bucket private, so files open only through signed links.

Until 014 is applied, the chat page says that groups need a database update; channels and direct messages keep working.

## Push notifications

Group messages do not send push notifications yet. The webhook is limited to channel messages on purpose, because the deployed `send-push` function would notify the whole workspace. The version in this repository resolves recipients per room; deploy it before allowing group messages through the webhook.
