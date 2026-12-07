import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLayout, feedProblems, readZipEntry } from '../check-app-update-feed.mjs'
import { writeZip } from '../zip-writer.mjs'

const GOOD =
	'provider: generic\nurl: https://example.test/desktop-latest/\nuseMultipleRangeRequest: false\nupdaterCacheDirName: namzu-updater\n'
const CACHE_ONLY = 'updaterCacheDirName: namzu-updater\n'
const script = new URL('../check-app-update-feed.mjs', import.meta.url).pathname

function layout(appText, zipText) {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-feed-check-'))
	const res = join(dir, 'root', 'app-1.2.3', 'resources')
	mkdirSync(res, { recursive: true })
	if (appText !== undefined) writeFileSync(join(res, 'app-update.yml'), appText)
	const src = join(dir, 'src.yml')
	writeFileSync(src, zipText)
	writeZip(join(dir, 'Namzu-app-1.2.3.zip'), [{ name: 'resources/app-update.yml', file: src }])
	return dir
}

test('a feed with provider, url and cache folder has no problems', () => {
	assert.deepEqual(feedProblems(GOOD, 'x'), [])
	assert.deepEqual(feedProblems('provider: github\nowner: a\nrepo: b\nupdaterCacheDirName: c\n', 'x'), [])
})

test('the cache-only file Desktop 0.8.51 to 0.8.54 shipped is refused', () => {
	assert.match(feedProblems(CACHE_ONLY, 'x').join(), /names no provider/)
	assert.match(feedProblems('provider: generic\nupdaterCacheDirName: c\n', 'x').join(), /no url/)
	assert.match(feedProblems(undefined, 'x').join(), /is missing/)
})

test('the zip reader returns the entry text', () => {
	const dir = layout(GOOD, GOOD)
	assert.equal(readZipEntry(join(dir, 'Namzu-app-1.2.3.zip'), 'resources/app-update.yml'), GOOD)
	assert.equal(readZipEntry(join(dir, 'Namzu-app-1.2.3.zip'), 'nope'), undefined)
})

test('a layout passes only when the folder and the archive both carry the feed', () => {
	assert.deepEqual(checkLayout(layout(GOOD, GOOD), '1.2.3'), [])
	assert.match(checkLayout(layout(CACHE_ONLY, GOOD), '1.2.3').join(), /app-1\.2\.3\/resources\/app-update\.yml/)
	assert.match(checkLayout(layout(GOOD, CACHE_ONLY), '1.2.3').join(), /Namzu-app-1\.2\.3\.zip/)
	assert.match(checkLayout(layout(undefined, GOOD), '1.2.3').join(), /is missing/)
})

test('the command exits non-zero with a plain message for a feedless layout', () => {
	const bad = spawnSync(process.execPath, [script, '--layout', layout(CACHE_ONLY, CACHE_ONLY)], { encoding: 'utf8' })
	assert.equal(bad.status, 1)
	assert.match(bad.stderr, /cannot update itself/)
	const ok = spawnSync(process.execPath, [script, '--layout', layout(GOOD, GOOD)], { encoding: 'utf8' })
	assert.equal(ok.status, 0, ok.stderr)
})

test('the publish block of electron-builder.yml is what the file would be written from', () => {
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	assert.match(config, /^publish:\n\s+provider: generic\n\s+url: https:\/\/\S+\/desktop-latest\/\n/m)
})

test('the install smoke asserts the installed feed and the app\'s own update verdict', () => {
	const smoke = readFileSync(new URL('../install-smoke.ps1', import.meta.url), 'utf8')
	assert.match(smoke, /resources\\app-update\.yml/)
	assert.match(smoke, /names no provider/)
	assert.match(smoke, /names no url/)
	assert.match(smoke, /update_disabled/)
	assert.match(smoke, /update_feed_ready/)
})

test('both release workflows fetch every file pack-layout.mjs imports', () => {
	for (const f of ['desktop-release.yml', 'desktop-install-smoke.yml']) {
		const text = readFileSync(new URL(`../../../../.github/workflows/${f}`, import.meta.url), 'utf8')
		for (const need of ['check-app-update-feed.mjs', 'installer-after-pack.cjs', 'zip-writer.mjs'])
			assert.ok(text.includes(`packages/desktop/scripts/${need}`), `${f} lacks ${need}`)
	}
})
