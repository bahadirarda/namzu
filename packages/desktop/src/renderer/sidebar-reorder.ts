import { type DragEvent, type KeyboardEvent, useState } from 'react'
import './sidebar-reorder.css'

/** What a row that can be moved takes: its menu items, its drag, its drop target and its keys. */
export interface ReorderRow {
	up?: () => void
	down?: () => void
	drag: {
		draggable: true
		onDragStart: (event: DragEvent) => void
		onDragEnd: () => void
	}
	drop: {
		'data-drop'?: 'before' | 'after'
		onDragOver: (event: DragEvent) => void
		onDragLeave: (event: DragEvent) => void
		onDrop: (event: DragEvent) => void
	}
	/** Alt+Shift with an arrow moves the row. */
	onKeyDown: (event: KeyboardEvent) => void
}

/**
 * Moving rows within one list, by drag, by keys or from their menus. A row dragged from another
 * list is not taken.
 */
export function useReorder(
	list: string,
	/** The rows in the order they are drawn; or, where one list is drawn in parts, each row's part. */
	rows: readonly string[] | ((id: string) => readonly string[]),
	move: ((moved: string, target: string, after: boolean) => void) | undefined,
) {
	const [over, setOver] = useState<{ id: string; after: boolean }>()
	const type = `application/x-namzu-order-${list}`
	return (id: string): ReorderRow | undefined => {
		const ids = typeof rows === 'function' ? rows(id) : rows
		const at = ids.indexOf(id)
		if (!move || at < 0 || ids.length < 2) return undefined
		const step = (by: -1 | 1) => {
			const target = ids[at + by]
			return target === undefined ? undefined : () => move(id, target, by === 1)
		}
		const up = step(-1)
		const down = step(1)
		const carries = (event: DragEvent) => event.dataTransfer.types.includes(type)
		const afterHalf = (event: DragEvent) => {
			const box = event.currentTarget.getBoundingClientRect()
			return event.clientY > box.top + box.height / 2
		}
		return {
			up,
			down,
			drag: {
				draggable: true,
				onDragStart: (event) => {
					event.stopPropagation()
					event.dataTransfer.setData(type, id)
					event.dataTransfer.effectAllowed = 'move'
				},
				onDragEnd: () => setOver(undefined),
			},
			drop: {
				'data-drop': over?.id === id ? (over.after ? 'after' : 'before') : undefined,
				onDragOver: (event) => {
					if (!carries(event)) return
					event.preventDefault()
					event.stopPropagation()
					const after = afterHalf(event)
					if (over?.id !== id || over.after !== after) setOver({ id, after })
				},
				onDragLeave: (event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(undefined)
				},
				onDrop: (event) => {
					if (!carries(event)) return
					event.preventDefault()
					setOver(undefined)
					const moved = event.dataTransfer.getData(type)
					// A row of another part is not ordered here; what is around this row takes it.
					if (!ids.includes(moved)) return
					event.stopPropagation()
					if (moved !== id) move(moved, id, afterHalf(event))
				},
			},
			onKeyDown: (event) => {
				if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return
				const run = event.key === 'ArrowUp' ? up : event.key === 'ArrowDown' ? down : undefined
				if (!run) return
				event.preventDefault()
				event.stopPropagation()
				// A moved element loses the keyboard; it is given back once the list is drawn again.
				const focused = document.activeElement as HTMLElement | null
				run()
				requestAnimationFrame(() => focused?.focus())
			},
		}
	}
}
