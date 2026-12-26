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

/** The part of Electron's params the menu of a page in the Browser pane reads besides the above. */
export interface PageMenuParams extends ContextMenuParams {
	/** The address of the picture, video or sound under the pointer. */
	srcURL: string
}

export type PageMenuItem =
	| { type: 'separator' }
	| { label: string; enabled: boolean; click: () => void }

/** What a page's menu does to the page itself. */
export interface PageMenuContents {
	replaceMisspelling(word: string): void
	session: { addWordToSpellCheckerDictionary(word: string): unknown }
	showDefinitionForSelection(): void
	copyImageAt(x: number, y: number): void
	downloadURL(url: string): void
	undo(): void
	redo(): void
	cut(): void
	copy(): void
	paste(): void
	selectAll(): void
}

export interface PageMenuOptions {
	contents: PageMenuContents
	spellcheck: boolean
	/** Looking a word up is something a Mac does. */
	mac: boolean
	/** Whether this tab saves files: a tab of the person's own. */
	saves: boolean
	openInTab: (url: string) => void
	/** Puts the picture under the pointer into the conversation's message. */
	addImage?: (url: string) => void
	openOutside?: (url: string) => void
	copyText?: (text: string) => void
	/** Opens the developer tools at what was clicked: offered for a local page only. */
	inspect?: () => void
}

const SAVED_MEDIA: Readonly<Record<string, string>> = {
	image: 'Save image as…',
	video: 'Save video as…',
	audio: 'Save audio as…',
}

/** A web address with no name or password in it, the only kind handed to another program. */
function plainWebAddress(url: string): boolean {
	try {
		const parsed = new URL(url)
		return (
			(parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
			!parsed.username &&
			!parsed.password
		)
	} catch {
		return false
	}
}

/** A page of this computer: a file, or a server that only this computer reaches. */
export function localPage(url: string): boolean {
	try {
		const { protocol, hostname } = new URL(url)
		if (protocol === 'file:') return true
		if (protocol !== 'http:' && protocol !== 'https:') return false
		return (
			hostname === 'localhost' ||
			hostname.endsWith('.localhost') ||
			hostname === '[::1]' ||
			hostname === '0.0.0.0' ||
			/^127(\.\d{1,3}){3}$/.test(hostname)
		)
	} catch {
		return false
	}
}

/** Pure function of a right click in a page of the Browser pane. */
export function buildPageMenu(params: PageMenuParams, options: PageMenuOptions): PageMenuItem[] {
	const { contents, copyText, openOutside } = options
	const flags = params.editFlags
	const out: PageMenuItem[] = []
	const item = (label: string, click: () => void, enabled = true): PageMenuItem => ({
		label,
		enabled,
		click,
	})
	const group = (entries: PageMenuItem[]) => {
		if (entries.length === 0) return
		if (out.length > 0) out.push({ type: 'separator' })
		out.push(...entries)
	}

	if (params.isEditable && options.spellcheck && params.misspelledWord)
		group([
			...params.dictionarySuggestions
				.slice(0, 5)
				.map((word) => item(word, () => contents.replaceMisspelling(word))),
			item('Add to dictionary', () => {
				contents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
			}),
		])
	if (options.mac && params.selectionText.trim())
		group([item('Look up', () => contents.showDefinitionForSelection())])

	const link = params.linkURL
	const { addImage } = options
	if (
		addImage &&
		!link &&
		params.mediaType === 'image' &&
		params.hasImageContents !== false &&
		// A picture the page made in memory cannot be read from outside it.
		/^(https?|file|data):/i.test(params.srcURL)
	)
		group([item('Add image to chat', () => addImage(params.srcURL))])
	if (link) {
		// A mail or script link has no page to put in a tab.
		const entries = /^(https?|file):/i.test(link)
			? [item('Open link in new tab', () => options.openInTab(link))]
			: []
		if (openOutside && plainWebAddress(link))
			entries.push(item('Open link in default browser', () => openOutside(link)))
		if (copyText) entries.push(item('Copy link address', () => copyText(link)))
		group(entries)
	}

	const media: PageMenuItem[] = []
	const source = params.srcURL
	const save = SAVED_MEDIA[params.mediaType]
	if (options.saves && save && source) media.push(item(save, () => contents.downloadURL(source)))
	if (params.mediaType === 'image' && params.hasImageContents !== false) {
		media.push(item('Copy image', () => contents.copyImageAt(params.x, params.y)))
		if (copyText && source && /^(https?|file):/.test(source))
			media.push(item('Copy image address', () => copyText(source)))
	}
	group(media)

	const edit: PageMenuItem[] = []
	if (params.isEditable) {
		if (flags.canUndo || flags.canRedo)
			edit.push(
				item('Undo', () => contents.undo(), flags.canUndo),
				item('Redo', () => contents.redo(), flags.canRedo),
			)
		edit.push(
			item('Cut', () => contents.cut(), flags.canCut),
			item('Copy', () => contents.copy(), flags.canCopy),
			item('Paste', () => contents.paste(), flags.canPaste),
		)
	} else edit.push(item('Copy', () => contents.copy(), flags.canCopy))
	group(edit)
	if (flags.canSelectAll) group([item('Select all', () => contents.selectAll())])
	if (options.inspect) group([item('Inspect', options.inspect)])
	return out
}
