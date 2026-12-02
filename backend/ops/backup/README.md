# Portal database backups (P-3)

The nightly workflow writes a compressed, encrypted MongoDB archive to the club's backup bucket. It dumps the configured portal database, including indexes. The workflow encrypts the stream with the club's public RSA recipient certificate using CMS AES-256-GCM and an RSA-OAEP key envelope. The restore private key stays with the club's recovery owners.

## Enable the nightly run

Use a database account with read access to the portal database. Configure a GitHub `tcg-backups` environment with the following values. Grant its AWS OIDC role permission to write the `recruitment/` prefix in the backup bucket. Scope the role trust to this repository's backup environment. The club controls retention in the bucket's lifecycle settings.

| Name | GitHub setting | Value |
| --- | --- | --- |
| `TCG_BACKUP_MONGO_URI` | Environment secret | Read-only MongoDB connection URI |
| `TCG_BACKUP_DATABASE` | Environment variable | Portal database name |
| `TCG_BACKUP_BUCKET` | Environment variable | Destination S3 bucket name |
| `TCG_BACKUP_REGION` | Environment variable | AWS region |
| `TCG_BACKUP_ROLE_ARN` | Environment variable | AWS role assumed by the backup job |
| `TCG_BACKUP_CERT_PEM` | Environment variable | PEM-encoded RSA public recipient certificate |
| `TCG_BACKUPS_ENABLED` | Repository variable | Set to `true` after validating the recovery key and running a restore drill |

The default-branch job runs at 09:27 UTC and can also be started manually. The runner needs network access to the database. A running logical dump can span concurrent writes, so use Atlas point-in-time snapshots when recovery must reproduce one transaction-consistent instant.

## Verify recovery

Run `bash backend/ops/backup/restore-drill.sh` on a machine with Docker and OpenSSL 3. The drill seeds one synthetic document and a named index inside a disposable MongoDB container, encrypts a dump, decrypts and verifies it, restores into a second database, checks the document and index, and removes the container. The container has no published ports. The pull-request job runs this drill with a temporary recovery key.

To verify a real backup, a recovery owner should download one encrypted object to an access-controlled temporary directory. Decrypt into a permission-restricted file and check that the command succeeds before restoring. The following restore targets a fresh, isolated local database, with the namespace remapped:

```sh
umask 077
openssl cms -decrypt -binary -inform DER -in portal.archive.gz.cms \
  -recip restore-recipient.pem -inkey offline-recovery.key -out verified.archive.gz &&
mongorestore --uri mongodb://127.0.0.1:27017 --stopOnError --gzip --archive=verified.archive.gz \
  --nsInclude='PORTAL_DATABASE.*' --nsFrom='PORTAL_DATABASE.*' --nsTo='tcg_restore_drill.*'
```

Replace `PORTAL_DATABASE` with the source database name. Compare collection counts, indexes and a known record against a trusted reference. Record the backup object key and result, and dispose of the temporary decrypted data.
