# Bantico Post Outreach — Zernio-only Reddit backend

This version removes all attempts to fetch subreddit avatars from Reddit.

Reddit integration:
- Zernio handles search/discovery.
- Zernio subreddit validation provides normal community metadata when available.
- No Reddit API credentials are required.
- No direct calls to Reddit public JSON endpoints.
- No Reddit HTML scraping.

Subreddit visuals are now a frontend-only concern and use deterministic
Boring Avatars with Bantico's existing `marble` variant and onboarding palettes.

Existing context-window, timeout, and strict relevance-filter fixes are preserved.
