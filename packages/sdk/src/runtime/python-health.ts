import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanPythonEnvironment } from '../utils/python-on-path.js'
import type { PythonRuntime } from './python-runtime.js'

export type PythonHealth =
	| { ok: true; ms: number }
	| { ok: false; reason: 'missing' | 'timeout' | 'import' | 'start'; detail: string }

export const PYTHON_HEALTH_SCRIPT =
	"import openpyxl, docx, pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, lxml, PIL, xlsxwriter, numpy; print('ok')"
/**
 * The first import after an install reads thousands of new files while the system's virus scanner
 * looks at each one, so the limit is generous. Nothing waits on this check: it runs only when
 * someone asks (`namzu runtime status`, the Check button in Settings).
 */
export const IMPORT_TIMEOUT_MS = 120_000

export interface PythonRun {
	code: number | null
	stdout: string
	stderr: string
	timedOut: boolean
	/** The program could not be started at all. */
	startError?: string
}

export type PythonRunner = (
	interpreter: string,
	args: string[],
	options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
) => Promise<PythonRun>

const runProcess: PythonRunner = (interpreter, args, { cwd, timeoutMs, env }) =>
	new Promise((resolve) => {
		execFile(
			interpreter,
			args,
			{ cwd, timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true, env },
			(error, stdout, stderr) => {
				if (!error) return resolve({ code: 0, stdout, stderr, timedOut: false })
				const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown }
				if (failure.killed === true) return resolve({ code: null, stdout, stderr, timedOut: true })
				if (typeof failure.code === 'number')
					return resolve({ code: failure.code, stdout, stderr, timedOut: false })
				resolve({ code: null, stdout, stderr, timedOut: false, startError: failure.message })
			},
		)
	})

export interface CheckPythonRuntimeOptions {
	env?: NodeJS.ProcessEnv
	/** @deprecated Ignored: a check is never cached, so it needs no home. */
	home?: string
	/** @deprecated Ignored: a check is never cached. */
	fresh?: boolean
	/** @deprecated Ignored. */
	now?: () => number
	/** Runs the interpreter; tests inject one so no clock is raced. */
	runner?: PythonRunner
	timeoutMs?: number
}

/**
 * A real one-off check: start the interpreter and import every library that comes with it. Never
 * cached and never on the path of a command; call it when a person asks.
 */
export async function checkPythonRuntime(
	runtime: PythonRuntime,
	options: CheckPythonRuntimeOptions = {},
): Promise<PythonHealth> {
	try {
		if (!(await stat(runtime.interpreter)).isFile()) throw new Error('interpreter is not a file')
	} catch (error) {
		return { ok: false, reason: 'missing', detail: (error as Error).message }
	}
	const timeoutMs = options.timeoutMs ?? IMPORT_TIMEOUT_MS
	let cwd: string
	try {
		cwd = await mkdtemp(join(tmpdir(), 'namzu-pyhealth-'))
	} catch (error) {
		// A full disk: the check could not start, and its caller still gets an answer.
		return { ok: false, reason: 'start', detail: (error as Error).message }
	}
	const started = Date.now()
	try {
		const result = await (options.runner ?? runProcess)(
			runtime.interpreter,
			['-I', '-B', '-c', PYTHON_HEALTH_SCRIPT],
			{ cwd, timeoutMs, env: cleanPythonEnvironment({ ...(options.env ?? process.env) }, runtime) },
		)
		if (result.startError !== undefined)
			return { ok: false, reason: 'start', detail: result.startError }
		if (result.timedOut)
			return { ok: false, reason: 'timeout', detail: `no answer in ${timeoutMs} ms` }
		if (result.code === null || result.code !== 0)
			return { ok: false, reason: 'import', detail: result.stderr.trim().slice(-500) }
		if (result.stdout.trim() === 'ok') return { ok: true, ms: Date.now() - started }
		return { ok: false, reason: 'import', detail: result.stdout.trim().slice(0, 500) }
	} finally {
		await rm(cwd, { recursive: true, force: true }).catch(() => undefined)
	}
}

/** @deprecated Nothing is cached any more; kept so existing callers still compile. */
export function clearPythonHealthCache(): void {}
