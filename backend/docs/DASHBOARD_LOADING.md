# Dashboard summary and detail loading

The dashboard requests `GET /api/applications/summaries` for its table and phases.
This admin-protected, non-cacheable endpoint projects an explicit field allowlist
in MongoDB, including a 30-code-point reason preview and a comment count. Full
essays, comments, history and unknown future fields are excluded. File references
remain available for the existing file buttons. This is payload reduction, not
server pagination: search, sorting and pagination still use all summary records.

Opening an applicant requests the existing protected `GET /api/applications/:id`.
The detail hook handles loading, retry, cancellation and stale responses. Closing,
refreshing or changing accounts clears the selected detail. Reopening fetches fresh
data. Status writes are shared by table, phases and detail; full write responses
are never inserted into the summary list. Comment writes keep badges synchronized.

## Verification

From `loadtest`, run `node test-dashboard-loading.js`. The runner uses the existing
mongodb-memory-server dependency and creates a temporary standalone MongoDB. It
tests authorization, exact projection, Unicode/null compatibility, full detail,
404s, ordering and payload size. Firebase verification is mocked in these tests;
the database, route handlers and admin authorization are real. The runner stops
its database afterward. It does not use production credentials.

From `backend`, run `npm test -- --runInBand --testTimeout=30000` for regressions.
From `frontend`, run `npm test -- --watchAll=false --runInBand --testTimeout=30000 --runTestsByPath src/Pages/AssociateDashboard.test.js src/Pages/AssociateDashboard/api.test.js src/Pages/AssociateDashboard/summary.test.js src/Pages/AssociateDashboard/useApplicationDetail.test.js`.
Run `npm run build` in `frontend` for the production build.

In browser Network tools, initial loading should request summaries, not `/all` or
per-applicant detail. Opening one applicant should request that ID once. Check
full answers, status changes, comment add/delete and phase badges; close/reopen
and refresh to confirm persistence. Search, page navigation, exports and file
buttons retain their existing behavior. Offline detail requests should show Retry;
closing a pending request must not reopen the modal when the response arrives.

## Merge coordination

This change builds on dashboard refactor PR #120. When cycle scoping PR #107 is
integrated, apply its `selectCycle` middleware and identical cycle filter to
summaries as to list/detail routes. `summaryPipeline(filter)` accepts the match
filter, but cycle selection is not implemented by this change. Retest the combined
branches; preserve navigation additions from other dashboard PRs. Local emulator
results do not verify production Firebase configuration or deployment settings.
