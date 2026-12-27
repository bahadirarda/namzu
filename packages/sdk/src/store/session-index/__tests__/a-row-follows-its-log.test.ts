import {
	chmodSync,
	cpSync,
	mkdtempSync,
	renameSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SqliteSessionIndex, sqliteAvailable } from '../sqlite.js'
import { SLUG, homeWithFixtures, syntheticLog } from './support.js'

/** A log can move without a byte of it changing: a renamed project folder, a copied home. */

const MOVED = '-work-moved'

/** A permission bit keeps nothing from root, and Windows has none to set. */
const canLockAFolder = process.platform !== 'win32' && process.getuid?.() !== 0

let root: string
let home: string
const open: SqliteSessionIndex[] = []

async function openIndex(at: string, options: { syncOnDemand?: boolean } = {}) {
	const index = await SqliteSessionIndex.open({
		home: at,
		path: join(at, 'index.sqlite'),
		...options,
	})
	open.push(index)
	return index
}

beforeEach(() => {
	if (!sqliteAvailable()) return
	root = mkdtempSync(join(tmpdir(), 'namzu-session-index-'))
	home = join(root, 'home')
	homeWithFixtures(home)
})

afterEach(() => {
	vi.restoreAllMocks()
	if (!sqliteAvailable()) return
	for (const index of open.splice(0)) index.close()
	rmSync(root, { recursive: true, force: true })
})

function logIn(at: string, label: string) {
	const { sessionId, text } = syntheticLog(label, 1)
	const logPath = join(at, 'projects', SLUG, `${sessionId}.jsonl`)
	return { log: { slug: SLUG, sessionId, logPath }, text }
}

/** A home with one conversation of its own, indexed, then copied; the original stays. */
async function copiedHome(label: string) {
	const { log, text } = logIn(home, label)
	writeFileSync(log.logPath, text)
	;(await openIndex(home)).close()
	const copy = join(root, 'copy')
	cpSync(home, copy, { recursive: true })
	return { copy, log: logIn(copy, label).log }
}

describe.skipIf(!sqliteAvailable())('a row whose log moved', () => {
	it('is filed under the copy by the first sync of a copied home', async () => {
		const { copy } = await copiedHome('copied')

		const rows = await (await openIndex(copy)).listSessions()

		expect(rows.length).toBeGreaterThan(1)
		expect(rows.filter((row) => !row.logPath.startsWith(copy + sep))).toEqual([])
	})

	it('goes at a sync when the conversation is deleted in a copied home', async () => {
		const { copy, log } = await copiedHome('deleted-before-the-sync')
		unlinkSync(log.logPath)

		const index = await openIndex(copy)

		expect(await index.getSession(log.sessionId)).toBeUndefined()
	})

	it('goes at a refresh when the conversation is deleted in a copied home', async () => {
		const { copy, log } = await copiedHome('deleted-before-the-refresh')
		const index = await openIndex(copy, { syncOnDemand: true })
		unlinkSync(log.logPath)

		await expect(index.refresh(log)).resolves.toBe('missing')

		expect(await index.getSession(log.sessionId)).toBeUndefined()
	})

	it.skipIf(!canLockAFolder)(
		'is dropped without a look into the home it was copied from',
		async () => {
			const { copy, log } = await copiedHome('old-home-unreadable')
			unlinkSync(log.logPath)
			chmodSync(home, 0o000)
			try {
				const index = await openIndex(copy)

				expect(await index.getSession(log.sessionId)).toBeUndefined()
			} finally {
				chmodSync(home, 0o700)
			}
		},
	)

	it('is listed under the new name after its project folder is renamed', async () => {
		const index = await openIndex(home)
		const before = await index.listSessions({ slug: SLUG })
		renameSync(join(home, 'projects', SLUG), join(home, 'projects', MOVED))

		await index.sync(home)

		const after = await index.listSessions({ slug: MOVED })
		expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id))
		expect(after.filter((row) => !row.logPath.includes(`${sep}${MOVED}${sep}`))).toEqual([])
		expect(await index.listSessions({ slug: SLUG })).toEqual([])
	})

	it('stays when another process renamed the folder after this one listed the logs', async () => {
		const first = await openIndex(home)
		const second = await openIndex(home)
		const before = await second.listSessions()
		const steps = second as unknown as { refreshNow(...args: unknown[]): Promise<unknown> }
		const refresh = steps.refreshNow.bind(second)
		vi.spyOn(steps, 'refreshNow').mockImplementationOnce(async (...args) => {
			renameSync(join(home, 'projects', SLUG), join(home, 'projects', MOVED))
			await first.sync(home)
			return refresh(...args)
		})

		await second.sync(home)

		const after = await second.listSessions({ slug: MOVED })
		expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id))
	})

	it('goes, and does not end the sync, when a file stands where its folder was', async () => {
		const index = await openIndex(home)
		rmSync(join(home, 'projects', SLUG), { recursive: true })
		writeFileSync(join(home, 'projects', SLUG), '')

		await index.sync(home)

		expect(await index.listSessions()).toEqual([])
	})
})
