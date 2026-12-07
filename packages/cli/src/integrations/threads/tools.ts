import { type ToolContext, type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'
import { type OverviewSource, type ProjectRef, overviewGate } from './overview.js'

/** `needs-you`: it asked a question or sent a plan that waits for the person. `done`: its piece of work ended and it waits for more. */
export type ThreadState = 'working' | 'needs-you' | 'done' | 'stopped'

export interface ThreadRow {
	/** What every thread tool calls it by. */
	readonly name: string
	readonly title: string
	readonly state: ThreadState
	readonly projectId: string
	readonly startedAt: number
	/** What it last said when a piece of its work ended, or why it failed. */
	readonly result?: string
}

type Done<T = unknown> =
	| ({ readonly ok: true } & T)
	| { readonly ok: false; readonly error: string }

/** What the thread tools need from the host that runs the conversation; the tools hold no state of their own. */
export interface ThreadsHost {
	readonly overview: OverviewSource
	start(
		input: { readonly title: string; readonly prompt: string; readonly model?: string },
		project: ProjectRef,
		context: ToolContext,
	): Promise<Done<{ readonly thread: ThreadRow }>>
	message(name: string, text: string, context: ToolContext): Promise<Done>
	/** Every thread of the project, oldest first. */
	list(): readonly ThreadRow[]
	/** Stops a thread that is working or waiting for the person; the host's answer is the sentence for one that is not. */
	stop(name: string, reason: string | undefined): Done
}

const STATE_WORDS: Readonly<Record<ThreadState, string>> = {
	working: 'working',
	'needs-you': 'needs the person',
	done: 'finished its piece of work',
	stopped: 'stopped',
}

export function threadLine(row: ThreadRow): string {
	return `${row.name} (${row.title}): ${STATE_WORDS[row.state]}`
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
 * The five tools an Overview is given. Each one asks the gate first, at the call: a conversation that
 * is not the Overview of a project, a project Namzu does not know, or the setting turned off since the
 * conversation opened, is refused with a sentence and nothing starts.
 */
export function buildThreadTools(host: ThreadsHost): readonly ToolDefinition[] {
	const named = (name: unknown): string | undefined =>
		typeof name === 'string' && name.trim().length > 0 ? name.trim() : undefined

	const startThread = defineTool({
		name: 'start_thread',
		description:
			'Start a thread: a piece of this project’s work that runs in the background in a conversation of its own, beside the others. Give it a short title and a brief that stands alone (what to do, which files or folders are its own, what to report). It returns at once; its result reaches you when it finishes. Threads do not share files: never start two on the same files at once.',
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
					description: 'Optional: a model for this thread, when it should differ from yours.',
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
			const { title, prompt, model } = input as {
				title?: unknown
				prompt?: unknown
				model?: unknown
			}
			const cleanTitle = named(title)
			if (!cleanTitle) return fail('A thread needs a title.')
			if (typeof prompt !== 'string' || prompt.trim().length === 0)
				return fail('A thread needs a brief: say what it should do.')
			const started = await host.start(
				{
					title: cleanTitle,
					prompt,
					...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
				},
				gate.project,
				context,
			)
			if (!started.ok) return fail(started.error)
			return {
				success: true,
				output: `Thread "${started.thread.name}" started (${started.thread.title}). It works in the background and reports when it finishes. Give it more with message_thread, look at all of them with list_threads.`,
				data: {
					thread: started.thread.name,
					title: started.thread.title,
					projectId: gate.project.id,
				},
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
			'List this project’s threads with their state: working, needs the person, finished, or stopped.',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {},
			additionalProperties: false,
		}),
		...common,
		readOnly: true,
		concurrencySafe: true,
		timeoutMs: 10_000,
		async execute() {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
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
		async execute(input) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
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
		async execute(input) {
			const gate = overviewGate(host.overview)
			if (!gate.ok) return fail(gate.reason)
			const { thread, reason } = input as { thread?: unknown; reason?: unknown }
			const name = named(thread)
			if (!name) return fail('Say which thread: its name from list_threads.')
			const row = host.list().find((item) => item.name === name)
			if (!row)
				return fail(`There is no thread called "${name}" in this project. list_threads shows them.`)
			if (row.state === 'done' || row.state === 'stopped')
				return fail(
					`Thread "${name}" has already ${row.state === 'done' ? 'finished its piece of work' : 'been stopped'}, so there is nothing to stop.${row.state === 'done' ? ' message_thread gives it more work.' : ''}`,
				)
			const stopped = host.stop(
				name,
				typeof reason === 'string' && reason.trim() ? reason.trim() : undefined,
			)
			if (!stopped.ok) return fail(stopped.error)
			return { success: true, output: `Thread "${name}" stopped.`, data: { thread: name } }
		},
	})

	return [startThread, messageThread, listThreads, readThread, stopThread]
}
