import {
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rm,
	stat,
	symlink,
	utimes,
	writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
	EMPTY_AFTER_MS,
	NOTICE_AFTER_MS,
	type ScratchDisk,
	folderIn,
	realScratchDisk,
	sweepScratchFolders,
} from './scratch-cleanup.js'
import { SCRATCH_MARKER_FILE, createScratchWorkspace } from './scratch-workspace.js'

const DAY = 24 * 60 * 60 * 1000
const owned: string[] = []
afterEach(async () => {
	await Promise.all(owned.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function directory() {
	const path = await mkdtemp(join(tmpdir(), 'namzu-sweep-'))
	owned.push(path)
	return path
}
/** The folder looks as old as `ageMs` before `now`: the clock is a number, nothing waits. */
async function aged(path: string, now: number, ageMs: number) {
	const when = new Date(now - ageMs)
	for (const name of await readdir(path)) await utimes(join(path, name), when, when)
	await utimes(path, when, when)
}
const exists = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	)
const noneInUse = () => false

it('removes an empty folder only after a week, with its marker, and says so', async () => {
	const userData = await directory()
	const now = Date.now()
	const young = await createScratchWorkspace(userData, new Date(now))
	const old = await createScratchWorkspace(userData, new Date(now))
	await aged(old, now, EMPTY_AFTER_MS + DAY)
	await aged(young, now, EMPTY_AFTER_MS - DAY)
	const result = await sweepScratchFolders({ userData, now, inUse: noneInUse })
	expect(result.removed).toEqual([old])
	expect(await exists(old)).toBe(false)
	expect(await exists(young)).toBe(true)
})

it('never touches a folder with any file in it, however old, and tells once after a month', async () => {
	const userData = await directory()
	const now = Date.now()
	const folder = await createScratchWorkspace(userData, new Date(now))
	await writeFile(join(folder, 'notes.txt'), 'keep me')
	await aged(folder, now, EMPTY_AFTER_MS + DAY)
	const week = await sweepScratchFolders({ userData, now, inUse: noneInUse })
	expect(week).toEqual({ removed: [], keepFilesNotice: [] })

	await aged(folder, now, NOTICE_AFTER_MS + DAY)
	const first = await sweepScratchFolders({ userData, now, inUse: noneInUse })
	expect(first.removed).toEqual([])
	expect(first.keepFilesNotice).toEqual([folder])
	const second = await sweepScratchFolders({ userData, now, inUse: noneInUse })
	expect(second.keepFilesNotice).toEqual([])
	expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('keep me')
	expect(
		JSON.parse(await readFile(join(folder, SCRATCH_MARKER_FILE), 'utf8')).noticedAt,
	).toBeTruthy()
})

it('counts a change deep inside as recent', async () => {
	const userData = await directory()
	const now = Date.now()
	const folder = await createScratchWorkspace(userData, new Date(now))
	await mkdir(join(folder, 'deep'))
	await writeFile(join(folder, 'deep', 'a.txt'), 'x')
	await aged(join(folder, 'deep'), now, NOTICE_AFTER_MS + DAY)
	await aged(folder, now, NOTICE_AFTER_MS + DAY)
	await utimes(join(folder, 'deep', 'a.txt'), new Date(now - DAY), new Date(now - DAY))
	const result = await sweepScratchFolders({ userData, now, inUse: noneInUse })
	expect(result).toEqual({ removed: [], keepFilesNotice: [] })
})

it('keeps an empty old folder a conversation or open chat still uses', async () => {
	const userData = await directory()
	const now = Date.now()
	const folder = await createScratchWorkspace(userData, new Date(now))
	await aged(folder, now, EMPTY_AFTER_MS + DAY)
	const result = await sweepScratchFolders({ userData, now, inUse: (path) => path === folder })
	expect(result.removed).toEqual([])
	expect(await exists(folder)).toBe(true)
})

it('leaves folders with a wrong marker, no marker or a link alone', async () => {
	const userData = await directory()
	const outside = await directory()
	const now = Date.now()
	const root = join(userData, 'scratch')
	await createScratchWorkspace(userData, new Date(now))
	const noMarker = join(root, '2026-12-06-aaaaaa')
	await mkdir(noMarker)
	const wrong = join(root, '2026-12-06-bbbbbb')
	await mkdir(wrong)
	await writeFile(join(wrong, SCRATCH_MARKER_FILE), '{"version":1}')
	const linked = join(root, '2026-12-06-cccccc')
	await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir')
	for (const path of [noMarker, wrong]) await aged(path, now, EMPTY_AFTER_MS + 10 * DAY)
	const result = await sweepScratchFolders({ userData, now: now + 100 * DAY, inUse: noneInUse })
	expect(result.removed.some((path) => path.endsWith('aaaaaa'))).toBe(false)
	expect(await exists(noMarker)).toBe(true)
	expect(await exists(wrong)).toBe(true)
	expect(await exists(outside)).toBe(true)
})

it('puts the marker back and keeps the folder when something arrives during the removal', async () => {
	const userData = await directory()
	const now = Date.now()
	const folder = await createScratchWorkspace(userData, new Date(now))
	await aged(folder, now, EMPTY_AFTER_MS + DAY)
	const disk: ScratchDisk = {
		...realScratchDisk,
		removeEmptyFolder: async (path) => {
			await writeFile(join(path, 'late.txt'), 'arrived')
			return realScratchDisk.removeEmptyFolder(path)
		},
	}
	const result = await sweepScratchFolders({ userData, now, inUse: noneInUse, disk })
	expect(result.removed).toEqual([])
	expect(await readFile(join(folder, 'late.txt'), 'utf8')).toBe('arrived')
	expect(await exists(join(folder, SCRATCH_MARKER_FILE))).toBe(true)
})

it('has no recursive removal in it at all', async () => {
	const text = await readFile(new URL('./scratch-cleanup.ts', import.meta.url), 'utf8')
	const source = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
	expect(source).not.toMatch(/\brm\b|\brmSync\b|recursive|\bforce\b/)
	// The only way a disk can lose anything here: one file, one empty folder.
	expect(Object.keys(realScratchDisk).sort()).toEqual([
		'list',
		'modified',
		'removeEmptyFolder',
		'removeFile',
		'writeMarker',
	])
})

it('keeps an old empty folder a scheduled task works in, however its path is spelled', async () => {
	const userData = await directory()
	const now = Date.now()
	const folder = await createScratchWorkspace(userData, new Date(now))
	await aged(folder, now, EMPTY_AFTER_MS + DAY)
	const spelled = `${folder.replace(/\\/g, '/')}/`
	const kept = await sweepScratchFolders({
		userData,
		now,
		inUse: folderIn([spelled], false),
	})
	expect(kept.removed).toEqual([])
	expect(await exists(folder)).toBe(true)
	// Without the task it is an ordinary old empty folder and goes.
	const swept = await sweepScratchFolders({ userData, now, inUse: folderIn([], false) })
	expect(swept.removed).toEqual([folder])
	// Windows folds case.
	expect(folderIn(['C:\\Users\\Ada\\Scratch'], true)('c:/users/ada/scratch/')).toBe(true)
	expect(folderIn(['/Work/A'], false)('/work/a')).toBe(false)
})
