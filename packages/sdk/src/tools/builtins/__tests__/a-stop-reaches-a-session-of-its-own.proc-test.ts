import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'

import { running } from '../../../__fixtures__/process-running.js'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'

/**
 * Stop ends what the stopped command started, wherever it put itself, and
 * nothing another command left running. Real processes: the claim is about what
 * the system still runs afterwards. On macOS the two programs below are found
 * two ways: the system's `sleep` hides its environment and is found by its
 * parents; the one whose parent has ended is found by the tag in its
 * environment.
 */

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`

/** Waits for a file a process writes; a process that never does is the test's own timeout. */
async function written(path: string): Promise<number> {
	while (!existsSync(path) || readFileSync(path, 'utf8') === '') await sleep(20)
	return Number(readFileSync(path, 'utf8'))
}

describe.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')(
	'a stopped command and the programs that left its group',
	() => {
		it('ends them, and leaves what an earlier command left running', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'namzu-own-session-'))
			const stop = new AbortController()
			const started: number[] = []
			const context = (signal: AbortSignal) =>
				({
					workingDirectory: dir,
					abortSignal: signal,
					toolOutputDirectory: join(dir, 'spill'),
				}) as ToolContext
			const script = (name: string, lines: string[]) =>
				writeFileSync(join(dir, name), lines.join('\n'))
			// Each long-running script ends by itself if a failing test leaves it.
			const stays = 'setTimeout(() => process.exit(0), 45000)'
			script('left.cjs', [
				"require('node:fs').writeFileSync('left.pid', String(process.pid))",
				stays,
			])
			script('daemon.cjs', [
				"require('node:fs').writeFileSync('daemon.pid', String(process.pid))",
				stays,
			])
			// Starts the daemon in a session of its own and ends, so nothing names it as a child.
			script('middle.cjs', [
				"require('node:child_process').spawn(process.execPath, ['daemon.cjs'], { detached: true, stdio: 'ignore' }).unref()",
			])
			script('command.cjs', [
				"const fs = require('node:fs')",
				"const { spawn } = require('node:child_process')",
				"const own = spawn('/bin/sleep', ['45'], { detached: true, stdio: 'ignore' })",
				"fs.writeFileSync('own.pid', String(own.pid))",
				"spawn(process.execPath, ['middle.cjs'], { stdio: 'ignore' }).on('exit', () => fs.writeFileSync('orphaned', '1'))",
				stays,
			])
			const node = quote(process.execPath)
			let call: ReturnType<typeof BashTool.execute> | undefined
			try {
				// It returns once the shell ends; the program it left goes on.
				const first = await BashTool.execute(
					{ command: `${node} left.cjs & true`, timeout: 15_000 },
					context(new AbortController().signal),
				)
				expect(first.success).toBe(true)
				const left = await written(join(dir, 'left.pid'))
				started.push(left)

				call = BashTool.execute(
					{ command: `${node} command.cjs; true`, timeout: 40_000 },
					context(stop.signal),
				)
				await written(join(dir, 'orphaned'))
				const own = await written(join(dir, 'own.pid'))
				const daemon = await written(join(dir, 'daemon.pid'))
				started.push(own, daemon)

				stop.abort(new Error('stopped'))
				await call
				while (running(own) || running(daemon)) await sleep(20)

				expect(running(left)).toBe(true)
			} finally {
				stop.abort()
				await Promise.resolve(call).catch(() => {})
				for (const pid of started) if (running(pid)) process.kill(pid, 'SIGKILL')
				removeTempDir(dir)
			}
		}, 30_000)
	},
)
