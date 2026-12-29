import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
	type ConfigSettingDescriptor,
	type ConfigSettingsView,
	readConfigSettingsView,
} from '../shared/config-settings-protocol.js'
import {
	appliesLine,
	boxPlaceholder,
	configPlacement,
	defaultChoices,
	defaultLabel,
	defaultToggle,
	effectiveDefault,
} from './config-settings-model.js'
import { ConfigSettingsGroup } from './config-settings-section.js'
import type { ConfigSettingsControls } from './use-config-settings.js'

const toggle = (over: Partial<ConfigSettingDescriptor>): ConfigSettingDescriptor => ({
	path: 'x.y',
	label: 'Thing',
	description: 'Does a thing.',
	section: 'agent',
	control: { kind: 'toggle' },
	...over,
})

const viewOf = (
	descriptors: ConfigSettingDescriptor[],
	settings: ConfigSettingsView['settings'] = [],
): ConfigSettingsView => ({ file: '/f', descriptors, settings })

const controls = (view: ConfigSettingsView): ConfigSettingsControls =>
	({
		view,
		loadError: undefined,
		loading: false,
		resets: {},
		discard: () => undefined,
		reload: () => undefined,
		confirmation: undefined,
		errors: {},
		change: async () => true,
		confirm: () => undefined,
		dismiss: () => undefined,
	}) as unknown as ConfigSettingsControls

const page = (view: ConfigSettingsView) =>
	[...new Set(view.descriptors.map((d) => configPlacement(d).section))]
		.map((section) =>
			renderToStaticMarkup(createElement(ConfigSettingsGroup, { section, config: controls(view) })),
		)
		.join('')

/** What the closed drop-down of that name shows: its choices are drawn only once it is open. */
const chosen = (markup: string, label: string) =>
	new RegExp(`<button[^>]*aria-label="${label}"[^>]*><span[^>]*>([^<]*)</span>`).exec(markup)?.[1]

describe('a default is read from its typed value', () => {
	it('shows an unset switch as on when the typed default is on, whatever the words say', () => {
		const d = toggle({ default: true, defaultText: 'off' })
		expect(defaultToggle(d)).toBe(true)
		expect(defaultToggle(toggle({ default: false, defaultText: 'on' }))).toBe(false)
		expect(defaultLabel(d)).toBe('On')
	})

	it('falls back to the words only for an engine that sends no typed default', () => {
		expect(defaultToggle(toggle({ defaultText: 'on' }))).toBe(true)
		expect(defaultToggle(toggle({}))).toBe(false)
	})

	it('shows the ticked options of a list default, in plain labels', () => {
		const d: ConfigSettingDescriptor = {
			...toggle({}),
			control: {
				kind: 'checks',
				options: [
					{ value: 'en', label: 'English' },
					{ value: 'tr', label: 'Turkish' },
				],
			},
			default: ['en', 'tr'],
		}
		expect(defaultLabel(d)).toBe('English, Turkish')
		const out = page(viewOf([d]))
		expect(out.match(/checked=""/g)?.length).toBe(2)
	})

	it('follows the rule that changes a default when another key is set', () => {
		const d = toggle({
			path: 'sandbox.enabled',
			default: false,
			defaultNote: 'On when isolation is required.',
			defaultWhen: [{ path: 'sandbox.requireIsolation', is: 'non-empty', value: true }],
		})
		expect(effectiveDefault(d, viewOf([d]))).toBe(false)
		const set = viewOf([d], [{ path: 'sandbox.requireIsolation', set: true, value: ['network'] }])
		expect(effectiveDefault(d, set)).toBe(true)
		expect(defaultToggle(d, set)).toBe(true)
		const empty = viewOf([d], [{ path: 'sandbox.requireIsolation', set: true, value: [] }])
		expect(effectiveDefault(d, empty)).toBe(false)
		expect(
			effectiveDefault(
				{ ...d, defaultWhen: [{ path: 'sandbox.workspace', is: 'ephemeral', value: true }] },
				viewOf([d], [{ path: 'sandbox.workspace', set: true, value: 'ephemeral' }]),
			),
		).toBe(true)
	})

	it('puts a number default with its unit', () => {
		const n: ConfigSettingDescriptor = {
			...toggle({}),
			control: { kind: 'number', unit: 'ms' },
			default: 600000,
		}
		expect(defaultLabel(n)).toBe('10m')
	})

	it('says a default in words inside the box, without a full stop', () => {
		const sentence: ConfigSettingDescriptor = {
			...toggle({}),
			control: { kind: 'text' },
			default: undefined,
			defaultText: "The conversation's own folder.",
		}
		expect(boxPlaceholder(sentence)).toBe("The conversation's own folder")
		const own: ConfigSettingDescriptor = {
			...sentence,
			control: { kind: 'text', placeholder: 'Inside the project' },
		}
		expect(boxPlaceholder(own)).toBe('Inside the project')
		const model: ConfigSettingDescriptor = {
			...sentence,
			control: { kind: 'model', placeholder: 'provider/model' },
			defaultText: 'the model for quick tasks',
		}
		expect(boxPlaceholder(model)).toBe('the model for quick tasks')
		expect(boxPlaceholder({ ...model, defaultText: undefined })).toBe('provider/model')
	})

	it('puts no line about a default or a range under a row with nothing saved', () => {
		const rows: ConfigSettingDescriptor[] = [
			{
				...toggle({}),
				path: 'workflow.maxConcurrency',
				section: 'agent',
				control: { kind: 'number', min: 1, max: 16 },
				defaultText: 'processors minus 2, at most 16',
			},
		]
		const view = readConfigSettingsView({ descriptors: rows, settings: [] })
		const html = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: configPlacement(view.descriptors[0] as ConfigSettingDescriptor).section,
				config: {
					view,
					errors: {},
					resets: {},
					change: async () => true,
					discard() {},
				} as unknown as ConfigSettingsControls,
			}),
		)
		expect(html).toContain('placeholder="processors minus 2, at most 16"')
		expect(html).not.toContain('Default:')
		expect(html).not.toContain('From 1 to 16.')
	})
})

describe('a row says its default, its choice help and when a change applies', () => {
	const select: ConfigSettingDescriptor = {
		...toggle({ path: 'a.b', label: 'Pick one' }),
		control: {
			kind: 'select',
			options: [
				{ value: 'x', label: 'Plain X', help: 'Does the X thing.' },
				{ value: 'y', label: 'Plain Y', help: 'Does the Y thing.' },
			],
		},
		default: 'x',
		appliesWhen: 'next-conversation',
	}

	it('draws options as words and keeps the saved value in the value attribute', () => {
		// Nothing saved: the closed box shows the default in words, and no value is sent for it.
		expect(chosen(page(viewOf([select])), 'Pick one')).toBe('Plain X')
		const saved = page(viewOf([select], [{ path: 'a.b', set: true, value: 'y' }]))
		expect(chosen(saved, 'Pick one')).toBe('Plain Y')
		expect(saved).toMatch(/<input[^>]*aria-hidden="true"[^>]*value="y"/)
		// The list marks which choice is the default and keeps each one's help with it.
		expect(
			defaultChoices(select.control.kind === 'select' ? select.control.options : [], 'x', 'y'),
		).toEqual([
			{ value: '', label: 'Plain X', help: 'Does the X thing.', isDefault: true },
			{ value: 'y', label: 'Plain Y', help: 'Does the Y thing.' },
		])
	})

	it('adds the help of the chosen option, and no default or apply line the page says elsewhere', () => {
		const out = page(viewOf([select]))
		// A choice's help is in the open list, not a line under the row.
		expect(out).not.toContain('Does the X thing.')
		// The default is marked inside the list, and a row that applies to new conversations carries
		// no sentence: the section note says it once.
		expect(out).not.toContain('Default: Plain X.')
		expect(out).not.toContain('Applies to new conversations')
		expect(out).not.toContain('settings-row-status')
		const chosen = page(viewOf([select], [{ path: 'a.b', set: true, value: 'y' }]))
		expect(chosen).not.toContain('Does the Y thing.')
	})

	it('draws an unset default-on switch as on', () => {
		const out = page(viewOf([toggle({ default: true, appliesWhen: 'next-start' })]))
		expect(out).toContain('aria-checked="true"')
		// A row that waits for a restart says so in a status line under its help.
		expect(out).toMatch(
			/<p[^>]*class="settings-row-status"[^>]*>Applies the next time Namzu starts\.<\/p>/,
		)
	})

	it('says nothing about timing for an engine that does not say', () => {
		expect(appliesLine(toggle({}))).toBe('')
	})
})

describe('the wire reader keeps the new fields and the old ones', () => {
	it('reads typed default, rules, apply time, option help and layer', () => {
		const read = readConfigSettingsView({
			file: '/f',
			descriptors: [
				{
					path: 'a',
					label: 'A',
					description: 'd',
					section: 'agent',
					control: { kind: 'select', options: [{ value: 'x', label: 'X', help: 'h' }] },
					default: 'x',
					defaultNote: 'n',
					defaultWhen: [{ path: 'b', is: 'non-empty', value: true }, { bad: 1 }],
					appliesWhen: 'next-start',
				},
				{
					path: 'c',
					label: 'C',
					description: 'd',
					section: 'agent',
					control: { kind: 'toggle' },
					default: { not: 'a value' },
					appliesWhen: 'sometime',
					defaultText: 'on',
				},
			],
			settings: [
				{ path: 'a', set: true, value: 'x', layer: 'project' },
				{ path: 'c', set: false, layer: 'nowhere' },
			],
		})
		const [a, c] = read.descriptors
		expect(a?.default).toBe('x')
		expect(a?.defaultNote).toBe('n')
		expect(a?.defaultWhen).toEqual([{ path: 'b', is: 'non-empty', value: true }])
		expect(a?.appliesWhen).toBe('next-start')
		expect(a?.control).toEqual({ kind: 'select', options: [{ value: 'x', label: 'X', help: 'h' }] })
		expect(c?.default).toBeUndefined()
		expect(c?.appliesWhen).toBeUndefined()
		expect(c?.defaultText).toBe('on')
		expect(read.settings[0]?.layer).toBe('project')
		expect(read.settings[1]?.layer).toBeUndefined()
	})
})
