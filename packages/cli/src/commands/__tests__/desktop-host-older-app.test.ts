import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { answerFolderEntries, readFolderEntries } from '../../config/folder-entries.js'
import { isTrusted, trustDir } from '../../integrations/trust/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { SCHEDULE_CARD_CAPABILITY } from '../../schedule/review-card.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'
import { TOOL_SERVERS_CAPABILITY } from '../desktop-tool-servers.js'

/**
 * A Desktop from before tool servers sends no list of what it showed: for it a
 * yes to the folder is a yes to all the folder declares then. Every other client
 * approves what it names, and nothing when it names nothing.
 */

let root: string
let cwd: string
const HOOK = { hooks: { pre_tool_use: [{ command: 'guard.sh', matcher: 'bash' }] } }

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-older-app-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	writeFileSync(join(cwd, 'namzu.config.json'), JSON.stringify(HOOK))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

/** The host of the folder, as a client naming these capabilities sees it. */
function host(...offered: string[]) {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const methods = createDesktopHostExtensions(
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
		(capability) => offered.includes(capability),
	)
	return { runtime, methods }
}

/** The canonical folder, as the host names it. */
let canonical = ''
const states = () => readFolderEntries({ cwd: canonical }).map((entry) => entry.state)

async function trust(offered: string[], params: Record<string, unknown> = {}) {
	const { runtime, methods } = host(...offered)
	canonical = (methods['namzu/project/status']() as { cwd: string }).cwd
	try {
		return await methods['namzu/project/trust']({ confirmed: true, cwd: canonical, ...params })
	} finally {
		await runtime.close()
	}
}

const older = [SCHEDULE_CARD_CAPABILITY]

describe('a yes to the folder from an older Desktop', () => {
	it('approves what the folder declares now', async () => {
		await trust(older)
		expect(states()).toEqual(['approved'])
	})

	it.each([
		['an empty list', older, { approve: [] }],
		['a current app', [SCHEDULE_CARD_CAPABILITY, TOOL_SERVERS_CAPABILITY], {}],
		['a client that names no schedule card', [], {}],
	])('approves nothing for %s', async (_who, offered, params) => {
		await trust(offered, params)
		expect(isTrusted(canonical)).toBe(true)
		expect(states()).toEqual(['waiting'])
	})

	it('keeps off what the person turned off', async () => {
		await trust([], {})
		const [entry] = readFolderEntries({ cwd: canonical })
		answerFolderEntries({ cwd: canonical }, 'off', [entry as NonNullable<typeof entry>])
		await trust(older)
		expect(states()).toEqual(['off'])
	})

	it('leaves a new folder untrusted when its settings cannot be read, naming the file', async () => {
		writeFileSync(join(cwd, 'namzu.config.json'), '{ broken')
		await expect(trust(older)).rejects.toThrow(
			'Namzu can’t read the settings in “namzu.config.json”. Fix that, then trust the folder again.',
		)
		expect(isTrusted(canonical)).toBe(false)
		// The default read still answers with nothing; the strict one says so.
		expect(readFolderEntries({ cwd: canonical })).toEqual([])
		expect(() => readFolderEntries({ cwd: canonical }, true)).toThrow()
	})

	it('leaves a folder that was already trusted trusted', async () => {
		trustDir(cwd)
		writeFileSync(join(cwd, 'namzu.config.json'), '{ broken')
		await expect(trust(older)).rejects.toThrow(/can’t read/)
		expect(isTrusted(canonical)).toBe(true)
	})
})
