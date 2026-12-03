#!/usr/bin/env bash
# Disposable MongoDB process that cannot see the network or any host database.
set -euo pipefail
umask 077
scratch=$(mktemp -d)
container="tcg-restore-drill-$$"
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
export TCG_BACKUP_CERT="$scratch/recipient.pem"
openssl req -x509 -newkey rsa:3072 -nodes -days 1 -subj /CN=synthetic-restore-drill \
  -keyout "$scratch/offline.key" -out "$TCG_BACKUP_CERT" >/dev/null 2>&1
docker run -d --name "$container" --network none mongo:8.0 --bind_ip 127.0.0.1 >/dev/null
for attempt in {1..40}; do
  if docker exec "$container" mongosh --quiet --eval 'db.adminCommand({ping: 1})' >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$container" mongosh --quiet synthetic_source --eval '
  db.applications.insertOne({_id:"fixture",cycle:"test",status:"pending"});
  db.applications.createIndex({cycle:1},{name:"cycle_lookup"});
' >/dev/null
docker exec "$container" mongodump --quiet --db synthetic_source --gzip --archive \
  | bash "$(dirname "$0")/encrypt-archive.sh" "$scratch/drill.cms"
# Verify the authentication tag fully before passing any plaintext to MongoDB.
openssl cms -decrypt -binary -inform DER -in "$scratch/drill.cms" -recip "$TCG_BACKUP_CERT" \
  -inkey "$scratch/offline.key" -out "$scratch/verified.archive.gz"
docker exec -i "$container" mongorestore --quiet --stopOnError --gzip --archive \
  --nsInclude='synthetic_source.*' --nsFrom='synthetic_source.*' --nsTo='synthetic_restored.*' < "$scratch/verified.archive.gz"
docker exec "$container" mongosh --quiet synthetic_restored --eval '
  const row = db.applications.findOne({_id:"fixture"});
  if (db.applications.countDocuments({}) !== 1 || row?.cycle !== "test" || row?.status !== "pending" ||
      !db.applications.getIndexes().some(index => index.name === "cycle_lookup" && index.key.cycle === 1)) quit(1);
'
echo 'Synthetic document and index restored.'
