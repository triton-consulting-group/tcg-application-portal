#!/usr/bin/env bash
# Encrypt a compressed archive from stdin for the club's offline RSA restore key.
set -euo pipefail
umask 077
: "${TCG_BACKUP_CERT:?Supply the certificate file for the restore recipient}"
: "${1:?Supply the encrypted output path}"
openssl_bin=${OPENSSL_BIN:-openssl}
partial=$(mktemp "${1}.partial.XXXXXXXX")
trap 'rm -f -- "$partial"' EXIT
"$openssl_bin" cms -encrypt -binary -aes-256-gcm -outform DER -recip "$TCG_BACKUP_CERT" \
  -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 -out "$partial"
mv -- "$partial" "$1"
