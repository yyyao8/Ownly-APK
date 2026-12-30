#!/usr/bin/env bash
set -euo pipefail
base=2354a28aa637d3b2957aa50963fe7cf3c8098ae6
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts client/src/api.ts
bun run build
