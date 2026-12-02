# SOW integration and release

Reviewed against all six pages of the November 1, 2026 SOW. Prepared December 1, 2026 (Pacific). The proposal's start/end dates remain `xxx`; its ten-week engagement and overlapping Weeks 1–4 phase schedule need board dates. This document records engineering delivery and operational gates, not acceptance of the agreement.

## Branch strategy

`integration/sow` starts at `origin/main` `c437c8acbd0deb69397eaff8b61fd771d24a1a95`. Existing contributor branches remain intact. Dependent PR stacks were merged once through their highest complete branch; their included commits retain ancestry. Dashboard extraction #120 and on-demand details #127 were rebased on isolated integration copies after workflow, settings and tools had landed. #137's remaining lookup fix was cherry-picked with attribution. Unique behavior from alternative #87 and legacy #14 was ported; old application snapshots and superseded dependency/index implementations were not merged wholesale.

The [PR manifest](integration/pr-manifest.json) records all 43 open PRs inspected at the start of execution. Close original PRs only after their replacement has landed in `main`; retain branches until the maintenance/recovery window ends. Do not force-push contributor branches merely to make ancestry look linear.

## Verified locally

- Node 22.23.5; backend on Firebase Admin 14 and AWS SDK v3; frontend on Vite 8 with independent Jest/ESLint and lazy route bundles.
- Full backend replica-set suite: 897 passed, one optional age-CLI interoperability test skipped. Fixtures are synthetic and databases are disposable.
- Frontend: 250 tests passed, including deep links. Lint passed. Production build passed. Coverage instrumentation was exercised after test-tool dependency upgrades.
- Chromium applicant/admin journey passed on the Vite stack. Applicant responses and UI keep status, history and comments private.
- Complete dependency audits for root, backend, frontend and local test stack returned zero findings after compatible updates/targeted overrides.
- Two 30-grader/200-applicant load runs, including one shared campus IP: all 200 final results correct, no duplicate evaluations, no HTTP failures or rate limiting. Grade-save p95 435 ms / 53 ms. See [results](integration/PERFORMANCE.md).

Local load results do not establish Atlas/Railway capacity. The test's 100 operations/second planning budget was exceeded. Validate the actual configured tier and staging workload, watch throttling/alerts and obtain a capacity decision before recruitment. Docker was unavailable locally; the offsite CMS dump/restore drill must also pass in GitHub Actions.

## Before merging or releasing

1. **Repository administrator:** enable the prepared branch-protection policy: one approval, stale-review dismissal, resolved conversations and required `Backend tests`, `Frontend tests and build`, `End-to-end tests` against current `main`; no force pushes/deletions in normal operation. The executing account has maintain/push but lacks admin, and GitHub rejected the protection update with HTTP 404. Confirm former collaborators to remove. No collaborator list was guessed.
2. **History/credential owners:** pause contributor pushes, rotate the exposed database/OAuth/JWT credentials and coordinate the sanitized-history rewrite. A local backup and filtered mirror are prepared outside this repository; they must never be committed or uploaded as artifacts. Preserve a restricted rollback copy, compare expected ref IDs, rewrite only the agreed refs, then require fresh clones and handle GitHub cached/PR refs with support. Do not allow an old clone to reintroduce deleted data. See [history procedure](integration/HISTORY_CLEANUP.md).
3. **Review and CI:** review the integration diff and PR manifest, run all required checks plus the offsite synthetic restore drill, and obtain the required approval. Land the integration, then close the superseded PRs. If history is rewritten first, recreate/rebase the integration PR against the cleaned default branch and rerun checks; commit IDs will change.
4. **Two club owners:** verify AWS, Railway, Atlas, Firebase, Vercel, GitHub and recovery ownership, least-privilege credentials and alerts. Configure the offsite backup environment and keep its private recovery key offline. Portal snapshot scheduling starts off to avoid an unintentional second nightly job; manual snapshots remain available.
5. **Migration window:** pause application writes. Take and verify a deployment/database backup. In `backend`, run `node scripts/migrateApplicationCycles.js` and `node scripts/migrateCaseGroups.js` as dry runs, resolve reported issues, then rerun each with `--apply` in that order. Existing applications become `2026-fall`, and cycle/email uniqueness is verified before removing the old email-only index. Validate counts, indexes, normalized memberships and settings before starting the new server.
6. **Staging and deployment:** build with the existing public `REACT_APP_*` hosting variables; Vite keeps port 3000 and output `build/`. Check direct admin/settings/backups/room/application routes, the Firebase `/__/auth/` proxy, a blocked-popup return path, private S3/local files, confirmation mail, grade corrections/finalization, cycle isolation and exports. Start the new backend only after migrations pass; startup refuses incompatible legacy data.
7. **Board:** run the full mock round on phones and approve the retention period. Configure and run archive/purge dry runs before any production apply. Do not retire Sheets until G-18 is recorded and publication/status mail gaps are resolved.

## Rollback

Stop writes before rollback. Before normalized groups are edited, a failed deployment can use the saved previous application/database snapshot. After new group or grading writes, do not run the old application against the new database: restore the paired pre-release snapshot and previous application version in the maintenance window, verify counts/indexes, and reopen writes only after the owners confirm recovery. Restore encrypted backups into an isolated target before any production recovery. The portal cannot rewrite protected authority, audit or grading records through its record-restore UI.

## Remaining SOW work

| Requirements | Delivery / remaining action |
| --- | --- |
| B-1 through B-11, S-1, S-3, S-8 through S-10 | Integrated with privacy, sign-in, lock, upload, proxy and audit checks. Hosting-specific sign-in still needs the staging check above. |
| S-2 | Sensitive historical paths identified and sanitized mirror prepared; public rewrite, credential rotation and cache/clone cleanup require the coordinated window. |
| S-4 | Protection specification prepared; administrator application and confirmed collaborator cleanup remain. |
| S-5, P-6 through P-10, P-12 | Node 22, fixed dependencies, AWS v3, Firebase Admin 14, Vite/frontend updates, split dashboard and removal of obsolete Grade/starter artifacts integrated. |
| S-6, S-7, P-2 | Archive script, private-bucket/IAM/Atlas instructions integrated; live club-owned resources, scoped key, lifecycle and alerts require owner verification. |
| S-11 | Cleanup covers normalized, legacy, recovery and file references; board/faculty retention approval and any production purge remain. |
| F-1, F-2 | Integrated; migration and published settings need production verification. Current website and supported build/export scripts read the saved active cycle. |
| G-1 through G-14 (the SOW has no G-15), G-16 | Models, migration, assigned-room grading/audit, rooms/groups, progress, preview/finalization, interviews, own published schedules and CSV exports integrated. Real board policy and phone rehearsal remain acceptance gates. |
| G-17 | **Missing implementation:** publish-triggered room/time emails with retries and delivery reporting. Publishing currently updates the portal only. |
| G-18 | **Board acceptance outstanding:** full mock round and explicit Sheets retirement. Automated load tests do not substitute for this. |
| C-1, D-1 through D-4 | Confirmation mail, export-all, admin management, confirmed deletion and on-demand dashboard integrated. Production SMTP verification remains. |
| D-5 | **Missing implementation/content approval:** board-reviewed status templates and explicit reviewed sending. Status updates do not automatically email. |
| P-1, P-3 through P-5 | CI, encrypted backup implementations, local database/browser/load tests integrated. Offsite drill in CI, enabled production backup and an owner-run recovery rehearsal remain. |
| P-11, P-13 | Script guide, cycle-aware build/exports, README, environment examples and first-day setup integrated. Legacy one-time repair/deletion scripts are not the supported new recruitment deletion workflow; use the portal or approved recovery/retention procedure. |
| O-1 through O-7 and handover/runbook | Handover and board runbook prepared. Named owners, transfers/deletions, account recovery checks and annual handover signoff remain external operations. |

No live migration, data purge, service transfer, collaborator removal or email to applicants was performed during local integration.
