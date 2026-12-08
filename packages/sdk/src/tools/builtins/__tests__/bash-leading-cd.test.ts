import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool } from '../bash.js'
import {
	CD_ELSEWHERE_NOTICE,
	DROPPED_CD_NOTICE,
	usesCd,
	withoutCdToCurrent,
} from '../leading-cd.js'

/**
 * A line that begins with a `cd` to the folder the call already runs in loses
 * that `cd`; a `cd` anywhere else is the model's own move and stays.
 */

const directories: string[] = []
afterEach(async () => {
	forgetCarriedDirectories()
	for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function project() {
	const base = await realpath(await mkdtemp(join(tmpdir(), 'namzu-leadcd-')))
	directories.push(base)
	await mkdir(join(base, 'sub'))
	const context = {
		sessionId: 'leadcd-session',
		turnId: 'leadcd-turn',
		workingDirectory: base,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	} as unknown as ToolContext
	return { base, context }
}

describe('withoutCdToCurrent', () => {
	const here = process.platform === 'win32' ? undefined : tmpdir()
	const drop = (line: string) => withoutCdToCurrent(line, here)

	it.skipIf(here === undefined)('drops a cd to the current folder, in each spelling', () => {
		expect(drop(`cd ${here} && npm test`).command).toBe('npm test')
		expect(drop(`cd '${here}' && npm test`).command).toBe('npm test')
		expect(drop(`cd "${here}"; npm test`).command).toBe('npm test')
		expect(drop(`cd -- ${here} 2>/dev/null; ls`).command).toBe('ls')
		expect(drop('cd . && ls').command).toBe('ls')
		expect(drop(`cd ${here} && cd . && ls`).command).toBe('ls')
	})

	it.skipIf(here === undefined)('keeps a cd to another folder, an expansion and a bare cd', () => {
		for (const line of [
			`cd ${here}/other && ls`,
			'cd "$HOME" && ls',
			'cd ~ && ls',
			`cd ${here}`,
			`echo hi && cd ${here} && ls`,
			`cd ${here} || ls`,
		]) {
			expect(drop(line)).toEqual({ command: line, dropped: false })
		}
	})

	it('does nothing when there is no folder to compare with', () => {
		expect(withoutCdToCurrent('cd . && ls', undefined).dropped).toBe(false)
	})
})

describe('usesCd', () => {
	it('sees a cd in command position and nothing else', () => {
		for (const line of [
			'cd a && ls',
			'ls; cd a',
			'ls && cd a',
			'ls\ncd a',
			'(cd a && ls)',
			'x | cd a',
		])
			expect(usesCd(line), line).toBe(true)
		for (const line of ['echo cd a', 'git -C a status', 'ls abcd x', 'cd', 'echo "x" # cd a'])
			expect(usesCd(line), line).toBe(false)
	})
})

describe.skipIf(process.platform === 'win32')(
	'the shell tool and a cd to the current folder',
	() => {
		const run = (command: string, context: ToolContext) =>
			BashTool.execute(BashTool.inputSchema.parse({ command }), context)

		it('runs the rest and says the cd was dropped', async () => {
			const { base, context } = await project()
			const result = await run(`cd ${base} && echo ran-here`, context)
			expect(result.success).toBe(true)
			expect(result.output).toContain('ran-here')
			expect(result.output).toContain(DROPPED_CD_NOTICE)
		})

		it('leaves a cd to a different folder alone, and the next call starts there', async () => {
			const { base, context } = await project()
			const first = await run(`cd ${join(base, 'sub')} && pwd`, context)
			expect(first.output).not.toContain(DROPPED_CD_NOTICE)
			const next = await run(`cd ${join(base, 'sub')} && pwd`, context)
			expect(next.output).toContain(DROPPED_CD_NOTICE)
			expect(next.output).toContain(join(base, 'sub'))
		})

		it('says a cd that stays points at workdir, and says nothing for a line without one', async () => {
			const { base, context } = await project()
			const moved = await run(`cd ${join(base, 'sub')} && pwd`, context)
			expect(moved.success).toBe(true)
			expect(moved.output).toContain(CD_ELSEWHERE_NOTICE)
			expect(CD_ELSEWHERE_NOTICE).toContain('workdir')
			const plain = await run('echo plain', context)
			expect(plain.output).not.toContain(CD_ELSEWHERE_NOTICE)
		})

		it('does not ask for more or refuse anything because of the note: the line runs as before', async () => {
			const { base, context } = await project()
			const moved = await run(`cd ${join(base, 'sub')} && echo here`, context)
			expect(moved.output).toContain('here')
		})
	},
)
