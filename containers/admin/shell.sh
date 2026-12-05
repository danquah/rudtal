#!/usr/bin/env bash
set -euo pipefail
umask 077

# Credentials and CLI sessions stay in the private tmpfs home, never shell history.
export HOME=/home/admin
export HISTFILE=/dev/null
export HISTSIZE=0
export HISTFILESIZE=0

# Explicit commands support credentialless smoke checks without account login.
if [ "$#" -gt 0 ]; then
  exec "$@"
fi

# No profile may import host configuration or silently authenticate an account.
exec bash --noprofile --norc -i
