#!/usr/bin/env bash
set -euo pipefail
base=a1dd9c465f432f3bf9b83f160b17bd908afa9227
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in api.ts App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx RestoreScreen.tsx restore.css theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts
bun run build
