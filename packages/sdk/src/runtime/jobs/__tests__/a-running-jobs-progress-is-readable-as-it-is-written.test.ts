import { watch } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { waitForFile } from '../../../__fixtures__/shell-waits.js'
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
 * Nothing here is decided by a clock: the job waits for files the test makes, and
 * the test waits for the job's file itself to change.
 */

const dirs: string[] = []
let base: string
let registry: BackgroundJobRegistry
beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'namzu-job-progress-'))
	dirs.push(base)
	registry = new BackgroundJobRegistry()
})
afterEach(async () => {
	// A test that failed half way leaves its job waiting.
	await Promise.all(registry.list('o').map((job) => registry.kill(job.id)))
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
		const folder = join(base, 'scratch', 'jobs')
		const first30 = join(base, 'first')
		const then90 = join(base, 'second')
		const job = registry.start({
			owner: 'o',
			command: `printf '10%%\\r20%%\\r30%%\\r'; ${waitForFile(first30, base)}; printf '60%%\\r90%%\\r'; ${waitForFile(then90, base)}; printf '100%%\\ndone\\n'`,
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

		await writeFile(first30, '')
		await untilFileHas(file, '90%')
		const second = await ReadFileTool.execute({ path: file }, context)
		expect(second.output).toContain('90%')
		expect(second.output).not.toContain('30%')

		await writeFile(then90, '')
		await registry.waitForExit(job.id)
		const last = await ReadFileTool.execute({ path: file }, context)
		expect(last.output).toContain('100%')
		expect(last.output).toContain('done')
	})

	it('holds stdout and stderr together, in the order they arrived', async () => {
		const folder = join(base, 'jobs')
		const second = join(base, 'first')
		const third = join(base, 'second')
		const job = registry.start({
			owner: 'o',
			command: `echo out-1; ${waitForFile(second, base)}; echo err-1 >&2; ${waitForFile(third, base)}; echo out-2`,
			workingDirectory: base,
			outputDirectory: folder,
		})
		const file = job.outputFile as string
		await untilFileHas(file, 'out-1')
		await writeFile(second, '')
		await untilFileHas(file, 'err-1')
		await writeFile(third, '')
		await registry.waitForExit(job.id)
		expect(await readFile(file, 'utf8')).toBe('out-1\nerr-1\nout-2\n')
	})
})
