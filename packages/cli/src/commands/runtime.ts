/**
 * `namzu runtime status` and `namzu runtime setup`: the Python the shell tool uses for
 * documents. See docs/cli/desktop-document-runtime.md.
 */

import { EXIT_USAGE } from '../exit-codes.js'
import { RUNTIME_NOT_PUBLISHED } from '../runtime/python-assets.js'
import { readRuntimeStatus, renderRuntimeStatus } from '../runtime/status.js'
import type { CommandDef } from './types.js'

export const RUNTIME_HELP = [
	'Usage: namzu runtime <status|setup> [--json]',
	'',
	"The Python Namzu's shell tool uses for documents (spreadsheets, Word files, slides, PDFs).",
	"Libraries you or the agent add with `pip install` go into a layer in Namzu's own folder,",
	'never into the system.',
	'',
	'  status   Where it was found, its version, whether it runs, where added libraries go',
	'           and which were added',
	'  setup    Get the runtime for the terminal (Desktop installs already include it)',
	'',
	'Options:',
	'  --json   Print the answer as JSON',
].join('\n')

export async function runRuntimeCommand(
	rawArgs: readonly string[],
	write: (text: string) => void = (text) => process.stdout.write(text),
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
	if (status.found && status.healthy) {
		const where =
			status.source === 'desktop'
				? `Namzu Desktop is installed here and its copy is used: ${status.root}`
				: `The document runtime is already set up: ${status.root}`
		write(json ? `${JSON.stringify({ ...status, setup: 'present' })}\n` : `${where}\n`)
		return 0
	}
	// No download is published yet (`RUNTIME_ASSET_BASE` is unset), so setup says so and stops.
	const message = RUNTIME_NOT_PUBLISHED
	write(
		json ? `${JSON.stringify({ ...status, setup: 'not-published', message })}\n` : `${message}\n`,
	)
	return 0
}

export const runtimeCommand: CommandDef = {
	name: 'runtime',
	description: 'The Python Namzu uses for documents: status, setup',
	passThrough: true,
	help: RUNTIME_HELP,
	handler: async ({ rawArgs }) => runRuntimeCommand(rawArgs),
}
