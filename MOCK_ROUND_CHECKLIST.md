# Mock round checklist (G-18)

One full practice round with the board, from Case Night through final interviews, before the recruitment Google Sheets are retired.

**Status: not ready to run.** The rounds and grading system is not on `main`. These steps follow the walkthrough in draft pull request #126 (as of November 30, 2026) and have not been run in a deployed portal. Check them against the merged version first.

## Roles

| Role | Who | Does |
| --- | --- | --- |
| Run lead | | Runs the session and makes the go or no-go call with the board |
| Board member (super admin) | | Sets up rounds, publishes schedules, finalizes |
| Casers (at least 2, regular admins) | | Grade on their phones |
| Test applicants (at least 2 accounts) | | Check what applicants see |
| Note taker | | Records results and problems |

## 1. Ready to schedule

- [ ] Rounds and grading code is merged and deployed to a test environment
- [ ] The test environment has its **own database**, not production, and its database is a replica set (Atlas is)
- [ ] Applicants are made up, or have all applicant information removed
- [ ] The test environment cannot send email to real applicants
- [ ] Test applicant accounts can sign in
- [ ] The grading load test passes (`loadtest/`, `npm run grading`, pull request #141)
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
- [ ] The progress board flags an ungraded applicant and a split decision (needs a second grader, such as a super admin)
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

Only if merged by then.

- [ ] CSV exports of rooms, groups, schedules and results are correct (G-16)
- [ ] Room and time emails reach test addresses only, with correct details (G-17)

## 6. Go or no-go

Retire the Google Sheets only if **all** of these are true:

- [ ] Every required step above passed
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
