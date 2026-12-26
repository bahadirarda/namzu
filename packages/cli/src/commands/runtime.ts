/**
 * `namzu runtime status` and `namzu runtime setup`: the Python the shell tool uses for
 * documents.
 */

import { EXIT_USAGE } from '../exit-codes.js'
import { BUNDLED_PYTHON_BROKEN, RUNTIME_NOT_PUBLISHED } from '../runtime/python-assets.js'
import {
	PYTHON_FAILURE_WORDS,
	type PythonInstallProgress,
} from '../runtime/python-install-state.js'
import {
	type EnsurePythonOptions,
	type PythonInstallResult,
	ensurePythonRuntime,
} from '../runtime/python-install.js'
import { readRuntimeStatus, renderRuntimeStatus } from '../runtime/status.js'
import type { CommandDef } from './types.js'

export const RUNTIME_HELP = [
	'Usage: namzu runtime <status|setup> [--json]',
	'',
	"The Python Namzu's shell tool uses for documents, data work and scripts.",
	"Libraries you or the agent add with `pip install` go into a layer in Namzu's own folder,",
	'never into the system.',
	'',
	'  status   Where it was found, its version, whether it runs, where added libraries go',
	'           and which were added',
	'  setup    Download it, when this computer has none, and wait until it is ready',
	'',
	'Options:',
	'  --json   Print the answer as JSON',
].join('\n')

/** A line per step, and one per ten percent of the download. */
function progressLines(write: (text: string) => void): (progress: PythonInstallProgress) => void {
	let said = ''
	return (progress) => {
		if (progress.phase === 'failed') return
		const tens =
			progress.phase === 'downloading' ? Math.floor((progress.percent ?? 0) / 10) * 10 : undefined
		const line = tens === undefined ? 'Unpacking Python...' : `Downloading Python: ${tens}%`
		if (line === said) return
		said = line
		write(`${line}\n`)
	}
}

/** What `setup` answers when the runtime was not already there and working. */
function setupAnswer(result: Exclude<PythonInstallResult, { status: 'present' | 'installed' }>): {
	code: number
	message: string
} {
	switch (result.status) {
		case 'bundled':
			// Reached only when no runtime was found, so the app's own one is not usable.
			return { code: 1, message: BUNDLED_PYTHON_BROKEN }
		case 'not-published':
			return { code: 1, message: RUNTIME_NOT_PUBLISHED }
		case 'failed':
			return {
				code: 1,
				message: `Python could not be set up: ${PYTHON_FAILURE_WORDS[result.reason]}. Nothing was installed.`,
			}
	}
}

export async function runRuntimeCommand(
	rawArgs: readonly string[],
	write: (text: string) => void = (text) => process.stdout.write(text),
	install: EnsurePythonOptions = {},
): Promise<number> {
	const json = rawArgs.includes('--json')
	const words = rawArgs.filter((arg) => arg !== '--json')
	const [verb, ...rest] = words
	if (verb === undefined || rest.length > 0 || (verb !== 'status' && verb !== 'setup')) {
		write(`${RUNTIME_HELP}\n`)
		return verb === undefined ? 0 : EXIT_USAGE
	}
	const status = await readRuntimeStatus()
	if (verb === 'status') {
		write(json ? `${JSON.stringify(status)}\n` : `${renderRuntimeStatus(status)}\n`)
		return status.found && status.healthy === false ? 1 : 0
	}
	// setup
	const answer = (setup: string, code: number, message: string, state = status): number => {
		write(json ? `${JSON.stringify({ ...state, setup, message })}\n` : `${message}\n`)
		return code
	}
	if (status.found) {
		if (!status.healthy)
			return answer(
				'present',
				1,
				`Python is installed but does not work: ${status.problem}\nFound: ${status.root}`,
			)
		const where =
			status.source === 'desktop'
				? `Namzu Desktop is installed here and its copy is used: ${status.root}`
				: `Python is already set up: ${status.root}`
		return answer('present', 0, where)
	}
	const result = await ensurePythonRuntime({
		...(json ? {} : { onProgress: progressLines(write) }),
		...install,
	})
	if (result.status !== 'present' && result.status !== 'installed') {
		const { code, message } = setupAnswer(result)
		// Read again: the status from before this attempt may tell of the previous one.
		const after = await readRuntimeStatus()
		return answer(
			result.status,
			code,
			message,
			result.status === 'failed' && !after.found
				? { ...after, install: { phase: 'failed', reason: result.reason } }
				: after,
		)
	}
	const ready = await readRuntimeStatus()
	if (!ready.found || ready.healthy !== true)
		return answer(
			result.status,
			1,
			`Python was installed but does not work: ${ready.problem ?? 'it is no longer there'}\nFound: ${result.root}`,
			ready,
		)
	return answer(result.status, 0, `Python is set up: ${result.root}`, ready)
}

export const runtimeCommand: CommandDef = {
	name: 'runtime',
	description: "Namzu's Python: status, setup",
	passThrough: true,
	help: RUNTIME_HELP,
	handler: async ({ rawArgs }) => runRuntimeCommand(rawArgs),
}
