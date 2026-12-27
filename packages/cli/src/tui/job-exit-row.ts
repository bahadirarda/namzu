import { type BackgroundJob, type Message, describeMonitorEnd } from '@namzu/sdk'
import { tokenColor } from './theme.js'
import type { TranscriptMessage } from './types.js'

/**
 * The transcript row for a background command that ended, in the plain words
 * of a shell: `Background command "<command>" finished (exit code 0)`. The
 * model's own notice (which carries the job id it needs) is a separate string;
 * the person never sees the id.
 */
export interface JobExitRow {
	readonly text: string
	readonly color: string
	readonly meta?: string
}

const MAX_COMMAND_CHARS = 60

/**
 * The command, shortened for a person: a leading `cd <folder> &&` (the shell
 * line the model prefixes to stay in the project) is dropped, since the row says
 * nothing the folder does not.
 */
function commandLabel(whole: string): string {
	const stripped = whole.trim().replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/u, '')
	const command = stripped.length > 0 ? stripped : whole
	const firstLine = command.trim().split('\n')[0] ?? ''
	const flat = firstLine.replace(/\s+/gu, ' ')
	const clipped =
		flat.length > MAX_COMMAND_CHARS ? `${flat.slice(0, MAX_COMMAND_CHARS - 1)}…` : flat
	return command.trim().includes('\n') && !clipped.endsWith('…') ? `${clipped}…` : clipped
}

function runtime(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1000))
	if (seconds < 60) return `${seconds}s`
	const minutes = Math.floor(seconds / 60)
	if (minutes < 60) return `${minutes}m ${seconds % 60}s`
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** What a background command is called to the person: its label when it has one, else its shortened command. */
export function jobLabel(job: { readonly command: string; readonly description?: string }): string {
	const named = job.description?.replace(/\s+/gu, ' ').trim()
	return named ? named : commandLabel(job.command)
}

export function jobExitRow(job: {
	readonly command: string
	readonly description?: string
	readonly status: 'exited' | 'killed'
	readonly exitCode?: number
	/** What a non-zero exit code means when it is an answer and not a failure. */
	readonly exitNote?: string
	readonly signal?: string
	readonly runtimeMs?: number
}): JobExitRow {
	const label = `Background command "${jobLabel(job)}"`
	const meta = job.runtimeMs === undefined ? {} : { meta: runtime(job.runtimeMs) }
	if (job.status === 'killed') {
		return { text: `${label} was stopped`, color: tokenColor('status.warn'), ...meta }
	}
	if (job.exitCode === 0 || job.exitNote) {
		return {
			text: `${label} finished (exit code ${job.exitCode ?? 0})`,
			color: tokenColor('status.ok'),
			...meta,
		}
	}
	const how =
		job.exitCode !== undefined
			? `exit code ${job.exitCode}`
			: job.signal
				? `signal ${job.signal}`
				: 'an unknown exit'
	return {
		text: `${label} failed with ${how}`,
		color: tokenColor('status.error'),
		...meta,
	}
}

/** How one background job ended: what its launch row needs to say so. */
export type EndedJob = Pick<
	BackgroundJob,
	'id' | 'status' | 'exitCode' | 'exitNote' | 'signal' | 'error'
> & {
	/** How many events a monitor delivered, where that was kept. */
	readonly events?: number
}

/** A job's end in the host's own notice, as the model was told it. */
const JOB_END =
	/<system-event-([0-9a-f]+) kind="job" id="(b[0-9a-z]{8})" status="(completed|failed|cancelled)"[^>]*>\n([\s\S]*?)\n<\/system-event-\1>/g

const EXIT = /exited with code (\d+|unknown)(?: \((SIG[A-Z0-9]+)\))?(?: \(([^)\n]+)\))?/g

/**
 * The jobs the saved messages say have ended. A job that ends between turns
 * leaves no journal record; the notice that reached the model is what is left.
 * Only messages the host wrote as job news are read.
 */
export function endedJobsInMessages(messages: readonly Message[]): Map<string, EndedJob> {
	const ended = new Map<string, EndedJob>()
	for (const message of messages) {
		if (message.role !== 'user' || message.source?.type !== 'runtime-context') continue
		const named = new Set(
			message.source.origins?.flatMap((o) => (o.kind === 'job-exit' ? o.jobIds : [])),
		)
		if (named.size === 0 || typeof message.content !== 'string') continue
		for (const [, , id = '', status, body = ''] of message.content.matchAll(JOB_END)) {
			if (!named.has(id)) continue
			// The last one, in the whole of a summary that may run over several lines: a
			// command or its description may hold the same words.
			const exit = [...(/^summary: ([\s\S]*)\nsource: /m.exec(body)?.[1] ?? '').matchAll(EXIT)].at(
				-1,
			)
			ended.set(id, {
				id,
				status: status === 'cancelled' ? 'killed' : 'exited',
				...(status === 'completed'
					? // Finished with a status that is an answer: the notice says which.
						exit?.[3] !== undefined
						? { exitCode: Number(exit[1]), exitNote: exit[3] }
						: { exitCode: 0 }
					: // A failed job never reads a zero out of its command's own words.
						exit?.[1] !== undefined && exit[1] !== 'unknown' && exit[1] !== '0'
						? { exitCode: Number(exit[1]) }
						: {}),
				...(exit?.[2] ? { signal: exit[2] as NodeJS.Signals } : {}),
			})
		}
	}
	return ended
}

/**
 * The row of the call that put a job in the background, once that job has ended:
 * its note says how it ended instead of that it is running. Any other row, and
 * any row while the job runs, comes back as it is.
 *
 * A row already printed into the terminal's scrollback cannot be redrawn and
 * stays as it was; the fullscreen and detailed views show this.
 */
export function endedBackgroundRow(
	message: TranscriptMessage,
	job: EndedJob,
	/** How many events a monitor delivered; its row counts them. */
	events = job.events ?? 0,
): TranscriptMessage {
	if (job.status === 'running' || message.shell?.jobId !== job.id) return message
	const { background, ...shell } = message.shell
	if (!background) return message
	const stopped = job.status === 'killed'
	const failed = !stopped && ((job.exitCode !== 0 && !job.exitNote) || job.error !== undefined)
	const how =
		job.exitCode !== undefined && job.exitCode !== 0 && !job.exitNote
			? ` (exit code ${job.exitCode})`
			: job.signal
				? ` (signal ${job.signal})`
				: ''
	const said = stopped
		? 'Stopped in the background'
		: failed
			? `Failed in the background${how}`
			: 'Finished in the background'
	const counted = events > 0 ? ` · ${events} ${events === 1 ? 'event' : 'events'}` : ''
	return {
		...message,
		...(failed ? { glyphColor: tokenColor('status.error') } : {}),
		shell: { ...shell, note: `${said}${counted}`, ...(failed ? { failed: true } : {}) },
	}
}

/**
 * The row for a monitor that ended, in the words the model was told: the same
 * `describeMonitorEnd` the kernel uses, so the transcript and the model never
 * disagree. A watch that ran out its time says so rather than "stopped",
 * since nobody asked for that stop.
 */
export function monitorEndRow(
	job: BackgroundJob,
	stats: { readonly stdoutChars: number },
): JobExitRow {
	const end = describeMonitorEnd(job, stats)
	const meta = job.exitedAt === undefined ? {} : { meta: runtime(job.exitedAt - job.startedAt) }
	const label = job.description ?? 'unnamed'
	if (job.stopReason === 'expired') {
		return {
			text: `Monitor "${label}" ran out of time`,
			color: tokenColor('status.warn'),
			...meta,
		}
	}
	if (job.stopReason === 'too_much_output') {
		return {
			text: `Monitor "${label}" stopped: it printed too much`,
			color: tokenColor('status.warn'),
			...meta,
		}
	}
	const color =
		end.status === 'completed'
			? tokenColor('status.ok')
			: end.status === 'failed'
				? tokenColor('status.error')
				: tokenColor('status.warn')
	return { text: end.summary, color, ...meta }
}
