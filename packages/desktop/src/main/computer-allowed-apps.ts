import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import {
	type ComputerAllowedApp,
	WHOLE_SCREEN,
	appKey,
	appLabel,
} from '../shared/computer-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 256 * 1024
const MAX_APPS = 200
const MAX_NAME = 200
const UNREAD = 'Namzu cannot read the list of allowed apps right now. Try again.'

interface Options {
	file: string
	onError?: (error: unknown, operation: 'read' | 'write') => void
	/** The file was not a list; `movedAside` says whether it now sits at `<file>.bad`. */
	onDamaged?: (movedAside: boolean) => void
}

function readApps(value: unknown): ComputerAllowedApp[] {
	const listed =
		value && typeof value === 'object' && 'apps' in value && Array.isArray(value.apps)
			? value.apps
			: []
	return listed.slice(0, MAX_APPS).flatMap((item: unknown) => {
		const { name, browser, look } = (item ?? {}) as Record<string, unknown>
		if (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME) return []
		if (name === WHOLE_SCREEN) return []
		return [
			{
				name,
				...(browser === true ? { browser: true as const } : {}),
				...(look === true ? { look: true as const } : {}),
			},
		]
	})
}

/**
 * The applications the person chose "Always allow" for, in a file of the app's own. Only an answer
 * to a card adds to it: no settings file, project or engine can. The screen as a whole is never one.
 */
export class ComputerAllowedApps {
	private apps: ComputerAllowedApp[] = []
	/** The file is there but could not be read: nothing is taken from it, and it is not replaced. */
	private unread = true

	constructor(private readonly options: Options) {
		this.readable()
	}

	list(): ComputerAllowedApp[] {
		this.readable()
		return this.apps.map((app) => ({ ...app }))
	}

	get(app: string): ComputerAllowedApp | undefined {
		this.readable()
		const key = appKey(app)
		return this.apps.find((item) => appKey(item.name) === key)
	}

	/** Keeps these applications, with what the card that was answered let happen. */
	add(apps: readonly string[], given: { browser?: true; look?: true }): void {
		// Built on a list that was not read, the new one would drop what was chosen before.
		if (!this.readable()) throw new Error(UNREAD)
		const next = this.list()
		for (const app of apps) {
			const name = appLabel(app).slice(0, MAX_NAME)
			if (!name || name === WHOLE_SCREEN) continue
			const held = next.find((item) => appKey(item.name) === appKey(name))
			const kept = held ?? { name }
			if (given.browser) kept.browser = true
			if (given.look) kept.look = true
			if (!held) next.push(kept)
		}
		if (next.length > MAX_APPS) throw new Error('The list of always allowed apps is full.')
		this.save(next)
	}

	/** Takes one back. Returns what was held for it. */
	remove(app: string): ComputerAllowedApp | undefined {
		const held = this.get(app)
		if (held) this.save(this.apps.filter((item) => item !== held))
		return held
	}

	private readable(): boolean {
		if (!this.unread) return true
		let failed = false
		const apps = readApps(
			readStoredFile({
				file: this.options.file,
				parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
				onDamaged: (movedAside) => this.options.onDamaged?.(movedAside),
				onUnreadable: (error) => {
					failed = true
					this.options.onError?.(error, 'read')
				},
			}),
		)
		if (failed) return false
		this.unread = false
		this.apps = apps
		return true
	}

	private save(apps: ComputerAllowedApp[]): void {
		if (!this.readable()) throw new Error(UNREAD)
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const temporary = `${this.options.file}.${process.pid}.${randomUUID()}.tmp`
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, apps }), { mode: 0o600 })
			// A card waits on this: a short try, and the person presses again where it is still held.
			renameResilientSync(temporary, this.options.file, { cleanup: true, budgetMs: 50 })
		} catch (error) {
			this.options.onError?.(error, 'write')
			throw new Error('Namzu could not save this. Check that its data folder is writable.')
		}
		this.apps = apps
	}
}
