/**
 * What `computer_use` reads out of a control tree when a step names a control instead of holding
 * its ref: which control that is, whether it sits in a dialog that only asks a question, and the
 * entries of a drop-down list that was just opened. Everything here goes by roles, states, actions
 * and the exact name the model wrote; nothing reads meaning into a word.
 */

import type { UiElement } from '../../types/computer-use/index.js'

/** `AXPopUpButton`, `PopUpButton` and `popup button` are one role. */
export function roleKey(role: string): string {
	return role
		.trim()
		.replace(/^ax(?=.)/i, '')
		.toLowerCase()
		.replace(/[\s_-]+/g, '')
}

const DIALOG_ROLES: ReadonlySet<string> = new Set(['sheet', 'dialog', 'alert', 'alertdialog'])

/** A sheet, a dialog or an alert, by its role or by the state a host marks a modal one with. */
export function isDialog(element: UiElement): boolean {
	return DIALOG_ROLES.has(roleKey(element.role)) || element.states?.includes('modal') === true
}

/** Roles that hold something to fill in or to choose among: a dialog with one is a form. */
const FIELD_ROLES: ReadonlySet<string> = new Set([
	'textfield',
	'securetextfield',
	'searchfield',
	'textarea',
	'edit',
	'entry',
	'passwordtext',
	'document',
	'documentweb',
	'webarea',
	'combobox',
	'popupbutton',
	'menubutton',
	'menu',
	'menuitem',
	'list',
	'listbox',
	'listitem',
	'table',
	'treetable',
	'outline',
	'browser',
	'row',
	'tree',
	'treeitem',
	'datagrid',
	'dataitem',
	'radiobutton',
	'radiogroup',
	'slider',
	'spinbutton',
	'spinner',
	'incrementor',
	'tabgroup',
	'tablist',
	'tabitem',
])

/** The application's own menu bar, which a host lists with its front window: no part of a dialog. */
const isMenuBar = (element: UiElement): boolean => roleKey(element.role) === 'menubar'

const BUTTON_ROLES: ReadonlySet<string> = new Set([
	'button',
	'pushbutton',
	'splitbutton',
	'defaultbutton',
])

/**
 * Whether a part of a window only asks a question: buttons and words, with nothing to fill in or
 * choose among. A press there answers it. A part the host left unread is not called a question.
 */
export function isQuestionOnly(root: UiElement): boolean {
	let buttons = 0
	const plain = (element: UiElement): boolean => {
		if (isMenuBar(element)) return true
		if ((element.hiddenChildren ?? 0) > 0) return false
		const role = roleKey(element.role)
		if (FIELD_ROLES.has(role) || element.actions?.includes('set_value')) return false
		if (BUTTON_ROLES.has(role)) buttons += 1
		return (element.children ?? []).every(plain)
	}
	return plain(root) && buttons > 0
}

export interface NamedMatch {
	readonly element: UiElement
	/** The dialog or sheet the control is in, when it is in one. */
	readonly dialog?: UiElement
}

/**
 * The controls of this role whose name `isName` accepts and that can be acted on. Where some sit
 * in a dialog or a sheet, only those count: what is behind it takes no input.
 */
export function findNamed(
	root: UiElement,
	role: string,
	isName: (element: UiElement) => boolean,
): NamedMatch[] {
	const wanted = roleKey(role)
	const found: NamedMatch[] = []
	const visit = (element: UiElement, within: UiElement | undefined): void => {
		const dialog = isDialog(element) ? element : within
		if (element.ref && roleKey(element.role) === wanted && isName(element))
			found.push({ element, ...(dialog ? { dialog } : {}) })
		for (const child of element.children ?? []) visit(child, dialog)
	}
	visit(root, undefined)
	const above = found.filter((match) => match.dialog !== undefined)
	return above.length > 0 ? above : found
}

/** The dialogs and sheets in a tree, one inside another before the one around it. */
export function dialogsIn(root: UiElement): UiElement[] {
	const inside = (root.children ?? []).flatMap(dialogsIn)
	return isDialog(root) ? [...inside, root] : inside
}

/** The refs of the buttons in a part of a window. */
export function buttonsIn(root: UiElement): UiElement[] {
	return [
		...(BUTTON_ROLES.has(roleKey(root.role)) ? [root] : []),
		...(root.children ?? []).flatMap(buttonsIn),
	]
}

/** The words a part of a window shows, in reading order. */
export function wordsIn(root: UiElement, limit = 12, length = 120): string[] {
	const words: string[] = []
	const visit = (element: UiElement): void => {
		if (words.length >= limit || isMenuBar(element)) return
		const name = element.name.trim()
		const value = element.value?.trim()
		for (const text of [name, value === name ? '' : value])
			if (text) words.push(text.length > length ? `${text.slice(0, length - 1)}…` : text)
		for (const child of element.children ?? []) visit(child)
	}
	visit(root)
	return words
}

/**
 * A control whose value is chosen from a list it opens, so writing a value into it does nothing: a
 * pop-up button, or a combo box that takes no value of its own.
 */
export function isChooser(element: UiElement): boolean {
	const role = roleKey(element.role)
	return role === 'popupbutton' || (role === 'combobox' && !element.actions?.includes('set_value'))
}

/** The roles of an opened list's entries, and of the openers, as a role filter a host is asked with. */
export const CHOOSER_READ_ROLES =
	'popupbutton,popup button,combobox,combo box,menuitem,menu item,listitem,list item'

const ENTRY_ROLES: ReadonlySet<string> = new Set(['menuitem', 'listitem', 'comboboxitem', 'option'])

function entriesUnder(element: UiElement): UiElement[] {
	return (element.children ?? []).flatMap((child) => [
		...(child.ref && ENTRY_ROLES.has(roleKey(child.role)) ? [child] : []),
		...entriesUnder(child),
	])
}

function findRef(root: UiElement, ref: string): UiElement | undefined {
	if (root.ref === ref) return root
	for (const child of root.children ?? []) {
		const found = findRef(child, ref)
		if (found) return found
	}
	return undefined
}

/** The control a tree holds under this ref. */
export const elementOf = findRef

/** The entries of an opened tree that the tree held before the list was opened are not these. */
export function entryRefs(root: UiElement): Set<string> {
	return new Set(entriesUnder(root).map((entry) => entry.ref))
}

/**
 * The entries of the list `opener` has open: those inside it, or else, where a system shows the
 * list outside the control, those that were not there before it opened.
 */
export function openedEntries(
	root: UiElement,
	opener: string,
	before: ReadonlySet<string>,
): UiElement[] {
	const inside = findRef(root, opener)
	const own = inside ? entriesUnder(inside) : []
	return own.length > 0 ? own : entriesUnder(root).filter((entry) => !before.has(entry.ref))
}
