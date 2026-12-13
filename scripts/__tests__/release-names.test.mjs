import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { changelogSection, cliReleaseNotes } from '../../.github/scripts/cli-release-notes.mjs'

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const desktop = read('.github/workflows/desktop-release.yml')
const kernel = read('.github/workflows/kernel-release.yml')
const release = read('.github/workflows/release.yml')

test('the Desktop feed is a pre-release that is never Latest, and a versioned release is Latest', () => {
	assert.match(desktop, /--prerelease --latest=false\s+\\\n\s+--title "Desktop update feed"/)
	assert.match(desktop, /gh release edit "\$FEED_TAG" --title "Desktop update feed" --prerelease --latest=false/)
	assert.match(desktop, /tag="desktop-v\$VERSION"/)
	assert.match(desktop, /--title "Namzu Desktop v\$VERSION"/)
	assert.match(desktop, /gh release upload "\$tag" --clobber "installer\/Namzu-Setup-\$VERSION\.exe" versioned\/SHA256SUMS/)
	assert.doesNotMatch(desktop, /gh release edit "\$FEED_TAG"[^\n]*--latest(?!=false)/)
})

test('the engine feed keeps its title and stays a pre-release', () => {
	assert.match(kernel, /--prerelease --latest=false\s+\\\n\s+--title "Engine update feed"/)
	assert.doesNotMatch(kernel, /gh release edit/)
})

test('the changesets action makes no per-package releases and the CLI gets one release that is not Latest', () => {
	assert.match(release, /createGithubReleases: false/)
	assert.doesNotMatch(release, /createGithubReleases: true/)
	assert.match(release, /steps\.changesets\.outputs\.publishedPackages/)
	assert.match(release, /tag="cli-v\$version"/)
	assert.match(release, /--title "Namzu CLI v\$version"/)
	assert.equal((release.match(/--latest=false/g) ?? []).length, 2)
})

test('the CLI release body is that version section plus the install line', () => {
	const log = '# @namzu/cli\n\n## 2.0.0\n\n- b\n\n## 1.0.0\n\n- a\n'
	assert.equal(changelogSection(log, '2.0.0'), '- b')
	assert.equal(changelogSection(log, '3.0.0'), '')
	const body = cliReleaseNotes(log, '2.0.0')
	assert.ok(body.startsWith('- b\n'))
	assert.ok(body.includes('npm i -g @namzu/cli@2.0.0'))
	assert.ok(!body.includes('- a'))
})
