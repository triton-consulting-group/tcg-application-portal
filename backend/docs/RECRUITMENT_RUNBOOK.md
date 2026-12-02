# Board recruitment runbook

Use this with two named club service owners and the [release procedure](INTEGRATION_RELEASE.md). Test with synthetic applicants before opening a real cycle.

1. **Prepare the cycle.** A super admin opens `/admin/settings`, chooses the active cycle ID and display name, checks Pacific opening/deadline times, Case Night slots and form wording, and publishes the settings. Use a new cycle ID for new recruitment; do not reuse the prior cycle. Check an applicant sign-in, submission, confirmation and own-application view.
2. **Prepare reviewers.** In `/admin`, verify active admins, their permissions and `canGrade`. Assign casers/interviewers to their rooms. Confirm double-booking and capacity warnings deliberately. Test one account with general viewing disabled: it must see only assigned applicants when grading.
3. **Build Case Night.** Choose the cycle, preview/build groups and resolve unassigned applicants and availability warnings. Create rooms in the matching slots and place each group. Check group details and notes. Export a schedule for reconciliation.
4. **Publish the schedule.** Confirm every active group has the correct room and time, then publish. Applicants can see only their own published schedule. Publication emails (G-17) are still outstanding; a published schedule currently appears in the portal without automatically emailing it.
5. **Grade on phones.** Casers open My room/group, save Pass/Fail and notes, refresh and check persistence. Use the Progress tab for missing grades and split decisions. Other evaluators' results stay blind until the caser submits their own. Resolve errors before continuing.
6. **Finalize Case Night.** The board reviews the preview and explicitly chooses a Pass/Fail decision for every assigned applicant. Check the complete preview, then finalize. This changes application statuses and locks the round's grades atomically. A stale preview requires reloading and reviewing again.
7. **Run final interviews.** Schedule only passers from finalized Case Night, one applicant per interview group. Assign rooms/interviewers, publish, grade and finalize using the same workflow. Export rooms, groups, schedules and final results.
8. **Communicate and close.** Confirmation mail is implemented. Board-reviewed status email templates/sending (D-5) and publication emails (G-17) remain separate work; do not assume a status change sends an email. Reconcile exports and record the full board mock before retiring the Sheets (G-18).

If a save fails, retain the page and retry after checking the error. Do not bypass grade locks through raw database edits or portal restores. The owner can restore an encrypted backup to an isolated database for investigation. Pause writes before a production recovery or retention purge. Record only counts and identifiers in the operational log; keep applicant data and recovery keys in club-controlled private storage.

The board/faculty advisor must approve retention before the owner runs the dry-run-and-confirm purge. At the end of recruitment, deactivate outgoing reviewers and complete the [yearly handover](YEARLY_HANDOVER.md).
