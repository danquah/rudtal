#!/bin/sh
# Prints only to SOPS through stdout. Do not add logging or shell tracing here.
set -eu
: "${RUDTAL_AGE_OP_REF:?set RUDTAL_AGE_OP_REF to the 1Password age secret reference}"
exec op read "$RUDTAL_AGE_OP_REF"
