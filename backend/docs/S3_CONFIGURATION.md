# AWS S3 Configuration

The portal stores resumes, transcripts and profile pictures in one private S3 bucket. If the S3 variables are not set, it falls back to local disk (`backend/uploads/`) for development.

Use `<bucket-name>` and `<region>` below as placeholders. Do not commit real values.

## How files move today

- **Upload:** the browser posts the form to the backend, which writes to S3 with `multer-s3` (`routes/applications.js:79-85`, ACL `private`, SSE `AES256`). The browser never talks to S3 directly, so the bucket needs **no CORS configuration**.
- **Download:** the frontend calls `GET /api/applications/file-url/*` (`routes/applications.js:507`). The route checks that the caller is an active admin or the applicant who owns the file (`middleware/fileAccess.js`), then returns a 1 hour signed URL (`config/s3Config.js:159-165`). The frontend opens that URL.
- **Stored value:** the database keeps the full `https://<bucket>.s3.<region>.amazonaws.com/<key>` URL that multer-s3 returns. `toFileKey` (`middleware/fileAccess.js:7`) reduces it to the key before signing. The stored URL is an identifier, not a link to open directly.

## Prerequisite before turning on Block Public Access

Resumes, transcripts and full-size images already open through signed URLs, so they do not need public reads. One place still uses the stored URL directly:

- `frontend/src/Pages/AssociatePage.js:518` and `:1588` render admin list thumbnails with `<img src={app.image}>`, where `app.image` is the raw stored S3 URL.

On a private bucket those two thumbnails return 403 and show a broken image. Nothing else breaks (clicking a thumbnail still opens the signed full-size image). Either:

1. Ship a frontend change that signs thumbnail URLs through `file-url` (as `AssociatePage.js:693` already does for the detail view), then enable Block Public Access, or
2. Enable it now and accept broken list thumbnails until that fix lands.

Before enabling it, also confirm the bucket has no public-read bucket policy left over from the older version of this guide. Delete any statement with `"Principal": "*"` and `s3:GetObject`.

## Environment variables

Read in `backend/config/s3Config.js` (set them in Railway for production):

| Variable | Required | Notes |
| --- | --- | --- |
| `AWS_ACCESS_KEY_ID` | yes | Access key of the portal IAM user |
| `AWS_SECRET_ACCESS_KEY` | yes | Secret for that key |
| `S3_BUCKET_NAME` | yes | If any of these three is missing, the backend uses local storage |
| `AWS_REGION` | no | Code defaults to `us-west-1`. Set it explicitly to the bucket's region |
| `CLOUDFRONT_DOMAIN` | no | Only used by `getFileUrl` (`s3Config.js:149`), which no route calls today. Leave unset |

## Bucket setup

1. **Create the bucket** in the club-owned AWS account, in one region, named `<bucket-name>`.
2. **Block Public Access:** turn on all four settings (block new ACLs, remove public ACLs, block new public policies, block public and cross-account access through public policies). See the prerequisite above first.
3. **Default encryption:** SSE-S3 (AES-256). The code already requests `AES256` on every upload; the default covers anything else.
4. **Bucket policy:** deny non-TLS requests. Nothing here grants public access.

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
        "arn:aws:s3:::<bucket-name>",
        "arn:aws:s3:::<bucket-name>/*"
      ],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    }
  ]
}
```

5. **Object Ownership:** the code sends `acl: 'private'` on upload. If uploads fail with `AccessControlListNotSupported`, set Object Ownership to "Bucket owner preferred". Keep Block Public Access on either way.
6. **CORS:** leave empty.

## IAM user for the portal

Create an IAM user (for example `tcg-portal-app`) with no console access and attach only this policy. It covers exactly one bucket.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PortalObjectAccess",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:PutObjectAcl",
        "s3:AbortMultipartUpload",
        "s3:GetObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::<bucket-name>/*"
    },
    {
      "Sid": "PortalBucketProbe",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<bucket-name>"
    }
  ]
}
```

Why each action is there:

| Action | Code that needs it |
| --- | --- |
| `s3:PutObject` | multer-s3 upload, `routes/applications.js:79` |
| `s3:PutObjectAcl` | upload sends `acl: 'private'`, `routes/applications.js:83` |
| `s3:AbortMultipartUpload` | multer-s3 uses `s3.upload`, which goes multipart above 5 MB (file limit is 10 MB, `s3Config.js:100`) and aborts on failure |
| `s3:GetObject` | signed download URLs, `s3Config.js:161`; a signed URL only works if the signing user can read the object |
| `s3:DeleteObject` | `deleteFile`, `s3Config.js:171`. No route calls it today; drop it for the tightest policy |
| `s3:ListBucket` | startup `HeadBucket` probe, `s3Config.js:66-67`. A failure only logs, but the probe needs this permission |

Do not grant `s3:*`, `Resource: "*"`, or any access to the archive bucket. The separate archive bucket (see `ARCHIVE_BUCKET.md`) is deliberately not reachable with this key.

## Rotating the access key

1. IAM, user `tcg-portal-app`, Security credentials, **Create access key** (a user can hold two).
2. Put the new `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in the Railway service variables.
3. Redeploy the backend.
4. Confirm: the deploy log shows the S3 bucket test succeeding, a test application uploads a resume, and the admin page opens that resume.
5. Set the old key to **Inactive**. If anything fails, reactivate it and investigate.
6. Delete the old key after a week with no errors.

Rotate at least yearly, and whenever someone with access to the Railway variables leaves.

## Root account hygiene

- The root email is a club-owned address (shared mailbox), not a personal one.
- MFA is on for root, with the device or passkey held by a club owner.
- No root access keys exist. Delete any that do.
- Two club owners hold recovery (root email and MFA), so one person leaving cannot lock the club out.
- Day-to-day work uses IAM users or roles with MFA. Root is for billing and account recovery only.
- The app key is the only AWS credential Railway holds. It cannot touch IAM, billing or other buckets.

## Folder structure

```
<bucket-name>/
  resumes/       1234567890-resume.pdf
  transcripts/   1234567890-transcript.pdf
  images/        1234567890-profile.jpg
  other/
```

Keys are built in `routes/applications.js:88-126` as `<folder>/<timestamp>-<sanitised name>`.

## Local fallback (development)

With no S3 variables set, files go to `backend/uploads/` and are served from `/uploads` (`server.js:51-54`). The directory is gitignored and not persistent on Railway, so do not use it in production.

## Verification checklist

- [ ] All four Block Public Access settings are on (bucket and account level).
- [ ] No bucket policy statement allows `Principal: "*"` except the TLS deny.
- [ ] Default encryption shows SSE-S3.
- [ ] The portal IAM user has only the policy above, with no other attached or inline policies.
- [ ] Opening a raw `https://<bucket-name>.s3.<region>.amazonaws.com/resumes/<file>` URL in a private window returns AccessDenied.
- [ ] A test application uploads a resume, transcript and image.
- [ ] As admin, the resume and transcript open through the portal.
- [ ] The old access key is inactive after rotation.
- [ ] Root has MFA, a club-owned email and no access keys.
- [ ] The app key cannot read the archive bucket (`aws s3 ls s3://<archive-bucket-name>` with the app key returns AccessDenied).
