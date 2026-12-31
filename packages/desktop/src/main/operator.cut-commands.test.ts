import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

import type { DesktopEvent } from '../shared/protocol.js'
import { JOBS_CUT_NOTIFICATION } from '../shared/workflow-protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

/**
 * The engine names a conversation's cut-off commands each time it is opened, until the model has
 * been told. The app writes the line under the conversation once.
 */

const roots: string[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(
		roots
			.splice(0)
			.map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

it('writes the line of cut-off commands once, however often the engine says it', async () => {
	const root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-cut-line-')))
	roots.push(root)
	vi.spyOn(RuntimeClient.prototype, 'start').mockResolvedValue(undefined)
	vi.spyOn(RuntimeClient.prototype, 'close').mockResolvedValue(undefined)
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
	) {
		if (method === 'namzu/project/status') return { cwd: this.cwd, trusted: true }
		if (method === 'session/new') return { sessionId: 'fixture-session' }
		return {}
	})
	const lines: unknown[] = []
	const owner = new Operator({ program: process.execPath, args: [] }, (event: DesktopEvent) => {
		if (event.kind === 'conversation-updated') lines.push(event.view.threadNews ?? [])
	})
	try {
		const project = await owner.openProject(root)
		await owner.newConversation(project.id)
		const client = (await owner.terminalHost(project.id)).connection
		const say = (commands: string[]) =>
			client.emit('frame', {
				method: JOBS_CUT_NOTIFICATION,
				params: { sessionId: 'fixture-session', commands },
			})
		lines.length = 0

		say(['make all'])
		say(['make all'])
		expect(lines.at(-1)).toMatchObject([{ event: 'cut', title: '“make all”' }])
		expect(lines).toHaveLength(1)

		// Others cut off later are a line of their own.
		say(['npm run dev'])
		expect(lines.at(-1)).toHaveLength(2)
	} finally {
		await owner.close()
	}
})
