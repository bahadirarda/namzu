/**
 * Files dragged over the window are taken wherever they are let go. One listener set sits on
 * the window; the open conversation's composer registers where the files go and, when it
 * cannot take them, the plain reason.
 */

export interface WindowDropTarget {
	/** Why files cannot be attached at all right now; absent when they can (or will wait their turn). */
	blocked?: string
	/** The conversation area the drop is for: the overlay blurs and frames only this. */
	area?: () => Element | null
	onFiles: (files: File[]) => void
}

export interface DropArea {
	left: number
	top: number
	width: number
	height: number
}

export interface WindowDropState {
	active: boolean
	/** What the middle of the drop area says while the drag is over the window. */
	message: string
	/** True when the message is a reason files are refused rather than the invitation. */
	refusing: boolean
	/** The conversation area, when there is one; without it nothing is blurred. */
	area?: DropArea
	/** A drop that could not be taken, said once after it. */
	refusal?: string
}

export const DROP_PROMPT = 'Drop to attach'
export const DROP_NO_CONVERSATION = 'Open a conversation to attach files.'

const idle: WindowDropState = { active: false, message: DROP_PROMPT, refusing: false }
let state: WindowDropState = idle
let target: WindowDropTarget | null = null
let sayTimer: ReturnType<typeof setTimeout> | undefined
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
	/** A line said once, for a drop that could not be taken after all. */
	say(refusal: string) {
		clearTimeout(sayTimer)
		set({ ...state, refusal })
		sayTimer = setTimeout(() => set({ ...state, refusal: undefined }), 4000)
	},
	/** The latest registration wins; the returned function removes only its own. */
	register(next: WindowDropTarget) {
		target = next
		return () => {
			if (target === next) target = null
		}
	},
}

const NOT_READY = 'The files weren’t added: this conversation isn’t ready for them. Try again.'

/** Says that files which waited for a box were not added. */
export function refuseDrops(): void {
	windowDrop.say(NOT_READY)
}

/** Which box files waiting to be added belong to. */
export function dropBoxKey(
	sessionId: string | undefined,
	draftOwner: string | undefined,
): string | undefined {
	// The home's box keeps its files whichever place is picked for it; a restored conversation's box
	// is named by its owner before its id is known.
	return draftOwner?.startsWith('project:') ? sessionId : (draftOwner ?? sessionId)
}

/** The key of files that wait, once a conversation was `made` from the home's box they wait for. */
export function dropKeyOnceMade(
	waiting: string | undefined,
	box: string | undefined,
	made: boolean,
): string | undefined {
	return made && !waiting ? box : waiting
}

/**
 * Of the files waiting for a box to take them, the ones `sessionId` may have: its own. Files that
 * waited for another conversation are said to be left out, never dropped in silence.
 */
export function waitingDropsFor(
	waiting: { sessionId: string | undefined; files: File[] },
	sessionId: string | undefined,
): File[] {
	if (waiting.sessionId === sessionId) return waiting.files
	if (waiting.files.length) refuseDrops()
	return []
}

/** Text and links are dragged too; only files light the window up. */
export function carriesFiles(transfer: DataTransfer | null): boolean {
	return Boolean(transfer && Array.from(transfer.types).includes('Files'))
}

/** The files a drag carries, when the engine says how many while it is still over the window. */
export function draggedFileCount(transfer: DataTransfer | null): number | undefined {
	const items = transfer?.items
	if (!items?.length) return undefined
	const count = Array.from(items).filter((item) => item.kind === 'file').length
	return count || undefined
}

export function promptFor(count: number | undefined): string {
	return count && count > 1 ? `Drop ${count} files to attach` : DROP_PROMPT
}

function messageFor(current: WindowDropTarget | null, count: number | undefined): string {
	if (!current) return DROP_NO_CONVERSATION
	return current.blocked ?? promptFor(count)
}

function areaOf(current: WindowDropTarget | null): DropArea | undefined {
	const element = current?.area?.()
	if (!element) return undefined
	const { left, top, width, height } = element.getBoundingClientRect()
	return width > 0 && height > 0 ? { left, top, width, height } : undefined
}

/** Installs the window listeners; the returned function takes them off. */
export function installWindowDrop(
	win: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
	let depth = 0
	const end = () => {
		depth = 0
		if (state.active) set({ ...state, active: false })
	}
	let count: number | undefined
	const frame = (): WindowDropState => ({
		active: true,
		message: messageFor(target, count),
		refusing: !target || Boolean(target.blocked),
		area: areaOf(target),
	})
	const onEnter = (raw: Event) => {
		const event = raw as DragEvent
		// A drag that carries no files clears whatever an earlier drag left behind.
		if (!carriesFiles(event.dataTransfer)) return end()
		event.preventDefault()
		depth += 1
		count = draggedFileCount(event.dataTransfer)
		set(frame())
	}
	const onOver = (raw: Event) => {
		const event = raw as DragEvent
		if (!carriesFiles(event.dataTransfer)) return
		// A part of the window that takes drops itself (a pane, a list) has said so: leave it alone.
		if (event.defaultPrevented) return end()
		// Without this the browser would open the file in place of the page.
		event.preventDefault()
		if (event.dataTransfer)
			event.dataTransfer.dropEffect = target && !target.blocked ? 'copy' : 'none'
		// The pointer's place is not state: moving over the window must not redraw it.
		const next = frame()
		if (
			!state.active ||
			state.message !== next.message ||
			state.refusing !== next.refusing ||
			state.area?.left !== next.area?.left ||
			state.area?.top !== next.area?.top ||
			state.area?.width !== next.area?.width ||
			state.area?.height !== next.area?.height
		)
			set(next)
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
		// A part of the window that took the drop itself keeps it.
		if (event.defaultPrevented) return end()
		event.preventDefault()
		const files = Array.from(event.dataTransfer?.files ?? [])
		const current = target
		end()
		if (!files.length) return
		const reason = current ? current.blocked : DROP_NO_CONVERSATION
		if (!current || reason) {
			windowDrop.say(reason ?? DROP_NO_CONVERSATION)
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
		clearTimeout(sayTimer)
		for (const [name, handler, capture] of events) win.removeEventListener(name, handler, capture)
		end()
	}
}
