import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const yml = readFileSync(new URL('../../.github/workflows/desktop-release.yml', import.meta.url), 'utf8')

// Every file latest.yml or latest.json names is uploaded before either feed file, and the feed
// files are replaced last, so an updater never reads a feed that names a file not yet there.
test('the rolling feed gets the archive, installer and blockmap before latest.json and latest.yml, which are replaced last', () => {
	const archive = yml.indexOf('gh release upload "$FEED_TAG" ${RESUME:+--clobber} "layout/Namzu-app-$VERSION.zip"')
	const installer = yml.indexOf(
		'gh release upload "$FEED_TAG" ${RESUME:+--clobber} "installer/Namzu-Setup-$VERSION.exe" "installer/Namzu-Setup-$VERSION.exe.blockmap"',
	)
	const feedJson = yml.indexOf('gh release upload "$FEED_TAG" --clobber layout/latest.json')
	const feedYml = yml.indexOf('gh release upload "$FEED_TAG" --clobber installer/latest.yml')
	assert.ok(archive > 0 && installer > 0 && feedJson > 0 && feedYml > 0, 'every upload command is present')
	assert.ok(installer < feedYml && installer < feedJson, 'installer first, latest.yml and latest.json after')
	assert.ok(archive < feedYml && archive < feedJson, 'app archive first, latest.yml and latest.json after')
	assert.ok(!/delete-asset[^\n]*latest\.(yml|json)/.test(yml), 'a feed file is never deleted before the new one is uploaded')
})
