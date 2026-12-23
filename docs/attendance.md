# Photo attendance

## How it works

1. The Founder opens attendance for a meeting (from 15 minutes before it starts until it ends), or for a discussion that was never scheduled. This needs a Supabase MFA check from the last five minutes: a passkey, or an authenticator app as fallback.
2. Every active Admin and Member who is expected there gets a notification and a banner in the Meeting Hub. The window stays open for five minutes.
3. Each person agrees to the use of their photo, sees a live camera preview, takes the picture, reviews it and chooses **Mark attendance**. The page explains what to do when the camera is blocked, missing, busy or not supported.
4. When the window closes, people who did not answer are recorded as absent.

| Action | Founder | Admin | Member |
| --- | --- | --- | --- |
| Open attendance | Yes | No | No |
| Mark attendance with a photo | No | Yes | Yes |
| Correct or mark somebody else, with a note | Yes | Yes | No |
| Mark yourself without a photo | No | No | No |
| See attendance photos | Yes | Own | Own |
| Reports for every meeting and person, CSV export | Yes | Yes | No |
| Own history and rate | Yes | Yes | Yes |

All writes go through `/api/v1/attendance`; browsers cannot write the attendance tables. Every change is kept in `meeting_attendance_history`.

A photo is evidence for the Founder to review. TeamSync does not compare faces.

## Set-up

- Apply migrations `006_live_weekly_photo_attendance.sql` and `023_attendance_for_any_meeting.sql`. The first one creates the private `weekly-attendance-photos` bucket and, where `pg_cron` is available, a job that closes expired windows. Without that job the API closes them on the next visit.
- In the Supabase project's Auth settings, enable MFA with an authenticator app (TOTP). For passkeys also enable WebAuthn enrolment and verification, with the relying party ID `teamsync-fawn.vercel.app` and the origin `https://teamsync-fawn.vercel.app`.
- Decide how long photos are kept. They are removed when their meeting is deleted, not after a fixed time.
