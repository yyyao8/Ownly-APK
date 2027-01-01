#!/usr/bin/env bash
set -euo pipefail
base=9b190f643b7f53a2cfac7e2e8ce2ce1333a6f62c
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in autoSync.ts api.ts App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx RestoreScreen.tsx restore.css theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts
bun run build
