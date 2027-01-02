#!/usr/bin/env bash
set -euo pipefail
# Both clients support the same recurring bills and account data. Only refresh
# the switch target so the old client can return to this same-code release.
base=d45b70a023811907bb2bcfe91d709d0b3df43b1c
for file in autoSync.ts App.tsx Sync.tsx auth.ts book.ts localData.ts Login.tsx; do
  git show "$base:client/src/$file" > "client/src/$file"
done
bun run build
