import { type ToolContext, type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'
import { type OverviewSource, type ProjectRef, overviewGate } from './overview.js'

/**
 * `queued`: not started, waiting for the threads it needs, for files another thread is changing, or for
 * the provider's limit. `needs-you`: it asked a question or sent a plan that waits for the person.
 * `done`: its piece of work ended and it waits for more. `paused`: the person held it.
 * `waiting-limit`: stopped on the provider's usage limit; continues when it lifts. `interrupted`: it was
 * working when the engine restarted. `failed` and `stopped` have ended for good.
 */
export type ThreadState =
	| 'queued'
	| 'working'
	| 'needs-you'
	| 'done'
	| 'paused'
	| 'waiting-limit'
	| 'interrupted'
	| 'failed'
	| 'stopped'

export interface ThreadRow {
	/** What every thread tool calls it by. */
	readonly name: string
	readonly title: string
	readonly state: ThreadState
	readonly projectId: string
	readonly startedAt: number
	/** What it last said when a piece of its work ended, or why it failed. */
	readonly result?: string
	/** The wait in words, for a thread that is not working. */
	readonly note?: string
}

type Done<T = unknown> =
	| ({ readonly ok: true } & T)
	| { readonly ok: false; readonly error: string }

/** What the thread tools need from the host that runs the conversation; the tools hold no state of their own. */
export interface ThreadsHost {
	readonly overview: OverviewSource
	start(
		input: {
			readonly title: string
			readonly prompt: string
			readonly model?: string
			/** Names of threads that must finish before this one starts. */
			readonly after?: readonly string[]
			/** The files or folders this thread will change. */
			readonly paths?: readonly string[]
		},
		project: ProjectRef,
		context: ToolContext,
	): Promise<Done<{ readonly thread: ThreadRow }>>
	message(name: string, text: string, context: ToolContext): Promise<Done>
	/** Every thread of the project, oldest first. */
	list(): readonly ThreadRow[]
	/** Stops a thread that is working or waiting for the person; the host's answer is the sentence for one that is not. */
	stop(name: string, reason: string | undefined): Promise<Done>
	/** Called at the start of every tool call: the host keeps the conversation's context for starts that happen later. */
	touch?(context: ToolContext): void
	/** The screen draws a suggested thread with a Start button, so the chat may suggest. */
	readonly suggests?: boolean
}

export const START_THREAD_TOOL = 'start_thread'

const STATE_WORDS: Readonly<Record<ThreadState, string>> = {
	queued: 'waiting to start',
	working: 'working',
	'needs-you': 'needs the person',
	done: 'finished its piece of work',
	paused: 'paused by the person',
	'waiting-limit': 'waiting for the provider’s limit',
	interrupted: 'interrupted',
	failed: 'failed',
	stopped: 'stopped',
}

export function threadLine(row: ThreadRow): string {
	return `${row.name} (${row.title}): ${row.note ?? STATE_WORDS[row.state]}`
}

const fail = (error: string) => ({ success: false as const, output: '', error })

/** One tool's shared settings: not a read-only tool (it starts or stops work), never run in parallel with itself. */
const common = {
	category: 'custom' as const,
	permissions: [] as never[],
	destructive: false,
	concurrencySafe: false,
}

/**
 * The tools an Overview is given: five over its threads, and `suggest_threads` where the screen can
 * draw a suggestion. Each one asks the gate first, at the call: a conversation that is not the
 * Overview of a project, a project Namzu does not know, or the setting turned off since the
 * conversation opened, is refused with a sentence and nothing starts.
 */
export function buildThreadTools(host: ThreadsHost): readonly ToolDefinition[] {
	const named = (name: unknown): string | undefined =>
		typeof name === 'string' && name.trim().length > 0 ? name.trim() : undefined

	const startThread = defineTool({
		name: START_THREAD_TOOL,
		description:
			'Start a thread: a piece of this project’s work that runs in the background in a conversation of its own, beside the others. Give it a short title and a brief that stands alone (what to do, which files or folders are its own, what to report). It returns at once; its result reaches you when it finishes. Name the files or folders it will change in `paths`: threads whose paths meet never change the same files at once (the later one gets a worktree of its own in a Git folder, or waits in another). A thread that needs another’s result names it in `after` and starts when that one has finished; all others start at once, there is no limit on how many. If the provider’s limit is reached, threads wait and continue by themselves.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {
				title: {
					type: 'string',
					minLength: 1,
					maxLength: 80,
					description: 'A few words the person will see for this thread.',
				},
				prompt: {
					type: 'string',
					minLength: 1,
					maxLength: 12000,
					description: 'The brief: it is all the thread knows.',
				},
				model: {
					type: 'string',
					description:
						'Optional: a model for this thread. Leave it out to follow the project’s setting for threads.',
				},
				after: {
					type: 'array',
					items: { type: 'string' },
					maxItems: 50,
					description: 'Optional: names of threads that must finish before this one starts.',
				},
				paths: {
					type: 'array',
					items: { type: 'string', maxLength: 500 },
					maxItems: 50,
					description:
						'Optional: the files or folders (relative to the project folder) this thread will change. Leave it out for a thread that only reads or researches.',
				},
			},
			required: ['title', 'prompt'],
			additionalProperties: false,
		}),
		...common,
		readOnly: false,
		timeoutMs: 60_000,
		async execute(input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const { title, prompt, model, after, paths } = input as {
				title?: unknown
				prompt?: unknown
				model?: unknown
				after?: unknown
				paths?: unknown
			}
			const listOf = (value: unknown): string[] | undefined =>
				Array.isArray(value)
					? value.filter(
							(item): item is string => typeof item === 'string' && item.trim().length > 0,
						)
					: undefined
			const cleanTitle = named(title)
			if (!cleanTitle) return fail('A thread needs a title.')
			if (typeof prompt !== 'string' || prompt.trim().length === 0)
				return fail('A thread needs a brief: say what it should do.')
			const started = await host.start(
				{
					title: cleanTitle,
					prompt,
					...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
					...(listOf(after)?.length ? { after: listOf(after) } : {}),
					...(listOf(paths)?.length ? { paths: listOf(paths) } : {}),
				},
				gate.project,
				context,
			)
			if (!started.ok) return fail(started.error)
			return {
				success: true,
				output:
					started.thread.state === 'queued'
						? `Thread "${started.thread.name}" is queued (${started.thread.title}): ${started.thread.note ?? 'it waits to start'}. It starts by itself; look at all of them with list_threads.`
						: `Thread "${started.thread.name}" started (${started.thread.title}). It works in the background and reports when it finishes. Give it more with message_thread, look at all of them with list_threads.`,
				data: {
					thread: started.thread.name,
					title: started.thread.title,
					projectId: gate.project.id,
				},
				// What a host draws the thread from: the data above does not travel to the app.
				facts: { kind: 'thread', name: started.thread.name, title: started.thread.title },
			}
		},
	})

	const messageThread = defineTool({
		name: 'message_thread',
		description:
			'Send a message to a thread by name: more to do, a correction, or an answer to what it asked. A thread that finished its piece of work resumes with it.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {
				thread: { type: 'string', description: 'The name start_thread or list_threads gave.' },
				message: { type: 'string', minLength: 1, maxLength: 12000 },
			},
			required: ['thread', 'message'],
			additionalProperties: false,
		}),
		...common,
		readOnly: false,
		timeoutMs: 30_000,
		async execute(input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const { thread, message } = input as { thread?: unknown; message?: unknown }
			const name = named(thread)
			if (!name) return fail('Say which thread: its name from list_threads.')
			if (typeof message !== 'string' || message.trim().length === 0)
				return fail('The message is empty.')
			const row = host.list().find((item) => item.name === name)
			if (!row)
				return fail(`There is no thread called "${name}" in this project. list_threads shows them.`)
			if (row.state === 'stopped')
				return fail(
					`Thread "${name}" was stopped and takes no more messages. Start a new thread instead.`,
				)
			const sent = await host.message(name, message, context)
			if (!sent.ok) return fail(sent.error)
			return {
				success: true,
				output: `Message sent to thread "${name}".`,
				data: { thread: name },
			}
		},
	})

	const listThreads = defineTool({
		name: 'list_threads',
		description:
			'List this project’s threads with their state: waiting to start (and for what), working, needs the person, finished, paused, waiting for the provider’s limit, interrupted, failed or stopped.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {},
			additionalProperties: false,
		}),
		...common,
		readOnly: true,
		concurrencySafe: true,
		timeoutMs: 10_000,
		async execute(_input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const rows = host.list()
			return {
				success: true,
				output:
					rows.length === 0
						? 'No threads yet.'
						: rows.map((row) => `- ${threadLine(row)}`).join('\n'),
				data: {
					projectId: gate.project.id,
					threads: rows.map((row) => ({
						name: row.name,
						title: row.title,
						state: row.state,
						projectId: row.projectId,
						...(row.note !== undefined ? { note: row.note } : {}),
					})),
				},
			}
		},
	})

	const readThread = defineTool({
		name: 'read_thread',
		description:
			'Read what a thread last reported: its result when its piece of work ended, or why it failed. A thread still working has no result yet.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: { thread: { type: 'string', description: 'The thread’s name.' } },
			required: ['thread'],
			additionalProperties: false,
		}),
		...common,
		readOnly: true,
		concurrencySafe: true,
		timeoutMs: 10_000,
		async execute(input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const name = named((input as { thread?: unknown }).thread)
			if (!name) return fail('Say which thread: its name from list_threads.')
			const row = host.list().find((item) => item.name === name)
			if (!row)
				return fail(`There is no thread called "${name}" in this project. list_threads shows them.`)
			return {
				success: true,
				output:
					row.result !== undefined
						? `${threadLine(row)}\n\n${row.result}`
						: `${threadLine(row)}\n\nIt has not reported a result yet.`,
				data: { thread: row.name, state: row.state, projectId: row.projectId },
			}
		},
	})

	const stopThread = defineTool({
		name: 'stop_thread',
		description:
			'Stop a thread that is still working or waiting for the person. A thread that already finished or was stopped answers that it has ended; nothing is undone.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {
				thread: { type: 'string', description: 'The thread’s name.' },
				reason: { type: 'string', maxLength: 500, description: 'Optional: why, in a few words.' },
			},
			required: ['thread'],
			additionalProperties: false,
		}),
		...common,
		readOnly: false,
		timeoutMs: 10_000,
		async execute(input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const { thread, reason } = input as { thread?: unknown; reason?: unknown }
			const name = named(thread)
			if (!name) return fail('Say which thread: its name from list_threads.')
			const row = host.list().find((item) => item.name === name)
			if (!row)
				return fail(`There is no thread called "${name}" in this project. list_threads shows them.`)
			if (row.state === 'done' || row.state === 'stopped' || row.state === 'failed')
				return fail(
					`Thread "${name}" has already ${row.state === 'done' ? 'finished its piece of work' : row.state === 'failed' ? 'failed' : 'been stopped'}, so there is nothing to stop.${row.state === 'done' ? ' message_thread gives it more work.' : ''}`,
				)
			const stopped = await host.stop(
				name,
				typeof reason === 'string' && reason.trim() ? reason.trim() : undefined,
			)
			if (!stopped.ok) return fail(stopped.error)
			return { success: true, output: `Thread "${name}" stopped.`, data: { thread: name } }
		},
	})

	const tools = [startThread, messageThread, listThreads, readThread, stopThread]
	if (!host.suggests) return tools

	const suggestThreads = defineTool({
		name: 'suggest_threads',
		description:
			'Offer the person work to start as threads, without starting any: each one shows under your reply with a Start button. Use it when you propose work they have not asked you to do yet. A newer call replaces the earlier suggestion. Their press arrives as their next message; start nothing before it.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {
				threads: {
					type: 'array',
					minItems: 1,
					maxItems: 6,
					items: {
						type: 'object',
						properties: {
							title: {
								type: 'string',
								minLength: 1,
								maxLength: 80,
								description: 'A few words; use the same ones when you start it.',
							},
							summary: {
								type: 'string',
								maxLength: 400,
								description: 'One line about what the thread would do.',
							},
						},
						required: ['title'],
						additionalProperties: false,
					},
				},
			},
			required: ['threads'],
			additionalProperties: false,
		}),
		...common,
		// It changes nothing: it only puts words and a button in front of the person.
		readOnly: true,
		timeoutMs: 10_000,
		async execute(input, context) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			host.touch?.(context)
			const { threads } = input as { threads?: unknown }
			const offered = new Set<string>()
			const items = (Array.isArray(threads) ? threads : []).slice(0, 6).flatMap((item) => {
				const { title, summary } = (item ?? {}) as { title?: unknown; summary?: unknown }
				const words = named(title)?.slice(0, 80)
				// One title is one button: a repeated one is offered once.
				if (!words || offered.has(words.toLocaleLowerCase())) return []
				offered.add(words.toLocaleLowerCase())
				const about = named(summary)
				return [{ title: words, ...(about ? { summary: about.slice(0, 400) } : {}) }]
			})
			if (items.length === 0) return fail('Suggest at least one thread, each with a title.')
			return {
				success: true,
				output: `The person now sees ${items.length === 1 ? 'the suggested thread with a Start button' : `${items.length} suggested threads with Start buttons`}. Nothing has started. Say so in a line, without listing them again, and start one only when they say so.`,
				data: { projectId: gate.project.id },
				facts: { kind: 'thread_suggestions', items },
			}
		},
	})

	return [...tools, suggestThreads]
}
