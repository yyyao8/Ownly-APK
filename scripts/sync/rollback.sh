#!/usr/bin/env bash
set -euo pipefail
base=65badf9548ee4e6e514365efecc6c276e2277a23
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in App.tsx Login.tsx Sync.tsx auth.ts main.tsx; do
  git show "$base:client/src/$file" > "client/src/$file"
done
git diff --exit-code "$base" HEAD -- client/src/localData.ts client/src/api.ts client/src/book.ts
bun run build
