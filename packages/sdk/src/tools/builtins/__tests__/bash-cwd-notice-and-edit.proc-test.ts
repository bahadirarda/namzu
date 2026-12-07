import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'

import type { ToolContext } from '../../../types/tool/index.js'
import { createFileReadTracker } from '../../file-read-tracker.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool } from '../bash.js'
import { EditTool } from '../edit.js'

/**
 * The real shell: a `cd` is told to the model in the result, and the next
 * relative edit lands where the shell is, not where the session started.
 */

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

describe('a cd, then a relative edit', () => {
	it('tells the model where the shell is and edits there', async () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-here-')))
		dirs.push(root)
		mkdirSync(join(root, 'sub'))
		writeFileSync(join(root, 'f.txt'), 'top\n')
		writeFileSync(join(root, 'sub', 'f.txt'), 'inner\n')
		const context = {
			workingDirectory: root,
			sessionId: 'edit-here',
			fileReadTracker: createFileReadTracker(),
		} as unknown as ToolContext

		const moved = await BashTool.execute(BashTool.inputSchema.parse({ command: 'cd sub' }), context)
		expect(moved.output).toContain(`Shell cwd is now ${join(root, 'sub')} (was ${root})`)

		const quiet = await BashTool.execute(BashTool.inputSchema.parse({ command: 'pwd' }), context)
		expect(quiet.output).not.toContain('Shell cwd is now')

		const edited = await EditTool.execute(
			{ path: 'f.txt', old_string: 'inner', new_string: 'changed' },
			context,
		)
		expect(edited.success).toBe(true)
		expect(readFileSync(join(root, 'sub', 'f.txt'), 'utf8')).toBe('changed\n')
		expect(readFileSync(join(root, 'f.txt'), 'utf8')).toBe('top\n')
	})
})
