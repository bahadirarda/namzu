import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { isNormalChatWorkspace } from './normal-chat-workspace.js'
import {
	SCRATCH_MARKER_FILE,
	createScratchWorkspace,
	isScratchFolderName,
	isScratchWorkspace,
	readScratchMarker,
	scratchFolderName,
} from './scratch-workspace.js'

const owned: string[] = []
afterEach(async () => {
	await Promise.all(owned.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function directory() {
	const path = await mkdtemp(join(tmpdir(), 'namzu-scratch-'))
	owned.push(path)
	return path
}

it('names a folder by day and six hex characters', () => {
	const name = scratchFolderName(new Date(2026, 11, 6, 10), () => Buffer.from([0xa1, 0xb2, 0xc3]))
	expect(name).toBe('2026-12-06-a1b2c3')
	expect(isScratchFolderName(name)).toBe(true)
	for (const bad of ['2026-12-06', '2026-12-06-XYZ123', 'chats', '2026-12-06-a1b2c3d', '../x'])
		expect(isScratchFolderName(bad)).toBe(false)
})

it('makes a private folder with its marker under the scratch parent', async () => {
	const userData = await directory()
	const path = await createScratchWorkspace(userData, new Date(2026, 11, 6, 10))
	expect(path).toMatch(/[\\/]scratch[\\/]2026-12-06-[0-9a-f]{6}$/)
	const marker = JSON.parse(await readFile(join(path, SCRATCH_MARKER_FILE), 'utf8'))
	expect(marker).toMatchObject({
		version: 1,
		kind: 'namzu-desktop-scratch',
		id: path.split(/[\\/]/).pop(),
	})
	expect(await isScratchWorkspace(path, userData)).toBe(true)
	// The same trust the shared chat folder has, and no more.
	expect(await isNormalChatWorkspace(path, userData)).toBe(true)
	expect(await isScratchWorkspace(path)).toBe(false)
})

it('gives two chats two different folders, even in the same moment', async () => {
	const userData = await directory()
	const now = new Date(2026, 11, 6, 10)
	const a = await createScratchWorkspace(userData, now)
	const b = await createScratchWorkspace(userData, now)
	expect(a).not.toBe(b)
})

it('keeps trying when a name is taken', async () => {
	const userData = await directory()
	const now = new Date(2026, 11, 6, 10)
	const first = Buffer.from([1, 2, 3])
	const second = Buffer.from([4, 5, 6])
	const answers = [first, first, second]
	const a = await createScratchWorkspace(userData, now, () => first)
	const b = await createScratchWorkspace(userData, now, () => answers.shift() ?? second)
	expect(b).not.toBe(a)
	expect(b.endsWith('2026-12-06-040506')).toBe(true)
})

it('trusts only a direct child of the scratch parent with a valid marker', async () => {
	const userData = await directory()
	const path = await createScratchWorkspace(userData, new Date(2026, 11, 6, 10))
	const name = path.split(/[\\/]/).pop() as string
	const root = join(userData, 'scratch')

	// A folder somebody else made with the right name pattern but no marker.
	const bare = join(root, '2026-12-06-000000')
	await mkdir(bare)
	expect(await isScratchWorkspace(bare, userData)).toBe(false)

	// A marker that says another id, or is not what the app writes.
	const wrongId = join(root, '2026-12-06-111111')
	await mkdir(wrongId)
	await writeFile(
		join(wrongId, SCRATCH_MARKER_FILE),
		await readFile(join(path, SCRATCH_MARKER_FILE), 'utf8'),
	)
	expect(await readScratchMarker(wrongId)).toBeUndefined()
	const junk = join(root, '2026-12-06-222222')
	await mkdir(junk)
	await writeFile(join(junk, SCRATCH_MARKER_FILE), 'not json')
	expect(await isScratchWorkspace(junk, userData)).toBe(false)

	// A deeper folder, a sibling outside the parent, and a name that is not a scratch name.
	const deeper = join(path, 'sub')
	await mkdir(deeper)
	expect(await isScratchWorkspace(deeper, userData)).toBe(false)
	expect(await isScratchWorkspace(userData, userData)).toBe(false)
	const odd = join(root, 'odd')
	await mkdir(odd)
	await writeFile(
		join(odd, SCRATCH_MARKER_FILE),
		await readFile(join(path, SCRATCH_MARKER_FILE), 'utf8'),
	)
	expect(await isScratchWorkspace(odd, userData)).toBe(false)
	expect(name).toMatch(/^\d{4}/)
})

it('refuses a marker that is a link, has a second link, or a folder that is a link', async () => {
	const userData = await directory()
	const outside = await directory()
	const path = await createScratchWorkspace(userData, new Date(2026, 11, 6, 10))
	const marker = join(path, SCRATCH_MARKER_FILE)
	expect(await isScratchWorkspace(path, userData)).toBe(true)

	await link(marker, join(outside, 'alias'))
	expect(await isScratchWorkspace(path, userData)).toBe(false)

	const other = await createScratchWorkspace(userData, new Date(2026, 11, 6, 10))
	const body = await readFile(join(other, SCRATCH_MARKER_FILE), 'utf8')
	await rm(join(other, SCRATCH_MARKER_FILE))
	await writeFile(join(outside, 'real.json'), body)
	await symlink(join(outside, 'real.json'), join(other, SCRATCH_MARKER_FILE))
	expect(await isScratchWorkspace(other, userData)).toBe(false)

	const target = await directory()
	const name = '2026-12-06-abcdef'
	await writeFile(join(target, SCRATCH_MARKER_FILE), body.replace(/"id":"[^"]*"/, `"id":"${name}"`))
	await symlink(
		target,
		join(userData, 'scratch', name),
		process.platform === 'win32' ? 'junction' : 'dir',
	)
	expect(await isScratchWorkspace(join(userData, 'scratch', name), userData)).toBe(false)
})

it('tells a chat folder by its path alone, before any folder is read', async () => {
	const { isScratchPath } = await import('./scratch-workspace.js')
	const userData = await directory()
	const inside = join(userData, 'scratch', '2026-12-06-5b7949')
	expect(isScratchPath(inside, userData)).toBe(true)
	expect(isScratchPath(inside)).toBe(false)
	expect(isScratchPath(join(userData, 'scratch', 'notes'), userData)).toBe(false)
	expect(isScratchPath(join(userData, 'other', '2026-12-06-5b7949'), userData)).toBe(false)
	expect(isScratchPath(join(userData, 'scratch', 'x', '2026-12-06-5b7949'), userData)).toBe(false)
	expect(isScratchPath(join(userData, '2026-12-06-5b7949'), userData)).toBe(false)
})
