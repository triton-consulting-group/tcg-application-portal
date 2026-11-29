# MongoDB Atlas Alerts

The portal's database runs on Atlas. This guide lists the alerts to set so the club hears about problems before applicants do.

Thresholds assume a small club project on a Flex or small dedicated tier (M10 or similar). Adjust them to your tier. Some alert types and metrics are not available on free or shared tiers; where unsure, check availability for your tier in the Atlas alert form.

## Recipients

Send every alert to the two club owners' **club** email addresses, not personal ones:

- `<owner-1>@<club-domain>`
- `<owner-2>@<club-domain>`

In each alert, add a notification of type Email and enter both addresses. Do not rely on the default "Project Owner" role: it may include people who have left. Optionally add a shared club channel as a second notification.

## Where alerts live

- **Project alerts:** Atlas, select the project, **Project Alerts** (older UI: Alerts), then **Alert Settings**, then **Add**.
- **Organization alerts (billing):** Atlas, select the organization, **Alerts**.
- Atlas creates some default alerts. Keep them and edit their recipients.

## Project alerts

| Alert | Condition | Suggested threshold | Why |
| --- | --- | --- | --- |
| Connections | Connections % of configured limit is above | 80% for 5 min | Each backend instance and every script holds a pool. Hitting the limit makes the API fail. |
| Storage | Disk or data size % of tier limit is above | 75% (warn), 90% (urgent) | Resumes live in S3, so growth is slow, but full storage stops writes. Flex and shared tiers have a fixed size cap. |
| Operation rate | Opcounters (command, query, insert) above, or Query Targeting Scanned/Returned above | About 3x your normal peak (for example 500 ops/s on a small tier); query targeting above 1000 | Catches runaway loops, bot traffic and missing indexes. Check availability for your tier. |
| Host down | Host is down, or replica set has no primary | Immediately | The portal is offline. |
| Replication | Primary election, or replica set elected a new primary | Immediately | Dedicated tiers only. Check availability for your tier. |
| Backup | Backup or snapshot failed | Immediately | Only if you use Atlas backups. Backup options differ on Flex; check your tier. |
| Security events | Database user added, deleted or changed; IP access list entry added or removed | Immediately | Where the alert form offers these events. Availability varies by tier; check yours. |

## Organization alert

Organization, **Alerts**, **Add**: pick the billing or usage option your account offers (for example a usage or spend threshold, or a payment-method warning). Set a monthly amount around 1.5x the expected bill. It catches a tier upgrade left on or a runaway cluster. Send it to the two owners.

## Deadline night

Recruitment deadline night is the one predictable spike: many submissions and file uploads at once.

- A day before the deadline, temporarily lower the connection and operation-rate thresholds (for example connections 70%, ops about 2x normal) so the first warning arrives early.
- Keep the cluster **Metrics** page open (Connections, Operations, Query Targeting) during the final hours.
- Confirm both owners are reachable and can open Atlas.
- Restore the normal thresholds afterward.

## Verification

- [ ] Every alert above that your tier supports exists and is enabled.
- [ ] Each alert notifies both club owner addresses and no one else by accident.
- [ ] Test once: set one threshold very low (for example connections above 1%), confirm the email arrives, then restore it.
- [ ] A billing or usage alert exists at the organization level.
- [ ] Recipients are reviewed whenever an owner changes.
