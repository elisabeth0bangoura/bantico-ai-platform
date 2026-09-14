Post Outreach Drafts

This folder intentionally uses the same list-row UI language as the supplied Campaign page.

- page.tsx: only the draft list + search/filter/create control
- panel.tsx: right-side Post details panel for viewing/editing/saving/scheduling
- Drafts are loaded live from Firestore PostOutreachPosts
- Communities are loaded from the saved PostOutreach/communityDiscovery document
- Create draft calls generatePostOutreachDraft
- Save calls savePostOutreachDraft
- Schedule calls schedulePostOutreachPost
