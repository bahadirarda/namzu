/**
 * The person's own "!" command on its way to the engine: what has to happen before it may run. The
 * engine is the isolated fixture, which runs nothing.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

/** A linked worktree as far as the app looks: its `.git` file and the entry that points back. */
function copy(root: string) {
	const path = join(root, 'copy')
	mkdirSync(path)
	mkdirSync(join(root, 'admin'))
	writeFileSync(join(path, '.git'), 'gitdir: ../admin\n')
	writeFileSync(join(root, 'admin', 'gitdir'), join(path, '.git'))
	return { path, folder: path, label: 'copy', branch: 'namzu/copy' }
}

async function setup(setupFailure?: string) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-shell-run-'))
	directories.push(root)
	const log = join(root, 'requests')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_SHELL: '1',
				FIXTURE_CHECKOUT: JSON.stringify({ ...copy(root), setupFailure }),
			},
		},
		() => {},
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	/** The engine's requests of these names, in the order it was asked. */
	const asked = (...methods: string[]) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: { sessionId?: string } })
			.filter((frame) => methods.includes(frame.method))
	return { owner, id: session.id, asked }
}

const RUN = 'namzu/shell/run'
const CHECKOUT = 'namzu/conversations/checkout'

it('makes the worktree the switch asks for before the command runs, and runs it there', async () => {
	const { owner, id, asked } = await setup()
	await owner.runShellCommand(id, 'npm install', 'one', {})
	const order = asked(CHECKOUT, RUN)
	expect(order.map((frame) => frame.method)).toEqual([CHECKOUT, RUN])
	// The engine is told which conversation, so it finds the copy rather than the project folder.
	expect(order[1]?.params.sessionId).toBeDefined()
	// The next command finds the copy made.
	await owner.runShellCommand(id, 'ls', 'two', {})
	expect(asked(CHECKOUT)).toHaveLength(1)
})

it('runs nothing where the new worktree’s setup failed, once, as for a first message', async () => {
	const { owner, id, asked } = await setup('pnpm install exited with 1')
	await expect(owner.runShellCommand(id, 'ls', 'one', {})).rejects.toMatchObject({ notSent: true })
	expect(asked(RUN)).toEqual([])
	await owner.runShellCommand(id, 'ls', 'two', {})
	expect(asked(RUN)).toHaveLength(1)
})

it('does not run a command stopped before the engine had it', async () => {
	const { owner, id, asked } = await setup()
	const running = owner.runShellCommand(id, 'rm -r build', 'one')
	const stopped = owner.stopShellCommand(id, 'one')
	expect(await running).toEqual({
		record: '<shell-input>rm -r build</shell-input>',
		interrupted: true,
	})
	await stopped
	expect(asked(RUN)).toEqual([])
	// A later run of its own is not held back by that Stop.
	expect((await owner.runShellCommand(id, 'ls', 'one')).interrupted).toBe(false)
	expect(asked(RUN)).toHaveLength(1)
})
