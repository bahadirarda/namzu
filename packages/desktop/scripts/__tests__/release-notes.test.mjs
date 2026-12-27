import assert from 'node:assert/strict'
import { test } from 'node:test'
import { releaseNotesOf } from '../release-notes.mjs'

const changelog = `# @namzu/desktop

## 1.2.0

### Patch Changes

- abc1234: A new thing.
- Updated dependencies [abc1234]
  - @namzu/sdk@3.0.0

## 1.1.0

### Patch Changes

- def5678: An older thing.
`

test('gives the entries of the installed version only, without dependency lines', () => {
	assert.equal(releaseNotesOf(changelog, '1.2.0'), '- A new thing.')
})

test('gives nothing for a version the changelog does not have', () => {
	assert.equal(releaseNotesOf(changelog, '9.9.9'), '')
})
