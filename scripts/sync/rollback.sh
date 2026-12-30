#!/usr/bin/env bash
set -euo pipefail
base=20ea3681a28e8aa667a2e59c85399debed29236f
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx RestoreScreen.tsx restore.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts client/src/api.ts
bun run build
