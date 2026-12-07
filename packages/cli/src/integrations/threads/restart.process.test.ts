import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'

/**
 * Thread records survive the end of the process that wrote them, even a killed one. Two real node
 * processes run the built scheduler over one file: the first starts a thread and is killed with no
 * chance to clean up; the second reads the file and finds the thread interrupted, started nothing, and
 * resumes it only when asked. Nothing here waits on a clock.
 */

const HERE = fileURLToPath(new URL('./', import.meta.url))
let root: string
let DIST: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-threads-proc-'))
	// The scheduler and the file store, bundled to plain files the two child processes import.
	DIST = `${join(root, 'build')}/`
	for (const name of ['scheduler', 'store'])
		buildSync({
			entryPoints: [join(HERE, `${name}.ts`)],
			outfile: join(DIST, `${name}.mjs`),
			bundle: true,
			platform: 'node',
			format: 'esm',
			// The SDK comes along: the child processes run from a temporary folder that cannot resolve it.
			banner: {
				js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
			},
			logLevel: 'silent',
		})
})
afterEach(() => removeTempDir(root))

const PORTS = `
const launches = []
const ports = (file) => ({
	launch: async (entry, how) => { launches.push({ name: entry.name, resume: how.resume }); return { ok: true } },
	isLive: () => false, wake: async () => ({ ok: true }), interrupt: () => false, stopLive: () => true,
	isGit: async () => true, now: () => Date.now(), setTimer: () => 0, clearTimer() {}, tell() {},
	store: fileThreadStore(file),
})`

function run(script: string): {
	status: number | null
	signal: string | null
	stdout: string
	stderr: string
} {
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
		encoding: 'utf8',
		env: { ...process.env, NAMZU_NETWORK: 'off' },
	})
	return {
		status: result.status,
		signal: result.signal,
		stdout: result.stdout,
		stderr: result.stderr,
	}
}

describe('a thread that was running when the process died', () => {
	it('comes back interrupted in the next process, which starts nothing until Resume', () => {
		const file = join(root, 'threads.json')
		const imports = `
import { ThreadScheduler } from ${JSON.stringify(`file://${DIST}scheduler.mjs`)}
import { fileThreadStore } from ${JSON.stringify(`file://${DIST}store.mjs`)}
${PORTS}`
		const first = run(`${imports}
const scheduler = new ThreadScheduler(ports(${JSON.stringify(file)}))
await scheduler.submit({ name: 'long-job', title: 'Long job', projectId: 'p1', prompt: 'work', followsHelper: true, after: [], paths: [] })
process.kill(process.pid, 'SIGKILL')`)
		expect(first.signal, first.stderr).toBe('SIGKILL')
		expect(JSON.parse(readFileSync(file, 'utf8')).threads[0].status).toBe('running')

		const second = run(`${imports}
const scheduler = new ThreadScheduler(ports(${JSON.stringify(file)}))
scheduler.reload()
const before = { status: scheduler.get('long-job').status, launches: launches.length }
await scheduler.resume('long-job')
console.log(JSON.stringify({ before, after: { status: scheduler.get('long-job').status, launches } }))`)
		expect(second.status, second.stderr).toBe(0)
		const out = JSON.parse(second.stdout)
		expect(out.before).toEqual({ status: 'interrupted', launches: 0 })
		expect(out.after).toEqual({ status: 'running', launches: [{ name: 'long-job', resume: true }] })
	})
})
