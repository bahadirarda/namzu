import {
	FILE_COUNT_MESSAGE,
	IMAGE_COUNT_MESSAGE,
	MAX_FILE_COUNT,
	MAX_IMAGE_COUNT,
	MAX_TOTAL_DOCUMENT_BYTES,
	attachmentSizeError,
	imageMediaType,
	isHeifPicture,
	unsupportedPictureMessage,
} from '../shared/attachment-limits.js'
import { shortFileName } from '../shared/format-size.js'
import type {
	AttachmentInput,
	DesktopEvent,
	HeldQuickEntry,
	LocatedFile,
	MenuCommand,
	QuickEntryItem,
} from '../shared/protocol.js'

/** A menu or tray row that no window took in this long is dropped, so it never acts later by itself. */
export const MENU_COMMAND_KEPT_MS = 60_000

/** How long a press of the voice shortcut waits for a window: it never opens a microphone later. */
export const VOICE_PRESS_KEPT_MS = 10_000

/** The longest Quick Entry text Namzu starts a conversation from: what the message box holds. */
export const QUICK_ENTRY_MAX_LENGTH = 50_000

/**
 * What the box submitted, checked before it is taken: either all of it, or the one plain reason
 * none of it can go. Nothing is cut or left out to make it fit.
 */
export function readQuickEntry(
	value: unknown,
	/** What a path is to the new conversation of a project: the message box's rule for a file. */
	locate?: (projectId: string, path: string) => LocatedFile | undefined,
): { item: QuickEntryItem } | { problem: string } {
	const unreadable = { problem: 'This couldn’t be sent. Your words are kept.' }
	if (!value || typeof value !== 'object') return unreadable
	const { text, files, projectId, typedCommand, pasted } = value as Record<string, unknown>
	if (typeof text !== 'string' || !Array.isArray(files)) return unreadable
	if (text.length > QUICK_ENTRY_MAX_LENGTH)
		return {
			problem: 'This is too long for one message. Shorten it, or send part of it as a file.',
		}
	const brought: AttachmentInput[] = []
	let pictures = 0
	let others = 0
	let documents = 0
	for (const file of files as unknown[]) {
		const entry = (file ?? {}) as Record<string, unknown>
		const { name, bytes, path } = entry
		if (typeof name !== 'string' || !(bytes instanceof Uint8Array)) return unreadable
		const at =
			typeof projectId === 'string' && typeof path === 'string' && path
				? locate?.(projectId, path)
				: undefined
		if (at?.kind === 'inside') {
			// A file the conversation reaches is that file: named by its path, never copied.
			brought.push({
				name,
				bytes: new Uint8Array(),
				live: { path: at.path, folder: at.folder },
			})
			continue
		}
		if (at?.kind === 'outsideFolder')
			return {
				problem: `“${shortFileName(name)}” is a folder outside this project. Remove it to send.`,
			}
		if (entry.large === true)
			return { problem: `“${shortFileName(name)}” is too large. Remove it to send.` }
		if (entry.unreadable === true)
			return { problem: `“${shortFileName(name)}” couldn’t be read. Remove it to send.` }
		if (!bytes.byteLength)
			return { problem: `“${shortFileName(name)}” is empty. Remove it to send.` }
		const picture = imageMediaType(bytes) !== undefined
		if (!picture && isHeifPicture(bytes)) return { problem: unsupportedPictureMessage(name) }
		const size = attachmentSizeError(name, bytes.byteLength, picture, true)
		if (size) return { problem: size }
		if (picture) pictures += 1
		else {
			others += 1
			documents += bytes.byteLength
		}
		brought.push({ name, bytes })
	}
	if (pictures > MAX_IMAGE_COUNT) return { problem: IMAGE_COUNT_MESSAGE }
	if (others > MAX_FILE_COUNT) return { problem: FILE_COUNT_MESSAGE }
	if (documents > MAX_TOTAL_DOCUMENT_BYTES)
		return { problem: 'These files are too large for one message. Remove some to send.' }
	if (!text.trim() && !brought.length) return { problem: 'Type something or add a file first.' }
	return {
		item: {
			text: text.trim(),
			...(brought.length ? { files: brought } : {}),
			...(typeof projectId === 'string' || projectId === null ? { projectId } : {}),
			...(typedCommand === true ? { typedCommand: true as const } : {}),
			...pastedStretches(pasted),
		},
	}
}

function pastedStretches(value: unknown): { pasted?: string[] } {
	if (!Array.isArray(value)) return {}
	const pasted = value
		.filter(
			(item): item is string =>
				typeof item === 'string' && item.length > 0 && item.length <= QUICK_ENTRY_MAX_LENGTH,
		)
		.slice(0, 50)
	return pasted.length ? { pasted } : {}
}

export interface PendingEntries {
	/** What Quick Entry sent, oldest first: a bare line, or one with files or a destination. */
	quickEntries: (string | QuickEntryItem)[]
	/** A global voice shortcut was pressed. */
	voice: boolean
	/** The Computer Use shortcut was pressed while there was no bar. */
	computerUse?: true
	/** Menu and tray rows the person chose, oldest first. */
	commands?: MenuCommand[]
	/** A conversation a menu or a notification asked to see while there was no window. */
	conversation?: string
	/** The scheduled task a notification was about: shown where it has no conversation to open. */
	task?: string
	/** The folder that task's run worked in, where the notification knew it. */
	folder?: string
	/** The place in Settings another window asked for while there was none to tell. */
	settings?: PendingSettings
	/** Quick Entry messages a window that closed still had. */
	unsent?: HeldQuickEntry[]
}

export type PendingSettings = Pick<
	Extract<DesktopEvent, { kind: 'open-settings' }>,
	'section' | 'focusId'
>

/**
 * What a global shortcut, a menu or the tray asked of the app window. A window that does not exist yet cannot be told
 * anything, so the request waits here and the window asks for it once it is up.
 */
export class PendingQueue {
	private lines: (string | QuickEntryItem)[] = []
	private voice: number | undefined
	private computerUse = false
	private commands: { command: MenuCommand; at: number }[] = []
	private conversation: { id: string; task?: string; folder?: string; at: number } | undefined
	private settings: (PendingSettings & { at: number }) | undefined
	/** What each window says it still has of Quick Entry. */
	private readonly held = new Map<string, HeldQuickEntry[]>()
	/** What windows that are gone still had. */
	private unsent: HeldQuickEntry[] = []
	/** The windows whose page has asked, and so hears what it is told. */
	private readonly listening = new Set<string>()
	/** The window what waits was meant for; none while that window is still opening. */
	private owner: string | undefined

	/** A window was brought forward for what waits: no other takes it. */
	aim(windowId: string | undefined): void {
		this.owner = windowId
	}

	/** What a window has now; each call replaces the one before. */
	hold(windowId: string, entries: HeldQuickEntry[]): void {
		if (entries.length) this.held.set(windowId, entries)
		else this.held.delete(windowId)
	}

	/** That window closed: the next to ask takes what waited for it and what it still had. */
	release(windowId: string): boolean {
		if (this.owner === windowId) {
			this.owner = undefined
			// The press was for this window: another does not start listening for it.
			this.voice = undefined
		}
		return this.leave(windowId)
	}

	/** Whether that window's page is up: one that is still loading misses what it is told. */
	hears(windowId: string): boolean {
		return this.listening.has(windowId)
	}

	/** The page holding them is gone. Returns whether it had anything. */
	leave(windowId: string): boolean {
		this.listening.delete(windowId)
		const left = this.held.get(windowId)
		if (!left) return false
		this.held.delete(windowId)
		this.unsent.push(...left)
		return true
	}

	/** Keep a line from Quick Entry; returns whether anything was kept. */
	addLine(text: string): boolean {
		const line = text.trim().slice(0, QUICK_ENTRY_MAX_LENGTH)
		if (!line) return false
		this.lines.push(line)
		return true
	}

	/** Keep what the box submitted, as `readQuickEntry` admitted it. */
	addEntry(item: QuickEntryItem): void {
		if (item.files || item.projectId !== undefined || item.typedCommand || item.pasted)
			this.lines.push(item)
		else this.addLine(item.text)
	}

	/**
	 * A Quick Entry message that only memory holds: none has taken it, a window still has it on the
	 * way or kept it after it failed, or the window that had it closed.
	 */
	get holdsQuickEntry(): boolean {
		return this.lines.length > 0 || this.held.size > 0 || this.unsent.length > 0
	}

	addVoice(now = Date.now()): void {
		this.voice = now
	}

	addComputerUse(): void {
		this.computerUse = true
	}

	addCommand(command: MenuCommand, now = Date.now()): void {
		this.commands.push({ command, at: now })
	}

	/**
	 * What was chosen in the tray or Dock menu or by clicking a notification: a conversation, a
	 * scheduled task (`id` is empty), or a task's run with both and the folder it worked in. A later
	 * choice takes its place.
	 */
	addConversation(id: string, now = Date.now(), task?: string, folder?: string): void {
		this.conversation = { id, ...(task ? { task } : {}), ...(folder ? { folder } : {}), at: now }
	}

	/**
	 * Keeps a chosen conversation for the window brought forward while its page is still loading,
	 * and says so; a window that hears what it is told is told instead.
	 */
	keepChoiceFor(windowId: string, id: string, now = Date.now(), task?: string, folder?: string) {
		if (this.hears(windowId)) return false
		this.addConversation(id, now, task, folder)
		this.aim(windowId)
		return true
	}

	/** Whether a chosen conversation still waits for a window to take it. */
	choiceWaits(now = Date.now()): boolean {
		return this.conversation !== undefined && now - this.conversation.at < MENU_COMMAND_KEPT_MS
	}

	addSettings(wanted: PendingSettings, now = Date.now()): void {
		this.settings = { ...wanted, at: now }
	}

	/** `computerUseOnly`: a page with no workspace takes that shortcut and nothing else. */
	take(now = Date.now(), windowId?: string, computerUseOnly = false): PendingEntries {
		if (windowId !== undefined && !computerUseOnly) this.listening.add(windowId)
		if (this.owner !== undefined && windowId !== this.owner)
			return { quickEntries: [], voice: false }
		if (computerUseOnly) {
			const asked = this.computerUse
			this.computerUse = false
			return { quickEntries: [], voice: false, ...(asked ? { computerUse: true as const } : {}) }
		}
		this.owner = undefined
		const commands = this.commands
			.filter((item) => now - item.at < MENU_COMMAND_KEPT_MS)
			.map((item) => item.command)
		const { at, ...settings } = this.settings ?? { at: undefined }
		const taken: PendingEntries = {
			...(at !== undefined && now - at < MENU_COMMAND_KEPT_MS ? { settings } : {}),
			...(commands.length ? { commands } : {}),
			...(this.conversation && now - this.conversation.at < MENU_COMMAND_KEPT_MS
				? {
						...(this.conversation.id ? { conversation: this.conversation.id } : {}),
						...(this.conversation.task ? { task: this.conversation.task } : {}),
						...(this.conversation.folder ? { folder: this.conversation.folder } : {}),
					}
				: {}),
			quickEntries: this.lines,
			voice: this.voice !== undefined && now - this.voice < VOICE_PRESS_KEPT_MS,
			...(this.computerUse ? { computerUse: true as const } : {}),
			...(this.unsent.length ? { unsent: this.unsent } : {}),
		}
		this.unsent = []
		this.lines = []
		this.voice = undefined
		this.computerUse = false
		this.commands = []
		this.conversation = undefined
		this.settings = undefined
		return taken
	}
}
