import { z } from 'zod'

import { invalidBackgroundJobIdInput } from '../../runtime/jobs/job-id.js'
import {
	formatLivenessAge,
	formatLivenessLine,
	judgeLiveness,
} from '../../runtime/jobs/liveness.js'
import { subscribeToAbort } from '../../utils/abort.js'
import { defineTool } from '../defineTool.js'
import { DEFAULT_TERMINAL_OUTPUT_TOKENS, terminalModelText } from './terminal-output.js'

/**
 * Read, list and stop the work `bash run_in_background` started.
 *
 * The half that was missing. The previous schema told the model to "start it
 * in the background and poll" and there was nothing to poll with: no job id,
 * no way to read output, no cleanup. That sentence was removed rather than
 * honoured, because a suggestion with no mechanism behind it is worse than
 * silence — the model follows it and gets a lie back.
 *
 * One tool with an `action` rather than three, because these are three views
 * of one object and a model choosing between `read_job` / `list_jobs` /
 * `kill_job` has three chances to pick the wrong name for the same idea.
 */

const inputSchema = z.object({
	action: z
		.enum(['read', 'list', 'kill'])
		.describe(
			'read: output since `from_offset`. list: every background job this turn started, each running one with whether it is progressing, waiting or stalled, how long since its last output, and its last output line. kill: stop a job and everything it forked.',
		),
	id: z
		.string()
		.optional()
		.describe(
			'The job id, as returned by bash with run_in_background. Required for read and kill.',
		),
	from_offset: z
		.number()
		.int()
		.nonnegative()
		.optional()
		.describe(
			'Byte offset to read from; pass back the `next_offset` of your previous read to get only what is new. Omit to read from the start of what is retained.',
		),
})

type JobInput = z.infer<typeof inputSchema>

/**
 * @deprecated A job's output is saved to a file the ordinary `read` tool opens, and a
 * job is stopped with `stop_task`; a turn that has such a file no longer offers this tool.
 * It remains for a host with no output file to read.
 */
export const JobTool = defineTool({
	name: 'job',
	description:
		'Reads, lists and stops background jobs started by bash with run_in_background, and monitors started by monitor (whose stderr, which is not an event, is read here). You are told when a job exits: do not poll it. Use "read" for its output, passing the previous call\'s next_offset to see only new output.',
	inputSchema,
	category: 'shell',
	permissions: ['shell_execute'],
	// The static permission describes the full capability. The prepared action
	// determines whether this call only observes its owner-bound registry.
	readOnly: (input: JobInput) => input?.action === 'read' || input?.action === 'list',
	destructive: (input: JobInput) => input?.action === 'kill',
	concurrencySafe: true,

	presentCall(input) {
		const label =
			input.action === 'list'
				? 'List background jobs'
				: // No id in the row: it is the model's handle on the job, not something the person reads.
					input.action === 'kill'
					? 'Stop background job'
					: 'Read background output'
		return { kind: 'generic', presentation: 'activity', label }
	},

	async execute(input, context) {
		if (!context.backgroundJobs) {
			return {
				success: false,
				output: '',
				error:
					'This host provides no background job registry, so there are no background jobs to report on.',
			}
		}
		const jobs = context.backgroundJobs

		if (input.action === 'list') {
			const all = jobs.list()
			if (all.length === 0) return { success: true, output: 'No background jobs.' }
			const now = Date.now()
			const lines = all.map((job) => {
				const label = job.description ?? job.command
				if (job.startedAt === undefined) {
					return `${job.id}  ${job.status.padEnd(8)}  ${job.kind === 'monitor' ? `monitor · ${label}` : label}`
				}
				const liveness = judgeLiveness(
					{
						kind: job.kind === 'monitor' ? 'monitor' : 'job',
						id: job.id,
						label,
						...(job.lastOutputLine !== undefined ? { where: job.lastOutputLine } : {}),
						startedAt: job.startedAt,
						...(job.lastOutputAt !== undefined ? { lastProgressAt: job.lastOutputAt } : {}),
						alive: job.status === 'running' && (jobs.isAlive ? jobs.isAlive(job.id) : true),
						finished: job.status !== 'running',
					},
					now,
				)
				// An ended job keeps its status word, which carries the exit.
				return job.status === 'running'
					? formatLivenessLine(liveness)
					: `${job.id}  ${job.status.padEnd(8)}  ${label}`
			})
			return {
				success: true,
				output: lines.join('\n'),
				data: { jobs: all },
			}
		}

		if (!input.id) {
			return {
				success: false,
				output: '',
				error: `action "${input.action}" needs an id. Use action "list" to see the jobs this turn has started.`,
			}
		}

		const badId = invalidBackgroundJobIdInput(input.id)
		if (badId) return { success: false, output: '', error: badId }

		try {
			if (input.action === 'kill') {
				const killed = await jobs.kill(input.id)
				return {
					success: true,
					output: `Job ${killed.id} is ${killed.status}.`,
					data: { jobId: killed.id, status: killed.status },
				}
			}

			const read = jobs.read(input.id, {
				...(input.from_offset === undefined ? {} : { fromOffset: input.from_offset }),
			})
			// A stopped job read to its end is collected: its exit notice would only
			// repeat what this result says. A read always reaches the end of the
			// output; what it can miss is bytes the retention cap dropped, and then
			// the notice stays.
			if (read.status !== 'running' && read.droppedBytes === 0) jobs.markCollected?.(input.id)
			// The dropped count is stated, never absorbed. A job whose middle
			// vanished quietly reads as a complete result that happens to be
			// short, and the model concludes the build passed.
			const notice =
				read.droppedBytes > 0
					? `[${read.droppedBytes} bytes were dropped before this point — the job produced output faster than the retention cap holds]\n`
					: ''
			const lastOutputAt = read.status === 'running' ? jobs.get(input.id)?.lastOutputAt : undefined
			const status =
				read.status === 'running'
					? `still running${
							lastOutputAt === undefined
								? '; no output yet'
								: `; last output ${formatLivenessAge((Date.now() - lastOutputAt) / 1000)} ago`
						}`
					: read.error !== undefined
						? `failed to start: ${read.error}`
						: `${read.status}${read.exitCode === undefined ? '' : ` with code ${read.exitCode}`}`

			const outputFile = jobs.get(input.id)?.outputFile
			return {
				success: true,
				output: `${notice}${read.chunk || '(no new output)'}\n\n[job ${input.id} is ${status}; next_offset ${read.nextOffset}${outputFile === undefined ? '' : `; the whole output is in ${outputFile}`}]`,
				data: {
					jobId: input.id,
					status: read.status,
					nextOffset: read.nextOffset,
					droppedBytes: read.droppedBytes,
					...(outputFile === undefined ? {} : { outputFile }),
					...(read.exitCode === undefined ? {} : { exitCode: read.exitCode }),
					...(read.error === undefined ? {} : { error: read.error }),
				},
			}
		} catch (err) {
			// An id from another turn reads as unknown here, because the
			// owner-bound view refuses it. That is the intended answer: a turn
			// should not be able to confirm another turn's job exists.
			return {
				success: false,
				output: '',
				error: err instanceof Error ? err.message : String(err),
			}
		}
	},
})

/** The most one call types: more cannot be shown whole to whoever is asked about it. */
export const MAX_TERMINAL_INPUT_BYTES = 8000

/** How long one call waits, by whether it typed anything. */
const WRITE_WAIT_MS = { min: 250, default: 250, max: 30_000 } as const
const READ_WAIT_MS = { min: 5000, default: 5000, max: 300_000 } as const

const optionalNumber = z.preprocess(
	(value) => (typeof value === 'string' ? Number(value) : value),
	z.number().positive().optional(),
)

const writeStdinSchema = z.object({
	id: z.string().describe('The job id, as returned by bash with tty.'),
	chars: z
		.string()
		.default('')
		.describe(
			'What to type, sent exactly as given: end a line with \\n (some menus want \\r); \\u0003 is Ctrl-C, \\u0004 is Ctrl-D, arrow keys are their escape sequences. Empty or omitted: type nothing and only read.',
		),
	yield_time_ms: optionalNumber.describe(
		`How long to wait before returning, in milliseconds, unless the command ends first. After typing: ${WRITE_WAIT_MS.min}-${WRITE_WAIT_MS.max}, default ${WRITE_WAIT_MS.default}. Only reading: ${READ_WAIT_MS.min}-${READ_WAIT_MS.max}, default ${READ_WAIT_MS.default}.`,
	),
	max_output_tokens: optionalNumber.describe(
		`The most output to return, in tokens (default ${DEFAULT_TERMINAL_OUTPUT_TOKENS}); past it the middle is cut.`,
	),
})

type WriteStdinInput = z.infer<typeof writeStdinSchema>

/** Why this input is not one a person could be asked about, or `undefined`. */
function untypableInput(chars: string): string | undefined {
	if (chars.includes('\0')) return 'The input contains a NUL byte. Nothing was written.'
	const bytes = Buffer.byteLength(chars)
	return bytes > MAX_TERMINAL_INPUT_BYTES
		? `The input is ${bytes} bytes; one call types at most ${MAX_TERMINAL_INPUT_BYTES}. Nothing was written. Put long content in a file and have the command read it.`
		: undefined
}

/** What was typed, as one short line: line ends and control keys are shown, not acted on. */
function typedPreview(chars: string): string {
	const shown = [...chars]
		.map((char) => {
			if (char === '\n') return '\\n'
			if (char === '\r') return '\\r'
			if (char === '\t') return '\\t'
			const code = char.charCodeAt(0)
			if (code === 127) return '^?'
			return code < 32 ? `^${String.fromCharCode(code + 64)}` : char
		})
		.join('')
	return shown.length > 80 ? `${shown.slice(0, 79)}…` : shown
}

/** `write_stdin`'s result with the notes written for the model taken back out. */
function printedIn(output: string): string {
	const lines = output.split('\n')
	if (/^\[The whole output is in .*\]$/.test(lines[0] ?? '')) lines.shift()
	const status =
		/^\[Job \S+ (?:is still running|was ended by \S+|exited with code -?\d+|is no longer running)\.\]$/
	if (status.test(lines.at(-1) ?? '')) lines.pop()
	const printed = lines.join('\n')
	return printed === '(no new output)' ? '' : printed
}

/**
 * Type into a command that runs in a terminal (`bash` with `tty`), and read
 * what it printed since the model was last told.
 *
 * The typed text is this tool's command argument, so the rules that refuse or
 * ask about a command read it: a shell or a REPL will run what is typed. The
 * terminals of the person are not reachable from here, only the commands this
 * session started.
 */
export const WriteStdinTool = defineTool({
	name: 'write_stdin',
	description:
		'Types into a command running in a terminal (bash with tty) and returns what it printed since you last read it; with empty chars it only reads. Never type a password or another secret: ask the person to run that step themselves. A job without a terminal accepts only \\u0003, which interrupts it.',
	inputSchema: writeStdinSchema,
	category: 'shell',
	permissions: ['shell_execute'],
	commandArgument: 'chars',
	classifierInput: (input: WriteStdinInput) =>
		`[typed into running job ${input.id}] ${JSON.stringify(input.chars)}`,
	// Reading changes nothing; typing can do anything the running program can.
	// Asked with no input, as where a roster keeps only tools that read, the answer is no.
	readOnly: (input: WriteStdinInput) => input !== undefined && !input.chars,
	destructive: false,
	concurrencySafe: false,
	// Above the longest wait, so this call's own clock is the one that ends it.
	timeoutMs: READ_WAIT_MS.max + 30_000,
	refuseBeforeReview: async (input: WriteStdinInput) => {
		const why = untypableInput(input.chars)
		return why === undefined ? undefined : { error: why }
	},

	presentCall(input) {
		const chars = typeof input.chars === 'string' ? input.chars : ''
		return {
			kind: 'generic',
			presentation: 'activity',
			// No job id in the row: it is the model's handle, not something the person reads.
			label:
				chars === ''
					? 'Wait for background terminal'
					: `Send terminal input · ${typedPreview(chars)}`,
		}
	},

	// The person sees what came back, not the notes written for the model.
	presentResult(_input, result) {
		if (!result.success) return undefined
		const data = (result.data as { printed?: unknown } | undefined)?.printed
		// A live host is given the text alone.
		const printed = typeof data === 'string' ? data : printedIn(result.output)
		// With nothing printed the row has no output to open; it is still a command's row.
		return { kind: 'terminal', output: printed }
	},

	async execute(input, context) {
		const jobs = context.backgroundJobs
		if (!jobs?.writeInput || !jobs.readUnread || !jobs.waitForExit) {
			return {
				success: false,
				output: '',
				error: 'This host cannot type into a running command. Nothing was written.',
			}
		}
		const badId = invalidBackgroundJobIdInput(input.id)
		if (badId) return { success: false, output: '', error: badId }
		const untypable = untypableInput(input.chars)
		if (untypable) return { success: false, output: '', error: untypable }

		const typed = input.chars !== ''
		try {
			jobs.get(input.id)
			// With nothing to type this only refuses what cannot be read this way, before any wait.
			await jobs.writeInput(input.id, input.chars, context.abortSignal)
		} catch (err) {
			if (context.abortSignal?.aborted) throw context.abortSignal.reason
			return { success: false, output: '', error: err instanceof Error ? err.message : String(err) }
		}

		// Until the command ends or the wait runs out; a stop or a message ends the wait, not the job.
		const bounds = typed ? WRITE_WAIT_MS : READ_WAIT_MS
		const waitMs = Math.min(bounds.max, Math.max(bounds.min, input.yield_time_ms ?? bounds.default))
		const wait = new AbortController()
		const timer = setTimeout(() => wait.abort(), waitMs)
		const signal = context.abortSignal
		const unsubscribe = signal ? subscribeToAbort(signal, () => wait.abort()) : undefined
		if (signal?.aborted) wait.abort()
		try {
			await jobs.waitForExit(input.id, { signal: wait.signal })
		} catch {
			// The wait ran out; the command goes on.
		} finally {
			clearTimeout(timer)
			unsubscribe?.()
		}

		// A stopped reply gets no result, so what was printed stays unread for the next one.
		if (signal?.aborted) throw signal.reason
		let read: ReturnType<typeof jobs.readUnread>
		try {
			read = jobs.readUnread(input.id)
		} catch (err) {
			return { success: false, output: '', error: err instanceof Error ? err.message : String(err) }
		}
		if (read.status !== 'running' && read.droppedBytes === 0) jobs.markCollected?.(input.id)
		const printed = terminalModelText(read.chunk, input.max_output_tokens)
		const outputFile = jobs.get(input.id).outputFile
		// Where it was cut is marked in the text itself; this says where all of it is.
		const dropped =
			read.droppedBytes > 0 && outputFile !== undefined
				? `[The whole output is in ${outputFile}]`
				: ''
		const status =
			read.status === 'running'
				? `[Job ${input.id} is still running.]`
				: read.signal !== undefined
					? `[Job ${input.id} was ended by ${read.signal}.]`
					: read.exitCode !== undefined
						? `[Job ${input.id} exited with code ${read.exitCode}.]`
						: `[Job ${input.id} is no longer running.]`
		return {
			success: true,
			output: [dropped, printed || '(no new output)', status].filter(Boolean).join('\n'),
			data: {
				jobId: input.id,
				status: read.status,
				...(read.exitCode === undefined ? {} : { exitCode: read.exitCode }),
				printed,
			},
			// The exit of the job's command, so a record can read a check finished this way.
			...(read.exitCode === undefined
				? {}
				: { facts: { kind: 'command' as const, jobId: input.id, exitCode: read.exitCode } }),
		}
	},
})
