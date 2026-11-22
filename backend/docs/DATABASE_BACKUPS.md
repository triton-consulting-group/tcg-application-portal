# Database Backups

The backend backs up the whole app database every night, encrypts each backup, and stores it in a separate `tcg_backups` database on the same cluster. Super admins manage everything from **Associate page → Backups** (`/admin/backups`): the schedule, manual backups, browsing a decrypted backup, and restoring individual records with undo.

| | |
|---|---|
| **Schedule** | Nightly at a time set in the portal (default 02:00 Pacific). Can be stopped and started. |
| **Manual** | "Back up now", or a one-off at a chosen time (up to 30 days ahead) |
| **What's copied** | Every collection in the app database, with its indexes |
| **Encryption** | [age](https://age-encryption.org) public key. The server never has the private key and can't read backups. |
| **Stored in** | `tcg_backups.db_backups` on the same Atlas cluster |
| **Retention** | Backups 30 days; jobs and the activity log 90 days (deleted automatically) |
| **Cost** | Free: about 150–200 KB per backup for ~400 applications |
| **Who** | Super admins only (portal and API) |

## How it works

```
nightly / "back up now" / one-off
        │  (scheduler inside the backend, checks every minute)
        ▼
read every collection ──► gzip JSON ──► encrypt to PUBLIC key ──► tcg_backups.db_backups
                                                                     │
browser: download ──► decrypt with PRIVATE key (in the browser only) ┘
        ──► search ──► compare with live record ──► restore record / fields / comments
                                                     │
server: checks the record matches the backup's fingerprint list, then writes it
```

- **Scheduler.** Runs inside the backend; there is no separate cron service. If the server was down at the scheduled time, it catches up when it next starts that day. With several server instances, each job still runs once.
- **Fingerprints.** Each backup stores a sha256 hash of every restorable record, unencrypted. The browser sends back the exact record text, and the server accepts it only if the hash matches. This proves the record came from that backup, even though the server can't decrypt it.
- **No silent overwrites.** A restore only goes through if the live record is still exactly what the admin previewed. Otherwise you get "changed since you previewed it".
- **Undo.** Every restore saves the version it replaced, **encrypted with the public key**. Undo decrypts it in the browser and the server checks its hash. Undo is refused if the record changed again after the restore.

Code:
- [services/dbBackups/](../services/dbBackups/): format, crypto, store, scheduler, createBackup, restore
- [routes/backups.js](../routes/backups.js): the API at `/api/admin/backups`
- Frontend: [frontend/src/Pages/Backups/](../../frontend/src/Pages/Backups/), plus [backupCrypto.js](../../frontend/src/utils/backupCrypto.js) and [backupRecords.js](../../frontend/src/utils/backupRecords.js)
- CLI: [scripts/backupDatabase.js](../scripts/backupDatabase.js) and [scripts/restoreDatabase.js](../scripts/restoreDatabase.js)

## What these backups do and don't protect against

They **do** cover:
- a bad script, an accidental delete or bulk edit, or corrupted data
- rolling back any application, user or case group assignment to any backup in the last 30 days, in whole or field by field

They **don't** cover the Atlas cluster being deleted or the Atlas account being compromised. The backups live on the same cluster. To guard against that, store backups in a second free cluster (see [Moving backups to another cluster](#moving-backups-to-another-cluster)).

Uploaded files (resumes, transcripts, photos) are **not** in these backups. The database only stores links to them.

## What's in a backup

Every collection in the app database, including any added later. Today that's:
- `applications` (applicant details, essays, status, status history, admin comments, file links)
- `users`
- `admins`
- `casegroupassignments`, `casegroupbackups`, `casegroupeditlogs`

This is applicant personal data, which is why it's encrypted before it's stored. Anyone who can read the database, including the app itself, still can't read a backup without the private key.

**Restorable from the portal:** applications, case group assignments and users. **Admins are deliberately not restorable**, so a restore can't give back access that was removed; manage admins on the Manage Admins page. Everything is still in the backup for a full restore.

## One-time setup

### 1. Create the encryption key (do this offline)

```bash
brew install age
age-keygen -o tcg-db-backup.key
```

- The `Public key: age1...` line is the **public key**. It goes on the server and is safe to share.
- `tcg-db-backup.key` is the **private key**:
  - Store it in the club's password manager, shared with at least two officers, then delete the local file.
  - **If it's lost, every backup is unreadable.**
  - Never put it on the server, in the repo, or in Slack.

### 2. Configure the backend (Railway → backend service → Variables)

| Variable | Value |
|---|---|
| `BACKUP_ENCRYPTION_PUBLIC_KEY` | The `age1...` public key. **Required.** Backups stay off until it's set (the server logs "Database backups are off"). |
| `BACKUP_HEARTBEAT_URL` | *(optional)* healthchecks.io ping URL; see step 4 |
| `BACKUP_DB_NAME` | *(optional)* defaults to `tcg_backups` |
| `BACKUP_SCHEDULER_DISABLED` | *(optional)* `true` stops this server instance from running backups |

No extra database user is needed; backups use the backend's existing connection. The backend's database user must be able to read and write `tcg_backups`.

### 3. Make sure the backend doesn't sleep

The scheduler runs inside the backend, so Railway's **Serverless / App Sleeping** setting must be **off** for the backend service. If it sleeps, nightly backups only happen when someone visits. The portal shows a "No backup in the last 26 hours" warning if that happens.

### 4. (Optional) Get alerted when a nightly backup is missed

1. Create a free check at [healthchecks.io](https://healthchecks.io) with period 1 day and grace 2 hours.
2. Put its ping URL in `BACKUP_HEARTBEAT_URL`. The server pings it after each successful nightly backup, and healthchecks.io emails you when a ping doesn't arrive.

### 5. Check it works

Open **Backups → Schedule** as a super admin:
- It should say nightly backups are on.
- Click **Back up now**. The job should show `succeeded` within seconds.
- Then try opening that backup on the Browse & restore tab with the private key.

## Using the Backups page

| Tab | What you can do |
|---|---|
| **Schedule** | Stop or start nightly backups and change their time (Pacific). **Back up now** with an optional note. Schedule a one-off for later. See recent jobs, failures and pending runs, and cancel pending ones. Stopping nightly backups doesn't cancel one-offs. |
| **Backups** | Every stored backup: when, type, who, note, size, record counts, and when it will be deleted. **Download encrypted** saves the file for offline use. **Open** takes you to Browse & restore. |
| **Browse & restore** | Paste the private key or choose the key file to unlock the opened backup. Then search applications (name, email, phone, any text, status), case group assignments or users, and pick a record to compare with the live version. |
| **Activity** | Who changed the schedule, requested, canceled or downloaded backups, and every restore with its reason. **Undo** any restore here. Undo needs a backup unlocked in this session, because the replaced version is stored encrypted. |

**About the key:**
- It's only used inside your browser and is never sent to the server.
- It's forgotten when you click **Lock backup**, leave the page, or after 15 idle minutes.
- Use the page on a trusted computer, and lock it when you step away.

### Restoring a record

1. On Browse & restore, find the record and click it. Changed fields are highlighted.
2. Choose what to bring back:
   - **Restore selected:** tick individual fields (for example `status`) and/or individual missing comments or status-history entries. Everything else stays as it is now.
   - **Restore whole record:** replace the live record with the backup version.
   - **Re-create record:** shown when the record was deleted.
3. Give a reason (it's kept in the activity log) and confirm.
4. Changed your mind? Use **Activity → Undo**.

**Things the page will stop you from doing:**
- **The record changed since you opened it:** reload and look again.
- **Re-creating a deleted application** when a new application now uses the same unique value (such as the same email): resolve the duplicate first.
- **Restoring a kind of record the app no longer stores** (a retired collection): it won't be brought back.
- **A whole-record restore that would remove fields added since the backup** (for example after a schema change): the confirmation lists those fields. Usually restore just the fields you need instead.

## Full database restore (disaster recovery)

For restoring everything, not single records, use the command line. You need:
- the private key
- `npm install` in `backend/`
- a connection string that can read `tcg_backups` and write the target database

```bash
cd backend
export MONGO_URI="mongodb+srv://<user>:<password>@<cluster-host>/<app-db>"

# 1. See what's available
node scripts/restoreDatabase.js --list

# 2. Download one (encrypted; the checksum is verified)
node scripts/restoreDatabase.js --download latest --out backup.age    # or --download <id>

# 3. Decrypt on this machine and copy every collection and index into <app-db>_restore
node scripts/restoreDatabase.js --restore-file backup.age --key tcg-db-backup.key
```

Notes:
- The restore refuses to write into a database that isn't empty. Choose a name with `--target-db <name>`, or pass `--drop` to replace the collections being restored.
- **Check the scratch copy first**, by comparing counts in Atlas or Compass, before deciding what to copy back.
- To replace production entirely, use `--target-db <app-db> --drop`. This **overwrites live data**, so only do it deliberately, ideally with the app paused.
- Afterwards, delete the scratch database and `backup.age`, and lock the key away again.

You can also decrypt with the `age` tool directly: `age -d -i tcg-db-backup.key backup.age | gunzip` prints the backup as JSON.

To take a backup from the command line (for example before a risky script), run `node scripts/backupDatabase.js --note "before cleanup"`. It needs `MONGO_URI` and `BACKUP_ENCRYPTION_PUBLIC_KEY`.

**Restore drill:** once per recruiting cycle, open a backup in the portal and do a full CLI restore into a scratch database. A backup nobody has tested might not work.

## For developers

- **API:** `/api/admin/backups/*`, super admins only, never cached, rate-limited per account. Endpoints:
  - `status`, `settings` (GET/PUT)
  - `jobs` (GET/POST), `jobs/:id` (DELETE)
  - `GET /` (list), `:id/download`
  - `live/:collection/:id`, `restore`
  - `activity`, `activity/:id/previous`, `activity/:id/undo`
- **Backup format (`ejson-gzip+age`):** `{ version: 1, meta: { createdAt, sourceDb, counts, indexes }, collections: { name: [canonical Extended JSON string per record] } }`, gzipped, then age-encrypted.
- **Making another collection restorable:** add it to `RESTORABLE_COLLECTIONS` in `services/dbBackups/format.js` and to `RESTORABLE` in `frontend/src/utils/backupRecords.js`. If it has arrays of subdocuments that should be restorable item by item, add them to `ITEM_ARRAYS` (also on both sides). New collections are always *backed up* automatically; this list only controls portal restores. Think twice before making permission-like data (admins, grading) restorable.
- **Tests:**
  - Run them with `npm test` in `backend/` and `frontend/`.
  - Backend tests that need a real MongoDB run only when `BACKUP_TEST_MONGO_URI` is set, for example to a throwaway Docker container: `docker run -d --rm -p 27099:27017 mongo:7`, then `BACKUP_TEST_MONGO_URI=mongodb://localhost:27099 npx jest`. Each run uses fresh databases and drops them.
  - Real encryption is tested in a child Node process, because Jest can't load the ESM-only `age-encryption` package. The age CLI interop test runs only if `age` is installed.
- **Node:** needs Node 18 or newer (global `fetch`, `AbortSignal.timeout`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Server log "Database backups are off: BACKUP_ENCRYPTION_PUBLIC_KEY is not set" | Set the public key on the backend (setup step 2) |
| "No backup in the last 26 hours" on the Schedule tab | Check Recent jobs for a failed job and its error. Check the backend isn't sleeping (step 3) and is running. |
| Job failed: "Interrupted (server restarted or timed out)" | The server restarted mid-backup. Click **Back up now**. |
| "over the ... document limit" | The database outgrew 15 MB compressed. Switch storage to GridFS. |
| "That private key isn't valid" / "Couldn't decrypt: wrong key" | Use the key matching the server's public key, copied in full (it starts with `AGE-SECRET-KEY-1`) |
| "This record changed since you previewed it" | Someone edited it meanwhile. Reload the comparison and try again. |
| "This record changed after the restore, so it can't be undone safely" | Restore the version you want from a backup instead |
| `Checksum mismatch` (CLI) | That backup is corrupt. Try the previous one. |

## Moving backups to another cluster

To also survive losing the production cluster, create a free M0 cluster in a **separate Atlas project** (ideally owned by a different officer). Then point the backups store at it: `getBackupDb` in `services/dbBackups/store.js` currently uses the app's connection. Giving it its own client from a new `BACKUP_TARGET_URI` variable is a small change.
