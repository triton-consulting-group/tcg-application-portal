# Bottleneck tests

Local load tests for the application portal. **Nothing here touches production**: the tests run the real backend code against a throwaway local MongoDB, the Firebase Auth emulator, and local disk instead of S3. Database usage is measured and compared with MongoDB Atlas's free-tier limits (100 operations/second, 10 GB in + 10 GB out per 7 days), which is what production runs on.

## One-time setup

Install k6 (`brew install k6` on Mac, `winget install k6` on Windows), then:

```bash
cd backend && npm ci && cd ../loadtest && npm install
```

`npm install` also installs the Firebase CLI (`firebase-tools`) locally, so no global install is needed. Java isn't needed: only the Auth emulator is used, and it runs in Node. The first `npm run stack` downloads a MongoDB server binary (about a minute). Works on Mac, Linux and Windows.

## Running

Terminal 1 (leave it running):

```bash
cd loadtest && npm run stack
```

Terminal 2:

| Command | What it simulates |
| --- | --- |
| `npm run rush` | Applicant deadline rush: ramps to 120 submissions/minute (2x the assumed real peak) with 3 files each, plus every read an applicant makes |
| `npm run rush:shared-ip` | The same rush with every applicant behind one IP (shared campus network) |
| `npm run review` | 30 admins working through 700 seeded applications, exactly like the dashboard does |
| `node run.js review --shared-ip` | The same with every admin behind one IP (the board reviewing together on one network) |
| `node run.js review --legacy-refetch` | The pre-fix dashboard, which re-downloaded every application after each status change |
| `npm run grading` | Case Night: 30 casers grading 200 applicants in their rooms at once (needs the grading backend, below) |
| `node run.js grading --shared-ip` | The same with every caser behind one IP |

Each run creates fresh test users (tokens last 1 hour) and fresh data, then prints a report and saves it to `.tmp/results/`. Tunables: `RATE` and `HOLD` (rush), `DURATION` (review), `GRADE_PACE` and `GRADED_APPLICANTS` (grading), `APPLICANTS`, `ADMINS`, `RESUME_KB` / `TRANSCRIPT_KB` / `IMAGE_KB`, `REVIEW_STATUS_CHANGES` (weekly projection, default 6000).

`npm run clean` deletes `.tmp/` (test data, uploaded fixture files, results).

## Grading scenario

Grading is not on `main` yet. Until it is, point the tests at a copy of a branch that has it (pull request #126), from the main project folder:

```bash
git worktree add --detach ../tcg-grading origin/feature/ss-recruitment-workflow
(cd ../tcg-grading/backend && npm ci)
```

Then set `LOADTEST_BACKEND_DIR` when starting the stack **and** when running the test:

```bash
cd loadtest
export LOADTEST_BACKEND_DIR="$PWD/../../tcg-grading/backend"   # set in both terminals
npm run stack      # terminal 1
npm run grading    # terminal 2
```

Once the grading code is on `main`, skip the setup and leave `LOADTEST_BACKEND_DIR` unset.

Each caser loads their rooms, opens each group, grades every applicant (about 1 in 8 is corrected), reloads the group to confirm the grades are still there, and then tries to grade another room's applicant, which must be refused. After the run, the database is checked: every applicant has exactly one saved grade matching the caser's final answer.

`GRADE_PACE` is the average number of seconds between a caser's grades (default 3). Use about 20 for a realistic Case Night, or 0 to save as fast as possible. With a short pace, expect the database operations rows to show FAIL against the free-tier limit.

## How it works

| File | Role |
| --- | --- |
| `stack.js` | Starts MongoDB (a one-member replica set from `mongodb-memory-server`, port 27018), the Auth emulator (9099) and the backend (5055) |
| `backend-entry.js` | Runs `backend/server.js` with test-only settings: local DB only, no AWS, emulator sign-ins, window forced open, no `.env` |
| `users.js` | Creates applicant and admin accounts in the emulator and their Admin records |
| `seed.js` | 700 realistic applications (full-length answers, status history, comments), or an empty collection for the rush |
| `monitor.js` | Samples DB operations/second, DB bytes in/out, backend CPU and memory (reported by the backend itself) every second |
| `k6/applicant-rush.js`, `k6/admin-review.js` | The traffic, mirroring the frontend's real request sequence |
| `k6/grading.js` | Casers grading on Case Night |
| `seed-grading.js`, `check-grades.js` | Sets up rooms, groups and casers; checks the saved grades afterwards |
| `lib/final-result.js` | What each test caser decides; `k6/grading.js` repeats the same rule, so change both together |
| `run.js` | Runs a scenario end to end and writes the report |

## Limits of the method

- The backend runs on this laptop's CPU and Node version, not Railway's; latency between Railway and Atlas isn't included.
- Uploads go to local disk, so S3 upload time isn't included in submit times.
- Operation counts come from MongoDB's own counters; Atlas counts similarly but not identically, so treat the ops/second figures as close estimates.
