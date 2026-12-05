import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerSignInFileIsBlank } from './harness-credentials.js'

const homes: string[] = []
function homeWith(text: string | null): string {
	const home = mkdtempSync(join(tmpdir(), 'blank-sign-in-'))
	homes.push(home)
	if (text !== null) {
		mkdirSync(join(home, '.claude'))
		writeFileSync(join(home, '.claude', '.credentials.json'), text)
	}
	return home
}
afterEach(() => {
	for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('a blanked Claude sign-in file', () => {
	it('is told apart from no file and from a usable file', () => {
		const blank = '{"claudeAiOauth":{"accessToken":"","refreshToken":"","expiresAt":0}}'
		expect(ownerSignInFileIsBlank(homeWith(blank), {})).toBe(true)
		expect(ownerSignInFileIsBlank(homeWith(null), {})).toBe(false)
		expect(ownerSignInFileIsBlank(homeWith('{"claudeAiOauth":{"accessToken":"a"}}'), {})).toBe(
			false,
		)
	})
})
