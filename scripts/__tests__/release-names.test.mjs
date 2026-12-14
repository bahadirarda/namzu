import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
	changelogSection,
	dirOfPackage,
	installLine,
	isPrerelease,
	listPublished,
	newestDesktopTag,
	packageReleaseNotes,
	releaseTag,
} from '../../.github/scripts/package-release-notes.mjs'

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

test('the changesets action makes no releases itself; one release per published package, never Latest, on its own tag', () => {
	assert.match(release, /createGithubReleases: false/)
	assert.doesNotMatch(release, /createGithubReleases: true/)
	assert.match(release, /steps\.changesets\.outputs\.publishedPackages/)
	assert.match(release, /tag="\$name@\$version"/)
	assert.match(release, /--title "\$tag"/)
	assert.match(release, /--verify-tag/)
	assert.doesNotMatch(release, /cli-v/)
	assert.doesNotMatch(release, /--latest(?!=false)[^\n]*\$tag/)
	assert.equal((release.match(/--latest=false/g) ?? []).length, 2)
	// Latest is put back on the newest Desktop release afterwards.
	assert.match(release, /gh release edit "\$desktop" --latest\n/)
	assert.ok(release.indexOf('--latest=false') < release.indexOf('gh release edit "$desktop" --latest\n'))
})

test('the release uses changesets action v1 (the CLI is v2) with its input and output names', () => {
	assert.match(release, /uses: changesets\/action@[0-9a-f]{40} # v1\.\d+\.\d+/)
	for (const k of ['publish:', 'version:', 'commit:', 'title:', 'setupGitUser:', 'commitMode: git-cli'])
		assert.ok(release.includes(`          ${k}`), k)
	assert.doesNotMatch(release, /publish-script|version-script|commit-message|pr-title|push-git-tags|push-with-git-cli|published-packages/)
})

test('the release tags are pushed after the publish and before the per-package releases', () => {
	const push = release.indexOf('- name: Push release tags')
	assert.ok(push > release.indexOf('id: changesets'))
	assert.ok(push < release.indexOf('- name: Release each published package'))
	assert.match(release.slice(push, release.indexOf('- name: Release each')), /published == 'true'[\s\S]*git push origin/)
})

test('nothing in the workflows or scripts makes a cli-v release any more', () => {
	for (const f of ['.github/workflows/release.yml', '.github/workflows/ci.yml', 'scripts/release.mjs']) {
		assert.doesNotMatch(read(f), /cli-v\$|"cli-v|cli-release-notes/, f)
	}
})

test('the manual path makes the same per-package releases with --latest=false', () => {
	const m = read('scripts/release.mjs')
	assert.match(m, /releaseTag\(p\.name, p\.version\)/)
	assert.match(m, /'--latest=false'/)
	assert.match(m, /\['release', 'edit', desktop, '--latest'\]/)
})

test('the release body is that version section plus the install line; the CLI installs globally', () => {
	const log = '# @namzu/cli\n\n## 2.0.0\n\n- b\n\n## 1.0.0\n\n- a\n'
	assert.equal(changelogSection(log, '2.0.0'), '- b')
	assert.equal(changelogSection(log, '3.0.0'), '')
	const body = packageReleaseNotes(log, '@namzu/cli', '2.0.0')
	assert.ok(body.startsWith('- b\n'))
	assert.ok(body.includes('npm i -g @namzu/cli@2.0.0'))
	assert.ok(!body.includes('- a'))
	const sdk = packageReleaseNotes('## 1.0.0\n\n- x\n', '@namzu/sdk', '1.0.0')
	assert.ok(sdk.includes('\nnpm i @namzu/sdk@1.0.0\n'))
	assert.ok(!sdk.includes('-g'))
	assert.match(packageReleaseNotes('', '@namzu/sdk', '1.0.0', 'packages/sdk/CHANGELOG.md'), /^@namzu\/sdk 1\.0\.0\. See packages\/sdk\/CHANGELOG\.md\./)
	assert.equal(installLine('@namzu/sdk', '1.2.3'), 'npm i @namzu/sdk@1.2.3')
	assert.equal(releaseTag('@namzu/sdk', '89.0.0'), '@namzu/sdk@89.0.0')
})

test('only a version with a suffix is a prerelease', () => {
	assert.equal(isPrerelease('1.0.0'), false)
	assert.equal(isPrerelease('1.0.0+build.5'), false)
	assert.equal(isPrerelease('1.0.0-beta.1'), true)
})

test('the newest desktop tag is picked by version, ignoring other tags', () => {
	const tags = ['@namzu/cli@9.0.0', 'desktop-v0.8.9', 'desktop-v0.8.38', 'desktop-latest', 'kernel-latest', 'cli-v1.0.0']
	assert.equal(newestDesktopTag(tags), 'desktop-v0.8.38')
	assert.equal(newestDesktopTag(['desktop-v1.0.0-beta.1', 'desktop-v1.0.0']), 'desktop-v1.0.0')
	assert.equal(newestDesktopTag(['@namzu/cli@9.0.0', '']), undefined)
})

test('listing published packages gives name, version, folder and prerelease flag from the real workspace', () => {
	const root = new URL('../../', import.meta.url).pathname
	const rows = listPublished(root, JSON.stringify([{ name: '@namzu/sdk', version: '89.0.0' }, { name: '@namzu/cli', version: '1.0.0-rc.1' }]))
	assert.deepEqual(rows, ['@namzu/sdk\t89.0.0\tpackages/sdk\tstable', '@namzu/cli\t1.0.0-rc.1\tpackages/cli\tprerelease'])
	assert.deepEqual(listPublished(root, ''), [])
	assert.throws(() => listPublished(root, JSON.stringify([{ name: '@namzu/nope', version: '1.0.0' }])), /no folder/)
})

test('a provider package under packages/providers is found, as is the real one', () => {
	const root = new URL('../../', import.meta.url).pathname
	assert.equal(dirOfPackage(root, '@namzu/anthropic'), 'packages/providers/anthropic')
	assert.deepEqual(listPublished(root, JSON.stringify([{ name: '@namzu/anthropic', version: '2.0.0' }])), [
		'@namzu/anthropic\t2.0.0\tpackages/providers/anthropic\tstable',
	])
})

test('a package is found by its package.json name, not its folder name, at either depth', () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-dirof-'))
	const add = (dir, name) => {
		mkdirSync(join(root, dir, 'node_modules', 'x'), { recursive: true })
		writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name }))
	}
	add('packages/top', '@scope/renamed')
	add('packages/providers/deep', '@scope/nested')
	add('packages/providers/odd', '@scope/odd')
	assert.equal(dirOfPackage(root, '@scope/renamed'), 'packages/top')
	assert.equal(dirOfPackage(root, '@scope/nested'), 'packages/providers/deep')
	assert.equal(dirOfPackage(root, '@scope/odd'), 'packages/providers/odd')
	assert.equal(dirOfPackage(root, '@scope/missing'), null)
	assert.equal(dirOfPackage(join(root, 'nowhere'), '@scope/x'), null)
})
