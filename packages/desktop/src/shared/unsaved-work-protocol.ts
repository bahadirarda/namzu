/** One editor or form of a window with changes that only that window holds. */
export interface UnsavedItem {
	/** What it is, as a quit question names it. */
	what: string
	/** It can be saved from here, without the person going back to it. */
	savable: boolean
}

/**
 * What the app may ask a window's page about its unsaved work. The page puts it on `window`; a page
 * that has none holds nothing.
 */
export interface UnsavedWorkPage {
	list(): UnsavedItem[]
	/** Saves what can be saved and answers with the names of what is still held. */
	save(): Promise<string[]>
}

export const UNSAVED_WORK = 'namzuUnsavedWork'
