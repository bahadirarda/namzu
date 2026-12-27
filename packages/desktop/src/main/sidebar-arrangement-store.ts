import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { type SidebarArrangement, sidebarArrangementFrom } from '../shared/sidebar-arrangement.js'

/**
 * The sidebar arrangement, in a file of its own: an earlier build does not know it and leaves it as
 * it is, where a new field in the conversations file would make it refuse that whole file.
 */
export class SidebarArrangementStore {
	private value: SidebarArrangement

	constructor(
		private readonly file: string,
		private readonly onError: (error: unknown) => void,
	) {
		let saved: unknown
		try {
			saved = JSON.parse(readFileSync(file, 'utf8'))
		} catch {
			// Missing is the normal first start; a damaged file only costs the arrangement.
		}
		this.value = sidebarArrangementFrom(saved)
	}

	get(): SidebarArrangement {
		return this.value
	}

	/** Kept for this run even when it cannot be written. */
	set(input: unknown): SidebarArrangement {
		this.value = sidebarArrangementFrom(input)
		try {
			mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(temporary, JSON.stringify({ version: 1, ...this.value }), { mode: 0o600 })
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.onError(error)
		}
		return this.value
	}
}
