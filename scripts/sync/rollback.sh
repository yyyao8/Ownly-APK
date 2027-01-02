#!/usr/bin/env bash
set -euo pipefail
# Both clients support the same recurring bills and account data. Only refresh
# the switch target so the old client can return to this same-code release.
base=6ba0bcef1f9f7e4f90eec51ce64cf6bb6b870f60
for file in App.tsx theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
bun run build
