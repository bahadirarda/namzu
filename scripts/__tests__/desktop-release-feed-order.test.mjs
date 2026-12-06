import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const yml = readFileSync(new URL('../../.github/workflows/desktop-release.yml', import.meta.url), 'utf8')

test('the rolling feed gets the installer and blockmap before latest.yml, and latest.yml is replaced last', () => {
	const installer = yml.indexOf('gh release upload "$FEED_TAG" "Namzu-Setup-$VERSION.exe" "Namzu-Setup-$VERSION.exe.blockmap"')
	const feedFile = yml.indexOf('gh release upload "$FEED_TAG" --clobber latest.yml')
	assert.ok(installer > 0 && feedFile > installer, 'installer first, latest.yml after')
	assert.equal(yml.indexOf('latest.yml', feedFile + 10) === -1 || !/delete-asset[^\n]*latest\.yml/.test(yml), true)
	assert.ok(!/delete-asset "\$FEED_TAG" "?latest\.yml/.test(yml), 'latest.yml is never deleted before the new one is uploaded')
})
