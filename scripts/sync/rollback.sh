#!/usr/bin/env bash
set -euo pipefail
base=c0650170bb2fda6f9763b6af35a8a15187e60f31
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx RestoreScreen.tsx restore.css theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts client/src/api.ts
bun run build
