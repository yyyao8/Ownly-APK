#!/usr/bin/env bash
set -euo pipefail
base=12fb1b68d2fb04b87598087c16f41d854dde83b0
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts client/src/api.ts
bun run build
