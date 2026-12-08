import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { withShellSession } from '../../../authorization/shell-session-state.js'
import { BashTool } from '../bash.js'

// Attack round 3: the read-only reading of a call with a `workdir` when the shell was left in
// another folder by an earlier `cd`. A `workdir` of `.` names the session folder, not that folder.

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})
const make = () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-wd-ro-')))
	dirs.push(dir)
	return dir
}

describe('a call with a workdir is read-only only for what it will really run in', () => {
	it('git with workdir "." is not read-only when the shell was left in another folder', () => {
		const left = make()
		const readOnly = withShellSession(
			'workdir-ro-session',
			() => BashTool.isReadOnly?.({ command: 'git status', workdir: '.' } as never),
			left,
		)
		expect(readOnly).toBe(false)
	})

	it('git with the absolute folder the shell is in is not read-only either (the call runs where the session started)', () => {
		const left = make()
		mkdirSync(join(left, 'x'))
		writeFileSync(join(left, 'x', 'f'), '')
		const readOnly = withShellSession(
			'workdir-ro-session-2',
			() =>
				BashTool.isReadOnly?.({
					command: 'git status',
					workdir: left,
				} as never),
			left,
		)
		expect(readOnly).toBe(false)
	})

	it('a plain read in a subfolder stays read-only', () => {
		const left = make()
		const readOnly = withShellSession(
			'workdir-ro-session-3',
			() => BashTool.isReadOnly?.({ command: 'ls', workdir: 'sub' } as never),
			left,
		)
		expect(readOnly).toBe(true)
	})
})
