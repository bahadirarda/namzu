/**
 * The step trail: one row per thing the agent did on the screen, kept so a
 * person can read afterwards what happened. Rows hold words, never content:
 * typed text is a character count, a URL is its host, a field's value is not
 * recorded at all.
 */

export type TrailVerdict =
	/** The change was read back and it matched. */
	| 'confirmed'
	/** It was sent; nothing could confirm the result. */
	| 'sent'
	/** Nothing reached the app (the person was using the screen, or the app refused). */
	| 'not_sent'
	/** The call failed, or may have acted without saying so. */
	| 'failed'
	/** A look at the screen, no change made. */
	| 'looked'

export interface TrailRow {
	/** When the step finished, ISO 8601. */
	readonly at: string
	/** Plain words for what was done: `clicked`, `typed 12 characters`, `pressed Enter`. */
	readonly action: string
	readonly verdict: TrailVerdict
	/** The application, as the window list names it, when it could be told. */
	readonly app?: string
	/** The window title, with any address cut to its host, when it could be told. */
	readonly window?: string
	/** The control's name, when the step acted on one. */
	readonly control?: string
	/** The control's role (`Button`, `Edit`), when the step acted on one. */
	readonly role?: string
	/** One sentence about what happened when it was not a plain success. */
	readonly note?: string
	/** A small picture kept with this step; present only when pictures are on. */
	readonly picture?: string
}

/** What the person chose to keep: nothing, text rows (default) or text rows with small pictures. */
export type TrailMode = 'off' | 'text' | 'pictures'

export interface TrailSink {
	record(row: TrailRow, picture?: TrailPicture): void | Promise<void>
}

export interface TrailPicture {
	readonly data: Uint8Array
	readonly mimeType: 'image/png'
}
