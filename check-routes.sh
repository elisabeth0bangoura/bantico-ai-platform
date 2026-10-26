#!/usr/bin/env bash
set -euo pipefail
for file in   'src/app/(platform)/agents/page.tsx'   'src/app/(platform)/agents/view/page.tsx'   'src/app/(platform)/agents/[id]/page.tsx'   'src/app/(platform)/reports/page.tsx'   'src/app/(platform)/reports/[id]/page.tsx'   'src/app/(platform)/activity/page.tsx'   'src/app/(platform)/admin/agents/page.tsx'   'src/app/(platform)/admin/agents/view/page.tsx'   'src/app/(platform)/admin/agents/[id]/page.tsx'   'src/app/(platform)/admin/reports/page.tsx'   'src/app/(platform)/admin/reports/[id]/page.tsx'   'src/app/(platform)/admin/activity/page.tsx'; do
  if [[ ! -f "$file" ]]; then
    echo "MISSING ROUTE FILE: $file" >&2
    exit 1
  fi
done
echo 'All 12 required route files exist.'
echo 'Tracked and untracked route files:'
git status --short -- 'next.config.ts' 'src/app/(platform)'
echo 'Checking Next.js build:'
npm run build
