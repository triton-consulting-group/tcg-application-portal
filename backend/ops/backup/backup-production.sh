#!/usr/bin/env bash
# Intended for the gated nightly job. MongoDB Database Tools run in the official image.
set -euo pipefail
umask 077
: "${SOURCE_URI:?Missing club database connection}"
: "${SOURCE_DB:?Missing portal database name}"
: "${TCG_BACKUP_BUCKET:?Missing backup bucket}"
: "${TCG_BACKUP_CERT_PEM:?Missing the restore recipient certificate}"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export TCG_BACKUP_CERT="$scratch/restore-recipient.pem"
printf '%s\n' "$TCG_BACKUP_CERT_PEM" > "$TCG_BACKUP_CERT"
python3 - "$scratch/mongodb.yml" <<'PY'
import json, os, re, sys
from urllib.parse import urlsplit
uri = os.environ.pop('SOURCE_URI')
name = os.environ['SOURCE_DB']
target = urlsplit(uri)
if target.scheme not in ('mongodb', 'mongodb+srv') or not re.fullmatch(r'[a-zA-Z0-9_-]+', name) or name in ('admin','config','local'):
    raise SystemExit('Expected a project database and MongoDB connection.')
if target.path not in ('', '/', '/' + name):
    raise SystemExit('URI database and selected project database differ.')
with open(sys.argv[1], 'w') as f:
    json.dump({'uri': uri}, f)
PY
unset SOURCE_URI
archive="$scratch/portal.archive.gz.cms"
docker run --rm --mount "type=bind,source=$scratch/mongodb.yml,target=/run/mongo.yml,readonly" \
  mongo:8.0 mongodump --quiet --config /run/mongo.yml --db "$SOURCE_DB" --gzip --archive \
  | bash "$(dirname "$0")/encrypt-archive.sh" "$archive"
key="recruitment/$(date -u +%Y/%m/%d)/${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}.archive.gz.cms"
aws s3 cp --only-show-errors "$archive" "s3://$TCG_BACKUP_BUCKET/$key"
printf 'Encrypted backup saved to %s\n' "$key"
