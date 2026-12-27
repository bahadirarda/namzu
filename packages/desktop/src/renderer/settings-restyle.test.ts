import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_DESKTOP_SETTINGS } from '../shared/settings-protocol.js'
import { DefaultButton } from './default-button.js'
import { ProjectGroup } from './project-settings-group.js'
import { type LandingHost, type LandingRow, domLanding, landOnSetting } from './settings-landing.js'
import { GeneralSection, POWERSHELL_NOTE, TerminalSettings } from './settings-page.js'
import {
	type PulseTarget,
	ROW_PULSE_MS,
	Row,
	SegmentedControl,
	SettingsCard,
	pulseRow,
} from './settings-row.js'

const dir = fileURLToPath(new URL('.', import.meta.url))
const css = readFileSync(join(dir, 'settings-page.css'), 'utf8')
const theme = readFileSync(join(dir, 'theme.css'), 'utf8')
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

describe('a group of rows sits in one card', () => {
	it('draws every row of the group inside one card element, the title outside', () => {
		const out = html(
			createElement(
				'div',
				null,
				createElement('h2', { className: 'settings-section-title' }, 'Group'),
				createElement(
					SettingsCard,
					null,
					createElement(Row, { id: 'a', label: 'A' }),
					createElement(Row, { id: 'b', label: 'B' }),
				),
			),
		)
		const card = out.slice(out.indexOf('<div class="settings-card"'))
		expect(out.indexOf('settings-section-title')).toBeLessThan(out.indexOf('settings-card'))
		expect(card).toContain('id="setting-a"')
		expect(card).toContain('id="setting-b"')
		expect(out.match(/class="settings-card"/g)?.length).toBe(1)
	})

	it('measures the card as the design says', () => {
		const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(theme)?.[1]?.trim()
		expect(token('--settings-card-radius')).toBe('12px')
		expect(token('--settings-card-border')).toContain('60%')
		expect(token('--settings-card-bg')).toContain('40%')
		expect(token('--settings-card-divider')).toContain('50%')
		expect(token('--settings-group-before')).toBe('32px')
		expect(token('--settings-group-after')).toBe('10px')
		expect(css).toMatch(/\.settings-card \.settings-row \{[^}]*border-top: 1px solid/)
	})
})

describe('the reset icon', () => {
	const reset = (idle: boolean) =>
		html(
			createElement(DefaultButton, {
				label: 'Fast mode',
				defaultText: 'Off',
				idle,
				onClick: () => {},
			}),
		)

	it('is drawn only while the value differs from its default, and its 20 px place stays reserved', () => {
		expect(reset(true)).not.toContain('settings-reset')
		expect(reset(true)).toContain('settings-default-slot')
		expect(css).toMatch(
			/\.settings-default-slot \{[^}]*width: 20px;[^}]*height: 20px;[^}]*visibility: hidden/,
		)
		const shown = reset(false)
		expect(shown).toContain('settings-reset')
		expect(shown).toContain('aria-label="Use the default for Fast mode"')
		expect(shown).toContain('title="Back to default · Off"')
	})

	it('puts the value back when pressed', () => {
		const onClick = vi.fn()
		const tree = DefaultButton({ label: 'x', idle: false, onClick }) as {
			props: { onClick: () => void }
		}
		tree.props.onClick()
		expect(onClick).toHaveBeenCalledTimes(1)
	})

	it('is 20 px', () => {
		expect(css).toMatch(/\.settings-reset \{[^}]*width: 20px;[^}]*height: 20px/)
	})
})

describe('a managed row', () => {
	const out = html(
		createElement(Row, {
			id: 'm',
			label: 'M',
			description: 'Help.',
			managed: 'Set by your administrator.',
		}),
	)

	it('dims only the control to 64%, so the muted text keeps its contrast', () => {
		expect(out).toContain('data-managed')
		expect(css).toMatch(/\.settings-row\[data-managed\] \.settings-row-control \{\s*opacity: 0\.64/)
		expect(css).not.toMatch(/\.settings-row\[data-managed\] \{[^}]*opacity/)
		expect(html(createElement(Row, { id: 'n', label: 'N' }))).not.toContain('data-managed')
	})

	it('says why in a visible line that the row is described by, not only a tooltip', () => {
		expect(out).toMatch(
			/<p id="setting-m-managed"[^>]*data-settings-managed[^>]*>Set by your administrator\./,
		)
		expect(out).toContain('aria-describedby="setting-m-managed"')
		expect(out).toContain('aria-labelledby="setting-m-label"')
		expect(html(createElement(Row, { id: 'n', label: 'N' }))).not.toContain('aria-describedby')
	})
})

describe('the card does not clip', () => {
	it('has no overflow rule and rounds its first and last rows instead', () => {
		expect(/\.settings-card \{([^}]*)\}/.exec(css)?.[1]).not.toMatch(/overflow\s*:/)
		expect(css).toMatch(
			/\.settings-card > :first-child,\s*\.settings-card > :first-child > \.settings-row:first-child \{[^}]*border-top-left-radius/,
		)
		expect(css).toMatch(
			/\.settings-card > :last-child,\s*\.settings-card > :last-child > \.settings-row:last-child \{[^}]*border-bottom-right-radius/,
		)
	})
})

describe('the Terminal shell row', () => {
	const controls = (value?: string) => ({
		settings:
			value === undefined ? undefined : { ...DEFAULT_DESKTOP_SETTINGS, terminalShell: value },
		error: '',
		change: async () => {},
		confirmation: undefined,
		confirm: async () => {},
		dismiss: () => {},
	})
	const render = (shells: { value: string; label: string }[], value?: string) =>
		html(
			createElement(TerminalSettings, {
				settings: controls(value) as unknown as Parameters<typeof TerminalSettings>[0]['settings'],
				shells,
			}),
		)
	const few = [
		{ value: 'auto', label: 'Automatic' },
		{ value: 'powershell', label: 'PowerShell' },
	]
	const many = [
		...few,
		{ value: 'cmd', label: 'Command Prompt' },
		{ value: 'wsl', label: 'WSL' },
		{ value: 'bash', label: 'Git Bash' },
	]

	it('notes the PowerShell Turkish-capitals hint beside the segmented choice', () => {
		expect(render(few, 'auto')).toContain(POWERSHELL_NOTE)
		expect(render([few[0], { value: 'cmd', label: 'Command Prompt' }], 'auto')).not.toContain(
			POWERSHELL_NOTE,
		)
	})

	it('notes it beside the drop-down too', () => {
		const out = render(many, 'auto')
		expect(out).toMatch(/<button[^>]*role="combobox"/)
		expect(out).toContain(POWERSHELL_NOTE)
	})

	it('offers "Choose a shell" in the drop-down only while nothing is stored', () => {
		expect(render(many, undefined)).toContain('Choose a shell')
		expect(render(many, 'auto')).not.toContain('Choose a shell')
	})
})

describe('the startup choice before the settings are known', () => {
	it('shows no selection and is disabled instead of casting undefined', () => {
		const out = html(
			createElement(GeneralSection, {
				settings: { settings: undefined } as unknown as Parameters<
					typeof GeneralSection
				>[0]['settings'],
			} as unknown as Parameters<typeof GeneralSection>[0]),
		)
		expect(out).not.toContain('checked=""')
		expect(out).toContain('<fieldset class="settings-segmented" disabled=""')
	})
})

describe('a search landing', () => {
	it('locates the control of a row, a button included', () => {
		const querySelector = vi.fn()
		vi.stubGlobal('document', { getElementById: () => ({ querySelector, closest: () => null }) })
		try {
			domLanding().rowFor('theme')?.firstControl()
			expect(querySelector).toHaveBeenCalledWith(expect.stringContaining('button:not(:disabled)'))
		} finally {
			vi.unstubAllGlobals()
		}
	})

	// .changeset/desktop-settings-show-what-acts.md: search still opens a row folded under Advanced.
	it('opens the Advanced fold a row is under before landing on it', () => {
		const fold = { open: false }
		const closest = vi.fn(() => fold)
		vi.stubGlobal('document', { getElementById: () => ({ closest, querySelector: vi.fn() }) })
		try {
			domLanding().rowFor('cfg-compaction-strategy')
			expect(closest).toHaveBeenCalledWith('details.settings-advanced')
			expect(fold.open).toBe(true)
		} finally {
			vi.unstubAllGlobals()
		}
	})

	function host() {
		const attrs: string[] = []
		let lost = true
		const timers: { run: () => void; ms: number; live: boolean }[] = []
		const row: LandingRow = {
			tabIndex: 0,
			setAttribute: (name) => void attrs.push(`+${name}`),
			removeAttribute: (name) => void attrs.push(`-${name}`),
			getBoundingClientRect: () => ({ top: 500, height: 40 }),
			firstControl: () => ({ focus: () => {} }),
			focus: () => {},
		}
		const h: LandingHost = {
			rowFor: () => row,
			focusLost: () => lost,
			setTimer: (run, ms) => {
				const t = { run, ms, live: true }
				timers.push(t)
				return t
			},
			clearTimer: (t) => {
				;(t as { live: boolean }).live = false
			},
			watch: () => null,
		}
		return {
			h,
			attrs,
			timers,
			setLost: (v: boolean) => {
				lost = v
			},
		}
	}
	const column = { scrollTop: 0, getBoundingClientRect: () => ({ top: 100, height: 400 }) }

	it('pulses the row once however many times the landing repeats, and scrolls the column to it', () => {
		const { h, attrs, timers } = host()
		landOnSetting('x', column, h)
		// Every settle timer (60, 200, 600 ms) lands again while the focus is lost.
		for (const t of timers.filter((t) => t.ms < 1000)) t.run()
		expect(attrs.filter((a) => a === '+data-pulse')).toHaveLength(1)
		expect(column.scrollTop).toBeGreaterThan(0)
	})

	it('pulses again on a new landing, and stops the pulse when left', () => {
		const { h, attrs } = host()
		const stop = landOnSetting('x', column, h)
		stop()
		expect(attrs.at(-1)).toBe('-data-pulse')
		landOnSetting('x', column, h)
		expect(attrs.filter((a) => a === '+data-pulse')).toHaveLength(2)
	})
})

describe('row help', () => {
	it('shows the explanation in view, with no button, beside the status and managed reasons', () => {
		const out = html(
			createElement(Row, {
				id: 'colour',
				label: 'Colour',
				description: 'About this colour.',
				managed: 'Set by your administrator.',
				badge: { text: 'After restart', sentence: 'Applies after restart.' },
			}),
		)
		expect(out).not.toContain('<button')
		expect(out).not.toContain('aria-expanded')
		expect(out).toContain('<p>About this colour.</p>')
		expect(out).toContain('data-settings-managed="true">Set by your administrator.</p>')
		expect(out).toContain('data-settings-status="true">Applies after restart.</p>')
	})
})

describe('a row that waits for a restart', () => {
	it('says so in a status line under its help', () => {
		const out = html(
			createElement(Row, {
				id: 's',
				label: 'S',
				description: 'Help.',
				badge: { text: 'After restart', sentence: 'Applies the next time Namzu starts.' },
			}),
		)
		expect(out).toContain('data-settings-status')
		expect(out.indexOf('Help.')).toBeLessThan(out.indexOf('Applies the next time Namzu starts.'))
	})
})

describe('the segmented toggle', () => {
	const options = [
		{ value: 'a', label: 'One' },
		{ value: 'b', label: 'Two' },
	] as const
	const out = html(
		createElement(SegmentedControl<'a' | 'b'>, {
			label: 'Pick',
			value: 'b',
			options,
			onChange: () => {},
		}),
	)

	it('is a radio group: one name, the chosen one checked, so the arrow keys and a click both work', () => {
		const names = new Set([...out.matchAll(/<input[^>]*name="([^"]+)"/g)].map((m) => m[1]))
		expect(names.size).toBe(1)
		expect(out.match(/type="radio"/g)?.length).toBe(2)
		const inputs = out.match(/<input[^>]*>/g) ?? []
		const chosen = inputs.filter((tag) => tag.includes('checked=""'))
		expect(chosen).toHaveLength(1)
		expect(chosen[0]).toContain('value="b"')
		expect(out).toContain('<legend class="sr-only">Pick</legend>')
	})

	it('lifts the chosen item with a fill and a shadow, and draws no border for it or for focus', () => {
		const rule = (selector: string) =>
			new RegExp(`${selector.replace(/[()[\]:.]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
		const chosen = rule('.settings-segment:has(input:checked)')
		expect(chosen).toContain('background:')
		expect(chosen).toContain('box-shadow: var(--shadow-lift)')
		expect(chosen).not.toMatch(/border|outline/)
		const focus = rule('.settings-segment:has(input:focus-visible)')
		expect(focus).toContain('--focus-tint')
		expect(focus).not.toMatch(/border|outline|--ring/)
		expect(rule('.settings-segmented')).toMatch(/border: 0/)
	})

	it('is 28 px high with 24 px items', () => {
		expect(css).toMatch(/\.settings-segmented \{[^}]*height: var\(--settings-control-height\)/)
		expect(css).toMatch(/\.settings-segmented \{[^}]*padding: 2px/)
	})
})

describe('the search jump pulse', () => {
	function target() {
		const attrs = new Set<string>()
		const row: PulseTarget = {
			setAttribute: (name) => void attrs.add(name),
			removeAttribute: (name) => void attrs.delete(name),
		}
		return { row, attrs }
	}

	it('marks the row for two beats and then clears it', () => {
		vi.useFakeTimers()
		try {
			const { row, attrs } = target()
			pulseRow(row)
			expect(attrs.has('data-pulse')).toBe(true)
			vi.advanceTimersByTime(ROW_PULSE_MS - 1)
			expect(attrs.has('data-pulse')).toBe(true)
			vi.advanceTimersByTime(1)
			expect(attrs.has('data-pulse')).toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})

	it('stops early when asked', () => {
		vi.useFakeTimers()
		try {
			const { row, attrs } = target()
			pulseRow(row)()
			expect(attrs.has('data-pulse')).toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})

	it('is two 650 ms beats of the soft tint, never a ring, and off under reduced motion', () => {
		expect(ROW_PULSE_MS).toBe(2 * 650)
		expect(css).toMatch(
			/\.settings-row\[data-pulse\] \{\s*animation: settings-row-pulse 650ms [^;]* 2;/,
		)
		const frames = /@keyframes settings-row-pulse \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
		expect(frames).toContain('--focus-tint')
		expect(frames).not.toMatch(/outline|box-shadow|border/)
		expect(css).toMatch(
			/\[data-motion="full"\]\) \.settings-row\[data-pulse\] \{\s*animation: none/,
		)
	})
})

describe('a Project settings group', () => {
	it('draws its title outside the card and its controls inside the same card as Settings', () => {
		const out = html(
			createElement(
				ProjectGroup,
				{ id: 'g', title: 'Title', description: 'Line.' },
				createElement('p', null, 'Inside'),
			),
		)
		expect(out.indexOf('Title')).toBeLessThan(out.indexOf('class="settings-card"'))
		expect(out.indexOf('Line.')).toBeLessThan(out.indexOf('class="settings-card"'))
		expect(out.indexOf('class="settings-card"')).toBeLessThan(out.indexOf('Inside'))
		expect(out).toContain('project-settings-card-body')
		expect(html(createElement(ProjectGroup, { id: 'g', title: 'T' }))).not.toContain(
			'settings-card',
		)
	})
})

describe('the first heading of a page stands where the title block leaves it', () => {
	// The margin comes off in the rule that already takes it off, for the two headings that are
	// not the section's own first child.
	const zeroed = (sheet: string, selector: string) =>
		sheet
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.split('}')
			.filter((rule) => /\{\s*margin-top: 0;\s*$/.test(rule))
			.some((rule) =>
				rule
					.slice(0, rule.indexOf('{'))
					.split(',')
					.some((part) => part.replace(/\s+/g, ' ').trim() === selector),
			)

	it('takes the margin off Providers inside its wrapper and Hooks after the empty anchor', () => {
		expect(
			zeroed(
				readFileSync(join(dir, 'settings-dialog.css'), 'utf8'),
				'.settings-section > .models-section:first-child > .settings-section-header:first-child',
			),
		).toBe(true)
		expect(
			zeroed(
				css,
				'.settings-section > #setting-plugins-manage:first-child + .settings-section-title',
			),
		).toBe(true)
	})
})
