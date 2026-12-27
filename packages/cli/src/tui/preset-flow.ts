/**
 * What `/presets` does from screen to screen: the list and its keys, the slot
 * pickers, the confirmations and the editor. The app owns the screens; this
 * says which one comes next.
 */

import type { ChoicePickerOption } from './ChoicePicker.js'
import {
	PRESET_SLOTS,
	type Preset,
	type PresetSlot,
	type Presets,
	isPresetSlot,
	presetLabel,
	presetProblem,
	readPresets,
	writePreset,
} from './presets.js'

/** A preset written in the editor and not saved yet; Esc goes back to the editor with it. */
export interface PresetWritten {
	readonly slot?: PresetSlot
	readonly preset: Preset
}

interface PickerBase {
	readonly title: string
	readonly notice?: string
	readonly options: readonly ChoicePickerOption[]
}

export type PresetPickerState =
	| (PickerBase & {
			readonly kind: 'presets'
			readonly values: readonly never[]
			readonly presets: Presets
	  })
	| (PickerBase & {
			readonly kind: 'preset-slot'
			readonly mode: 'save' | 'edit' | 'delete'
			readonly values: readonly PresetSlot[]
			readonly subtitle?: string
			readonly presets: Presets
			readonly written?: PresetWritten
	  })
	| (PickerBase & {
			readonly kind: 'preset-confirm'
			readonly slot: PresetSlot
			/** What to save; absent for a delete. */
			readonly preset?: Preset
			/** What the slot held when the question was asked. */
			readonly held?: Preset
			readonly body: readonly string[]
			readonly values: readonly ['yes']
			readonly written?: PresetWritten
	  })

export interface PresetEditorRequest {
	readonly slot?: PresetSlot
	readonly label?: string
	readonly title: string
	readonly initialValue: string
}

export interface PresetHost {
	/** A line in the conversation. */
	readonly say: (text: string) => void
	/** Show a screen with `selected` highlighted, or none. */
	readonly show: (picker: PresetPickerState | null, selected?: number) => void
	readonly edit: (request: PresetEditorRequest) => void
	/** What the box held when the list was opened by its key. */
	readonly draft: () =>
		| {
				readonly text: string
				readonly shell?: boolean
				readonly attachments?: readonly unknown[]
		  }
		| undefined
	/** Send a slot's text as if it were typed. */
	readonly send: (input: string) => void
}

/** The list; false when the file could not be read and nothing was shown. */
export function openPresets(host: PresetHost): boolean {
	const { presets, problem } = readPresets()
	if (problem !== undefined) {
		host.say(problem)
		return false
	}
	host.show({ kind: 'presets', title: 'Presets', values: [], options: [], presets })
	return true
}

function startingText(host: PresetHost): string {
	const draft = host.draft()
	if (!draft) return ''
	if (draft.attachments?.length) {
		host.say('Attachments cannot be copied into a preset. Starting with empty text.')
		return ''
	}
	return draft.shell ? `!${draft.text}` : draft.text
}

/** The editor, for a new preset or for one slot; `preset` is what it starts with. */
function openEditor(
	host: PresetHost,
	saved: Presets,
	slot: PresetSlot | undefined,
	preset: Preset | undefined,
): void {
	host.show(null)
	host.edit({
		...(slot !== undefined ? { slot } : {}),
		...(preset?.label !== undefined ? { label: preset.label } : {}),
		title: slot !== undefined && saved.has(slot) ? `Edit preset ${slot}` : 'New preset',
		initialValue: preset ? preset.input : startingText(host),
	})
}

function slotPicker(
	host: PresetHost,
	mode: 'save' | 'edit' | 'delete',
	presets: Presets,
	written?: PresetWritten,
): void {
	const options = PRESET_SLOTS.map((slot): ChoicePickerOption => {
		const saved = presets.get(slot)
		if (!saved)
			return {
				label: slot,
				description: 'empty',
				...(mode === 'save' ? {} : { disabledReason: 'empty' }),
			}
		return {
			label: `${slot}  ${presetLabel(saved)}`,
			description: saved.label ? (saved.input.trimStart().split('\n', 1)[0] ?? '') : '',
		}
	})
	const selected = PRESET_SLOTS.findIndex((slot) =>
		mode === 'save' ? !presets.has(slot) : presets.has(slot),
	)
	host.show(
		{
			kind: 'preset-slot',
			mode,
			title:
				mode === 'save'
					? 'Save preset to slot'
					: mode === 'edit'
						? 'Edit a preset'
						: 'Delete a preset',
			...(mode === 'save' && written ? { subtitle: presetLabel(written.preset) } : {}),
			values: PRESET_SLOTS,
			options,
			presets,
			...(written ? { written } : {}),
		},
		Math.max(0, selected),
	)
}

function confirm(
	host: PresetHost,
	slot: PresetSlot,
	saved: Preset | undefined,
	next: Preset | undefined,
	written?: PresetWritten,
): void {
	const action = saved ? (next ? 'Replace' : 'Delete') : 'Save'
	const body = saved
		? next
			? [...saved.input.trim().split('\n'), ...`→ ${next.input.trim()}`.split('\n')]
			: [presetLabel(saved)]
		: (next?.input.trim().split('\n') ?? [])
	host.show(
		{
			kind: 'preset-confirm',
			slot,
			...(saved ? { held: saved } : {}),
			...(next ? { preset: next } : {}),
			title: `${action} preset ${slot}?`,
			body,
			values: ['yes'],
			options: [{ label: `${action} preset ${slot}`, description: '' }],
			...(written ? { written } : {}),
		},
		0,
	)
}

function save(
	host: PresetHost,
	saved: Presets,
	slot: PresetSlot,
	preset: Preset | undefined,
	held: Preset | undefined,
): void {
	try {
		writePreset(slot, preset, { held })
	} catch (error) {
		host.say(
			`Failed to update preset ${slot}: ${error instanceof Error ? error.message : String(error)}`,
		)
		// What was written is not lost with the failed save.
		if (preset) openEditor(host, saved, slot, preset)
		else host.show(null)
		return
	}
	host.show(null)
	host.say(preset ? `Saved preset ${slot}.` : `Deleted preset ${slot}.`)
}

/** The editor's Enter: choose a slot, or review what goes into the one being edited. */
export function presetWritten(host: PresetHost, written: PresetWritten): void {
	const { presets, problem } = readPresets()
	if (problem !== undefined) {
		host.say(problem)
		openEditor(host, presets, written.slot, written.preset)
		return
	}
	if (written.slot === undefined) slotPicker(host, 'save', presets, written)
	else confirm(host, written.slot, presets.get(written.slot), written.preset, written)
}

/** A key on the list: a digit sends or fills a slot; `n`, `e`, `d` write, edit and delete. */
export function presetListKey(host: PresetHost, presets: Presets, input: string): void {
	if (isPresetSlot(input)) {
		const preset = presets.get(input)
		if (!preset) {
			openEditor(host, presets, input, undefined)
			return
		}
		host.show(null)
		// The file is a person's to edit, so what it holds is checked again before it goes.
		const problem = presetProblem(preset.input)
		if (problem !== undefined) host.say(`Preset ${input}: ${problem}`)
		else host.send(preset.input)
		return
	}
	if (input === 'n') openEditor(host, presets, undefined, undefined)
	else if (input === 'e') slotPicker(host, 'edit', presets)
	else if (input === 'd') slotPicker(host, 'delete', presets)
}

/** A row picked on a slot picker or a confirmation. */
export function choosePreset(
	host: PresetHost,
	picker: Extract<PresetPickerState, { kind: 'preset-slot' | 'preset-confirm' }>,
	value: string,
): void {
	if (picker.kind === 'preset-confirm') {
		save(host, readPresets().presets, picker.slot, picker.preset, picker.held)
		return
	}
	if (!isPresetSlot(value)) return
	const saved = picker.presets.get(value)
	if (picker.mode === 'edit') openEditor(host, picker.presets, value, saved)
	else if (picker.mode === 'delete') confirm(host, value, saved, undefined)
	else if (saved) confirm(host, value, saved, picker.written?.preset, picker.written)
	else save(host, picker.presets, value, picker.written?.preset, undefined)
}

/** Esc on a screen that came from the editor goes back to it with the text; false otherwise. */
export function presetBack(
	host: PresetHost,
	picker: Extract<PresetPickerState, { kind: 'preset-slot' | 'preset-confirm' }>,
): boolean {
	if (!picker.written) return false
	const presets = picker.kind === 'preset-slot' ? picker.presets : readPresets().presets
	openEditor(host, presets, picker.written.slot, picker.written.preset)
	return true
}
