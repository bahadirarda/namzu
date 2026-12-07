import { createWriteStream } from 'node:fs'
import { lstat, readFile, readdir, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import JSZip from 'jszip'
import {
	EXPORT_LEFT_OUT_SHOWN,
	EXPORT_MAX_BYTES,
	EXPORT_MAX_FILES,
	type ExportLeftOut,
	type ExportOutcome,
	type ExportPreview,
	type ExportProgress,
	type ExportRange,
	exportCutoff,
} from '../shared/export-protocol.js'

/** One conversation main knows, as the export needs it. */
export interface ExportConversation {
	id: string
	/** The id the engine keeps the conversation's files under. */
	runtimeSessionId: string
	projectId: string
	title: string
	/** Milliseconds since the epoch. */
	updatedAt: number
	pinned: boolean
	/** Made with another engine: no transcript to read here. */
	otherEngine: boolean
}

export interface ExportProject {
	id: string
	name: string
	path: string
}

/** What the export reads. The app wires these to the operator; a test wires them to fixtures. */
export interface ExportSource {
	conversations(): ExportConversation[]
	projects(): ExportProject[]
	/** The conversation as Markdown, from the engine. */
	markdown(conversationId: string): Promise<string>
}

/** The most one project's instructions take, and all of them together: Namzu keeps the zip small. */
export const INSTRUCTIONS_FILE = 'AGENTS.md'
const MAX_INSTRUCTIONS_BYTES = 64 * 1024
const MAX_MARKDOWN_BYTES = 8 * 1024 * 1024
const MAX_PLAN_BYTES = 1024 * 1024
export const EXPORT_VERSION = 1

interface OnDisk {
	logBytes: number
	planFile?: string
	planBytes: number
}

/**
 * Where each conversation's log and plan are, found by reading the folder names under
 * `<home>/projects/<slug>/`. Nothing is opened except a plan's stat.
 */
async function locateOnDisk(
	namzuHome: string,
	wanted: ReadonlySet<string>,
): Promise<Map<string, OnDisk>> {
	const found = new Map<string, OnDisk>()
	const root = join(namzuHome, 'projects')
	let slugs: string[]
	try {
		slugs = await readdir(root)
	} catch {
		return found
	}
	for (const slug of slugs) {
		let names: string[]
		try {
			names = await readdir(join(root, slug))
		} catch {
			continue
		}
		for (const name of names) {
			const id = name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : name
			if (!wanted.has(id)) continue
			const entry = found.get(id) ?? { logBytes: 0, planBytes: 0 }
			if (name.endsWith('.jsonl')) {
				try {
					const info = await lstat(join(root, slug, name))
					if (info.isFile()) entry.logBytes += info.size
				} catch {
					// A log that vanished is not counted.
				}
			} else {
				const plan = join(root, slug, name, 'plans', 'plan.md')
				try {
					const info = await lstat(plan)
					if (info.isFile() && info.size <= MAX_PLAN_BYTES) {
						entry.planFile = plan
						entry.planBytes = info.size
					}
				} catch {
					// No plan in this conversation.
				}
			}
			found.set(id, entry)
		}
	}
	return found
}

function inRange(conversation: ExportConversation, cutoff: number): boolean {
	return conversation.updatedAt >= cutoff
}

/** What a range would hold: counts and the size on disk. Reads folder names and sizes only. */
export async function previewExport(
	source: ExportSource,
	namzuHome: string,
	range: ExportRange,
	now: number,
): Promise<ExportPreview> {
	const cutoff = exportCutoff(range, now)
	const chosen = source.conversations().filter((conversation) => inRange(conversation, cutoff))
	const readable = chosen.filter((conversation) => !conversation.otherEngine)
	const disk = await locateOnDisk(namzuHome, new Set(readable.map((c) => c.runtimeSessionId)))
	let bytes = 0
	let plans = 0
	for (const conversation of readable) {
		const entry = disk.get(conversation.runtimeSessionId)
		bytes += (entry?.logBytes ?? 0) + (entry?.planBytes ?? 0)
		if (entry?.planFile) plans += 1
	}
	const projects = new Set(readable.map((conversation) => conversation.projectId))
	return {
		range,
		conversations: readable.length,
		bytes,
		projects: projects.size,
		plans,
		otherEngine: chosen.length - readable.length,
	}
}

/** A name safe to use as one folder inside the zip. */
export function zipSegment(value: string): string {
	return (
		value
			.replace(/[^A-Za-z0-9._-]/g, '_')
			.replace(/^\.+/, '_')
			.slice(0, 120) || '_'
	)
}

export interface ExportRun {
	source: ExportSource
	namzuHome: string
	range: ExportRange
	now: number
	signal: AbortSignal
	onProgress(progress: ExportProgress): void
	/**
	 * Asks where to save and answers the path, or undefined when the person cancelled. Nothing is
	 * written before this answers.
	 */
	choosePath(): Promise<string | undefined>
	/** A name for the temp file; a test fixes it so it can look for a leftover. */
	random?: () => string
	/** The size limits; a test lowers them. */
	limits?: { bytes: number; files: number }
}

class Cancelled extends Error {}
class TooLarge extends Error {}

/** A temp name next to the target: the file only takes the real name when it is whole. */
export function partName(target: string, random: string): string {
	return join(dirname(target), `.${basename(target)}.${random}.part`)
}

async function removeQuietly(path: string): Promise<void> {
	try {
		await unlink(path)
	} catch {
		// Already gone.
	}
}

/**
 * Writes the export. Order: the save dialog first, then a temp file beside the chosen name, then a
 * rename on success. A cancel or a failure removes the temp file and leaves nothing behind.
 * Tool-server variables, headers and sign-ins are never read: only conversations, plans and each
 * project's instructions are.
 */
export async function runExport(run: ExportRun): Promise<ExportOutcome> {
	const { source, signal } = run
	const target = await run.choosePath()
	if (!target) return { status: 'cancelled' }
	if (signal.aborted) return { status: 'cancelled' }
	const temp = partName(target, run.random?.() ?? String(process.pid))
	const cutoff = exportCutoff(run.range, run.now)
	const chosen = source.conversations().filter((conversation) => inRange(conversation, cutoff))
	const readable = chosen.filter((conversation) => !conversation.otherEngine)
	const leftOut: ExportLeftOut[] = chosen
		.filter((conversation) => conversation.otherEngine)
		.map((conversation) => ({ name: conversation.title, reason: 'other-engine' as const }))
	const projects = source.projects()
	const disk = await locateOnDisk(run.namzuHome, new Set(readable.map((c) => c.runtimeSessionId)))
	const total = readable.length + projects.length
	let done = 0
	run.onProgress({ done, total })
	const zip = new JSZip()
	let bytes = 0
	let files = 0
	const add = (name: string, content: string | Buffer): void => {
		const size = typeof content === 'string' ? Buffer.byteLength(content) : content.length
		bytes += size
		files += 1
		if (
			bytes > (run.limits?.bytes ?? EXPORT_MAX_BYTES) ||
			files > (run.limits?.files ?? EXPORT_MAX_FILES)
		)
			throw new TooLarge()
		zip.file(name, content)
	}
	const step = (): void => {
		if (signal.aborted) throw new Cancelled()
	}
	try {
		const manifestConversations: {
			id: string
			title: string
			project: string
			updatedAt: string
		}[] = []
		for (const conversation of readable) {
			step()
			const folder = `conversations/${zipSegment(conversation.id)}`
			let markdown: string
			try {
				markdown = await source.markdown(conversation.id)
			} catch {
				leftOut.push({ name: conversation.title, reason: 'unreadable' })
				done += 1
				run.onProgress({ done, total })
				continue
			}
			if (Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES) {
				leftOut.push({ name: conversation.title, reason: 'too-large' })
				done += 1
				run.onProgress({ done, total })
				continue
			}
			add(`${folder}/conversation.md`, markdown)
			// Details of the conversation only: never a tool's arguments or a server's variables.
			add(
				`${folder}/conversation.json`,
				`${JSON.stringify(
					{
						version: EXPORT_VERSION,
						id: conversation.id,
						title: conversation.title,
						projectId: conversation.projectId,
						updatedAt: new Date(conversation.updatedAt).toISOString(),
						pinned: conversation.pinned,
					},
					null,
					2,
				)}\n`,
			)
			const plan = disk.get(conversation.runtimeSessionId)?.planFile
			if (plan) {
				try {
					add(`${folder}/plan.md`, await readFile(plan))
				} catch {
					leftOut.push({ name: `Plan of ${conversation.title}`, reason: 'unreadable' })
				}
			}
			manifestConversations.push({
				id: conversation.id,
				title: conversation.title,
				project: conversation.projectId,
				updatedAt: new Date(conversation.updatedAt).toISOString(),
			})
			done += 1
			run.onProgress({ done, total })
		}
		const usedProjects = new Set(readable.map((conversation) => conversation.projectId))
		const projectList: { id: string; name: string; path: string }[] = []
		let instructionBytes = 0
		for (const project of projects) {
			step()
			if (!usedProjects.has(project.id)) {
				done += 1
				run.onProgress({ done, total })
				continue
			}
			projectList.push({ id: project.id, name: project.name, path: project.path })
			try {
				const file = join(project.path, INSTRUCTIONS_FILE)
				const info = await lstat(file)
				if (info.isFile() && info.size <= MAX_INSTRUCTIONS_BYTES) {
					const content = await readFile(file)
					instructionBytes += content.length
					if (instructionBytes <= MAX_INSTRUCTIONS_BYTES * 4)
						add(`projects/${zipSegment(project.id)}/instructions.md`, content)
				}
			} catch {
				// A project with no instructions file has nothing to add.
			}
			done += 1
			run.onProgress({ done, total })
		}
		add(
			'projects.json',
			`${JSON.stringify({ version: EXPORT_VERSION, projects: projectList }, null, 2)}\n`,
		)
		add(
			'manifest.json',
			`${JSON.stringify(
				{
					version: EXPORT_VERSION,
					createdAt: new Date(run.now).toISOString(),
					range: run.range,
					counts: { conversations: manifestConversations.length, projects: projectList.length },
					conversations: manifestConversations,
				},
				null,
				2,
			)}\n`,
		)
		step()
		await new Promise<void>((resolve, reject) => {
			const out = createWriteStream(temp, { flags: 'wx', mode: 0o600 })
			const stream = zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE' })
			const abort = (): void => {
				;(stream as unknown as Readable).destroy()
				out.destroy()
				reject(new Cancelled())
			}
			signal.addEventListener('abort', abort, { once: true })
			stream.on('error', reject)
			out.on('error', reject)
			out.on('finish', () => {
				signal.removeEventListener('abort', abort)
				resolve()
			})
			stream.pipe(out)
		})
		step()
		await rename(temp, target)
		const written = await stat(target)
		return {
			status: 'done',
			path: target,
			name: basename(target),
			bytes: written.size,
			conversations: manifestConversations.length,
			leftOut: leftOut.slice(0, EXPORT_LEFT_OUT_SHOWN),
			leftOutCount: leftOut.length,
		}
	} catch (error) {
		await removeQuietly(temp)
		if (error instanceof Cancelled || signal.aborted) return { status: 'cancelled' }
		if (error instanceof TooLarge) return { status: 'too-large' }
		const code = (error as NodeJS.ErrnoException | undefined)?.code
		return typeof code === 'string' && code.length <= 20
			? { status: 'failed', code: 'write', detail: code }
			: { status: 'failed', code: 'interrupted' }
	}
}

/** The last paths written, so "Show in folder" only reveals a file this app made. */
export class WrittenExports {
	private readonly paths: string[] = []
	constructor(private readonly limit = 20) {}
	remember(path: string): void {
		this.paths.push(path)
		while (this.paths.length > this.limit) this.paths.shift()
	}
	async revealable(path: unknown): Promise<string | undefined> {
		if (typeof path !== 'string' || !this.paths.includes(path)) return undefined
		try {
			return (await stat(path)).isFile() ? path : undefined
		} catch {
			return undefined
		}
	}
}
