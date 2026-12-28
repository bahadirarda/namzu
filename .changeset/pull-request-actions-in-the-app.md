---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The pull request panel can now act on the pull request: mark it ready or back to draft, merge it after a second press (squash, or the repository's way where squash is off), use its merge queue, turn "Merge when ready" on and off, and submit a review. "Merge when ready" is off where GitHub would merge the pull request at once, and a review or a reply you are writing is kept when you close its panel or go elsewhere. Unresolved review comments also show under their lines in Changes, with Reply, Resolve and Unresolve. Everything that goes to GitHub happens only on your press, through your own `gh` sign-in, and only in a trusted folder. The Desktop host gains `namzu/project/pr-action`, and its pull request reading now says where the request stands and names each review thread.
