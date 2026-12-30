/** `namzu attach`, `namzu logs` and `namzu stop`: reaching a conversation that was left running. */
import { resolveNamzuHome } from '@namzu/sdk'

import { attachKept } from '../keep/attach.js'
import { logsOfKept, stopKept } from '../keep/client.js'
import { type Kept, listKept, resolveKept } from '../keep/list.js'
import { keptRefusal, otherVersionLine } from '../keep/said.js'
import type { CommandDef, CommandHandlerArgs } from './types.js'

export interface KeepCommandDeps {
	readonly stdin: NodeJS.ReadStream
	readonly stdout: NodeJS.WriteStream
	readonly stderr: { write(text: string): unknown }
	readonly env: NodeJS.ProcessEnv
	readonly namzuHome: string
	readonly entry: string
	readonly platform: NodeJS.Platform
}

const realDeps = (): KeepCommandDeps => ({
	stdin: process.stdin,
	stdout: process.stdout,
	stderr: process.stderr,
	env: process.env,
	namzuHome: resolveNamzuHome(),
	entry: process.argv[1] as string,
	platform: process.platform,
})

export type KeepVerb = 'attach' | 'logs' | 'stop'

export async function runKeepCommand(
	verb: KeepVerb,
	rawArgs: readonly string[],
	setting: boolean | undefined,
	deps: KeepCommandDeps = realDeps(),
): Promise<number> {
	// What is already running can be stopped with the feature turned off.
	const refusal = keptRefusal(verb === 'stop' ? undefined : setting, deps.platform)
	if (refusal) {
		deps.stderr.write(`${refusal}\n`)
		return 1
	}
	const [words] = rawArgs
	if (words === undefined || rawArgs.length > 1) {
		deps.stderr.write(`Usage: namzu ${verb} <id or name>\n`)
		return 64
	}
	const found = resolveKept(await listKept(deps.namzuHome), words)
	if ('problem' in found) {
		deps.stderr.write(`${found.problem}\n`)
		return 1
	}
	const kept: Kept = found.kept
	const { record } = kept
	if (verb === 'attach') return attachKept(kept, deps)
	if (verb === 'logs') {
		const text = kept.live ? await logsOfKept(record) : undefined
		if (text === undefined) {
			deps.stderr.write(
				kept.live
					? `Could not read the output of ${record.id}.\n`
					: `${record.id} has ended; namzu attach ${record.id} resumes it.\n`,
			)
			return 1
		}
		deps.stdout.write(`${text}\n`)
		return 0
	}
	if (kept.live) {
		const result = await stopKept(record)
		if (result === 'other-version' || result === 'silent') {
			deps.stderr.write(
				result === 'silent'
					? `${record.id} does not answer.\n`
					: otherVersionLine(record.id, record.cliVersion, record.conversationId),
			)
			return 1
		}
	}
	deps.stdout.write(`Stopped ${record.id}.\n`)
	return 0
}

const command = (verb: KeepVerb, description: string, help: string): CommandDef => ({
	name: verb,
	description,
	passThrough: true,
	help,
	handler: ({ ctx, rawArgs }: CommandHandlerArgs) =>
		runKeepCommand(verb, rawArgs, ctx.config.tui?.backgroundSessions),
})

export const attachCommand = command(
	'attach',
	'Open a conversation that was left running in this terminal',
	`Usage: namzu attach <id or name>

Shows a conversation started with --bg or /background. One that was ended for being idle
is resumed. /background leaves it running again; namzu agents lists them.
`,
)

export const logsCommand = command(
	'logs',
	'Show the recent output of a conversation that was left running',
	`Usage: namzu logs <id or name>

Prints what is on its screen and above it, as text.
`,
)

export const stopCommand = command(
	'stop',
	'End a conversation that was left running',
	`Usage: namzu stop <id or name>

Ends its program. Its conversation is kept; namzu attach <id> resumes it.
`,
)
