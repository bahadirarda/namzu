import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { EXIT_FAIL, EXIT_OK } from '../../exit-codes.js'
import {
	type FakeLoginServer,
	startFakeLoginServer,
} from '../../integrations/providers/__tests__/m365-fake-login-server.js'
import {
	m365CredentialPath,
	readStoredM365Credential,
} from '../../integrations/providers/m365/index.js'
import { parseLoginFlags, parseLogoutTarget, runM365Login } from '../login.js'

let home: string
let authority: FakeLoginServer
beforeEach(async () => {
	home = mkdtempSync(join(tmpdir(), 'namzu-m365-cmd-'))
	authority = await startFakeLoginServer()
})
afterEach(async () => {
	await authority.close()
	removeTempDir(home)
})

function run(flags: ReturnType<typeof parseLoginFlags>, input: PassThrough) {
	const lines: string[] = []
	const done = runM365Login({
		print: (text) => lines.push(text),
		flags,
		input,
		home,
		origin: authority.origin,
		openBrowser: () => false,
	})
	return { lines, done }
}

it('reads the Microsoft words for login and logout', () => {
	for (const word of ['m365', 'microsoft', 'copilot', 'm365copilot']) {
		expect(parseLoginFlags([word]).provider).toBe('m365copilot')
		expect(parseLogoutTarget([word])).toBe('m365copilot')
	}
	expect(parseLoginFlags(['m365', 'claude']).unknown).toEqual(['claude'])
})

it('prints the address and the steps, takes the pasted address, and stores the sign-in', async () => {
	const input = new PassThrough()
	const { lines, done } = run(parseLoginFlags(['m365']), input)
	// The address is printed before standard input is read; wait for it, not for the clock.
	while (lines.length === 0) await new Promise((resolve) => setImmediate(resolve))
	const printed = lines[0] as string
	expect(printed).toContain('This is not the right page')
	expect(printed).toContain('/common/oauth2/nativeclient?code=')
	const url = printed.split('\n').find((line) => line.startsWith(authority.origin)) as string
	input.write('\n') // a bare Enter is not an answer
	input.write(`${await authority.browse(url)}\n`)
	expect(await done).toBe(EXIT_OK)
	expect(lines.at(-1)).toContain('Signed in to Microsoft 365 Copilot as Ada Lovelace')
	expect(readStoredM365Credential(home)?.account).toBe('Ada Lovelace (ada@contoso.example)')
	for (const secret of authority.issuedAccessTokens) expect(lines.join('\n')).not.toContain(secret)
})

it('keeps the attempt when no paste can reach it, and --code finishes it', async () => {
	const closed = new PassThrough()
	closed.end()
	const first = run(parseLoginFlags(['m365']), closed)
	expect(await first.done).toBe(EXIT_OK)
	expect(first.lines.at(-1)).toContain('namzu auth login m365 --code')
	expect(existsSync(m365CredentialPath(home))).toBe(false)
	// The kept attempt's address is recorded by the authority when the browser visits it.
	const url = first.lines[0]
		?.split('\n')
		.find((line) => line.startsWith(authority.origin)) as string
	const address = await authority.browse(url)
	const second = run(parseLoginFlags(['m365', '--code', address]), new PassThrough())
	expect(await second.done).toBe(EXIT_OK)
	expect(readStoredM365Credential(home)).not.toBeNull()
})

it('ends with the plain sentence and a non-zero status when Microsoft turns the sign-in down', async () => {
	authority.switches.authorizeError = {
		error: 'access_denied',
		description: 'AADSTS65004: declined',
	}
	const input = new PassThrough()
	const { lines, done } = run(parseLoginFlags(['m365']), input)
	while (lines.length === 0) await new Promise((resolve) => setImmediate(resolve))
	const url = (lines[0] as string)
		.split('\n')
		.find((line) => line.startsWith(authority.origin)) as string
	input.write(`${await authority.browse(url)}\n`)
	expect(await done).toBe(EXIT_FAIL)
	expect(lines.at(-1)).toContain('Sign-in was cancelled.')
	expect(existsSync(m365CredentialPath(home))).toBe(false)
})
