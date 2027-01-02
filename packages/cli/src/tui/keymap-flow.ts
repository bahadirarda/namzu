/**
 * `/keybindings`: every action with its keys, a menu for the one chosen, and a
 * screen that takes the new key from the keyboard. A change is written into the
 * person's keybindings file, which keeps its comments and other entries, and is
 * in force at once. A key that would take another action's place is refused
 * before anything is written.
 */

import { readFileSync, realpathSync, statSync } from 'node:fs'

import { writeFileAtomicSync } from '@namzu/sdk'

import { withStateFileLock } from '../integrations/state/state-file.js'
import type { ChoicePickerOption } from './ChoicePicker.js'
import { editJsoncMember } from './jsonc-edit.js'
import {
	FIXED_ACTIONS,
	RESERVED_KEYS,
	ensureKeybindingsFile,
	keybindingsPath,
	normaliseKey,
	parseKeybindings,
} from './keybindings.js'
import { ACTIONS, type ActionSpec, type KeyEvent, hasOwnKeys, keyLabel, keysOf } from './keymap.js'

/** Sending is Enter's own handling, not a binding, so it is not one to move. */
const UNMOVABLE = new Set<string>([...FIXED_ACTIONS, 'chat:submit', 'chat:cancel'])
/** The actions a two-key chord reaches, and of those the ones that take nothing else. */
const CHORD_ACTIONS = new Set([
	'chat:sendNow',
	'chat:killAgents',
	'chat:externalEditor',
	'chat:presets',
	'pane:files',
	'pane:focus',
	'pane:close',
	'pane:widen',
	'pane:narrow',
])
const CHORD_ONLY = new Set(['chat:sendNow', 'chat:killAgents'])

/** The row that opens the file in an editor instead. */
export const OPEN_FILE = '#file'

export type KeymapIntent =
	| { readonly kind: 'replace-all' }
	| { readonly kind: 'add' }
	| { readonly kind: 'replace-one'; readonly old: string }

interface CaptureRequest {
	readonly id: string
	readonly intent: KeymapIntent
	readonly chord: boolean
}

interface PickerBase {
	readonly title: string
	readonly notice?: string
	readonly options: readonly ChoicePickerOption[]
}

export type KeymapPickerState =
	| (PickerBase & {
			readonly kind: 'keymap'
			readonly subtitle: string
			readonly values: readonly string[]
	  })
	| (PickerBase & {
			readonly kind: 'keymap-action'
			readonly id: string
			readonly subtitle: string
			readonly body: readonly string[]
			readonly values: readonly string[]
	  })
	| (PickerBase & {
			readonly kind: 'keymap-replace'
			readonly id: string
			readonly subtitle: string
			readonly body: readonly string[]
			readonly values: readonly { readonly old: string; readonly chord: boolean }[]
	  })
	| (PickerBase &
			CaptureRequest & {
				readonly kind: 'keymap-capture'
				/** The first stroke of a chord, once pressed. */
				readonly first?: string
				readonly error?: string
				readonly values: readonly never[]
			})
	| (PickerBase &
			CaptureRequest & {
				readonly kind: 'keymap-conflict'
				readonly body: readonly string[]
				readonly values: readonly ('again' | 'cancel')[]
			})

export interface KeymapHost {
	readonly say: (text: string) => void
	readonly show: (picker: KeymapPickerState | null, selected?: number) => void
	/** Open the file in the person's editor. */
	readonly openFile: () => void
	/** Apply what the file now says. */
	readonly reload: () => void
}

const editable = (): readonly ActionSpec[] => ACTIONS.filter((spec) => !UNMOVABLE.has(spec.id))

function specOf(id: string): ActionSpec {
	const spec = ACTIONS.find((each) => each.id === id)
	if (!spec) throw new Error(`Unknown action ${id}`)
	return spec
}

export const keysSummary = (keys: readonly string[]): string =>
	keys.length === 0 ? 'unbound' : keys.map(keyLabel).join(', ')

const named = (spec: ActionSpec): string => `${spec.context}.${spec.id}`

/** The list of actions, `focus` highlighted. */
export function openKeymap(host: KeymapHost, focus?: string): void {
	const specs = editable()
	const custom = specs.filter((spec) => hasOwnKeys(spec.id)).length
	const unbound = specs.filter((spec) => keysOf(spec.id).length === 0).length
	const values = [OPEN_FILE, ...specs.map((spec) => spec.id)]
	const options: ChoicePickerOption[] = [
		{ label: 'Open the file', description: 'Edit keybindings.json in your editor' },
		...specs.map((spec, index) => ({
			label: spec.help,
			description: `${keysSummary(keysOf(spec.id))}${hasOwnKeys(spec.id) ? ' · Custom' : ''}`,
			searchText: `${spec.help} ${spec.id} ${spec.context} ${keysSummary(keysOf(spec.id))} ${hasOwnKeys(spec.id) ? 'custom' : 'default'}`,
			...(index === 0 ? { ruleBefore: true } : {}),
		})),
	]
	host.show(
		{
			kind: 'keymap',
			title: 'Keyboard shortcuts',
			subtitle: `${specs.length} actions, ${custom} customized, ${unbound} unbound.`,
			values,
			options,
		},
		focus === undefined ? 0 : Math.max(0, values.indexOf(focus)),
	)
}

/** The menu for one action. */
function openAction(host: KeymapHost, id: string): void {
	const spec = specOf(id)
	const keys = keysOf(id)
	const summary = keysSummary(keys)
	const items: { value: string; option: ChoicePickerOption }[] = []
	const add = (value: string, label: string, description: string, disabledReason?: string) =>
		items.push({
			value,
			option: { label, description, ...(disabledReason ? { disabledReason } : {}) },
		})
	if (!CHORD_ONLY.has(id)) {
		if (keys.length === 0) add('set', 'Set key', 'Capture a key for this unbound action')
		else if (keys.length === 1) {
			add('set', 'Replace binding', `Capture a replacement key for ${summary}`)
			add('add', 'Add alternate binding', `Keep ${summary} and add another key`)
		} else {
			add('set', 'Replace all bindings', `Replace ${summary} with one key`)
			add('add', 'Add alternate binding', `Keep ${summary} and add another key`)
		}
	}
	if (keys.length > 1)
		add('one', 'Replace one binding...', 'Choose which existing binding to replace')
	if (CHORD_ACTIONS.has(id)) {
		if (keys.length === 0)
			add('chord', 'Set key chord', 'Capture two consecutive keys for this action')
		else {
			add('chord', 'Replace with key chord', `Replace ${summary} with a two-stroke key chord`)
			add('add-chord', 'Add alternate key chord', `Keep ${summary} and add a two-stroke key chord`)
		}
	}
	const custom = hasOwnKeys(id)
	add(
		'remove',
		'Remove custom binding',
		'Restore the default keymap binding',
		custom ? undefined : 'No custom binding to remove',
	)
	add('back', 'Back to shortcuts', 'Return to the shortcut list')
	host.show(
		{
			kind: 'keymap-action',
			id,
			title: 'Edit Shortcut',
			subtitle: `${spec.help} · ${spec.context}`,
			body: [`Current ${summary} · ${custom ? 'Custom' : 'Default keymap'}`],
			values: items.map((item) => item.value),
			options: items.map((item) => item.option),
		},
		0,
	)
}

function openReplace(host: KeymapHost, id: string): void {
	const spec = specOf(id)
	const values: { old: string; chord: boolean }[] = []
	const options: ChoicePickerOption[] = []
	for (const key of keysOf(id)) {
		if (!CHORD_ONLY.has(id)) {
			values.push({ old: key, chord: false })
			options.push({
				label: keyLabel(key),
				description: `Replace ${keyLabel(key)} with another key`,
			})
		}
		if (CHORD_ACTIONS.has(id)) {
			values.push({ old: key, chord: true })
			options.push({
				label: `${keyLabel(key)} (key chord)`,
				description: `Replace ${keyLabel(key)} with a two-stroke key chord`,
			})
		}
	}
	host.show(
		{
			kind: 'keymap-replace',
			id,
			title: 'Replace Binding',
			subtitle: `${spec.help} · ${named(spec)}`,
			body: ['Choose the binding to replace.'],
			values,
			options,
		},
		0,
	)
}

function capture(host: KeymapHost, request: CaptureRequest, first?: string, error?: string): void {
	host.show({
		kind: 'keymap-capture',
		title: 'Remap Shortcut',
		...request,
		...(first !== undefined ? { first } : {}),
		...(error !== undefined ? { error } : {}),
		values: [],
		options: [],
	})
}

/** The keypress as the keybindings file writes a key, or why it cannot be written. */
export function strokeOf(input: string, key: KeyEvent): { key: string } | { problem: string } {
	const special = key.upArrow
		? 'up'
		: key.downArrow
			? 'down'
			: key.leftArrow
				? 'left'
				: key.rightArrow
					? 'right'
					: key.pageUp
						? 'pageup'
						: key.pageDown
							? 'pagedown'
							: key.home
								? 'home'
								: key.end
									? 'end'
									: key.return
										? 'return'
										: key.tab
											? 'tab'
											: key.backspace
												? 'backspace'
												: key.delete
													? 'delete'
													: undefined
	let base = special
	let shift = key.shift === true
	let ctrl = key.ctrl === true
	if (base === undefined) {
		// Ctrl+_ (and Ctrl+/, Ctrl+7) arrive as one control character.
		if (input === '\x1f') {
			base = '_'
			ctrl = true
		} else if ([...input].length === 1 && input > ' ' && input !== '\x7f') {
			base = input.toLowerCase()
			if (input !== base) shift = true
			// A symbol typed with Shift is that symbol; the modifier is already in it.
			else if (base === input.toUpperCase()) shift = false
		} else return { problem: 'the terminal did not send a key Namzu can store' }
	}
	const text = [ctrl ? 'ctrl' : '', key.meta ? 'meta' : '', shift ? 'shift' : '', base]
		.filter((part) => part !== '')
		.join('+')
	const normal = normaliseKey(text)
	if ('problem' in normal)
		return { problem: `${keyLabel(text)} ${normal.problem.replace(/^"[^"]*" /u, '')}` }
	if (RESERVED_KEYS.includes(normal.key))
		return { problem: `${keyLabel(normal.key)} is reserved and cannot be bound` }
	return normal
}

function writeKeys(
	host: KeymapHost,
	id: string,
	keys: readonly string[] | undefined,
): { readonly refused: readonly string[] } | { readonly failed: string } | 'written' {
	const spec = specOf(id)
	const file = keybindingsPath()
	try {
		ensureKeybindingsFile(file)
		// A file kept elsewhere and linked here is changed where it is.
		const target = realpathSync(file)
		// One lock from the read to the replacement: two terminals do not undo each other.
		const refused = withStateFileLock(target, () => {
			const before = readFileSync(target, 'utf8')
			// The new list was built from the keys this terminal holds: the file must still say them.
			const inFile = parseKeybindings(before).overrides.get(id)
			const held = hasOwnKeys(id) ? keysOf(id) : undefined
			if (JSON.stringify(inFile) !== JSON.stringify(held)) {
				host.reload()
				return ['The file was changed elsewhere. It has been read again; choose once more.']
			}
			const after = editJsoncMember(
				before,
				spec.context,
				id,
				keys === undefined ? undefined : keys.length === 1 ? keys[0] : keys,
			)
			const was = parseKeybindings(before)
			const now = parseKeybindings(after)
			const known = new Set(was.warnings)
			const fresh = now.warnings.filter((warning) => !known.has(warning))
			if (fresh.length > 0)
				return fresh.map((warning) =>
					warning.replace(/; ignored\.$/u, '.').replace(`"${id}": `, ''),
				)
			// An action that came later is silently unbound by an older file; an edit made here says so.
			for (const [other, taken] of now.overrides) {
				if (other === id || taken.length > 0 || was.overrides.get(other)?.length === 0) continue
				const key = now.overrides.get(id)?.join(', ') ?? ''
				return [`${key} is already used by ${other}.`]
			}
			writeFileAtomicSync(target, after, {
				mode: statSync(target).mode & 0o777,
			})
			return undefined
		})
		if (refused) return { refused }
	} catch (error) {
		return { failed: error instanceof Error ? error.message : String(error) }
	}
	host.reload()
	return 'written'
}

/** The keys an action has in the file as it is now. */
function currentKeys(id: string): readonly string[] {
	try {
		const own = parseKeybindings(readFileSync(keybindingsPath(), 'utf8')).overrides.get(id)
		if (own) return own
	} catch {
		// No file yet: the keys in force are the ones to build on.
	}
	return keysOf(id)
}

function apply(host: KeymapHost, request: CaptureRequest, pressed: string): void {
	const { id, intent } = request
	const spec = specOf(id)
	const current = currentKeys(id)
	const next =
		intent.kind === 'replace-all'
			? [pressed]
			: intent.kind === 'add'
				? [...new Set([...current, pressed])]
				: [...new Set(current.map((key) => (key === intent.old ? pressed : key)))]
	const label = keyLabel(pressed)
	if (next.join('\n') === current.join('\n')) {
		host.say(`No change: \`${named(spec)}\` already uses \`${label}\`.`)
		openKeymap(host, id)
		return
	}
	const result = writeKeys(host, id, next)
	if (result === 'written') {
		host.say(
			intent.kind === 'replace-all'
				? `Remapped \`${named(spec)}\` to \`${label}\`.`
				: intent.kind === 'add'
					? `Added \`${label}\` to \`${named(spec)}\`.`
					: `Replaced \`${keyLabel(intent.old)}\` with \`${label}\` for \`${named(spec)}\`.`,
		)
		openKeymap(host, id)
	} else if ('failed' in result) {
		host.say(`Could not change ${keybindingsPath()}: ${result.failed}`)
		openKeymap(host, id)
	} else {
		host.show(
			{
				kind: 'keymap-conflict',
				title: 'Shortcut Conflict',
				...request,
				body: [`\`${named(spec)}\` cannot use \`${label}\`.`, ...result.refused],
				values: ['again', 'cancel'],
				options: [
					{ label: 'Pick another key', description: 'Return to key capture for this action' },
					{ label: 'Cancel', description: 'Leave keymap unchanged' },
				],
			},
			0,
		)
	}
}

/** A keypress on the capture screen. */
/** Keys that edit and move in the message box. */
const BOX_KEYS: readonly string[] = [
	'backspace',
	'delete',
	'return',
	'tab',
	'left',
	'right',
	'up',
	'down',
]

const isLead = (stroke: string): boolean =>
	ACTIONS.some((spec) => keysOf(spec.id).some((chord) => chord.startsWith(`${stroke} `)))

export function captureKey(
	host: KeymapHost,
	picker: Extract<KeymapPickerState, { kind: 'keymap-capture' }>,
	input: string,
	key: KeyEvent,
): void {
	const request = { id: picker.id, intent: picker.intent, chord: picker.chord }
	if (key.escape || (key.ctrl && input === 'c')) {
		openAction(host, picker.id)
		return
	}
	// The second stroke of a chord may be a letter alone, as in Ctrl+X P.
	const second =
		picker.first !== undefined && !key.ctrl && !key.meta && /^[a-z0-9]$/u.test(input)
			? { key: input }
			: strokeOf(input, key)
	if ('problem' in second) {
		capture(host, request, picker.first, second.problem)
		return
	}
	// A second stroke that starts a chord would only start it again.
	if (picker.first !== undefined && (second.key === picker.first || isLead(second.key))) {
		capture(host, request, picker.first, 'A chord’s second key cannot be one that starts a chord')
		return
	}
	// The message box reads these itself before any binding, unless the action already has them.
	if (
		BOX_KEYS.includes(second.key.split('+').at(-1) ?? '') &&
		!specOf(picker.id).keys.includes(second.key)
	) {
		capture(
			host,
			request,
			picker.first,
			`${keyLabel(second.key)} is the message box’s own key and cannot be bound here`,
		)
		return
	}
	if (picker.chord && picker.first === undefined) {
		capture(host, request, second.key)
		return
	}
	apply(host, request, picker.first !== undefined ? `${picker.first} ${second.key}` : second.key)
}

/** A row picked on one of the lists. */
export function chooseKeymap(
	host: KeymapHost,
	picker: Exclude<KeymapPickerState, { kind: 'keymap-capture' }>,
	index: number,
): void {
	if (picker.kind === 'keymap') {
		const value = picker.values[index]
		if (value === OPEN_FILE) {
			host.show(null)
			host.openFile()
		} else if (value) openAction(host, value)
		return
	}
	if (picker.kind === 'keymap-conflict') {
		if (picker.values[index] === 'again')
			capture(host, { id: picker.id, intent: picker.intent, chord: picker.chord })
		else openAction(host, picker.id)
		return
	}
	const { id } = picker
	if (picker.kind === 'keymap-replace') {
		const chosen = picker.values[index]
		if (chosen)
			capture(host, { id, intent: { kind: 'replace-one', old: chosen.old }, chord: chosen.chord })
		return
	}
	const value = picker.values[index]
	if (value === 'back') openKeymap(host, id)
	else if (value === 'one') openReplace(host, id)
	else if (value === 'remove') {
		const spec = specOf(id)
		const result = writeKeys(host, id, undefined)
		if (result === 'written') host.say(`Removed custom shortcut for \`${named(spec)}\`.`)
		else
			host.say(
				`Could not remove the custom shortcut for \`${named(spec)}\`: ${'failed' in result ? result.failed : result.refused.join(' ')}`,
			)
		openKeymap(host, id)
	} else
		capture(host, {
			id,
			intent: { kind: value === 'add' || value === 'add-chord' ? 'add' : 'replace-all' },
			chord: value === 'chord' || value === 'add-chord',
		})
}

/** Esc on a screen below the list goes one up. */
export function keymapBack(host: KeymapHost, picker: KeymapPickerState): void {
	if (picker.kind === 'keymap') host.show(null)
	else if (picker.kind === 'keymap-action') openKeymap(host, picker.id)
	else openAction(host, picker.id)
}
