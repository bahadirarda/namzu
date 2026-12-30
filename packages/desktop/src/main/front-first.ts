/** The longest anything waits for the conversation on screen. */
export const FRONT_FIRST_LIMIT_MS = 8_000

/** A pane of a start whose conversation is read first: which pane, and the folder it is read in. */
export interface FrontPane {
	pane: string
	path: string
}

/**
 * At a start the engines of the conversations on screen have the processor to themselves: the other
 * projects' engines and the one for the app's own settings wait until those conversations are read.
 *
 * One release lets everything go, once, and nothing waits after it. It comes when every pane has
 * its conversation, or its project cannot give it; when the person presses something or asks for
 * something outside the windows; when the app quits; or, whatever the windows do, at the limit.
 */
export class FrontFirst {
	readonly released: Promise<void>
	private letGo: (() => void) | undefined
	private readonly panes = new Map<string, string>()
	private readonly paths = new Set<string>()
	private limit: ReturnType<typeof setTimeout> | undefined

	constructor() {
		this.released = new Promise((resolve) => {
			this.letGo = resolve
		})
	}
	get waiting(): boolean {
		return this.letGo !== undefined
	}
	/** Names the panes that are read first and starts the limit. With none, nothing waits. */
	begin(panes: readonly FrontPane[]): void {
		if (!this.waiting) return
		for (const { pane, path } of panes) {
			this.panes.set(pane, path)
			this.paths.add(path)
		}
		if (this.panes.size === 0) {
			this.release()
			return
		}
		this.limit = setTimeout(() => this.release(), FRONT_FIRST_LIMIT_MS)
		this.limit.unref?.()
	}
	/** Whether this folder's engine is one that waits now. */
	holds(path: string): boolean {
		return this.waiting && !this.paths.has(path)
	}
	/** This pane has its conversation, or has shown why not. */
	paneDone(pane: string): void {
		if (this.panes.delete(pane) && this.panes.size === 0) this.release()
	}
	/** Nothing can be read in this folder: it is gone, not trusted, paused, or its engine failed. */
	cannotRead(path: string): void {
		for (const [pane, of] of [...this.panes]) if (of === path) this.paneDone(pane)
	}
	release(): void {
		const letGo = this.letGo
		this.letGo = undefined
		clearTimeout(this.limit)
		letGo?.()
	}
}

const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'touchStart'])
/** Keys that change what is typed, or do nothing by themselves. */
const TYPING: ReadonlySet<string> = new Set([
	'Alt',
	'AltGraph',
	'Backspace',
	'CapsLock',
	'Control',
	'Dead',
	'Delete',
	'Fn',
	'Meta',
	'Process',
	'Shift',
	'Unidentified',
])

/** What a window says of its input: a key is named by both events that tell of it, under two types. */
export interface HeardInput {
	type: string
	key?: string
	control?: boolean
	alt?: boolean
	meta?: boolean
}

/** Whether this input is a press of the person that asks for something: a click, or a key that types nothing. */
export function isPress(input: HeardInput): boolean {
	if (PRESSES.has(input.type)) return true
	if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return false
	if (!input.key || TYPING.has(input.key)) return false
	return [...input.key].length > 1 || input.meta === true || (input.control === true && !input.alt)
}
