import type { DragEvent } from 'react'
import type { SidebarItemKind } from '../shared/sidebar-arrangement.js'

/** What is being dragged toward a section. A drag over a target cannot read the drag's data. */
export interface CarriedItem {
	kind: SidebarItemKind
	id: string
	/** A pinned conversation is unpinned by moving into a section, or it would stay in Pinned. */
	pinned?: boolean
}

const TYPE = 'application/x-namzu-sidebar-item'
/** This window's own drag, for the moments a target can read only the drag's type. */
let carried: CarriedItem | undefined

export function carry(event: DragEvent, item: CarriedItem): void {
	carried = item
	event.dataTransfer.setData(TYPE, JSON.stringify(item))
	event.dataTransfer.effectAllowed = 'move'
	// A drag that ends anywhere is over: a later one, from another window, is not this item.
	event.target.addEventListener(
		'dragend',
		() => {
			carried = undefined
		},
		{ once: true },
	)
}

/** Over a target: the item, `true` for one of another window, nothing for another kind of drag. */
export function carriedOver(event: DragEvent): CarriedItem | true | undefined {
	return event.dataTransfer.types.includes(TYPE) ? (carried ?? true) : undefined
}

/** At the drop, where the drag says itself what it carries. */
export function droppedItem(event: DragEvent): CarriedItem | undefined {
	try {
		const item = JSON.parse(event.dataTransfer.getData(TYPE)) as Partial<CarriedItem>
		return (item.kind === 'conversations' || item.kind === 'projects') &&
			typeof item.id === 'string'
			? (item as CarriedItem)
			: undefined
	} catch {
		return undefined
	}
}
