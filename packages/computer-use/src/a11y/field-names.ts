/**
 * Names for text fields an app leaves unnamed, from the text that stands beside them, by place alone: never from
 * what the text says. A name is given only where the place leaves no doubt.
 *
 * Every distance is measured in the height of the text's own line, so that it holds at any size and scale.
 */
import type { MacNode } from './macos.js'

const FIELD_ROLES: ReadonlySet<string> = new Set([
	'AXTextField',
	'AXTextArea',
	'AXComboBox',
	'AXSearchField',
	'AXSecureTextField',
])

/** Text inside one of these is that control's own, not a label. */
const OWNERS: ReadonlySet<string> = new Set([
	...FIELD_ROLES,
	'AXButton',
	'AXLink',
	'AXCheckBox',
	'AXRadioButton',
	'AXPopUpButton',
	'AXMenuButton',
	'AXMenuItem',
])

/** A label is a few words; longer text beside a field explains something. */
const LABEL_LIMIT = 60

type Box = MacNode['bounds']

const right = (b: Box) => b.x + b.width
const bottom = (b: Box) => b.y + b.height
const shows = (node: MacNode) => !node.offscreen && node.bounds.width > 0 && node.bounds.height > 0
const textOf = (node: MacNode) => (node.name || node.value || '').trim()

/** How far `label` stands before `field` in its row, or above it at its left edge; undefined for neither. */
function gapTo(label: Box, field: Box): number | undefined {
	const line = label.height
	const before = field.x - right(label)
	const middles = Math.abs(label.y + line / 2 - (field.y + field.height / 2))
	// A tall field carries its label at its first line.
	const level =
		middles <= line / 2 || (field.height > line * 2 && Math.abs(label.y - field.y) <= line)
	if (before >= -1 && before <= line * 1.5 && level) return Math.max(before, 0)
	const above = field.y - bottom(label)
	if (above >= -1 && above <= line * 0.75 && Math.abs(label.x - field.x) <= line / 2)
		return Math.max(above, 0)
	return undefined
}

/** How far `text` stands after `field` in its row, or under it: where a unit or a hint stands. */
function gapAfter(field: Box, text: Box): number | undefined {
	const after = text.x - right(field)
	if (after >= -1 && text.y < bottom(field) && field.y < bottom(text)) return Math.max(after, 0)
	const under = text.y - bottom(field)
	if (under >= -1 && text.x < right(field) && field.x < right(text)) return Math.max(under, 0)
	return undefined
}

/** The box between two that do not overlap: where something else would stand between them. */
function between(label: Box, field: Box): Box {
	if (field.x >= right(label) - 1)
		return { x: right(label), y: label.y, width: field.x - right(label), height: label.height }
	return {
		x: label.x,
		y: bottom(label),
		width: Math.min(label.width, field.width),
		height: field.y - bottom(label),
	}
}

const overlaps = (a: Box, b: Box) =>
	a.width > 0 &&
	a.height > 0 &&
	a.x < right(b) &&
	b.x < right(a) &&
	a.y < bottom(b) &&
	b.y < bottom(a)

/** By node index, the name each unnamed field of a tree takes from beside it. */
export function namesBeside(nodes: readonly MacNode[]): ReadonlyMap<number, string> {
	const fields = nodes.filter((n) => FIELD_ROLES.has(n.role) && shows(n))
	const unnamed = fields.filter((n) => !n.name && !n.label)
	const names = new Map<number, string>()
	if (unnamed.length === 0) return names
	const byIndex = new Map(nodes.map((n) => [n.index, n]))
	const within = (node: MacNode, holds: (ancestor: MacNode) => boolean) => {
		for (let at = byIndex.get(node.parent); at; at = byIndex.get(at.parent))
			if (holds(at)) return true
		return false
	}
	const inside = (node: MacNode, outer: MacNode) => within(node, (at) => at === outer)
	/** The nearest scrolling area a control lies in. */
	const paneOf = (node: MacNode) => {
		for (let at = byIndex.get(node.parent); at; at = byIndex.get(at.parent))
			if (at.role === 'AXScrollArea') return at
		return undefined
	}
	const texts = nodes.filter((n) => {
		const text = n.role === 'AXStaticText' && shows(n) ? textOf(n) : ''
		if (text.length === 0 || text.length > LABEL_LIMIT || !/\p{L}/u.test(text)) return false
		return !within(n, (at) => OWNERS.has(at.role))
	})
	for (const field of unnamed) {
		const pane = paneOf(field)
		// Text scrolled out of its own pane can lie beside a field of another one.
		const found = texts.filter(
			(text) =>
				paneOf(text) === pane &&
				(!pane || (overlaps(text.bounds, pane.bounds) && overlaps(field.bounds, pane.bounds))) &&
				gapTo(text.bounds, field.bounds) !== undefined,
		)
		const [label] = found
		if (!label || found.length !== 1) continue
		const gap = gapTo(label.bounds, field.bounds) as number
		// Text that could label a second field, or that follows one about as closely as it precedes
		// this one, is nobody's.
		const limit = gap + label.bounds.height / 4
		if (
			fields.some(
				(other) =>
					other !== field &&
					(gapTo(label.bounds, other.bounds) !== undefined ||
						(gapAfter(other.bounds, label.bounds) ?? Number.POSITIVE_INFINITY) <= limit),
			)
		)
			continue
		const space = between(label.bounds, field.bounds)
		if (
			nodes.some(
				(n) =>
					n !== label &&
					n !== field &&
					shows(n) &&
					(n.actions.length > 0 || n.role === 'AXStaticText' || n.role === 'AXImage') &&
					!inside(field, n) &&
					!inside(n, label) &&
					overlaps(space, n.bounds),
			)
		)
			continue
		names.set(field.index, textOf(label))
	}
	return names
}
