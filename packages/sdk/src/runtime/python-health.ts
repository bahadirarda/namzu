import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanPythonEnvironment } from '../utils/python-on-path.js'
import type { PythonRuntime } from './python-runtime.js'

export type PythonHealth =
	| { ok: true; ms: number }
	| { ok: false; reason: 'missing' | 'timeout' | 'import' | 'start'; detail: string }

export const PYTHON_HEALTH_SCRIPT =
	"import openpyxl, docx, pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, lxml, PIL, xlsxwriter, numpy; print('ok')"
const TIMEOUT_MS = 5_000
const DISK_MS = 24 * 60 * 60 * 1000

export interface CheckPythonRuntimeOptions {
	env?: NodeJS.ProcessEnv
	home?: string
	/** Ignore both caches. */
	fresh?: boolean
	now?: () => number
}

const memory = new Map<string, Promise<PythonHealth>>()

interface HealthFile {
	checkedAt: string
	runtimeVersion: string
	ok: boolean
}

function diskPaths(runtime: PythonRuntime, home: string): string[] {
	return [
		join(runtime.root, '.health.json'),
		join(home, '.namzu', 'runtimes', 'python-health', `${runtime.runtimeVersion}.json`),
	]
}

async function readDisk(
	runtime: PythonRuntime,
	home: string,
	now: number,
): Promise<boolean | undefined> {
	for (const file of diskPaths(runtime, home)) {
		try {
			const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<HealthFile>
			const at = Date.parse(parsed.checkedAt ?? '')
			if (
				parsed.ok === true &&
				parsed.runtimeVersion === runtime.runtimeVersion &&
				Number.isFinite(at) &&
				now - at >= 0 &&
				now - at < DISK_MS
			)
				return true
		} catch {
			// absent or unreadable: next place
		}
	}
	return undefined
}

async function writeDisk(runtime: PythonRuntime, home: string, now: number): Promise<void> {
	const body = `${JSON.stringify({
		checkedAt: new Date(now).toISOString(),
		runtimeVersion: runtime.runtimeVersion,
		ok: true,
	} satisfies HealthFile)}\n`
	for (const file of diskPaths(runtime, home)) {
		try {
			await mkdir(join(file, '..'), { recursive: true })
			await writeFile(file, body)
			return
		} catch {
			// a read-only app folder is normal: try the home copy
		}
	}
}

async function run(runtime: PythonRuntime, env: NodeJS.ProcessEnv): Promise<PythonHealth> {
	try {
		if (!(await stat(runtime.interpreter)).isFile()) throw new Error('interpreter is not a file')
	} catch (error) {
		return { ok: false, reason: 'missing', detail: (error as Error).message }
	}
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-pyhealth-'))
	const started = Date.now()
	try {
		return await new Promise<PythonHealth>((resolve) => {
			execFile(
				runtime.interpreter,
				['-I', '-B', '-c', PYTHON_HEALTH_SCRIPT],
				{
					cwd,
					timeout: TIMEOUT_MS,
					killSignal: 'SIGKILL',
					windowsHide: true,
					env: cleanPythonEnvironment({ ...env }, runtime),
				},
				(error, stdout, stderr) => {
					if (!error) {
						if (stdout.trim() === 'ok') resolve({ ok: true, ms: Date.now() - started })
						else resolve({ ok: false, reason: 'import', detail: stdout.trim().slice(0, 500) })
						return
					}
					const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown }
					if (failure.killed === true) {
						resolve({ ok: false, reason: 'timeout', detail: `no answer in ${TIMEOUT_MS} ms` })
					} else if (typeof failure.code === 'number') {
						resolve({ ok: false, reason: 'import', detail: stderr.trim().slice(-500) })
					} else {
						resolve({ ok: false, reason: 'start', detail: failure.message })
					}
				},
			)
		})
	} finally {
		await rm(cwd, { recursive: true, force: true }).catch(() => undefined)
	}
}

/**
 * Run the runtime's import check. Cached in memory per (root, version) for the
 * process and on disk for 24 h after a pass; a failure is never cached on disk.
 */
export function checkPythonRuntime(
	runtime: PythonRuntime,
	options: CheckPythonRuntimeOptions = {},
): Promise<PythonHealth> {
	const key = `${runtime.root}\0${runtime.runtimeVersion}`
	if (!options.fresh) {
		const hit = memory.get(key)
		if (hit) return hit
	}
	const now = options.now ?? Date.now
	const home = options.home ?? homedir()
	const pending = (async (): Promise<PythonHealth> => {
		if (!options.fresh && (await readDisk(runtime, home, now())) === true)
			return { ok: true, ms: 0 }
		const result = await run(runtime, options.env ?? process.env)
		if (result.ok) await writeDisk(runtime, home, now())
		else memory.delete(key)
		return result
	})()
	memory.set(key, pending)
	return pending
}

export function clearPythonHealthCache(): void {
	memory.clear()
}
