#!/usr/bin/env bash
set -euo pipefail
# Both clients support the same recurring bills and account data. Only refresh
# the switch target so the old client can return to this same-code release.
base=31b0998f9e4d828e3d217d420c99cdd3ea871732
for file in autoSync.ts App.tsx Sync.tsx auth.ts book.ts localData.ts Login.tsx theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
bun run build
