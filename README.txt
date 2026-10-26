Bantico - recover 404 and retain fast client-side navigation

IMPORTANT: The previous archive removed /agents, /reports and /activity rewrites.
If its actual clean route files were not added to git and deployed, those URLs now 404.

DO NOT manually copy only the three old admin page.tsx files.

1. Put Bantico_404_Recovery.zip in your project root (where package.json is).
2. Extract the ZIP into that same project ROOT preserving its src/... paths.
   Recommended command: unzip -o Bantico_404_Recovery.zip -d .
3. Run: bash check-routes.sh
4. Only after the build succeeds:
      git add next.config.ts 'src/app/(platform)'/MainSidebar.tsx \
        'src/app/(platform)'/agents 'src/app/(platform)'/reports \
        'src/app/(platform)'/activity
      git commit -m 'Restore routes and fix client-side navigation'
      git push origin main

DO NOT delete existing files in src/app/(platform)/admin.

Included: next.config.ts (restores rewrites as safety fallback),
MainSidebar.tsx (removes forced full-page reload workaround),
six clean URL pages which re-export your existing admin route modules,
check-routes.sh to validate paths and run npm run build.

If check-routes.sh reports MISSING ROUTE FILE for one of the admin pages,
stop: that page is not where this patch expects it. Do not deploy until
that path is corrected.
