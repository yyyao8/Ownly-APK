#!/usr/bin/env bash
set -euo pipefail
base=c21b0de24239a1ffb20e422741cdb0e32c0b19a2
# Restore previous cloud-capable client, retaining only the new rollback metadata.
for file in localData.ts autoSync.ts api.ts App.tsx Login.tsx Sync.tsx auth.ts book.ts main.tsx RestoreScreen.tsx restore.css theme.css; do
  git show "$base:client/src/$file" > "client/src/$file"
done
# Marker only. The prior updater understands three-segment normal versions.
git show "$base:client/src/packageChannels.ts" | sed 's@^const marker = .*@const marker = /^rollback-v([0-9.]+)-prev([0-9.]+)-r([1-9][0-9]*)-c([1-9][0-9]*)$/;@' > client/src/packageChannels.ts
echo 'try{localStorage.setItem("ownly-bills-rollback",crypto.randomUUID())}catch{}' >> client/src/main.tsx
bun run build
