# Archive bucket for old applicant files

Applicant uploads (`resumes/`, `transcripts/`, `images/`, `other/`) from past
cycles are moved to a separate private bucket that deletes its contents after
12 months. Nothing here runs automatically. An admin does each step by hand.

## 1. Create the archive bucket

Use the same region as the live bucket (default `us-west-1`).

```bash
aws s3api create-bucket --bucket <archive-bucket-name> --region us-west-1 \
  --create-bucket-configuration LocationConstraint=us-west-1
```

Block all public access (all four settings):

```bash
aws s3api put-public-access-block --bucket <archive-bucket-name> \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

Default encryption (SSE-S3):

```bash
aws s3api put-bucket-encryption --bucket <archive-bucket-name> \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
```

Deny requests that do not use TLS. Save as `policy.json`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": [
        "arn:aws:s3:::<archive-bucket-name>",
        "arn:aws:s3:::<archive-bucket-name>/*"
      ],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    }
  ]
}
```

```bash
aws s3api put-bucket-policy --bucket <archive-bucket-name> --policy file://policy.json
```

## 2. Expire archived files after 12 months

Save as `lifecycle.json`:

```json
{
  "Rules": [
    {
      "ID": "expire-archived-applicant-files-365d",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "Expiration": { "Days": 365 },
      "NoncurrentVersionExpiration": { "NoncurrentDays": 1 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    }
  ]
}
```

```bash
aws s3api put-bucket-lifecycle-configuration --bucket <archive-bucket-name> \
  --lifecycle-configuration file://lifecycle.json
```

The 365 days count from the date each object was first copied into the archive
(not its original upload date). If versioning is off, the noncurrent rule does
nothing and is harmless.

## 3. Permissions for the admin running the script

Run the script with your own admin credentials (profile, SSO or env vars). It
does not read the portal's `.env` or app keys. The permissions needed:

| Bucket | Actions |
| --- | --- |
| live (source) | `s3:ListBucket`, `s3:GetObject`, and `s3:DeleteObject` (only for `--delete-source`) |
| archive | `s3:PutObject`, `s3:GetObject` and `s3:ListBucket` (for verification) |

The portal's own app key must not get any access to the archive bucket.

## 4. Running it

From `backend/`:

```bash
# 1. Dry run (default): prints counts and bytes per prefix, changes nothing
node scripts/archiveOldApplicantFiles.js \
  --source-bucket <live-bucket-name> --archive-bucket <archive-bucket-name> \
  --before 2025-09-01

# 2. Copy and verify (size and ETag), leaving the originals in place
node scripts/archiveOldApplicantFiles.js \
  --source-bucket <live-bucket-name> --archive-bucket <archive-bucket-name> \
  --before 2025-09-01 --apply

# 3. After checking the archive, repeat with deletion of verified originals
node scripts/archiveOldApplicantFiles.js \
  --source-bucket <live-bucket-name> --archive-bucket <archive-bucket-name> \
  --before 2025-09-01 --apply --delete-source
```

Re-runs do not re-copy. An object already in the archive with a matching size
and ETag is skipped and reported as "already archived", so its expiry clock is
not restarted. Step 3 therefore only verifies and deletes.

`--before` is a UTC date; only files last modified before it are touched.
Add `--prefix resumes/` (repeatable) to limit the run, and `--region` if the
buckets are not in `us-west-1`. Output is counts only. `--verbose` also prints
object keys, which contain applicant file names, so avoid pasting that output
anywhere public. The script exits non-zero if any object failed; the rest of
the run still completes, and it is safe to re-run.

## 5. What changes for users

Once source objects are deleted, the dashboard file links for those old
applications stop working. That is expected for past cycles. The database
records are not touched by this script.
