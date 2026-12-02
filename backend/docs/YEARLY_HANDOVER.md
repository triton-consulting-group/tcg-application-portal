# Yearly technology handover

Record the recruiting cycle, handover date and two incoming club owners in the club's private operations register. These identities are awaiting the club's response; do not substitute personal accounts. Each owner should sign in independently and verify recovery access before outgoing access is removed.

| Service | Verify with both incoming owners |
| --- | --- |
| GitHub | Organization/repository ownership, approved contributors, protected `main`, required CI and recovery codes |
| AWS | Club root contact/recovery, MFA, scoped upload IAM role/key, private live/archive/backup buckets and lifecycle rules |
| Railway | Club workspace, billing/contact, Node 22, environment variables, deploy/recovery access and health checks |
| MongoDB Atlas | Club project owners, least-privilege application/backup users, network access, alerts and capacity |
| Firebase/Google OAuth | Club project owners, authorized portal domains, redirect URI, sign-in and recovery access |
| Vercel | Club team, project owners, Node/build configuration, public environment variables and Firebase helper proxy |
| Recovery and operations | Club password manager, offline backup private keys, domain/DNS where applicable, alert recipients and board runbook |

1. Transfer ownership or explicitly delete unused former projects; keep an inventory of the decision. Remove departing members after the incoming owners verify access. Rotate shared/previously exposed credentials and update the affected deployments.
2. Check required tests, a fresh applicant journey and a phone grading session using synthetic data. Run an encrypted backup restore into an isolated database and record the outcome. Confirm the nightly offsite backup is enabled and monitored.
3. Review the active cycle settings, approved retention cutoff, private archive expiry, application deletion retry queue and outstanding SOW items. Store only secret names and references in the handover log; never keys or applicant exports in Git.
4. Record the production commit, deployment URLs, recovery steps and on-call contact. The incoming owners sign off in the private register; the outgoing owners relinquish access after verification.

References: [board workflow](RECRUITMENT_RUNBOOK.md), [release/migrations](INTEGRATION_RELEASE.md), [backups](DATABASE_BACKUPS.md), [offsite recovery](../ops/backup/README.md), [retention](DATA_RETENTION.md), [S3/IAM](S3_CONFIGURATION.md), [Atlas alerts](ATLAS_ALERTS.md).
