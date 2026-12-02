# Grading access and audit events

An active super-admin can grade any group. For regular admins, enable **Allow grading** on the admin management page, then assign their verified sign-in email to the room. The evaluation endpoint checks the round, room and group in the same database transaction used by finalization.

The portal appends actions to the MongoDB `auditlogs` collection. Entries identify the verified actor, target and time. Grade corrections preserve the prior and new result, and whether notes changed. File links are identified by a SHA-256 digest of the file key. The log omits raw links, filenames, comment text and grading notes.

Changes to grades, statuses, comments and admin access commit together with their audit records. These writes require a replica set (including Atlas). File and export responses wait for the corresponding audit insert to succeed. Application code provides no audit editing or removal endpoint. Deployment administrators with direct database access should scope runtime credentials appropriately if database-enforced immutability is required.
