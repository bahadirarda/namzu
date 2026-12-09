import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { MICROSOFT_SIGN_IN_CAPABILITY, UPDATE_DESKTOP_FOR_M365 } from '../desktop-host-signin.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-desktop-host-ms-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.stubEnv('NAMZU_NETWORK', 'off')
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const rows = [
	{
		id: 'anthropic',
		label: 'Claude',
		state: 'not-connected',
		canSaveKey: true,
		hasSavedKey: false,
	},
	{
		id: 'm365copilot',
		label: 'Microsoft 365 Copilot',
		state: 'not-connected',
		canSaveKey: false,
		hasSavedKey: false,
		help: 'Sign in with your work or school account.',
	},
]

function host(offers?: (capability: string) => boolean) {
	const runtime = Object.assign(
		createCliAcpRuntime(
			{
				config: {},
				formatter: { name: 'text', print: () => {}, info: () => {}, error: () => {} },
			},
			{
				decideTrust: decideHeadlessTrust,
				resolveSession: async (sessionId: string) => ({ sessionId }),
			} as unknown as AcpRuntimeDependencies,
		),
		{ providerConnections: async () => ({ providers: structuredClone(rows) }) },
	)
	return createDesktopHostExtensions(
		runtime,
		cwd,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		offers,
	)
}

type Host = ReturnType<typeof host>
const call = (h: Host, method: string, params: Record<string, unknown>): Promise<unknown> =>
	Promise.resolve(
		(h as unknown as Record<string, (p: Record<string, unknown>) => unknown>)[method]?.(params),
	)

type Answer = { providers: { id: string; help?: string }[] }

it('an app that did not name the Microsoft sign-in window gets no sign-in and a plain row', async () => {
	const older = host()
	expect(await call(older, 'namzu/providers/signin/available', {})).not.toContain('m365copilot')
	expect(await call(older, 'namzu/providers/signin/available', {})).toContain('anthropic')
	await expect(
		call(older, 'namzu/providers/signin/start', { providerId: 'm365copilot' }),
	).rejects.toMatchObject({ data: { code: 'unsupported-provider-signin' } })
	const answer = (await call(older, 'namzu/providers/connections', {})) as Answer
	expect(answer.providers.find((row) => row.id === 'm365copilot')?.help).toBe(
		UPDATE_DESKTOP_FOR_M365,
	)
	expect(answer.providers.find((row) => row.id === 'anthropic')?.help).toBeUndefined()
	expect(UPDATE_DESKTOP_FOR_M365.startsWith('Update Namzu Desktop to sign in')).toBe(true)
	expect(UPDATE_DESKTOP_FOR_M365.length).toBeLessThanOrEqual(400)
})

it('an app that named it is offered the sign-in and the row as the engine wrote it', async () => {
	const current = host((capability) => capability === MICROSOFT_SIGN_IN_CAPABILITY)
	expect(await call(current, 'namzu/providers/signin/available', {})).toContain('m365copilot')
	const answer = (await call(current, 'namzu/providers/connections', {})) as Answer
	expect(answer.providers.find((row) => row.id === 'm365copilot')?.help).toBe(
		'Sign in with your work or school account.',
	)
})
