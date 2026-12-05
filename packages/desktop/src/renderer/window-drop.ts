/**
 * Files dragged over the window are taken wherever they are let go. One listener set sits on
 * the window; the open conversation's composer registers where the files go and, when it
 * cannot take them, the plain reason.
 */

export interface WindowDropTarget {
	/** Why files cannot be attached right now; absent when they can. */
	blocked?: string
	onFiles: (files: File[]) => void
}

export interface WindowDropState {
	active: boolean
	x: number
	y: number
	/** What the pill says while the drag is over the window. */
	message: string
	/** A drop that could not be taken, said once after it. */
	refusal?: string
}

export const DROP_PROMPT = 'Drop files here'
export const DROP_NO_CONVERSATION = 'Open a conversation to attach files.'

const idle: WindowDropState = { active: false, x: 0, y: 0, message: DROP_PROMPT }
let state: WindowDropState = idle
let target: WindowDropTarget | null = null
const listeners = new Set<() => void>()

function set(next: WindowDropState) {
	state = next
	for (const listener of listeners) listener()
}

export const windowDrop = {
	subscribe(listener: () => void) {
		listeners.add(listener)
		return () => {
			listeners.delete(listener)
		}
	},
	snapshot: () => state,
	/** The latest registration wins; the returned function removes only its own. */
	register(next: WindowDropTarget) {
		target = next
		return () => {
			if (target === next) target = null
		}
	},
}

/** Text and links are dragged too; only files light the window up. */
export function carriesFiles(transfer: DataTransfer | null): boolean {
	return Boolean(transfer && Array.from(transfer.types).includes('Files'))
}

function messageFor(current: WindowDropTarget | null): string {
	if (!current) return DROP_NO_CONVERSATION
	return current.blocked ?? DROP_PROMPT
}

/** Installs the window listeners; the returned function takes them off. */
export function installWindowDrop(
	win: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
	let depth = 0
	let refusalTimer: ReturnType<typeof setTimeout> | undefined
	const end = () => {
		depth = 0
		if (state.active) set({ ...state, active: false })
	}
	const onEnter = (raw: Event) => {
		const event = raw as DragEvent
		// A drag that carries no files clears whatever an earlier drag left behind.
		if (!carriesFiles(event.dataTransfer)) return end()
		event.preventDefault()
		depth += 1
		set({
			active: true,
			x: event.clientX,
			y: event.clientY,
			message: messageFor(target),
		})
	}
	const onOver = (raw: Event) => {
		const event = raw as DragEvent
		if (!carriesFiles(event.dataTransfer)) return
		// Without this the browser would open the file in place of the page.
		event.preventDefault()
		if (event.dataTransfer)
			event.dataTransfer.dropEffect = target && !target.blocked ? 'copy' : 'none'
		const message = messageFor(target)
		if (
			!state.active ||
			state.x !== event.clientX ||
			state.y !== event.clientY ||
			state.message !== message
		)
			set({ active: true, x: event.clientX, y: event.clientY, message })
	}
	const onLeave = (raw: Event) => {
		const event = raw as DragEvent
		if (!carriesFiles(event.dataTransfer)) return
		depth = Math.max(0, depth - 1)
		// Some engines report no related element when the pointer only crosses into a child, so the
		// pointer's place decides whether it left the window; the count catches the rest.
		const outside =
			event.clientX <= 0 ||
			event.clientY <= 0 ||
			event.clientX >= (globalThis.innerWidth ?? Number.POSITIVE_INFINITY) ||
			event.clientY >= (globalThis.innerHeight ?? Number.POSITIVE_INFINITY)
		if (!depth || outside) end()
	}
	const onDrop = (raw: Event) => {
		const event = raw as DragEvent
		if (!carriesFiles(event.dataTransfer)) return
		event.preventDefault()
		const files = Array.from(event.dataTransfer?.files ?? [])
		const current = target
		end()
		if (!files.length) return
		const reason = current ? current.blocked : DROP_NO_CONVERSATION
		if (!current || reason) {
			clearTimeout(refusalTimer)
			set({ ...state, refusal: reason })
			refusalTimer = setTimeout(() => set({ ...state, refusal: undefined }), 4000)
			return
		}
		current.onFiles(files)
	}
	const onKey = (raw: Event) => {
		if ((raw as KeyboardEvent).key === 'Escape') end()
	}
	const events: [string, (event: Event) => void, boolean][] = [
		['dragenter', onEnter, true],
		['dragover', onOver, false],
		['dragleave', onLeave, false],
		['drop', onDrop, false],
		['dragend', end, false],
		['keydown', onKey, false],
		['blur', end, false],
	]
	for (const [name, handler, capture] of events) win.addEventListener(name, handler, capture)
	return () => {
		clearTimeout(refusalTimer)
		for (const [name, handler, capture] of events) win.removeEventListener(name, handler, capture)
		end()
	}
}
