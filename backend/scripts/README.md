# Backend scripts

Run from `backend/`, for example `node scripts/createSuperAdmin.js`.

**Before running any script, check which database `MONGO_URI` points to.** Many scripts change or delete records. Read a script before you run it, and never run test data scripts against production. Exports contain applicant data.

## Admins

| Script | What it does |
| --- | --- |
| `createSuperAdmin.js <email> "<Full Name>"` | Creates or updates a super admin |
| `createRegularAdmin.js <email> "<Full Name>"` | Creates a regular admin. Always give both: without them it uses a placeholder account. |
| `addAdmins.js`, `addSuperAdmins.js` | Add admins from a roster file. Copy `admin-roster.example.json` to `admin-roster.local.json` (ignored by Git). |
| `checkProductionAdmins.js`, `testRegularAdmin.js` | List admins and permissions. The first reads `production.env`. |

## Case groups and exports

| Script | What it does |
| --- | --- |
| `assignCaseGroups.js` | Builds case groups. Preview only unless you add `--apply`. |
| `exportCaseGroups.js` | Exports case groups to CSV |
| `exportAllApplicants.js` | Exports all applications |

## Managing applications

`deleteApplication.js`, `deleteDuplicateApplications.js` (supports `--dry-run`), `detectDuplicateNames.js`, `checkApplications.js`

## One-time data fixes

`addStatusHistory.js`, `fixStatusHistory.js`, `fixBrokenFileLinks.js`, `fixCaseNightPreferences.js`, `fixScalingTestData.js`, `migrateToS3.js`

These were written for past data problems. Don't run them unless you know the problem applies.

## Test data and connection checks

| Script | What it does |
| --- | --- |
| `generateTestApplications.js`, `populate5Applicants.js`, `populateTestData.js` | Add made-up applications. `populateTestData.js` first deletes records with `@test.com` emails. |
| `verifyTestApplications.js` | Shows application counts |
| `testS3Basic.js`, `testS3Config.js`, `testS3Connection.js` | Check S3 settings |
| `testProductionAPI.js` | Checks that the deployed site responds |
| `testEmail.js` | Checks email settings and sends a test email to `TEST_EMAIL` |
