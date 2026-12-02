# Mock round checklist (G-18)

One full practice round with the board, from Case Night through final interviews, before the recruitment Google Sheets are retired.

**Status: ready to schedule.** The rounds and grading system is on `main` (pull request #165). These steps have been checked against the board workflow in [`backend/docs/RECRUITMENT_RUNBOOK.md`](backend/docs/RECRUITMENT_RUNBOOK.md) and the release gates in [`backend/docs/INTEGRATION_RELEASE.md`](backend/docs/INTEGRATION_RELEASE.md), but have not been run in a deployed portal. Room and time emails (G-17) and status emails (D-5) are not built yet.

## Roles

| Role | Who | Does |
| --- | --- | --- |
| Run lead | | Runs the session and makes the go or no-go call with the board |
| Board member (super admin) | | Sets up rounds, publishes schedules, finalizes |
| Casers (at least 2, regular admins) | | Grade on their phones |
| Test applicants (at least 2 accounts) | | Check what applicants see |
| Note taker | | Records results and problems |

## 1. Ready to schedule

- [ ] The current `main` is deployed to a test environment, and the migration steps in `INTEGRATION_RELEASE.md` were followed
- [ ] The test environment has its **own database**, not production, and its database is a replica set (Atlas is)
- [ ] Applicants are made up, or have all applicant information removed
- [ ] The test environment cannot send email to real applicants
- [ ] Test applicant accounts can sign in
- [ ] The grading load test passes (`loadtest/`, `npm run grading`)
- [ ] The board, casers and date are confirmed
- [ ] The current Google Sheets stay in place as the fallback

## 2. Setup (day before)

- [ ] Build Case Night groups from the associate dashboard for the right cycle
- [ ] Create rooms for each time slot, with location, capacity and notes
- [ ] Turn on **Allow grading** for each caser and assign them to rooms
- [ ] Assign one caser to two rooms in the same time slot: a double-booking warning appears. Undo it.
- [ ] Place groups in rooms, and overfill one room: a full-room warning appears. Undo it.
- [ ] Open a group page: members, room, time, caser, notes and grading progress are correct

## 3. Case Night

- [ ] Before publishing, a test applicant sees no schedule
- [ ] Publish the schedule: each test applicant sees only their own time, room and group
- [ ] Casers sign in **on their phones** and see only their assigned rooms to grade
- [ ] Casers record Pass or Fail with notes; grades are still there after a refresh
- [ ] A caser corrects a grade, and the new grade is saved
- [ ] A caser cannot grade an applicant in another room
- [ ] One caser briefly loses connection while grading: note what happens and whether anything is lost
- [ ] The Progress tab flags an ungraded applicant and a split decision (needs a second grader, such as a super admin)
- [ ] Finalization is blocked while an applicant has no grade
- [ ] The finalization preview shows every status change correctly
- [ ] Finalize: statuses and status history are correct, and grades can no longer be changed

## 4. Final interviews

- [ ] Only Case Night passers can be scheduled
- [ ] Each interview group has one applicant
- [ ] Assign rooms and interviewers, then publish
- [ ] Applicants see the correct date, time (Pacific) and room
- [ ] Interviewers grade, then preview and finalize: results become Accepted or Rejected

## 5. Exports and emails

- [ ] CSV exports of rooms, groups, schedules and final results are correct (G-16)
- [ ] Publishing a schedule sends **no** email yet (G-17 is not built). Decide how applicants will be told their room and time, and write it down.
- [ ] A status change sends **no** email (D-5). Decide how applicants will hear their result.

## 6. Go or no-go

Retire the Google Sheets only if **all** of these are true:

- [ ] Every required step above passed
- [ ] The board has a plan for telling applicants their room, time and result, since the portal does not email them yet
- [ ] No grade was lost, duplicated or visible to someone who should not see it
- [ ] Casers could grade on their phones without help
- [ ] The board agrees to switch, and knows the fallback if the portal fails during a real round

| | |
| --- | --- |
| Date run | |
| Decision (go / no-go) | |
| Decided by | |

## Problems found

Open an issue or pull request for each problem. Don't put applicant information in them: this repository is public.

| Step | What happened | Blocks go? | Owner | Link |
| --- | --- | --- | --- | --- |
| | | | | |
