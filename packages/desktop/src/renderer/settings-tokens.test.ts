import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Settings and the search overlay read one set of tokens from theme.css. This test fails when a token
// changes its number, when a rule stops reading its token, and when a selection control goes back to lime.

const dir = fileURLToPath(new URL('.', import.meta.url))
const read = (name: string) => readFileSync(join(dir, name), 'utf8')
const theme = read('theme.css')
const settings = read('settings-page.css')
const palette = read('command-palette.css')

const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(theme)?.[1]?.trim()

describe('settings and search overlay tokens', () => {
	it('holds the numbers they are measured by', () => {
		const want: Record<string, string> = {
			'--settings-dialog-width': '1024px',
			'--settings-dialog-height': '761px',
			'--settings-dialog-margin-x': '128px',
			'--settings-dialog-margin-y': '36px',
			'--settings-dialog-title-height': '44px',
			'--settings-dialog-close-size': '28px',
			'--settings-dialog-close-inset': '8px',
			'--settings-nav-width': '211px',
			'--settings-scrim': 'color-mix(in srgb, black 52%, transparent)',
			'--settings-search-height': '28px',
			'--settings-search-radius': '8px',
			'--settings-group-before': '32px',
			'--settings-group-after': '10px',
			'--settings-card-radius': '12px',
			'--settings-row-padding-x': '16px',
			'--settings-row-gap': '32px',
			'--settings-title-after': '16px',
			'--settings-row-padding': '12px',
			'--settings-control-height': '28px',
			'--settings-control-radius': '8px',
			'--settings-switch-width': '36px',
			'--settings-switch-height': '20px',
			'--settings-switch-knob': '16px',
			'--settings-switch-inset': '2px',
			'--palette-width': '672px',
			'--palette-height': '584px',
			'--palette-drop': '18px',
			'--palette-radius': '16px',
			'--palette-input-top': '18px',
			'--palette-input-height': '33px',
			'--palette-side': '24px',
			'--palette-list-inset': '10px',
			'--palette-row-height': '36px',
			'--palette-row-radius': '8px',
			'--palette-row-inset': '12px',
			'--palette-footer-height': '42px',
			'--palette-key-height': '18px',
			'--palette-key-radius': '4px',
		}
		for (const [name, value] of Object.entries(want)) expect(token(name), name).toBe(value)
		expect(token('--settings-column-width')).toBe('var(--frame-column-width)')
		// The window has the corners of every dialog, from the one token.
		expect(token('--settings-dialog-radius')).toBeUndefined()
		expect(settings).toContain('border-radius: var(--dialog-radius)')
	})

	it('reads them in the rules', () => {
		for (const t of [
			'--settings-column-width',
			'--settings-row-padding',
			'--settings-switch-width',
			'--settings-control-height',
			'--settings-search-height',
			'--settings-dialog-width',
			'--settings-dialog-height',
			'--settings-dialog-title-height',
			'--settings-nav-width',
			'--settings-scrim',
		])
			expect(settings, t).toContain(`var(${t})`)
		for (const t of [
			'--palette-width',
			'--palette-height',
			'--palette-row-height',
			'--palette-footer-height',
			'--palette-key-height',
			'--palette-drop',
		])
			expect(palette, t).toContain(`var(${t})`)
	})

	it('draws selection controls in the text colour, not lime', () => {
		const controls = settings.slice(
			settings.indexOf('.settings-switch {'),
			settings.indexOf('.settings-choices {'),
		)
		expect(controls).not.toMatch(/var\(--primary\)|accent-color/)
		expect(settings).toMatch(/\.settings-switch:checked \{\s*background: var\(--foreground\)/)
	})

	// Every row keeps its project and keys in sight (.changeset/search-rows-readable.md).
	it('shows the hints of every row, not only the highlighted one', () => {
		expect(palette).not.toMatch(/\.command-palette-(meta|shortcut)\b[^{}]*\{[^}]*display: none/)
		expect(palette).not.toContain('[data-highlighted] .command-palette-shortcut')
		// A long project name gives way before the date does.
		const day = /\.command-palette-meta \{[^}]*grid-template-columns: ([^;]+);/.exec(palette)
		expect(day?.[1]).toBe('minmax(0, max-content) max-content')
	})

	it('keeps the control on the first line of a row that has content under it', () => {
		const rule = /\.settings-row\[data-below\]\s*\{([^}]*)\}/.exec(settings)?.[1] ?? ''
		expect(rule).toContain('display: grid')
		expect(rule).not.toContain('flex-wrap')
		expect(/\.settings-row-below\s*\{[^}]*grid-column:\s*1 \/ -1/.test(settings)).toBe(true)
	})
})
