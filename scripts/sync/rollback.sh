#!/usr/bin/env bash
# Restore prior ordinary UI and ledger engine, retaining only the compatible switch controls.
set -euo pipefail
base=b43b7b44fb791f5cb01615e0b774f1110688cc97
git diff --exit-code "$base" HEAD -- client/src/localData.ts capacitor.config.ts android/app/src/main
git show "$base:client/src/api.ts" > client/src/api.ts
git show "$base:client/src/main.tsx" > client/src/main.tsx
git show "$base:client/src/App.tsx" > client/src/App.tsx
python3 - <<'PY'
from pathlib import Path
p=Path('client/src/App.tsx')
s=p.read_text().replace('{switchPair.packages.map(pkg => (','''<button type="button" disabled className="flex w-full justify-between rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm text-[var(--dim)]">
                  <span>云端实验包</span><span>暂无安装包</span>
                </button>
                {switchPair.packages.map(pkg => (''')
p.write_text(s)
PY
bun run build
