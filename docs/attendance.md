# Photo attendance

## How it works

1. The Founder opens attendance for a meeting (from 15 minutes before it starts until it ends), or for a discussion that was never scheduled with **Take attendance** in the Meeting Hub. This needs a second factor confirmed in the last five minutes: an authenticator app, or a passkey or security key where they are switched on. The dialog guides the first set-up; the server checks the role, the active account, the second factor and its age again.
2. The Founder chooses who is expected: everyone, single people, or one or more departments. For a planned meeting the invited people are the default. The next screen shows the exact list, where people can still be taken out, before anything starts.
3. The list is fixed when the window opens. It holds every active Admin and Member once, also when they are in several chosen departments. Later changes to departments, roles or accounts do not change it.
4. Everyone in the list gets a notification and a banner in the Meeting Hub. The window stays open for five minutes.
5. Each person agrees to the use of their photo, sees a live camera preview, takes the picture, reviews it and chooses **Mark attendance**. The preview shows the picture as others see it, not as a mirror. From then on only the Founder can open the photo. The page explains what to do when the camera is blocked, missing, busy or not supported.
6. While the window is open the Founder can add people, take out people without a result, or stop early.
7. When the window closes, people who did not answer are recorded as absent, with the reason in the history. When the meeting is cancelled, the window ends and nobody is recorded as absent.
8. Somebody who is set back to **Not marked** while the window is open can answer again. A new photo replaces the first one, which is removed.

| Action | Founder | Admin | Member |
| --- | --- | --- | --- |
| Open or stop attendance, choose and change its people | Yes | No | No |
| Mark attendance with a photo | No | Yes | Yes |
| Correct or mark somebody else, with a note | Yes | Yes | No |
| Mark yourself without a photo | No | No | No |
| See attendance photos | Yes | No | No |
| Reports for every meeting and person, CSV export | Yes | Yes | No |
| Own history and rate | Yes | Yes | Yes |

All writes go through `/api/v1/attendance`; browsers cannot write the attendance tables. Every change is kept in `meeting_attendance_history`.

The database enforces who can open a photo: only an active Founder, not the person in it and not an Admin. Until the photo is used, its owner can still take it back, which the app does when marking fails. When an Admin deletes a meeting, its photos stay closed to them and are removed the next time the Founder opens the app.

A photo is evidence for the Founder to review. TeamSync does not compare faces.

## Set-up

- Apply migrations `006_live_weekly_photo_attendance.sql`, `023_attendance_for_any_meeting.sql` and `037_attendance_photos_founder_only.sql`. The first one creates the private `weekly-attendance-photos` bucket and, where `pg_cron` is available, a job that closes expired windows. Without that job the API closes them on the next visit.
- **Authenticator app:** in Supabase under **Authentication > Multi-Factor**, keep **TOTP (App Authenticator)** enabled for enrolment and verification. This is the default and enough on its own.
- **Passkeys and security keys (optional):** they need *WebAuthn as a second factor*, the auth settings `mfa_web_authn_enroll_enabled` and `mfa_web_authn_verify_enabled`. This is not the same as the **Passkeys** page, which is for signing in. If the Multi-Factor page does not show WebAuthn, set both to `true` through the Supabase Management API (`PATCH /v1/projects/{ref}/config/auth`) or ask Supabase support. The relying party is the address of the app: ID `team.sincommunity.in`, origin `https://team.sincommunity.in`. Until then the dialog says that passkeys are off and offers the authenticator app.
- **Lost authenticator app:** somebody with access to the Supabase project deletes the factor (`auth.mfa_factors`, or `auth.admin.mfa.deleteFactor`). The person then sets up a new one. It cannot be done from the app, because it would let a stolen session replace the second factor.
- Supabase limits the attempts (15 codes per minute by default) and drops a set-up that is not finished within five minutes. The app removes abandoned set-ups when the dialog closes and before a new one starts. The key and QR code are never stored or logged by TeamSync.
- Photos are kept for one month (`removeOldPhotos` in `attendanceService.js`, a background job), or until their meeting is deleted. The attendance stays. The file is removed the next time the Founder opens the app.
