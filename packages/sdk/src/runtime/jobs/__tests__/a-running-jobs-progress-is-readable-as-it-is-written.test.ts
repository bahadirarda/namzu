import { execFileSync } from 'node:child_process'
import { watch } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { ReadFileTool } from '../../../tools/builtins/read-file.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BackgroundJobRegistry } from '../registry.js'

/**
 * A model asked "how far along is the download?" reads the job's output file
 * while the job still runs. The file must hold what the program wrote so far,
 * stdout and stderr in the order they arrived, and `read` must show a meter that
 * redraws one line with carriage returns as its last version.
 *
 * Nothing here waits on a clock: the job blocks on a pipe the test releases, and
 * the test waits for the file itself to change.
 */

const dirs: string[] = []
let base: string
beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'namzu-job-progress-'))
	dirs.push(base)
})
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

/**
 * Resolves when `file` holds `text`, woken by the file's own change events. The
 * file itself is watched: watching its folder reports nothing on macOS while the
 * writer keeps the file open.
 */
async function untilFileHas(file: string, text: string): Promise<string> {
	const has = async (): Promise<string | undefined> => {
		const body = await readFile(file, 'utf8').catch(() => '')
		return body.includes(text) ? body : undefined
	}
	const now = await has()
	if (now !== undefined) return now
	return new Promise<string>((resolve, reject) => {
		const watcher = watch(file, () => {
			has().then((body) => {
				if (body === undefined) return
				watcher.close()
				resolve(body)
			}, reject)
		})
		has().then((body) => {
			if (body === undefined) return
			watcher.close()
			resolve(body)
		}, reject)
	})
}

function readContext(work: string, jobs: string): ToolContext {
	return {
		workingDirectory: work,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		jobOutputDirectory: jobs,
	} as unknown as ToolContext
}

describe.skipIf(process.platform === 'win32')('a running job whose meter redraws with \\r', () => {
	it('is read mid-run as its latest percent, and the file never waits for the exit', async () => {
		const registry = new BackgroundJobRegistry()
		const folder = join(base, 'scratch', 'jobs')
		const gate = join(base, 'gate')
		execFileSync('mkfifo', ['-m', '600', gate])
		const job = registry.start({
			owner: 'o',
			command: `printf '10%%\\r20%%\\r30%%\\r'; read go < '${gate}'; printf '60%%\\r90%%\\r'; read go < '${gate}'; printf '100%%\\ndone\\n'`,
			workingDirectory: base,
			outputDirectory: folder,
		})
		const file = job.outputFile as string
		const context = readContext(base, folder)

		await untilFileHas(file, '30%')
		expect(registry.get(job.id).status).toBe('running')
		const first = await ReadFileTool.execute({ path: file }, context)
		expect(first.success).toBe(true)
		expect(first.output).toContain('30%')
		expect(first.output).not.toContain('20%')
		expect(first.output).toMatch(/redrawn with carriage returns/)

		await writeFile(gate, 'go')
		await untilFileHas(file, '90%')
		const second = await ReadFileTool.execute({ path: file }, context)
		expect(second.output).toContain('90%')
		expect(second.output).not.toContain('30%')

		await writeFile(gate, 'go')
		await registry.waitForExit(job.id)
		const last = await ReadFileTool.execute({ path: file }, context)
		expect(last.output).toContain('100%')
		expect(last.output).toContain('done')
	})

	it('holds stdout and stderr together, in the order they arrived', async () => {
		const registry = new BackgroundJobRegistry()
		const folder = join(base, 'jobs')
		const gate = join(base, 'gate')
		execFileSync('mkfifo', ['-m', '600', gate])
		const job = registry.start({
			owner: 'o',
			command: `echo out-1; read go < '${gate}'; echo err-1 >&2; read go < '${gate}'; echo out-2`,
			workingDirectory: base,
			outputDirectory: folder,
		})
		const file = job.outputFile as string
		await untilFileHas(file, 'out-1')
		await writeFile(gate, 'go')
		await untilFileHas(file, 'err-1')
		await writeFile(gate, 'go')
		await registry.waitForExit(job.id)
		expect(await readFile(file, 'utf8')).toBe('out-1\nerr-1\nout-2\n')
	})
})
