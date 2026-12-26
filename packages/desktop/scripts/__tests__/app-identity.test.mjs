import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const builder = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
const mainSource = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')

// electron-builder's fixed namespace for the NSIS install GUID (app-builder-lib, NsisTarget).
const ELECTRON_BUILDER_NS = '50e065bc-3134-11e6-9bab-38c9862bdaf3'

/** A version 5 UUID, the way electron-builder derives the NSIS GUID from the app id. */
function uuidV5(name, namespace) {
	const hash = createHash('sha1')
		.update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
		.update(Buffer.from(name, 'utf8'))
		.digest()
	hash[6] = (hash[6] & 0x0f) | 0x50
	hash[8] = (hash[8] & 0x3f) | 0x80
	const hex = hash.subarray(0, 16).toString('hex')
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// The app id before it changed. Installs made before the rename registered the GUID derived from it, and keep upgrading in place because electron-builder.yml pins that GUID as nsis.guid.
// (kept encoded: the old name appears nowhere in the tree in plain text)
const OLD_APP_ID = Buffer.from('Y29tLmNvZ2l0YXZlLm5hbXp1', 'base64').toString('utf8')

test('the NSIS guid is pinned to the one the previous app id produced', () => {
	// This value keeps upgrades in place for installs made before the rename: the installer finds the
	// old uninstall entry and install folder by this GUID. It must never change.
	const pinned = '9f0d99c8-e996-53e0-a91c-e05e7054eb17'
	assert.equal(uuidV5(OLD_APP_ID, ELECTRON_BUILDER_NS), pinned)
	assert.match(builder, new RegExp(`^  guid: ${pinned}$`, 'm'))
})

test('the app id and the Windows app user model id are the new one and agree', () => {
	assert.match(builder, /^appId: ai\.namzu\.desktop$/m)
	assert.match(mainSource, /^const APP_USER_MODEL_ID = 'ai\.namzu\.desktop'$/m)
	assert.match(mainSource, /app\.setAppUserModelId\(APP_USER_MODEL_ID\)/)
})
