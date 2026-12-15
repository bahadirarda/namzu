import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DefaultButton } from './default-button.js'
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

	it('is drawn only while the value differs from its default', () => {
		expect(reset(true)).toBe('')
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
	it('is dimmed to 64% and carries the reason as its tooltip', () => {
		const out = html(
			createElement(Row, { id: 'm', label: 'M', managed: 'Set by your administrator.' }),
		)
		expect(out).toContain('data-managed')
		expect(out).toContain('title="Set by your administrator."')
		expect(css).toMatch(/\.settings-row\[data-managed\] \{\s*opacity: 0\.64/)
		expect(html(createElement(Row, { id: 'n', label: 'N' }))).not.toContain('data-managed')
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
