# Database Backups

Every night a Railway cron job takes a full copy of the app database, encrypts it, and saves it as one document in a separate `tcg_backups` database on the same cluster. Backups are kept for 30 days and then deleted automatically.

| | |
|---|---|
| **Schedule** | 10:00 UTC daily (about 2–3 AM Pacific) |
| **What's copied** | Every collection in the app database (see below) |
| **Encryption** | [age](https://age-encryption.org) public key. Only the offline private key can decrypt. |
| **Stored in** | `tcg_backups.db_backups`, same Atlas cluster |
| **Retention** | 30 days (TTL index on `createdAt`) |
| **Cost** | Free: about 1–2 MB per backup, about 45 MB for 30 of them |

Code: [scripts/backupDatabase.js](../scripts/backupDatabase.js) (the job), [scripts/restoreDatabase.js](../scripts/restoreDatabase.js) (list/download), [Dockerfile.backup](../Dockerfile.backup), [railway.backup.json](../railway.backup.json).

## What these backups do and don't protect against

They **do** cover a bad script, an accidental delete or bulk edit, or corrupted data. You can roll back to any night in the last 30 days.

They **don't** cover the Atlas cluster being deleted or the Atlas account being compromised. The backups live on the same cluster and would go with it. To guard against that, create a second free cluster and point the job at it (see [Moving backups to another cluster](#moving-backups-to-another-cluster)).

Uploaded files (resumes, transcripts, photos) are **not** in these backups. The database only stores links to them.

## What's in a backup

All collections in the app database:

- `applications`: name, email, phone, year, major, essay answers, case-night preferences, status and status history, admin comments, and file links
- `users`, `admins` (email, name, role, permissions, last login)
- `casegroupassignments`, `casegroupbackups`, `casegroupeditlogs`

This is applicant personal data, which is why each backup is encrypted before it's stored. Anyone who can read the database, including the app itself, still can't read the backups without the private key.

## One-time setup

### 1. Create the encryption key (do this offline)

```bash
brew install age
age-keygen -o tcg-db-backup.key
```

- The output line `Public key: age1...` is the **public key**. It goes into Railway and is safe to share.
- `tcg-db-backup.key` holds the **private key**. Store it in the club's password manager, shared with at least two officers, then delete the local file. **If this key is lost, every backup is unreadable.** Never put it in Railway, the repo, or Slack.

### 2. Create a database user for the job (MongoDB Atlas)

1. Go to **Database Access** → **Add New Database User**. Use password auth, username `backup-job`, and a generated password.
2. Under **Database User Privileges** → **Specific Privileges**, add:
   - `read` on the app database (the name in the production `MONGO_URI` path)
   - `readWrite` on `tcg_backups`
3. **Network Access** already allows Railway, because the backend connects from there.

The connection string for the job is the production `MONGO_URI` with this user's name and password swapped in. Keep the app database name in the path:
`mongodb+srv://backup-job:<password>@<cluster-host>/<app-db>?retryWrites=true&w=majority`

### 3. Create the Railway cron service

1. In the existing Railway project, go to **+ New** → **GitHub Repo** and pick this repository.
2. In the new service's **Settings**:
   - Name it `db-backup`.
   - **Root Directory**: `/backend`
   - **Config-as-code** → **Railway Config File**: `/backend/railway.backup.json`. This sets the Dockerfile build, the cron schedule and no restarts.
3. In **Variables**, add:

   | Variable | Value |
   |---|---|
   | `BACKUP_MONGO_URI` | Connection string from step 2 |
   | `BACKUP_ENCRYPTION_PUBLIC_KEY` | The `age1...` public key from step 1 |
   | `BACKUP_HEARTBEAT_URL` | *(optional)* see step 4 |
   | `BACKUP_DB_NAME` | *(optional)* defaults to `tcg_backups` |
   | `BACKUP_TIMEOUT_SECONDS` | *(optional)* defaults to `600` |

4. Deploy, then trigger a manual run and check that the logs show `Backup <id> saved to tcg_backups.db_backups: ...`.

Set these variables **only on the backup service**. The main backend doesn't need them.

### 4. (Optional) Get alerted when a backup is missed

Railway marks a failed run, but nobody will notice unless they look. For an email when a backup *doesn't* happen:

1. Create a free check at [healthchecks.io](https://healthchecks.io) with period 1 day and grace 2 hours.
2. Put its ping URL in `BACKUP_HEARTBEAT_URL`. The job pings it only after a successful save.

## Restoring

**Always restore into a scratch database first**, check it, then decide what to copy back.

You need: the private key (from the password manager), `age` and MongoDB Database Tools (`brew install age mongodb-database-tools`), and a connection string that can read `tcg_backups` and write to the target database.

```bash
cd backend
export BACKUP_MONGO_URI="mongodb+srv://<user>:<password>@<cluster-host>/<app-db>"

# 1. See what's available
node scripts/restoreDatabase.js --list

# 2. Download one (encrypted; the checksum is verified)
node scripts/restoreDatabase.js --download latest --out backup.age
#   or: --download <id from the list>

# 3. Decrypt and restore into <app-db>_restore
age -d -i tcg-db-backup.key backup.age \
  | mongorestore --uri="$BACKUP_MONGO_URI" --archive --gzip \
      --nsFrom='<app-db>.*' --nsTo='<app-db>_restore.*'
```

Then compare document counts between `<app-db>` and `<app-db>_restore` in Atlas, and look at the records you care about.

To replace production with the backup, use the same command without `--nsFrom/--nsTo` and with `--drop`. This **overwrites live data**, so only do it deliberately, with the app paused if possible. Afterwards, delete the `_restore` database and the `backup.age` file, and lock the key away again.

**Restore drill:** do a scratch restore once per recruiting cycle. A backup nobody has tested might not work.

## Testing locally with Docker

This runs the real job against a throwaway Mongo container and doesn't touch Atlas:

```bash
cd backend
docker network create bk-net
docker run -d --rm --name bk-mongo --network bk-net -p 27099:27017 mongo:7
docker build -f Dockerfile.backup -t tcg-backup .
docker run --rm tcg-backup age-keygen          # throwaway key: note the public key
docker run --rm --network bk-net \
  -e BACKUP_MONGO_URI=mongodb://bk-mongo:27017/tcg \
  -e BACKUP_ENCRYPTION_PUBLIC_KEY=age1... tcg-backup
BACKUP_MONGO_URI=mongodb://localhost:27099/tcg node scripts/restoreDatabase.js --list
docker stop bk-mongo && docker network rm bk-net
```

Unit tests: `npx jest __tests__/backupDatabase.test.js`.

## Troubleshooting

| Log message | Fix |
|---|---|
| `BACKUP_MONGO_URI must include the app database name in its path` | Add `/<app-db>` after the host in the connection string |
| `mongodump exited with code 1: ... authentication failed` / `not authorized` | Check the `backup-job` password and its two privileges (step 2) |
| `timed out after 600s` | Atlas unreachable or very slow. Check Atlas status and network access. |
| `over the ... document limit` | The database outgrew 15 MB compressed. Switch storage to GridFS. |
| `Checksum mismatch` (restore) | That backup is corrupt. Try the previous night's. |

## Moving backups to another cluster

To also survive losing the production cluster, create a free M0 cluster in a **separate Atlas project** (ideally owned by a different officer). The job currently reads and writes through one connection string. Adding a separate `BACKUP_TARGET_URI` for the destination is a small change to `saveBackup` in `scripts/backupDatabase.js`.
