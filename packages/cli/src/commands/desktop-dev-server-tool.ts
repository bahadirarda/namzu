/**
 * `dev_server`: start, stop and list the development servers of `.namzu/launch.json`.
 *
 * Offered to a desktop conversation that has the Browser pane and runs commands on this machine.
 * The tool itself runs nothing: `start` turns an entry into one shell line and hands that line to
 * `bash` as a background command, so rules, the permission mode, hooks and the person see exactly
 * what will run.
 */

import { type ToolDefinition, type ToolResult, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'
import type { LogQuery } from '../integrations/dev-servers/server-log.js'
import type { DevServers, Outcome, RunCommand } from '../integrations/dev-servers/servers.js'

export const DEV_SERVER_TOOL = 'dev_server'

const DESCRIPTION =
	'Start, stop, list or read this project\'s development servers, set up in `.namzu/launch.json`; use it instead of `bash` to run one. `start` runs the named entry as a background job, asked about like any shell command, and opens its page in the Browser pane once the port answers; a server already running under that name is reused, and a taken port is moved past where the entry allows it. `stop` ends only a server started here. `logs` reads a server’s output (`errors` for the error lines, `search`, `lines`). If there is no file, write it first: {"version":"0.0.1","configurations":[{"name":"web","runtimeExecutable":"npm","runtimeArgs":["run","dev"],"port":3000}]}. An entry may also use `program` and `args` (runs `node program args`), `cwd` inside the project, `env`, `autoPort`, and `url`; an entry with only a `url` is a server the person runs. The command is given `PORT`; `port` must be the one it listens on. No secrets in `env`: the file is shared with the project.'

export interface DevServerToolHost {
	/** The conversation's servers, loaded on the first call. */
	readonly servers: () => Promise<DevServers>
	/** A project that is not trusted has its launch file run by nobody. */
	readonly trusted: () => boolean
}

const inputSchema = mcpJsonSchemaToZod({
	type: 'object',
	properties: {
		action: { type: 'string', enum: ['start', 'stop', 'list', 'logs'] },
		name: {
			type: 'string',
			description: 'The entry’s name; may be left out when there is only one.',
		},
		errors: { type: 'boolean', description: 'logs: only the lines that look like errors.' },
		search: { type: 'string', description: 'logs: only the lines holding this.' },
		lines: { type: 'integer', minimum: 1, maximum: 200, description: 'logs: default 50.' },
	},
	required: ['action'],
	additionalProperties: false,
})

interface Input extends LogQuery {
	readonly action: 'start' | 'stop' | 'list' | 'logs'
	readonly name?: string
}

const LABEL = {
	start: 'Start server',
	stop: 'Stop server',
	list: 'List servers',
	logs: 'Server log',
} as const

const reads = (input: unknown): boolean => {
	const { action } = input as Input
	return action === 'list' || action === 'logs'
}

const resultOf = ({ ok, text }: Outcome): ToolResult =>
	ok ? { success: true, output: text } : { success: false, output: '', error: text }

export function createDevServerTool(host: DevServerToolHost): ToolDefinition {
	return defineTool({
		name: DEV_SERVER_TOOL,
		description: DESCRIPTION,
		inputSchema,
		category: 'custom',
		permissions: [],
		readOnly: reads,
		destructive: false,
		concurrencySafe: reads,
		executionBarrier: true,
		// A start waits for the person's yes, which has no time limit.
		timeoutMs: Number.POSITIVE_INFINITY,
		presentCall: (input) => {
			const { action, name } = input as Input
			return { kind: 'generic', label: name ? `${LABEL[action]} ${name}` : LABEL[action] }
		},
		async execute(raw, context) {
			const { action, name: given } = raw as Input
			const name = given || undefined
			try {
				const servers = await host.servers()
				// An end this call reports is not announced a second time.
				const collected = (jobId: string) => context.backgroundJobs?.markCollected?.(jobId)
				if (action === 'list') return resultOf(await servers.list())
				if (action === 'logs') return resultOf(await servers.logs(name, raw as Input, collected))
				if (action === 'stop') return resultOf(await servers.stop(name, collected))
				if (!host.trusted())
					return resultOf({
						ok: false,
						text: 'This folder is not trusted, so the commands of its launch file are not run.',
					})
				const dispatch = context.dispatchTool
				if (!dispatch)
					return resultOf({ ok: false, text: 'This turn cannot run a command for the server.' })
				const run: RunCommand = async ({ command, name, workdir }) => {
					const before = new Set(context.backgroundJobs?.list().map((job) => job.id))
					const result = await dispatch(
						'bash',
						{
							command,
							description: name,
							run_in_background: true,
							...(workdir ? { workdir } : {}),
						},
						{ review: true, signal: context.abortSignal },
					)
					if (!result.success) return { error: result.error ?? result.output }
					const named = (result.data as { jobId?: unknown } | undefined)?.jobId
					if (typeof named === 'string') return { jobId: named }
					// A hook that rewrote the output takes the fields with it: the job is still there.
					const made = context.backgroundJobs
						?.list()
						.find((job) => !before.has(job.id) && job.command === command)
					return made ? { jobId: made.id } : { error: result.output }
				}
				return resultOf(
					await servers.start(name, run, context.abortSignal, collected, {
						turnId: context.turnId,
					}),
				)
			} catch (error) {
				return resultOf({ ok: false, text: error instanceof Error ? error.message : String(error) })
			}
		},
	})
}
