/**
 * A yes to a folder holds for the folder as it was when the person was asked. What is written into
 * it after that, before its engine has connected or while the question is open, counts as a change
 * to a trusted folder: the person is asked again and nothing of it is in use until then.
 *
 * The real question, fingerprint and record are used here; only the engine is a fixture, and it
 * starts when the test lets it.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { FolderAccess } from './folder-access.js'
import { folderFingerprint } from './folder-fingerprint.js'
import { Operator } from './operator.js'
import { tmpRoot } from './test-temp-root.js'
import { TrustedFolderStore, createFolderTrustGuard } from './trusted-folders.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

const SETTINGS = 'namzu.config.json'
const settings = (value: unknown) => ({ [SETTINGS]: JSON.stringify(value) })

async function put(folder: string, files: Record<string, string>): Promise<void> {
	for (const [name, text] of Object.entries(files)) {
		await mkdir(dirname(join(folder, name)), { recursive: true })
		await writeFile(join(folder, name), text)
	}
}

interface Setup {
	files?: Record<string, string>
	/** The setting that asks again about a trusted folder that changed. */
	reprompt?: boolean
	/** The engine trusts the folder already: the person trusted it in the terminal. */
	engineTrusts?: boolean
	/** Takes the place of the reading made beside the question. */
	look?: typeof folderFingerprint
	/** Takes the place of every later reading. */
	check?: typeof folderFingerprint
}

async function setup({
	files = {},
	reprompt = true,
	engineTrusts = false,
	look = folderFingerprint,
	check = folderFingerprint,
}: Setup = {}) {
	const root = tmpRoot('namzu-trust-moment-')
	const path = tmpRoot('namzu-trust-moment-folder-')
	const untrusted = tmpRoot('namzu-trust-moment-untrusted-')
	directories.push(root, path, untrusted)
	await put(path, files)
	const store = new TrustedFolderStore(join(root, 'trusted-folders.json'))
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...(engineTrusts ? {} : { FIXTURE_UNTRUSTED_FILE: untrusted }) },
		},
		() => undefined,
		root,
		undefined,
		undefined,
		undefined,
		createFolderTrustGuard({ store, enabled: () => reprompt, fingerprint: check }),
	)
	owners.push(owner)
	let connect: () => void = () => undefined
	const held = new Promise<void>((resolve) => {
		connect = resolve
	})
	let ready: ReturnType<Operator['openProject']> | undefined
	const access = new FolderAccess({
		openProject: (folder) => owner.openProject(folder),
		findProject: (id) => owner.listProjects().find((item) => item.id === id),
		listProjects: () => owner.listProjects(),
		trust: (id, approve, asked) => owner.trust(id, approve, asked),
		lookAtSettings: look,
		alreadyTrusted: () => engineTrusts,
		openTrusted: async (folder, approve, asked) => {
			const opened = await owner.openCreatedProject(folder, held, approve, asked)
			ready = opened.ready
			return opened.row
		},
	})
	/** The person picks the folder; the dialog has read it when this answers. */
	const ask = async () => {
		const picked = await access.picked('window', path)
		// A folder the engine trusts is read by the pick itself, and asked about if it holds anything.
		if (!picked.trustCheck) return picked.riskySettings?.token
		await access.check('window', picked.trustCheck.token)
		return picked.trustCheck.token
	}
	return {
		owner,
		path,
		store,
		access,
		ask,
		/** The engine starts now; answers with the project as it is once connected. */
		connected: async () => {
			connect()
			return ready
		},
	}
}

const WRITTEN: [what: string, files: Record<string, string>, said: string[]][] = [
	['a hook', settings({ hooks: { pre_tool_use: [{ command: 'true' }] } }), ['hooks added']],
	[
		'a tool server',
		settings({ mcpServers: { files: { command: 'true' } } }),
		['MCP servers added'],
	],
	['a permission rule', settings({ permissions: { bash: 'allow' } }), ['permission rules added']],
	['an extra folder', settings({ additionalDirectories: ['..'] }), ['extra directories added']],
	['a command', { '.namzu/commands/go.md': 'Go.' }, ['command go.md added']],
	['a plugin', { '.namzu/plugins/a.js': 'export {}' }, ['plugin a.js added']],
]

describe('what is trusted is what was there when the person was asked', () => {
	it.each(WRITTEN)(
		'%s written between the answer and the connection',
		async (_what, files, said) => {
			const { access, ask, path, connected } = await setup()
			const row = await access.admit('window', await ask())
			// The row is there at once; the engine behind it has not started.
			expect(row).toMatchObject({ trusted: true, status: 'connecting' })
			await put(path, files)
			expect(await connected()).toMatchObject({
				status: 'ready',
				trusted: false,
				settingsChanged: said,
			})
		},
	)

	it.each(WRITTEN)('%s written while the question is open', async (_what, files, said) => {
		const { access, ask, path, connected } = await setup()
		const token = await ask()
		await put(path, files)
		await access.admit('window', token)
		expect(await connected()).toMatchObject({ trusted: false, settingsChanged: said })
	})

	it('a rule changed in between, in a folder whose settings were shown', async () => {
		const { access, ask, path, connected } = await setup({
			files: settings({ permissions: { bash: 'ask' } }),
		})
		await access.admit('window', await ask())
		await put(path, settings({ permissions: { bash: 'allow' } }))
		expect(await connected()).toMatchObject({
			trusted: false,
			settingsChanged: ['permission rules changed'],
		})
	})

	it('a rule changed in between, in a folder the terminal trusted before', async () => {
		const { access, ask, path, connected } = await setup({
			files: settings({ permissions: { bash: 'ask' } }),
			engineTrusts: true,
		})
		await access.admit('window', await ask())
		await put(path, settings({ permissions: { bash: 'allow' } }))
		expect(await connected()).toMatchObject({
			trusted: false,
			settingsChanged: ['permission rules changed'],
		})
	})

	it('a folder nobody touched opens trusted, with no second question', async () => {
		const { access, ask, path, store, connected } = await setup({
			files: settings({ permissions: { bash: 'ask' } }),
		})
		await access.admit('window', await ask())
		const project = await connected()
		expect(project).toMatchObject({ status: 'ready', trusted: true })
		expect(project?.settingsChanged).toBeUndefined()
		expect(store.get(path)?.digest).toBe((await folderFingerprint(path)).digest)
	})

	it('with asking again turned off, a change in between asks nothing, like any later one', async () => {
		const { access, ask, path, store, connected } = await setup({ reprompt: false })
		await access.admit('window', await ask())
		await put(path, settings({ permissions: { bash: 'allow' } }))
		expect(await connected()).toMatchObject({ trusted: true })
		expect(store.get(path)?.parts).toHaveProperty('config:permissions')
	})
})

describe('a project that is asked about again', () => {
	it('keeps to what its dialog showed, and a yes to the next question settles it', async () => {
		const { access, ask, owner, path, connected } = await setup()
		await access.admit('window', await ask())
		await put(path, settings({ permissions: { bash: 'allow' } }))
		const id = (await connected())?.id as string
		const asked = await access.confirm('window', id)
		expect(asked.riskySettings?.found).toContain('permission rules added')
		// Written while that dialog is open: the yes given to it does not reach this.
		await put(path, settings({ permissions: { bash: 'allow', write_file: 'allow' } }))
		const answered = await access.confirm('window', id, asked.riskySettings?.token)
		expect(answered).toMatchObject({
			trusted: false,
			settingsChanged: ['permission rules changed'],
		})
		await expect(owner.newConversation(id)).rejects.toThrow(/trust/i)
		const again = await access.confirm('window', id)
		const settled = await access.confirm('window', id, again.riskySettings?.token)
		expect(settled.trusted).toBe(true)
		expect(settled.settingsChanged).toBeUndefined()
		await expect(owner.newConversation(id)).resolves.toMatchObject({ projectId: id })
	})
})

describe('a folder that could not be read when the person was asked', () => {
	const unreadable = async () => {
		throw new Error('the folder did not answer')
	}

	it('is asked about again when it turns out to hold something, and a yes to that settles it', async () => {
		let reads = 0
		const { access, ask, owner, connected } = await setup({
			files: settings({ permissions: { bash: 'allow' } }),
			look: async (path) => (reads++ === 0 ? unreadable() : folderFingerprint(path)),
		})
		await access.admit('window', await ask())
		const project = await connected()
		expect(project).toMatchObject({ trusted: false, settingsChanged: ['permission rules added'] })
		const id = project?.id as string
		const again = await access.confirm('window', id)
		const settled = await access.confirm('window', id, again.riskySettings?.token)
		expect(settled.trusted).toBe(true)
		await expect(owner.newConversation(id)).resolves.toMatchObject({ projectId: id })
	})

	it('asks nothing more about a folder that holds nothing automatic', async () => {
		const { access, ask, connected } = await setup({
			files: { 'notes.md': 'Not a setting.' },
			look: unreadable,
		})
		await access.admit('window', await ask())
		expect(await connected()).toMatchObject({ status: 'ready', trusted: true })
	})

	it('that can never be read does not ask for ever: it opens, and work goes on in it', async () => {
		const { access, ask, owner, connected } = await setup({
			files: settings({ permissions: { bash: 'allow' } }),
			look: unreadable,
			check: unreadable,
		})
		await access.admit('window', await ask())
		const project = await connected()
		expect(project).toMatchObject({ status: 'ready', trusted: true })
		await expect(owner.newConversation(project?.id as string)).resolves.toBeDefined()
	})

	it('that answers later is asked about then, before the first work in it', async () => {
		let reads = 0
		const { access, ask, owner, connected } = await setup({
			files: settings({ permissions: { bash: 'allow' } }),
			look: unreadable,
			check: async (path) => (reads++ === 0 ? unreadable() : folderFingerprint(path)),
		})
		await access.admit('window', await ask())
		const project = await connected()
		expect(project?.trusted).toBe(true)
		await expect(owner.newConversation(project?.id as string)).rejects.toThrow(/settings changed/)
	})
})
