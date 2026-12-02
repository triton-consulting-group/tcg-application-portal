# Database Backups

The primary nightly disaster-recovery backup is the encrypted offsite workflow in `.github/workflows/portal-backups.yml` and `ops/backup/backup-production.sh`. Configure and rehearse that workflow before release. The portal also supports encrypted snapshots in a separate `tcg_backups` database on the same cluster. Super admins can make manual snapshots, browse them locally in the browser and restore eligible records with undo at **Associate page → Backups** (`/admin/backups`).

| | |
|---|---|
| **Schedule** | Portal snapshot scheduling is off by default. It can be explicitly enabled at a chosen time (default 02:00 Pacific). The offsite nightly workflow is separate. |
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
        ──► search ──► compare with live record ──► restore record / fields / list items
                                                     (plus any linked records, all together)
                                                     │
server: checks the record matches the backup's fingerprint list, then writes it
```

- **Scheduler.** Runs inside the backend; there is no separate cron service. If the server was down at the scheduled time, it catches up when it next starts that day. With several server instances, each job still runs once.
- **Fingerprints.** Each backup stores a sha256 hash of every record of every collection, unencrypted, in `tcg_backups.db_backup_manifests` (one small document per record, deleted with the backup). The browser sends back the exact record text, and the server accepts it only if the hash matches. This proves the record came from that backup, even though the server can't decrypt it.
- **Atomic restores.** Every eligible restore and undo, including a single record, requires a replica-set transaction and writes an append-only audit event in that same transaction. A failed audit write rolls back the mutation.
- **No silent overwrites.** A restore only goes through if the live record is still exactly what the admin previewed. Otherwise you get "changed since you previewed it".
- **Checked against today's rules.** Before writing, each restored record is checked against the app's current model for its collection, if it has one: required fields and other validation rules. A restore that would leave a record the current app rejects (for example an application from before cycles existed, which has no `cycle`) needs explicit confirmation, because the app may reject it or refuse to start. Problems the live record already had don't count.
- **Undo.** Every restore saves the version it replaced, **encrypted with the public key**. Undo decrypts it in the browser and the server checks its hash. Undo is refused if the record changed again after the restore.

Code:
- [services/dbBackups/](../services/dbBackups/): format, crypto, store, scheduler, createBackup, restore
- [routes/backups.js](../routes/backups.js): the API at `/api/admin/backups`
- Frontend: [frontend/src/Pages/Backups/](../../frontend/src/Pages/Backups/), plus [backupCrypto.js](../../frontend/src/utils/backupCrypto.js) and [backupRecords.js](../../frontend/src/utils/backupRecords.js)
- CLI: [scripts/backupDatabase.js](../scripts/backupDatabase.js) and [scripts/restoreDatabase.js](../scripts/restoreDatabase.js)

## What these backups do and don't protect against

They **do** cover:
- a bad script, an accidental delete or bulk edit, or corrupted data
- recovering eligible application records from the last 30 days, whole or field by field, after checking the preview

They **don't** cover the Atlas cluster being deleted or the Atlas account being compromised. The backups live on the same cluster. To guard against that, store backups in a second free cluster (see [Moving backups to another cluster](#moving-backups-to-another-cluster)).

Uploaded files (resumes, transcripts, photos) are **not** in these backups. The database only stores links to them.

## What's in a backup

Every collection in the app database, including any added later. Today that's:
- `applications` (applicant details, essays, status, status history, admin comments, file links)
- `users`
- `admins`
- `casegroupassignments`, `casegroupbackups`, `casegroupeditlogs`

This is applicant personal data, which is why it's encrypted before it's stored. Anyone who can read the database, including the app itself, still can't read a backup without the private key.

**Protected records:** the portal cannot restore or undo raw changes to audit logs, admins, users, settings, rounds, groups, rooms, evaluations, legacy group records, recovery archives or file-cleanup jobs. Use the dedicated management workflow, or the offline disaster-recovery procedure. Application restores cannot change the owner or cycle, or bypass evaluations and finalized rounds. These checks also apply to undo and cannot be overridden by schema-mismatch confirmation.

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

No extra database user is needed; backups use the backend's existing connection. The backend's database user must be able to read and write `tcg_backups`. To check, run `MONGO_URI="<production connection string>" node scripts/checkBackupAccess.js` in `backend/`. It's read-only and prints whether that user can write `tcg_backups`, and what to change in Atlas if not.

### 3. Make sure the backend doesn't sleep

The scheduler runs inside the backend, so Railway's **Serverless / App Sleeping** setting must be **off** for the backend service. If it sleeps, nightly backups only happen when someone visits. The portal shows a "No backup in the last 26 hours" warning if that happens.

### 4. (Optional) Get alerted when a nightly backup is missed

1. Create a free check at [healthchecks.io](https://healthchecks.io) with period 1 day and grace 2 hours.
2. Put its ping URL in `BACKUP_HEARTBEAT_URL`. The server pings it after each successful nightly backup, and healthchecks.io emails you when a ping doesn't arrive.

### 5. Check it works

Open **Backups → Schedule** as a super admin:
- Portal snapshot scheduling starts off. Keep it off when the offsite workflow is the nightly backup; enable an additional snapshot schedule only deliberately.
- Click **Back up now**. The job should show `succeeded` within seconds.
- Then try opening that backup on the Browse & restore tab with the private key.

## Using the Backups page

| Tab | What you can do |
|---|---|
| **Schedule** | Stop or start nightly backups and change their time (Pacific). **Back up now** with an optional note. Schedule a one-off for later. See recent jobs, failures and pending runs, and cancel pending ones. Stopping nightly backups doesn't cancel one-offs. |
| **Backups** | Every stored backup: when, type, who, note, size, record counts, and when it will be deleted. **Download encrypted** saves the file for offline use. **Open** takes you to Browse & restore. |
| **Browse & restore** | Paste the private key or choose the key file to unlock the opened backup. Then pick any kind of record in the backup, search it (any text; a status filter appears where records have statuses), and pick a record to compare with the live version. |
| **Activity** | Who changed the schedule, requested, canceled or downloaded backups, and every restore with its reason. **Undo** any restore here. Undo needs a backup unlocked in this session, because the replaced version is stored encrypted. |

**About the key:**
- It's only used inside your browser and is never sent to the server.
- It's forgotten when you click **Lock backup**, leave the page, or after 15 idle minutes.
- Use the page on a trusted computer, and lock it when you step away.

### Restoring a record

1. On Browse & restore, find the record and click it. Changed fields are highlighted. Fields inside nested documents (for example single permissions inside `permissions`) get their own indented rows.
2. Choose what to bring back:
   - **Restore selected:** tick eligible fields or items from lists such as comments. Protected collection, application ownership, evaluation and finalization checks still apply. Everything else stays as it is now.
   - **Restore whole record:** replace the live record with the backup version.
   - **Re-create record:** shown when the record was deleted.
3. **Linked records:** if the record points to other records that are missing from the live database, they're listed under "Linked records", following the chain (an evaluation → its group → the group's room). Missing records that point to this one are listed too. Records it points to start ticked. Everything ticked is restored together, or nothing is.
4. Give a reason (it's kept in the activity log) and confirm.
5. Changed your mind? Use **Activity → Undo**. It undoes everything that restore did, together.

**Things the page will stop you from doing:**
- **The record changed since you opened it:** reload and look again.
- **Re-creating a deleted application** when a new application now uses the same unique value (such as the same email): resolve the duplicate first.
- **Restoring a kind of record the app no longer stores** (a retired collection): you're asked to confirm first, because it re-creates that collection.
- **A database without transactions:** portal restore and undo require a replica set, even for one record, so the audit entry commits atomically. Atlas supports this; a standalone local MongoDB does not.
- **A whole-record restore that would remove fields added since the backup** (for example after a schema change): the confirmation lists those fields. Usually restore just the fields you need instead.
- **A restore that breaks the app's current data rules** (for example a required field missing): the page lists each problem and asks before restoring anyway. Restoring only the fields you need usually avoids it.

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
- **Backups made before a data migration** (for example before cycles were added) restore the data as it was then. The server refuses to start on such a database until you run the migration scripts again, as it tells you on startup. Do that before pointing the app at the restored database.
- Afterwards, delete the scratch database and `backup.age`, and lock the key away again.

You can also decrypt with the `age` tool directly: `age -d -i tcg-db-backup.key backup.age | gunzip` prints the backup as JSON.

To take a backup from the command line (for example before a risky script), run `node scripts/backupDatabase.js --note "before cleanup"`. It needs `MONGO_URI` and `BACKUP_ENCRYPTION_PUBLIC_KEY`.

**Restore drill:** once per recruiting cycle, open a backup in the portal and do a full CLI restore into a scratch database. A backup nobody has tested might not work.

## For developers

- **API:** `/api/admin/backups/*`, super admins only, never cached, rate-limited per account. Endpoints:
  - `status`, `settings` (GET/PUT)
  - `jobs` (GET/POST), `jobs/:id` (DELETE)
  - `GET /` (list), `:id/download`
  - `live/:collection?id=<key>` (also `live/:collection/:id` for ObjectIds), `restore` (`{ backupId, reason, records: [...], allowNewCollections? }`)
  - `activity`, `activity/:id/previous`, `activity/:id/undo`
- **Backup format (`ejson-gzip+age`):** `{ version: 1, meta: { createdAt, sourceDb, counts, indexes }, collections: { name: [canonical Extended JSON string per record] } }`, gzipped, then age-encrypted.
- **Record ids:** records are identified by a key: the hex string for ObjectIds, or the canonical Extended JSON of any other `_id` (for example `"global"` with quotes, or `{"$numberInt":"7"}`).
- **New collections and fields need no backup changes.** Every collection is backed up and fingerprinted. Restore eligibility is enforced in `services/dbBackups/restorePolicy.js`. Any new authority, audit or lock-bearing collection must be added to that policy. A friendlier label can be added to `COLLECTION_LABELS` in `frontend/src/utils/backupRecords.js`.
- **Restores write directly to MongoDB**, so the restore policy explicitly protects model invariants and writes an audit entry within the MongoDB transaction. Mongoose validation also checks the resulting record. The encrypted undo/activity data is stored in the snapshot database; the immutable mutation audit stays in the app database.
- **Starting:** `server.js` calls `startBackupSchedulerOnConnect()`, which starts the scheduler once the default Mongoose connection is open. It doesn't depend on how or where `connectDB()` is called.
- **Tests:**
  - Run them with `npm test` in `backend/` and `frontend/`.
  - Backend tests that need a real MongoDB run only when `BACKUP_TEST_MONGO_URI` is set. Use a throwaway single-node replica set, so multi-record transactions are tested too:
    ```bash
    docker run -d --rm --name bk-rs -p 27098:27098 mongo:7 --replSet rs0 --port 27098 --bind_ip_all
    docker exec bk-rs mongosh --port 27098 --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27098"}]})'
    BACKUP_TEST_MONGO_URI=mongodb://localhost:27098 npx jest
    ```
    Each run uses fresh databases and drops them.
  - Real encryption is tested in a child Node process, because Jest can't load the ESM-only `age-encryption` package. The age CLI interop test runs only if `age` is installed.
- **Node:** the backend runs on Node 22 (`engines` in `backend/package.json`, which Railway uses to pick the version). The encryption library needs Node 18 or newer; on Node 16 every backup fails.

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
| "Restoring several records together needs a database that supports transactions" | Use Atlas (or a replica set), or restore the records one at a time |
| `Checksum mismatch` (CLI) | That backup is corrupt. Try the previous one. |

## Moving backups to another cluster

To also survive losing the production cluster, create a free M0 cluster in a **separate Atlas project** (ideally owned by a different officer). Then point the backups store at it: `getBackupDb` in `services/dbBackups/store.js` currently uses the app's connection. Giving it its own client from a new `BACKUP_TARGET_URI` variable is a small change.
