/** The part of Electron's `context-menu` params the template reads. */
export interface ContextMenuParams {
	isEditable: boolean
	selectionText: string
	linkURL: string
	mediaType: string
	x: number
	y: number
	hasImageContents?: boolean
	misspelledWord: string
	dictionarySuggestions: readonly string[]
	editFlags: {
		canUndo: boolean
		canRedo: boolean
		canCut: boolean
		canCopy: boolean
		canPaste: boolean
		canSelectAll: boolean
	}
}

/** What a menu entry does once chosen; roles come with their shortcut and translation from Electron. */
export type ContextMenuEntry =
	| { type: 'separator' }
	| {
			role: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'selectAll'
			enabled: boolean
	  }
	| { action: 'replace-misspelling'; label: string; word: string; enabled: true }
	| { action: 'add-to-dictionary'; label: string; word: string; enabled: true }
	| { action: 'copy-image'; label: string; x: number; y: number; enabled: true }
	| { action: 'open-link'; label: string; url: string; enabled: true }
	| { action: 'copy-link'; label: string; url: string; enabled: true }

export interface ContextMenuOptions {
	/** Whether the spell checker is on for this window. */
	spellcheck: boolean
	/** How many suggestions to list at most. */
	maxSuggestions?: number
}

const separator: ContextMenuEntry = { type: 'separator' }

/** Pure function of the click: the standard native menu, empty when nothing applies. */
export function buildContextMenuTemplate(
	params: ContextMenuParams,
	options: ContextMenuOptions,
): ContextMenuEntry[] {
	const flags = params.editFlags
	const out: ContextMenuEntry[] = []
	const group = (entries: ContextMenuEntry[]) => {
		if (entries.length === 0) return
		if (out.length > 0) out.push(separator)
		out.push(...entries)
	}
	const hasSelection = params.selectionText.trim().length > 0
	const isImage = params.mediaType === 'image' && params.hasImageContents !== false

	if (params.isEditable && options.spellcheck && params.misspelledWord) {
		const max = options.maxSuggestions ?? 5
		group([
			...params.dictionarySuggestions.slice(0, max).map(
				(word): ContextMenuEntry => ({
					action: 'replace-misspelling',
					label: word,
					word,
					enabled: true,
				}),
			),
			{
				action: 'add-to-dictionary',
				label: 'Add to dictionary',
				word: params.misspelledWord,
				enabled: true,
			},
		])
	}

	if (params.linkURL) {
		group([
			{ action: 'open-link', label: 'Open link', url: params.linkURL, enabled: true },
			{ action: 'copy-link', label: 'Copy link address', url: params.linkURL, enabled: true },
		])
	}

	if (isImage)
		group([{ action: 'copy-image', label: 'Copy image', x: params.x, y: params.y, enabled: true }])

	if (params.isEditable) {
		group([
			{ role: 'undo', enabled: flags.canUndo },
			{ role: 'redo', enabled: flags.canRedo },
		])
		group([
			{ role: 'cut', enabled: flags.canCut },
			{ role: 'copy', enabled: flags.canCopy },
			{ role: 'paste', enabled: flags.canPaste },
			{ role: 'pasteAndMatchStyle', enabled: flags.canPaste },
		])
		group([{ role: 'selectAll', enabled: flags.canSelectAll }])
	} else if (hasSelection) {
		group([{ role: 'copy', enabled: flags.canCopy }])
	}
	return out
}
