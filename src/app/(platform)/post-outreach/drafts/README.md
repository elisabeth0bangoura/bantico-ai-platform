Post Outreach Drafts

This folder uses the normal user Post Outreach workspace context and keeps the same list-row UI language as the supplied Campaign page.

- page.tsx: draft/scheduled post list + search/filter/create controls
- panel.tsx: right-side Post details panel for viewing, editing, generating, saving, and scheduling
- CreateScheduleModal.tsx: creates a schedule and can update an existing scheduled post
- Drafts are loaded live from Firestore PostOutreachPosts
- Communities are loaded from the saved PostOutreach/communityDiscovery document
- Create draft calls generatePostOutreachDraft
- Save calls savePostOutreachDraft only for unscheduled drafts
- Schedule and reschedule both call schedulePostOutreachPost
- Existing scheduled date/time/timezone are prefilled when updating a schedule
- Scheduled posts use "Update schedule" instead of the draft-save flow
