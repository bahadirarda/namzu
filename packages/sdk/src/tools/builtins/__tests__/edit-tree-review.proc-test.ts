import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'

import type { ToolContext } from '../../../types/tool/index.js'
import { createFileReadTracker } from '../../file-read-tracker.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool } from '../bash.js'
import { EditTool } from '../edit.js'
import { ReadFileTool } from '../read-file.js'

/** Adversarial cases for "a relative edit lands where the shell is", with the real shell. */

const dirs: string[] = []
beforeEach(() => {
	vi.stubEnv('NAMZU_GUARD_TEMP_DIR', '1')
})
afterEach(() => {
	vi.unstubAllEnvs()
	forgetCarriedDirectories()
	for (const dir of dirs) removeTempDir(dir)
	dirs.length = 0
})

function layout() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-review-')))
	dirs.push(root)
	for (const d of ['a', 'b', 'a/deep']) mkdirSync(join(root, d), { recursive: true })
	writeFileSync(join(root, 'f.txt'), 'top\n')
	writeFileSync(join(root, 'a', 'f.txt'), 'in-a\n')
	writeFileSync(join(root, 'b', 'f.txt'), 'in-b\n')
	return root
}

function context(root: string, extra: Partial<ToolContext> = {}, id = 'review'): ToolContext {
	return {
		workingDirectory: root,
		sessionId: id,
		fileReadTracker: createFileReadTracker(),
		...extra,
	} as unknown as ToolContext
}

const sh = (command: string, c: ToolContext) =>
	BashTool.execute(BashTool.inputSchema.parse({ command }), c)
const edit = (path: string, from: string, to: string, c: ToolContext) =>
	EditTool.execute({ path, old_string: from, new_string: to }, c)

describe('shell forms that move or do not move the directory', () => {
	it('cd a && cd ../b ends in b, one notice naming the final move', async () => {
		const root = layout()
		const c = context(root)
		const r = await sh('cd a && cd ../b', c)
		expect(r.output).toContain(`Shell cwd is now ${join(root, 'b')} (was ${root})`)
		expect((await edit('f.txt', 'in-b', 'X', c)).success).toBe(true)
		expect(readFileSync(join(root, 'b', 'f.txt'), 'utf8')).toBe('X\n')
	})

	it('a subshell (cd a; ...) does not persist', async () => {
		const root = layout()
		const c = context(root)
		const r = await sh('(cd a; pwd)', c)
		expect(r.output).not.toContain('Shell cwd is now')
		expect((await edit('f.txt', 'top', 'X', c)).success).toBe(true)
		expect(readFileSync(join(root, 'f.txt'), 'utf8')).toBe('X\n')
		expect(readFileSync(join(root, 'a', 'f.txt'), 'utf8')).toBe('in-a\n')
	})

	it('pushd in one call moves; the directory stack does not carry, a round trip is quiet', async () => {
		const root = layout()
		const c = context(root)
		const moved = await sh('pushd a >/dev/null', c)
		expect(moved.output).toContain(`Shell cwd is now ${join(root, 'a')}`)
		const roundTrip = await sh('pushd ../b >/dev/null; popd >/dev/null; cd ..', c)
		expect(roundTrip.output).toContain(`Shell cwd is now ${root} (was ${join(root, 'a')})`)
		const quiet = await sh('pushd b >/dev/null; popd >/dev/null', c)
		expect(quiet.output).not.toContain('Shell cwd is now')
		expect((await edit('f.txt', 'top', 'X', c)).success).toBe(true)
		expect(readFileSync(join(root, 'f.txt'), 'utf8')).toBe('X\n')
	})

	it('git -C and a command prefixed with cd in a failed chain behave', async () => {
		const root = layout()
		const c = context(root)
		const r = await sh('ls -C a >/dev/null; false', c)
		expect(r.output).not.toContain('Shell cwd is now')
		const failed = await sh('cd a && false', c)
		expect(failed.output).toContain(`Shell cwd is now ${join(root, 'a')}`)
		expect((await edit('f.txt', 'in-a', 'Y', c)).success).toBe(true)
	})

	it('a symlinked folder: cd through the link edits the real file', async () => {
		const root = layout()
		symlinkSync(join(root, 'a'), join(root, 'link'))
		const c = context(root)
		await sh('cd link', c)
		expect((await edit('f.txt', 'in-a', 'Z', c)).success).toBe(true)
		expect(readFileSync(join(root, 'a', 'f.txt'), 'utf8')).toBe('Z\n')
	})

	it('a session based on a symlinked path that cds away and back stays quiet', async () => {
		const root = layout()
		const base = join(root, 'based')
		symlinkSync(join(root, 'a'), base)
		const c = context(base)
		await sh('cd deep', c)
		const back = await sh('cd ..', c)
		expect(back.output).not.toContain('Shell cwd is now')
		expect((await edit('f.txt', 'in-a', 'Q', c)).success).toBe(true)
		expect(readFileSync(join(root, 'a', 'f.txt'), 'utf8')).toBe('Q\n')
	})

	it('cd out of the roots resets; the file tools then use the base', async () => {
		const root = layout()
		const outside = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-outside-')))
		dirs.push(outside)
		writeFileSync(join(outside, 'f.txt'), 'outside\n')
		const c = context(root)
		const r = await sh(`cd ${outside}`, c)
		expect(r.output).toContain(`Shell cwd was reset to ${root}`)
		expect((await edit('f.txt', 'top', 'X', c)).success).toBe(true)
		expect(readFileSync(join(outside, 'f.txt'), 'utf8')).toBe('outside\n')
	})
})

describe('the carried directory is not a standing grant', () => {
	it('a directory entered under a one-call approval is not reachable by the file tools later', async () => {
		const root = layout()
		const outside = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-grant-')))
		dirs.push(outside)
		writeFileSync(join(outside, 'secret.txt'), 'private\n')
		const approved = context(root, { approvedPaths: [outside] })
		const r = await sh(`cd ${outside}`, approved)
		expect(r.output).toContain(`Shell cwd is now ${outside}`)
		const later = context(root)
		const read = await ReadFileTool.execute({ path: 'secret.txt' }, later)
		expect(read.success).toBe(false)
		const absolute = await ReadFileTool.execute({ path: join(outside, 'secret.txt') }, later)
		expect(absolute.success).toBe(false)
	})

	it('a directory removed from the session is not reachable through the carried cwd', async () => {
		const root = layout()
		const extra = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-added-')))
		dirs.push(extra)
		writeFileSync(join(extra, 'x.txt'), 'added\n')
		await sh(`cd ${extra}`, context(root, { additionalDirectories: [extra] }))
		const read = await ReadFileTool.execute({ path: 'x.txt' }, context(root))
		expect(read.success).toBe(false)
	})
})
