import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { setAutoVerify } from '../../integrations/dev-servers/launch-file.js'
import { webCheckReminders } from '../web-check.js'

const FILE = `// How this app is started.
{
  "version": "0.0.1",
  "configurations": [
    // the site
    { "name": "web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": 3000 }
  ]
}
`

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

async function project(file: string | null = FILE): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), 'namzu-web-check-'))
	dirs.push(root)
	if (file !== null) {
		await mkdir(join(root, '.namzu'))
		await writeFile(join(root, '.namzu', 'launch.json'), file)
	}
	return root
}

const nothing = () => ({ mine: false, others: false, stopped: false })

/** A conversation whose requests carry what the kernel would append for them. */
function conversation(root: string, running = nothing) {
	const messages: Message[] = []
	let calls = 0
	return {
		messages,
		says(content: string, source?: Record<string, unknown>) {
			messages.push({ role: 'user', content, ...(source ? { source } : {}) } as Message)
		},
		calls(name: string, path: string, isError?: boolean) {
			calls += 1
			const id = `call-${calls}`
			messages.push({
				role: 'assistant',
				content: '',
				toolCalls: [
					{ id, type: 'function', function: { name, arguments: JSON.stringify({ path }) } },
				],
			} as Message)
			messages.push({
				role: 'tool',
				toolCallId: id,
				content: isError ? 'refused' : 'ok',
				...(isError ? { isError: true } : {}),
			} as Message)
		},
		/** One model request: what it is told on top of the conversation. */
		async request(standingOnly = false): Promise<string[]> {
			const out = await webCheckReminders({ messages, standingOnly, root, running })
			for (const content of out)
				messages.push({
					role: 'user',
					content,
					source: { type: 'runtime-context', kind: 'reminder' },
				} as Message)
			return out
		},
	}
}

const reminders = (out: readonly string[]) =>
	out.filter((text) => text.startsWith('<system-reminder kind="web-check">'))

describe('checking a change in the browser', () => {
	it('says how once, and reminds once a reply after the first web file is changed', async () => {
		const chat = conversation(await project())
		chat.says('restyle it')

		const first = await chat.request()
		expect(first).toHaveLength(1)
		expect(first[0]).toContain('<system-reminder kind="web-check-rules">')
		expect(first[0]).toContain('Never ask the person to check it for you.')
		expect(first[0]).toContain('if it is not running, unless the person stopped it.')

		chat.calls('edit', 'app/styles.css')
		expect(reminders(await chat.request())).toHaveLength(1)
		chat.calls('write', 'app/theme.scss')
		expect(await chat.request()).toEqual([])
		// What the person adds while the reply runs is the same reply.
		chat.says('and the footer', { type: 'runtime-context', kind: 'steering' })
		chat.calls('edit', 'app/footer.tsx')
		expect(await chat.request()).toEqual([])

		chat.says('now the header')
		expect(await chat.request()).toEqual([])
		chat.calls('edit', 'app/header.vue')
		expect(reminders(await chat.request())).toHaveLength(1)
	})

	it('says nothing for a file a page is not made of, or a change that was not made', async () => {
		const chat = conversation(await project())
		chat.says('tidy up')
		await chat.request()

		chat.calls('edit', 'README.md')
		chat.calls('write', 'design/board.dc.html')
		chat.calls('edit', 'app/page.tsx', true)
		chat.calls('read', 'app/page.tsx')
		expect(await chat.request()).toEqual([])
		chat.calls('write', 'public/index.html')
		expect(reminders(await chat.request())).toHaveLength(1)
	})

	it.each([
		[
			{ mine: true, others: true, stopped: false },
			'a development server of this conversation is running: check the change',
		],
		[
			{ mine: false, others: true, stopped: false },
			'is running in another conversation: leave it, start your own',
		],
		[
			{ mine: false, others: false, stopped: false },
			'no development server is running: start one with dev_server',
		],
		[
			{ mine: false, others: true, stopped: true },
			'do not start one to check the change unless they ask',
		],
	])('words the reminder for who runs a server: %o', async (running, words) => {
		const chat = conversation(await project(), () => running)
		chat.says('go')
		chat.calls('edit', 'a.js')
		const [told] = reminders(await chat.request())
		expect(told).toContain(words)
	})

	it('has nothing for a project without the file, or with no usable server in it', async () => {
		for (const file of [null, '{ "configurations": [{ "name": "x", "port": 0 }] }', '{']) {
			const chat = conversation(await project(file))
			chat.says('go')
			chat.calls('edit', 'a.css')
			expect(await chat.request(), String(file)).toEqual([])
		}
	})

	it('is turned off in the file, which keeps its comments, and says so to a chat that heard it', async () => {
		const root = await project()
		const chat = conversation(root)
		chat.says('go')
		await chat.request()

		await setAutoVerify(root, false)

		const written = await readFile(join(root, '.namzu', 'launch.json'), 'utf8')
		expect(written).toContain('"autoVerify": false,')
		expect(written).toContain('// How this app is started.')
		expect(written).toContain('// the site')
		chat.calls('edit', 'a.css')
		const [changed, ...rest] = await chat.request()
		expect(rest).toEqual([])
		expect(changed).toContain('turned automatic checking off')
		expect(await chat.request()).toEqual([])
		// A compaction that took the note brings only what stands.
		chat.messages.splice(0, chat.messages.length, { role: 'user', content: 'go' } as Message)
		chat.calls('edit', 'a.css')
		expect(reminders(await chat.request(true))).toEqual([])

		await setAutoVerify(root, true)
		expect(await readFile(join(root, '.namzu', 'launch.json'), 'utf8')).toContain(
			'"autoVerify": true,',
		)
	})

	it('writes only into the file that is there, never through a link', async () => {
		const bare = await project(null)
		await expect(setAutoVerify(bare, false)).rejects.toThrow()

		const elsewhere = await project()
		const linked = await project(null)
		await mkdir(join(linked, '.namzu'))
		await symlink(join(elsewhere, '.namzu', 'launch.json'), join(linked, '.namzu', 'launch.json'))
		await expect(setAutoVerify(linked, false)).rejects.toThrow('is a link')
		expect(await readFile(join(elsewhere, '.namzu', 'launch.json'), 'utf8')).toBe(FILE)
	})
})
