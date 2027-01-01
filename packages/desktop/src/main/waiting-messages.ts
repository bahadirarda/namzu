import { randomUUID } from 'node:crypto'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { PASTE_FILE_NAME } from '../shared/attachment-limits.js'
import type { MessageNotice } from '../shared/protocol.js'
import { isReviewModeId } from '../shared/review-modes.js'
import { type AdmittedAttachment, admitAttachment } from './attachments.js'
import { DamagedFileError, parseJsonShape, readStoredFile } from './damaged-files.js'
import { parseSavedAttachment } from './desktop-conversation-store.js'
import { projectDraftOwner } from './project-draft-owner.js'
import type { MessageRoute, OwnedAttachment, PendingMessage } from './turn-ledger.js'
import { WriteQueue } from './write-queue.js'

/**
 * The messages of each conversation that have not reached the engine, kept on disk so that quitting
 * or a crash does not lose them. A file of its own: an older Namzu ignores it, and refuses a drafts
 * file with a field it does not know. What is read back is parked; nothing here sends anything.
 *
 * It also holds the long pastes of message boxes, which the drafts file cannot carry.
 *
 * Writes happen off the main thread, in the order asked. Whoever has to know a message is on disk
 * waits for the answer of `keep`.
 *
 * A file that could not be read is never written over: it is read again before each write, and what
 * it held is written back beside what waits now. What does not read is copied to `.bad` first.
 */

const FILE = 'desktop-waiting-messages.json'
/**
 * The most bytes written. What is read back is held to as many characters, which a file written when
 * the limit counted characters also keeps within.
 */
const MAX_FILE_BYTES = 48 * 1024 * 1024
/** Left for what surrounds the rows: the keys, and the names of files that were not kept. */
const WRAPPER_ROOM = 1024 * 1024
/**
 * What all kept files may take together. One over it is named as not kept. It holds the largest paste
 * that can be attached, and in base64 still fits in what the file is read back within.
 */
const MAX_KEPT_BYTES = 32 * 1024 * 1024
/** The largest picture kept, as in the drafts file. */
const MAX_IMAGE_DATA = 4 * 1024 * 1024
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

interface SavedFile {
	view: Record<string, unknown>
	image?: unknown
	text?: string
	/** A long paste, in base64. */
	document?: string
}

type SavedDraft = SavedFile & { ownerId: string }

/** `damaged`: part of the file did not read. `unread`: the file could not be opened. */
export type WaitingFileTrouble = 'damaged' | 'unread'

/** A stored file with what every later step looks at; anything else is not one. */
function savedFile(value: unknown): value is SavedFile {
	const view = object(object(value)?.view)
	const size = view?.size
	return (
		typeof view?.id === 'string' &&
		typeof view.name === 'string' &&
		typeof size === 'number' &&
		Number.isInteger(size) &&
		size >= 0 &&
		size <= MAX_KEPT_BYTES
	)
}

/** A paste's box: a conversation, or a project's blank one. A garbled name is neither. */
function boxOwner(ownerId: unknown): boolean {
	if (typeof ownerId !== 'string') return false
	try {
		projectDraftOwner(ownerId)
		return true
	} catch {
		return false
	}
}

const lengths = new WeakMap<object, number>()
/**
 * The bytes a kept row, file or paste takes in the file. None is changed once made. A file in base64
 * is counted by its length, never written out again only to be measured.
 */
function writtenLength(value: object): number {
	const known = lengths.get(value)
	if (known !== undefined) return known
	const { document, files, ...rest } = value as { document?: unknown; files?: object[] }
	let length = Buffer.byteLength(JSON.stringify(rest))
	if (typeof document === 'string') length += document.length + ',"document":""'.length
	if (files) {
		length += ',"files":[]'.length
		for (const file of files) length += writtenLength(file) + 1
	}
	lengths.set(value, length)
	return length
}

const encodings = new WeakMap<Buffer, string>()
/** A paste in base64, worked out once however often its message or box is saved. */
function base64(bytes: Buffer): string {
	let text = encodings.get(bytes)
	if (text === undefined) {
		text = bytes.toString('base64')
		encodings.set(bytes, text)
	}
	return text
}

const entries = new WeakMap<OwnedAttachment, SavedFile>()
/** An attached file as a waiting message keeps it: the same one for as long as the file is held. */
function fileEntry(file: OwnedAttachment): SavedFile {
	let entry = entries.get(file)
	if (!entry) {
		const { preview: _preview, ...view } = file.view
		entry = {
			view,
			...(file.image ? { image: file.image } : {}),
			...(file.text !== undefined ? { text: file.text } : {}),
			...(file.document ? { document: base64(file.document) } : {}),
		}
		entries.set(file, entry)
	}
	return entry
}

/** What a long paste of this many bytes takes in the file, in base64. */
function writtenPaste(size: number): number {
	return Math.ceil(size / 3) * 4 + 1024
}

/** A long paste: attached as a file to be read, and the only copy of those words. */
function isPaste(file: AdmittedAttachment): boolean {
	return file.view.name === PASTE_FILE_NAME && file.document !== undefined
}

function readPaste(file: SavedFile): AdmittedAttachment {
	const read = admitAttachment({
		name: PASTE_FILE_NAME,
		bytes: Buffer.from(String(file.document), 'base64'),
	})
	const id = file.view.id
	if (typeof id !== 'string' || !id) throw new Error('Invalid saved paste.')
	return { ...read, view: { ...read.view, id } }
}

/** Which box holds which paste: the same list is not written again. */
function pasteSignature(files: readonly { ownerId: string; view: { id?: unknown } }[]): string {
	return files.map((file) => `${file.ownerId} ${String(file.view.id)}`).join('\n')
}

interface SavedMessage {
	id: string
	createdAt: number
	prompt: string
	options?: PendingMessage['options']
	route?: MessageRoute
	pasted?: { start: number; end: number }[]
	/** The news the pull request watch wrote `prompt` from; only its messages have one. */
	notice?: MessageNotice
	/** It was submitted to run one of the person's commands. */
	command?: true
	/** The saved message it is sent in place of. */
	replaces?: string
	/** It may already have reached the engine. */
	uncertain?: true
	files?: SavedFile[]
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

/** The watch's news as the engine takes it on a prompt. */
function notice(value: unknown): MessageNotice | undefined {
	const input = object(value)
	const word = (text: unknown): text is string =>
		typeof text === 'string' && text.length > 0 && text.length <= 64
	if (!input || !word(input.kind)) return undefined
	const news = input.news
	if (!Array.isArray(news) || news.length > 16 || !news.every(word)) return undefined
	return { kind: input.kind, news }
}

/**
 * One saved entry, or undefined when it does not read: one bad entry never costs the others. A file
 * of it that does not read is named as not kept, and `spoiled` is told.
 */
function message(value: unknown, spoiled: () => void): SavedMessage | undefined {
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
	const listed: unknown[] = Array.isArray(input.files)
		? input.files
		: input.files === undefined
			? []
			: [input.files]
	const files: SavedFile[] = []
	for (const file of listed) {
		if (savedFile(file)) files.push(file)
		else {
			const name = object(object(file)?.view)?.name
			strings.push(typeof name === 'string' ? name : 'a file')
			spoiled()
		}
	}
	const pasted = Array.isArray(input.pasted)
		? input.pasted.filter((range): range is { start: number; end: number } => {
				const item = object(range)
				return typeof item?.start === 'number' && typeof item.end === 'number'
			})
		: []
	const watched = notice(input.notice)
	return {
		id: input.id,
		createdAt: input.createdAt,
		prompt: input.prompt,
		...(input.options === undefined ? {} : { options: options(input.options) }),
		...(input.route === undefined ? {} : { route: route(input.route) }),
		...(pasted.length ? { pasted } : {}),
		...(watched ? { notice: watched } : {}),
		...(input.command === true && input.prompt.startsWith('/') ? { command: true as const } : {}),
		...(typeof input.replaces === 'string' && input.replaces && input.replaces.length <= 200
			? { replaces: input.replaces }
			: {}),
		...(input.uncertain === true ? { uncertain: true as const } : {}),
		...(files.length ? { files } : {}),
		...(strings.length ? { lost: strings } : {}),
	}
}

export class WaitingMessageStore {
	private readonly saved = new Map<string, SavedMessage[]>()
	/** What each conversation last held, so an unchanged queue is not written again. */
	private readonly signatures = new Map<string, string>()
	private drafts: SavedDraft[] = []
	/** The list of pastes last asked to be written; undefined when that write did not get there. */
	private draftSignature: string | undefined = ''
	/** The pastes the file on disk holds. */
	private pastesOnDisk = new Set<string>()
	/** The most a write may take: more only while the file read was larger, counted in characters. */
	private ceiling = MAX_FILE_BYTES
	/** The file has not been read yet: nothing is written over it. */
	private unread = true
	/** Read after the start, so the running app never got them: they are written back as they were. */
	private readonly late = new Map<string, SavedMessage[]>()
	private lateDrafts: SavedDraft[] = []
	/** Conversations deleted while the file was unread: what it holds of them does not come back. */
	private readonly deleted = new Set<string>()
	/** The file was copied aside in this run; a second copy would be of what was written since. */
	private copied = false
	/** Conversations with a waiting message that is not whole on disk, and the files of it that are not. */
	private readonly incomplete = new Map<string, string[]>()
	/** The file holds what this build cannot write back: it is left as it is. */
	private frozen = false
	/** The last write did not reach the disk. */
	private failed = false
	/** Whether the last write asked for reached the disk. */
	private last: Promise<boolean> = Promise.resolve(true)

	/** A quit now would lose a waiting message, or a file of one. */
	get holdsOnlyInMemory(): boolean {
		return this.failed || this.incomplete.size > 0
	}

	/**
	 * A newer Namzu's file, or one that cannot be read now: nothing is written here, so there is no
	 * write to wait for.
	 */
	get readOnly(): boolean {
		return !this.read() || this.frozen
	}

	/** Names of the files of waiting messages that no file keeps. */
	get unkeptFiles(): string[] {
		return [...this.incomplete.values()].flat()
	}

	/** The waiting messages on disk are not the ones waiting now. */
	get unsaved(): boolean {
		return this.failed || (this.frozen && this.incomplete.size > 0)
	}

	/** Whether this file of a message box is kept here: a long paste that had room and was written. */
	keepsDraft(attachmentId: string): boolean {
		return (
			!this.failed &&
			!this.frozen &&
			!this.unread &&
			this.drafts.some((file) => String(file.view.id) === attachmentId)
		)
	}

	/** Whether the file on disk has this paste now, not only a write that has yet to happen. */
	wroteDraft(attachmentId: string): boolean {
		return this.pastesOnDisk.has(attachmentId)
	}

	constructor(
		private readonly directory: string,
		private readonly onError: (error: unknown, trouble?: WaitingFileTrouble) => void,
		private readonly queue = new WriteQueue(),
	) {
		this.read(true)
	}

	/** Takes in what the file holds, once; false while it cannot be opened. */
	private read(starting = false): boolean {
		if (!this.unread) return true
		try {
			let unreadable: unknown
			const path = join(this.directory, FILE)
			const value = readStoredFile({
				file: path,
				parse: (text) => {
					const value = parseJsonShape(text, 'object', MAX_FILE_BYTES)
					this.ceiling = Math.max(MAX_FILE_BYTES, Buffer.byteLength(text))
					return value
				},
				onDamaged: (movedAside) => {
					// Still where a write would replace it: a copy under a name of its own comes first.
					if (!movedAside)
						try {
							copyFileSync(path, `${path}.${randomUUID()}.bad`)
						} catch {
							this.frozen = true
						}
					this.onError(new DamagedFileError(FILE), this.frozen ? 'unread' : 'damaged')
				},
				onUnreadable: (error) => {
					unreadable = error
				},
			})
			if (unreadable !== undefined) {
				if (starting) this.onError(unreadable, 'unread')
				return false
			}
			this.unread = false
			const version = object(value)?.version
			const newer = typeof version === 'number' && version > 1
			const conversations = object(object(value)?.conversations)
			const drafts = object(value)?.drafts
			let dropped =
				(object(value)?.conversations !== undefined && !conversations) ||
				(drafts !== undefined && !Array.isArray(drafts))
			const spoiled = () => {
				dropped = true
			}
			for (const [sessionId, rows] of Object.entries(conversations ?? {})) {
				if (!Array.isArray(rows)) {
					dropped = true
					continue
				}
				// Every row: one written is one restored, and the file's size bounds how many there are.
				const read = rows.flatMap((row) => message(row, spoiled) ?? [])
				dropped ||= read.length !== rows.length
				if (!read.length || this.deleted.has(sessionId)) continue
				if (starting) this.saved.set(sessionId, read)
				else {
					const held = new Set(this.saved.get(sessionId)?.map((row) => row.id))
					const missing = read.filter((row) => !held.has(row.id))
					if (missing.length) this.late.set(sessionId, missing)
				}
			}
			if (Array.isArray(drafts)) {
				const whole = drafts.filter(
					(file): file is SavedDraft =>
						savedFile(file) &&
						boxOwner((file as Partial<SavedDraft>).ownerId) &&
						typeof file.document === 'string',
				)
				dropped ||= whole.length !== drafts.length
				this.pastesOnDisk = new Set(whole.map((file) => String(file.view.id)))
				if (starting) {
					this.drafts = whole
					this.draftSignature = pasteSignature(whole)
				} else this.lateDrafts = whole.filter((file) => !this.deleted.has(file.ownerId))
			}
			// A newer Namzu's file is never written over, and one with a part that does not read is
			// copied aside before the first write takes that part out of it.
			if (newer) this.frozen = true
			else if (dropped) this.copyAside()
			return true
		} catch (error) {
			this.onError(error)
			return false
		}
	}

	private copyAside(): void {
		if (this.copied || this.frozen) return
		const file = join(this.directory, FILE)
		try {
			copyFileSync(file, `${file}.bad`)
			this.copied = true
			this.onError(new DamagedFileError(FILE), 'damaged')
		} catch (error) {
			this.frozen = true
			this.onError(error)
		}
	}

	/** What a conversation had waiting. A file whose bytes no longer check out is named as not kept. */
	messages(sessionId: string): PendingMessage[] {
		this.read()
		const late = this.late.get(sessionId)
		if (late) {
			this.saved.set(sessionId, [...late, ...(this.saved.get(sessionId) ?? [])])
			this.late.delete(sessionId)
		}
		return (this.saved.get(sessionId) ?? []).map((item) => {
			const files: OwnedAttachment[] = []
			const lost = [...(item.lost ?? [])]
			for (const file of item.files ?? []) {
				try {
					files.push(
						file.document === undefined
							? {
									...parseSavedAttachment({ ...file, ownerId: sessionId, draft: true }),
									draft: false,
								}
							: { ...readPaste(file), ownerId: sessionId, draft: false },
					)
				} catch {
					lost.push(String(file.view.name))
					this.copyAside()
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
				...(item.notice ? { watched: true as const, notice: item.notice } : {}),
				...(item.command ? { command: true as const } : {}),
				...(item.replaces ? { replaces: item.replaces } : {}),
				...(item.uncertain ? { uncertainLiveInput: true } : {}),
				...(lost.length ? { lost } : {}),
			}
		})
	}

	/** What is left for kept files beside the rows of every conversation but `except`. */
	private room(except?: string): number {
		let room = MAX_KEPT_BYTES
		for (const [id, rows] of [...this.saved, ...this.late]) {
			if (id === except && rows === this.saved.get(id)) continue
			for (const row of rows)
				for (const file of row.files ?? []) room -= Number(file.view.size) || 0
		}
		for (const file of this.lateDrafts) room -= Number(file.view.size) || 0
		return room
	}

	/**
	 * The same as the file is written: the bytes left in what is read back, beside the rows of
	 * every conversation but `except` and the pastes of message boxes that `drafts` counts.
	 */
	private spare(except?: string, drafts: (file: SavedDraft) => boolean = () => true): number {
		let spare = MAX_FILE_BYTES - WRAPPER_ROOM
		for (const [id, rows] of [...this.saved, ...this.late]) {
			if (id === except && rows === this.saved.get(id)) continue
			for (const row of rows) spare -= writtenLength(row)
		}
		for (const file of this.lateDrafts) spare -= writtenLength(file)
		for (const file of this.drafts) if (drafts(file)) spare -= writtenLength(file)
		return spare
	}

	/** The long pastes that were in message boxes. */
	draftPastes(): OwnedAttachment[] {
		return this.drafts.flatMap((file) => {
			try {
				return [{ ...readPaste(file), ownerId: file.ownerId, draft: true }]
			} catch (error) {
				this.onError(error)
				this.copyAside()
				return []
			}
		})
	}

	/**
	 * Whether this file would be kept beside what is kept already. Only a long paste is asked about:
	 * any other file is also on the person's disk.
	 */
	canKeepPaste(file: AdmittedAttachment, attached: readonly OwnedAttachment[]): boolean {
		if (!isPaste(file)) return true
		// What a file that opens now already holds counts too.
		this.read()
		let room = this.room()
		let spare = this.spare(undefined, () => false)
		for (const held of attached)
			if (held.draft && isPaste(held)) {
				room -= held.view.size
				spare -= writtenPaste(held.view.size)
			}
		return file.view.size <= room && writtenPaste(file.view.size) <= spare
	}

	/** Replaces the long pastes the message boxes hold now, out of every attached file. */
	keepDraftPastes(attached: readonly OwnedAttachment[]): void {
		this.read()
		// Under the same ceiling as the rows. A paste already kept is never taken out by an estimate:
		// a file too large to be read back is refused whole when it is written.
		const held = new Set(this.drafts.map((file) => String(file.view.id)))
		const boxes = attached.filter((file) => file.draft && isPaste(file))
		let room = this.room()
		let spare = this.spare(undefined, () => false)
		for (const file of boxes)
			if (held.has(file.view.id)) {
				room -= file.view.size
				spare -= writtenPaste(file.view.size)
			}
		const pastes = boxes.filter((file) => {
			if (held.has(file.view.id)) return true
			if (file.view.size > room || writtenPaste(file.view.size) > spare) return false
			room -= file.view.size
			spare -= writtenPaste(file.view.size)
			return true
		})
		const signature = pasteSignature(pastes)
		if (signature === this.draftSignature) return
		this.drafts = pastes.map((file) => ({
			ownerId: file.ownerId,
			view: { ...file.view },
			document: base64(file.document as Buffer),
		}))
		this.draftSignature = signature
		void this.write().then((written) => {
			if (!written && this.draftSignature === signature) this.draftSignature = undefined
		})
	}

	/**
	 * Replaces what one conversation has waiting. Rejects nothing: a failed write is reported, and the
	 * answer is then false.
	 */
	keep(sessionId: string, messages: readonly PendingMessage[]): Promise<boolean> {
		if (!messages.length) return this.clear(sessionId)
		const signature = JSON.stringify(
			messages.map((item) => [
				item.id,
				item.prompt,
				item.uncertainLiveInput === true,
				item.options,
				item.route,
				item.command,
				item.replaces,
				item.files.map((file) => file.view.id),
				item.lost,
			]),
		)
		if (this.signatures.get(sessionId) === signature)
			return this.frozen ? Promise.resolve(false) : this.last
		// A paste leaving its message box for a message is the same bytes: they are counted once, and
		// one write takes it from the box's list to the message.
		const moving = new Set(messages.flatMap((item) => item.files.map((file) => file.view.id)))
		const moved = new Set<string>()
		let room = this.room(sessionId)
		let spare = this.spare(sessionId, (file) => !moving.has(String(file.view.id)))
		// The words come first: a file is left out before a message is.
		for (const item of messages)
			spare -= Buffer.byteLength(JSON.stringify([item.prompt, item.pasted, item.lost])) + 1024
		const unkept: string[] = []
		for (const file of this.drafts)
			if (!moving.has(String(file.view.id))) room -= Number(file.view.size) || 0
		this.saved.set(
			sessionId,
			messages.map((item) => {
				const files: NonNullable<SavedMessage['files']> = []
				const lost = [...(item.lost ?? [])]
				for (const file of item.files) {
					// A recording and a file read from disk are held in memory only; a long paste is kept.
					const keepable =
						!file.recording &&
						(!file.document || isPaste(file)) &&
						!file.images &&
						(!file.image || file.image.data.length <= MAX_IMAGE_DATA) &&
						file.view.size <= room
					const entry = keepable ? fileEntry(file) : undefined
					// Escaped, a text file can take several times its size.
					const length = entry ? writtenLength(entry) : 0
					if (!entry || length > spare) {
						unkept.push(file.view.name)
						lost.push(file.view.name)
						continue
					}
					spare -= length
					room -= file.view.size
					moved.add(file.view.id)
					files.push(entry)
				}
				return {
					id: item.id,
					createdAt: item.createdAt,
					prompt: item.prompt,
					...(item.options ? { options: item.options } : {}),
					...(item.route ? { route: item.route } : {}),
					...(item.pasted ? { pasted: item.pasted } : {}),
					...(item.notice ? { notice: item.notice } : {}),
					...(item.command ? { command: true as const } : {}),
					...(item.replaces ? { replaces: item.replaces } : {}),
					...(item.uncertainLiveInput ? { uncertain: true as const } : {}),
					...(files.length ? { files } : {}),
					...(lost.length ? { lost } : {}),
				}
			}),
		)
		if (this.drafts.some((file) => moved.has(String(file.view.id)))) {
			this.drafts = this.drafts.filter((file) => !moved.has(String(file.view.id)))
			this.draftSignature = pasteSignature(this.drafts)
		}
		this.signatures.set(sessionId, signature)
		if (!unkept.length && !this.frozen) this.incomplete.delete(sessionId)
		else this.incomplete.set(sessionId, unkept)
		const written = this.write()
		void written.then((done) => {
			if (!done && this.signatures.get(sessionId) === signature) this.signatures.delete(sessionId)
		})
		return written
	}

	/** The conversation is gone for good, with whatever the file still held of it. */
	forget(sessionId: string): Promise<boolean> {
		if (this.unread) this.deleted.add(sessionId)
		const late =
			this.late.delete(sessionId) || this.lateDrafts.some((file) => file.ownerId === sessionId)
		this.lateDrafts = this.lateDrafts.filter((file) => file.ownerId !== sessionId)
		const cleared = this.clear(sessionId)
		return late ? this.write() : cleared
	}

	/** The conversation has nothing waiting any more. */
	private clear(sessionId: string): Promise<boolean> {
		this.signatures.delete(sessionId)
		this.incomplete.delete(sessionId)
		return this.saved.delete(sessionId) ? this.write() : this.last
	}

	private write(): Promise<boolean> {
		if (!this.read()) {
			this.failed = this.saved.size > 0 || this.drafts.length > 0
			this.last = Promise.resolve(false)
			return this.last
		}
		if (this.frozen) return Promise.resolve(false)
		const path = join(this.directory, FILE)
		// What is kept now, whatever has changed by the time the write has its turn. A list is
		// replaced and never changed, so these copies stay as they are.
		const conversations = Object.fromEntries(this.saved)
		for (const [id, rows] of this.late) conversations[id] = [...rows, ...(this.saved.get(id) ?? [])]
		const drafts = this.lateDrafts.length ? [...this.lateDrafts, ...this.drafts] : this.drafts
		const ceiling = this.ceiling
		const landed = (bytes: number) => {
			this.pastesOnDisk = new Set(drafts.map((file) => String(file.view.id)))
			this.ceiling = Math.max(MAX_FILE_BYTES, bytes)
		}
		this.last = this.queue
			.add(this, 'saveWaitingMessages', function* () {
				const data = `${JSON.stringify({
					version: 1,
					conversations,
					...(drafts.length ? { drafts } : {}),
				})}\n`
				// A file that would not be read back is not written: the one before it stays.
				const bytes = Buffer.byteLength(data)
				if (data.length > MAX_FILE_BYTES || bytes > ceiling)
					throw new Error('The waiting messages are too large to save.')
				yield { path, data }
				landed(bytes)
			})
			.then(
				() => {
					this.failed = false
					return true
				},
				(error: unknown) => {
					this.failed = true
					this.onError(error)
					return false
				},
			)
		return this.last
	}
}
