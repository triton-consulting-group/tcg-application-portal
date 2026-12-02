# Applicant Data Retention Policy (template)

Status: draft for the board and faculty advisor. Retention purges are owner-run. A super admin can also explicitly delete an unevaluated application; its file cleanup retries automatically after that confirmed action.

## Retention period

**[RETENTION PERIOD — to be decided by the board and faculty advisor]**

Applications now carry a cycle. The purge still requires a reviewed date cutoff; do not infer a retention period from the active cycle or the archive bucket's expiry.

## What applicant data the portal holds, and where

| Location | What it holds |
| --- | --- |
| MongoDB `applications` | Name, email, phone, year, major, essay answers, case night preferences, status, status history (with admin emails), reviewer comments, and links to uploaded files |
| MongoDB `casegroupassignments` | Applicant name, email, candidate type and the assigned case night group |
| MongoDB `casegroupeditlogs` | Applicant name and the group moves made by admins |
| MongoDB `casegroupbackups` | Full snapshots of case group assignments taken before each rebuild (embeds applicant name and email) |
| MongoDB `users` | Login records (email, name, role) created when someone signs in |
| MongoDB `groups`, `evaluations` | Applicant memberships, names/emails and grader results/notes |
| MongoDB `deletedapplications`, `application_cycle_backups` | Recovery copies of deleted or migrated applicant records |
| MongoDB `applicantfilecleanups` | Pending file deletion references, removed after cleanup succeeds |
| S3 live bucket | Uploaded resumes, transcripts and profile images |
| S3 archive bucket (S-6) | Archived copies, expiring after 12 months |
| Database backups (P-3) | Copies of everything in MongoDB, until each backup expires |
| CSV exports | Files that admins download from the portal or export with scripts |

## Who may run the purge

Only the two club owners, and only after the board has signed off on the cutoff. Running it needs production database and bucket credentials, so nobody else should have them. The AWS credentials used must allow `s3:DeleteObject` on the live bucket. If they do not, file deletions fail (the summary shows `AccessDenied`) and the affected applications are kept.

## Procedure

1. Board agrees the cutoff date (or cycle) and records it in the board log.
2. Export anything the board must keep (for example a results summary without personal details).
3. Dry run, which deletes nothing and prints counts only:
   `node scripts/purgeOldApplicants.js --before YYYY-MM-DD`
4. Check the counts look right (applications, files, related records, oldest and newest date). A date typed wrongly will show an unexpected count.
5. Apply, passing the application count from the dry run:
   `node scripts/purgeOldApplicants.js --before YYYY-MM-DD --apply --confirm <N>`
6. If the script exits with an error, rerun the same command. An application whose files could not be deleted is kept so it can be retried. Use the new dry run count for `--confirm`.
7. Record the date, cutoff and the summary counts in the board log.

What the script removes: the uploaded files in S3 (or the local `uploads/` folder), case group assignments and edit log entries for those applicants, those applicants' entries inside case group backups (the backup records themselves stay), applicant login records, and finally the applications. Its output contains counts only, never names, emails or file names. The `--skip-files` option leaves files in place and is meant for cases where the bucket is cleaned another way.

It also removes normalized group memberships, evaluations and embedded group backup members, recovery copies, pre-migration originals and pending file-cleanup jobs. Recovery-only applicants count in the dry-run confirmation, even when their live application is already gone. Old and current file versions are included. A newer live application is not selected by a stale recovery snapshot. Minimal append-only audit entries remain. Pause recruitment writes while the owner-run purge executes.

## What the script does not cover

- CSVs and other exports already downloaded by admins.
- Emails sent to or received from applicants.
- Google Sheets or other tools outside the portal.
- Database backups (P-3) and archived copies (S-6) until they expire.
- Admin and officer accounts (these are not applicants).
- Anything the board copied elsewhere before the purge.

Owners should delete or ask for deletion of these separately when the purge is recorded.
