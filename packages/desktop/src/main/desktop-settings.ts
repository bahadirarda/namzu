import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { COMMANDS, COMMAND_IDS, shortcutConflict } from '../shared/commands.js'
import {
	DEFAULT_DESKTOP_SETTINGS,
	type DesktopSettings,
	desktopSettingsPatch,
	storedDesktopSettings,
} from '../shared/settings-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 16 * 1024

/**
 * The settings Desktop 0.8.105 does not know. It drops them when it next saves the settings file,
 * so they are kept in a file beside it that it never opens.
 */
const KEPT_APART = [
	'screenTaskReplies',
	'screenTaskNotch',
	'screenTaskFullAccess',
	'screenTaskContinuousVoice',
	'screenTaskVoiceSounds',
	'screenTaskVoiceSource',
	'screenTaskVoiceShares',
	'screenTaskVoiceScreens',
	'controlBarShortcut',
	'controlStopShortcut',
	'controlVoiceShortcut',
	'microphone',
	'voiceHistoryRecall',
	'homeScene',
	'openLocalLinksInBrowser',
] as const satisfies readonly (keyof DesktopSettings)[]

const apartFile = (file: string): string => file.replace(/\.json$/, '-more.json')

export interface DesktopSettingsStoreOptions {
	file: string
	/** Called after a change was saved, with the new values; not called for a no-op. */
	onChange?: (settings: DesktopSettings, previous: DesktopSettings) => void
	/** A file that could not be read or written; the app keeps running on defaults. */
	onError?: (error: unknown, operation: 'read' | 'write') => void
	/** The file was not valid settings; `movedAside` says whether it now sits at `<file>.bad`. */
	onDamaged?: (movedAside: boolean) => void
}

/**
 * The preferences main acts on, in a file of their own beside `projects.json`. They are not a
 * key of `desktop-conversations.json`, whose strict validators would make an older app refuse
 * it. A missing, damaged or hand-edited file never blocks startup: bad entries read as the
 * default, and the next change rewrites the file whole. A file that is not settings at all
 * (unparseable, oversized, not an object) is first moved aside as `.bad`, never overwritten.
 * The settings an older app does not know are in `desktop-settings-more.json` (`KEPT_APART`).
 */
export class DesktopSettingsStore {
	private current: DesktopSettings

	constructor(private readonly options: DesktopSettingsStoreOptions) {
		this.current = this.read()
	}

	get(): DesktopSettings {
		return { ...this.current }
	}

	/** Validates, saves atomically, then notifies. A failed write leaves the values unchanged. */
	set(patch: unknown): DesktopSettings {
		const changes = desktopSettingsPatch(patch)
		if (changes.commandShortcuts) {
			for (const id of COMMAND_IDS) {
				const other = shortcutConflict(id, changes.commandShortcuts, process.platform === 'darwin')
				if (other)
					throw new Error(
						`${COMMANDS[id].label} uses the same shortcut as ${COMMANDS[other].label}.`,
					)
			}
		}
		const previous = this.current
		const next: DesktopSettings = { ...previous, ...changes }
		if (JSON.stringify(next) === JSON.stringify(previous)) return this.get()
		const main: Partial<DesktopSettings> = { ...next }
		for (const key of KEPT_APART) delete main[key]
		const apart = Object.fromEntries(KEPT_APART.map((key) => [key, next[key]]))
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			// The file beside first: a value leaves the settings file only once it is on disk there.
			this.replace(apartFile(this.options.file), apart)
			this.replace(this.options.file, main)
		} catch (error) {
			this.options.onError?.(error, 'write')
			throw new Error('Namzu could not save this setting. Check that its data folder is writable.')
		}
		this.current = next
		this.options.onChange?.({ ...next }, { ...previous })
		return this.get()
	}

	private replace(file: string, values: object): void {
		const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
		writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, ...values }), { mode: 0o600 })
		renameResilientSync(temporary, file, { cleanup: true })
	}

	private read(): DesktopSettings {
		const stored = (file: string) =>
			readStoredFile({
				file,
				parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
				onDamaged: (movedAside) => this.options.onDamaged?.(movedAside),
				onUnreadable: (error) => this.options.onError?.(error, 'read'),
			})
		const main = stored(this.options.file)
		const apart = stored(apartFile(this.options.file))
		if (main === undefined && apart === undefined) return { ...DEFAULT_DESKTOP_SETTINGS }
		const more: Record<string, unknown> = {}
		for (const key of KEPT_APART) {
			const value = (apart as Record<string, unknown> | undefined)?.[key]
			if (value !== undefined) more[key] = value
		}
		// A value still in the settings file is one a build saved there, before it was kept apart.
		return storedDesktopSettings({ ...more, ...(main as object | undefined) })
	}
}
