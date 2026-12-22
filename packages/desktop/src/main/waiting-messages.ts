import { randomUUID } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { isReviewModeId } from '../shared/review-modes.js'
import { DamagedFileError, parseJsonShape, readStoredFile } from './damaged-files.js'
import { parseSavedAttachment } from './desktop-conversation-store.js'
import type { MessageRoute, OwnedAttachment, PendingMessage } from './turn-ledger.js'

/**
 * The messages of each conversation that have not reached the engine, kept on disk so that quitting
 * or a crash does not lose them. A file of its own: an older Namzu ignores it, and refuses a drafts
 * file with a field it does not know. What is read back is parked; nothing here sends anything.
 */

const FILE = 'desktop-waiting-messages.json'
const MAX_FILE_BYTES = 48 * 1024 * 1024
/** What all kept files may take together. One over it is named as not kept. */
const MAX_KEPT_BYTES = 24 * 1024 * 1024
/** The largest picture kept, as in the drafts file. */
const MAX_IMAGE_DATA = 4 * 1024 * 1024
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

interface SavedMessage {
	id: string
	createdAt: number
	prompt: string
	options?: PendingMessage['options']
	route?: MessageRoute
	pasted?: { start: number; end: number }[]
	/** It may already have reached the engine. */
	uncertain?: true
	files?: { view: Record<string, unknown>; image?: unknown; text?: string }[]
	/** Names of attached files that could not be kept. */
	lost?: string[]
}

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

function options(value: unknown): PendingMessage['options'] {
	const input = object(value)
	if (!input) return undefined
	const { effort, permissionMode, speed, hypermode } = input
	return {
		...(typeof effort === 'string' && EFFORTS.includes(effort)
			? { effort: effort as NonNullable<PendingMessage['options']>['effort'] }
			: {}),
		...(typeof permissionMode === 'string' && isReviewModeId(permissionMode)
			? { permissionMode }
			: {}),
		...(speed === 'fast' || speed === 'ultrafast' ? { speed } : {}),
		...(typeof hypermode === 'boolean' ? { hypermode } : {}),
	}
}

function route(value: unknown): MessageRoute | undefined {
	const input = object(value)
	if (!input) return undefined
	if (input.auto === true) return { auto: true }
	const { provider, model, label } = input
	if (typeof provider !== 'string' || !provider || provider.length > 400) return undefined
	return {
		provider,
		...(typeof model === 'string' && model.length <= 400 ? { model } : {}),
		...(typeof label === 'string' && label.length <= 400 ? { label } : {}),
	}
}

/** One saved entry, or undefined when it does not read: one bad entry never costs the others. */
function message(value: unknown): SavedMessage | undefined {
	const input = object(value)
	if (
		!input ||
		typeof input.id !== 'string' ||
		!input.id ||
		input.id.length > 400 ||
		typeof input.createdAt !== 'number' ||
		typeof input.prompt !== 'string' ||
		input.prompt.length > 1_000_000
	)
		return undefined
	const strings = Array.isArray(input.lost)
		? input.lost.filter((name): name is string => typeof name === 'string').slice(0, 20)
		: []
	const pasted = Array.isArray(input.pasted)
		? input.pasted.filter((range): range is { start: number; end: number } => {
				const item = object(range)
				return typeof item?.start === 'number' && typeof item.end === 'number'
			})
		: []
	return {
		id: input.id,
		createdAt: input.createdAt,
		prompt: input.prompt,
		...(input.options === undefined ? {} : { options: options(input.options) }),
		...(input.route === undefined ? {} : { route: route(input.route) }),
		...(pasted.length ? { pasted } : {}),
		...(input.uncertain === true ? { uncertain: true as const } : {}),
		...(Array.isArray(input.files) ? { files: input.files as SavedMessage['files'] } : {}),
		...(strings.length ? { lost: strings } : {}),
	}
}

export class WaitingMessageStore {
	private readonly saved = new Map<string, SavedMessage[]>()
	/** What each conversation last held, so an unchanged queue is not written again. */
	private readonly signatures = new Map<string, string>()

	constructor(
		private readonly directory: string,
		private readonly onError: (error: unknown) => void,
	) {
		try {
			const value = readStoredFile({
				file: join(directory, FILE),
				parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
				onDamaged: () => onError(new DamagedFileError(FILE)),
				onUnreadable: onError,
			})
			const conversations = object(object(value)?.conversations)
			for (const [sessionId, rows] of Object.entries(conversations ?? {})) {
				if (!Array.isArray(rows)) continue
				const read = rows.slice(0, 40).flatMap((row) => message(row) ?? [])
				if (read.length) this.saved.set(sessionId, read)
			}
		} catch (error) {
			onError(error)
		}
	}

	/** What a conversation had waiting. A file whose bytes no longer check out is named as not kept. */
	messages(sessionId: string): PendingMessage[] {
		return (this.saved.get(sessionId) ?? []).map((item) => {
			const files: OwnedAttachment[] = []
			const lost = [...(item.lost ?? [])]
			for (const file of item.files ?? []) {
				try {
					const read = parseSavedAttachment({ ...file, ownerId: sessionId, draft: true })
					files.push({ ...read, draft: false })
				} catch {
					lost.push(String(object(file?.view)?.name ?? 'a file'))
				}
			}
			return {
				id: item.id,
				createdAt: item.createdAt,
				prompt: item.prompt,
				files,
				draftRevision: 0,
				...(item.options ? { options: item.options } : {}),
				...(item.route ? { route: item.route } : {}),
				...(item.pasted ? { pasted: item.pasted } : {}),
				...(item.uncertain ? { uncertainLiveInput: true } : {}),
				...(lost.length ? { lost } : {}),
			}
		})
	}

	/** Replaces what one conversation has waiting. Throws nothing: a failed write is reported. */
	keep(sessionId: string, messages: readonly PendingMessage[]): void {
		if (!messages.length) {
			this.forget(sessionId)
			return
		}
		const signature = JSON.stringify(
			messages.map((item) => [
				item.id,
				item.prompt,
				item.uncertainLiveInput === true,
				item.options,
				item.route,
				item.files.map((file) => file.view.id),
				item.lost,
			]),
		)
		if (this.signatures.get(sessionId) === signature) return
		let room = MAX_KEPT_BYTES
		for (const [id, rows] of this.saved) {
			if (id === sessionId) continue
			for (const row of rows)
				for (const file of row.files ?? []) room -= Number(file.view.size) || 0
		}
		this.saved.set(
			sessionId,
			messages.map((item) => {
				const files: NonNullable<SavedMessage['files']> = []
				const lost = [...(item.lost ?? [])]
				for (const file of item.files) {
					// A recording and a file the engine reads from disk are held in memory only.
					const keepable =
						!file.recording &&
						!file.document &&
						!file.images &&
						(!file.image || file.image.data.length <= MAX_IMAGE_DATA) &&
						file.view.size <= room
					if (!keepable) {
						lost.push(file.view.name)
						continue
					}
					room -= file.view.size
					const { preview: _preview, ...view } = file.view
					files.push({
						view,
						...(file.image ? { image: file.image } : {}),
						...(file.text !== undefined ? { text: file.text } : {}),
					})
				}
				return {
					id: item.id,
					createdAt: item.createdAt,
					prompt: item.prompt,
					...(item.options ? { options: item.options } : {}),
					...(item.route ? { route: item.route } : {}),
					...(item.pasted ? { pasted: item.pasted } : {}),
					...(item.uncertainLiveInput ? { uncertain: true as const } : {}),
					...(files.length ? { files } : {}),
					...(lost.length ? { lost } : {}),
				}
			}),
		)
		if (this.write()) this.signatures.set(sessionId, signature)
		else this.signatures.delete(sessionId)
	}

	/** The conversation has nothing waiting any more, or is gone for good. */
	forget(sessionId: string): void {
		this.signatures.delete(sessionId)
		if (this.saved.delete(sessionId)) this.write()
	}

	private write(): boolean {
		const path = join(this.directory, FILE)
		const temporary = `${path}.${randomUUID()}.tmp`
		try {
			mkdirSync(this.directory, { recursive: true, mode: 0o700 })
			writeFileSync(
				temporary,
				`${JSON.stringify({ version: 1, conversations: Object.fromEntries(this.saved) })}\n`,
				{ mode: 0o600, flush: true },
			)
			renameResilientSync(temporary, path, { cleanup: true })
			return true
		} catch (error) {
			this.onError(error)
			return false
		} finally {
			try {
				unlinkSync(temporary)
			} catch {}
		}
	}
}
