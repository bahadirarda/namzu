/**
 * The join between the two views of one Windows window: the driver's tree
 * (cua-driver, whose refs are the ones the model holds) and the native helper's
 * (UI Automation, which can toggle, expand and select a control by its pattern
 * and read the state back).
 *
 * The model only ever sees one ref space: the adapter's. A helper ref lives for
 * one call, inside the adapter, and is never shown. This file decides which
 * helper control a driver control is, from what both read of the same UIA
 * element: its automation id, its role and name, and where it sits on screen.
 * A control that cannot be named with certainty is not joined, and the caller
 * uses the driver's own route for it; a wrong join would press another control.
 */
import type { A11yRect } from '../a11y/interface.js'
import type { NativeNode } from './protocol.js'

/** What the driver's read says about the control (a subset of its ref facts). */
export interface JoinFacts {
	readonly role: string
	readonly name: string
	readonly automationId?: string
	readonly bounds?: {
		readonly x: number
		readonly y: number
		readonly width: number
		readonly height: number
	}
}

export type Join =
	| { readonly kind: 'found'; readonly node: NativeNode; readonly by: 'automationId' | 'place' }
	| { readonly kind: 'none' }
	| { readonly kind: 'ambiguous'; readonly candidates: number }

/** Two reads of one control differ by rounding at most this many pixels. */
export const JOIN_BOUNDS_TOLERANCE_PX = 3

const kindOf = (role: string): string => role.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The role names the two stacks use for one kind of control. */
const ROLE_ALIASES: Readonly<Record<string, string>> = {
	checkbox: 'checkbox',
	check: 'checkbox',
	radiobutton: 'radiobutton',
	radio: 'radiobutton',
	treeitem: 'treeitem',
	listitem: 'listitem',
	menuitem: 'menuitem',
	tabitem: 'tabitem',
	combobox: 'combobox',
	splitbutton: 'splitbutton',
}

export const roleKey = (role: string): string => ROLE_ALIASES[kindOf(role)] ?? kindOf(role)

const nameKey = (name: string | undefined): string =>
	(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

function near(a: A11yRect, b: NonNullable<JoinFacts['bounds']>): boolean {
	const t = JOIN_BOUNDS_TOLERANCE_PX
	return (
		Math.abs(a.x - b.x) <= t &&
		Math.abs(a.y - b.y) <= t &&
		Math.abs(a.width - b.width) <= t &&
		Math.abs(a.height - b.height) <= t
	)
}

/**
 * The helper control that is `facts`' control, or why none is. An automation id
 * that names exactly one control of a compatible role is enough. Otherwise the
 * role, the name and the place on screen must all agree, and exactly one
 * control may fit: two that do (two unnamed buttons stacked in one spot) are
 * ambiguous, never guessed.
 */
export function joinHelperNode(facts: JoinFacts, nodes: readonly NativeNode[]): Join {
	const role = roleKey(facts.role)
	const sameRole = (node: NativeNode): boolean => roleKey(node.role) === role
	if (facts.automationId) {
		const byId = nodes.filter((n) => n.automationId === facts.automationId && sameRole(n))
		if (byId.length === 1) return { kind: 'found', node: byId[0] as NativeNode, by: 'automationId' }
		// An id shared by several controls (a template repeated in a list) falls through to the place.
	}
	const bounds = facts.bounds
	if (!bounds || bounds.width <= 0 || bounds.height <= 0) return { kind: 'none' }
	const name = nameKey(facts.name)
	const fits = nodes.filter(
		(n) =>
			sameRole(n) &&
			!n.offscreen &&
			nameKey(n.name) === name &&
			near(n.bounds, bounds) &&
			(!facts.automationId || !n.automationId || n.automationId === facts.automationId),
	)
	if (fits.length === 1) return { kind: 'found', node: fits[0] as NativeNode, by: 'place' }
	if (fits.length === 0) return { kind: 'none' }
	return { kind: 'ambiguous', candidates: fits.length }
}
