/**
 * The download a session starts in the background, and what Python's state is for the model
 * meanwhile.
 */

import { presentPythonRuntime } from '@namzu/sdk'

import { cliLogger } from '../logging.js'
import { PYTHON_ASSETS } from './python-assets.js'
import {
	type PythonInstallProgress,
	type PythonInstallReason,
	readPythonInstallState,
} from './python-install-state.js'
import {
	adoptPythonRuntime,
	appCarriesPythonRuntime,
	ensurePythonRuntime,
} from './python-install.js'

/** The install this process runs right now. */
let running: { progress?: PythonInstallProgress } | undefined
/** How this process's last install failed, for when the state file could not say it. */
let failure: PythonInstallReason | undefined
/** Sessions that already asked: a failure is not tried again by the session it happened in. */
const asked = new Set<string>()

/**
 * Start fetching Python if this computer has none, for one session that has a shell tool. Returns at
 * once; nothing waits for it, so it delays neither the first answer nor the process's exit.
 */
export function startPythonDownload(session: string): void {
	// A test run downloads nothing by itself; the installer is tested with injected functions.
	if (process.env.VITEST) return
	if (running || asked.has(session)) return
	// Nothing to fetch: no download is published, or the app this runs under has its own.
	if (PYTHON_ASSETS.base === undefined || appCarriesPythonRuntime()) return
	asked.add(session)
	const mine: { progress?: PythonInstallProgress } = {}
	running = mine
	void ensurePythonRuntime({
		background: true,
		onProgress: (progress) => {
			mine.progress = progress
		},
	})
		.then((result) => {
			failure = result.status === 'failed' ? result.reason : undefined
			if (failure)
				cliLogger().warn('Python could not be downloaded', { 'namzu.python.reason': failure })
		})
		.catch((error: unknown) => {
			cliLogger().warn('Python could not be downloaded', {
				'exception.message': error instanceof Error ? error.message : String(error),
			})
		})
		.finally(() => {
			running = undefined
		})
}

export type PythonNote =
	| { readonly state: 'ready' }
	/** Being set up: waiting, downloading or unpacking. No step or percent, which would go stale. */
	| { readonly state: 'coming' }
	| { readonly state: 'failed'; readonly reason: PythonInstallReason }
	| { readonly state: 'unavailable' }

/** Whether Python is there, on its way, failed, or not to be had. */
export async function readPythonNote(): Promise<PythonNote> {
	// From the disk each time: installed by another process, or deleted, since this one last looked.
	await adoptPythonRuntime()
	if (presentPythonRuntime()) return { state: 'ready' }
	// An app with its own runtime fetches none, so another copy's download is not its news.
	if (appCarriesPythonRuntime()) return { state: 'unavailable' }
	let shared = readPythonInstallState()
	// "No download for this computer" was written by a process of another platform when one is here.
	if (
		shared?.reason === 'unsupported' &&
		PYTHON_ASSETS.platforms[`${process.platform}-${process.arch}`]
	)
		shared = undefined
	if (shared && shared.phase !== 'failed') return { state: 'coming' }
	// A recorded failure is old news while this process is trying again.
	if (running) {
		const mine = running.progress
		return mine?.phase === 'failed' ? { state: 'failed', reason: mine.reason } : { state: 'coming' }
	}
	const reason = shared?.reason ?? failure
	return reason === undefined ? { state: 'unavailable' } : { state: 'failed', reason }
}
