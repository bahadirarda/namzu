import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The renderer draws text at seven sizes and three weights, all defined once in theme.css. This test
// reads every stylesheet and every component and fails when a size or a weight is added off the scale,
// so the scale cannot drift one literal at a time.

const dir = fileURLToPath(new URL('.', import.meta.url))

function files(root: string, ext: RegExp): string[] {
	const out: string[] = []
	for (const name of readdirSync(root)) {
		const path = join(root, name)
		if (statSync(path).isDirectory()) out.push(...files(path, ext))
		else if (ext.test(name) && !name.endsWith('.test.ts')) out.push(path)
	}
	return out
}

type Declaration = { file: string; selector: string; prop: string; value: string }

/** Every declaration of a stylesheet with the selector it sits under; at-rule preludes are skipped. */
function declarations(file: string): Declaration[] {
	const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
	const out: Declaration[] = []
	const stack: string[] = []
	let buffer = ''
	let depth = 0
	const flush = () => {
		const colon = buffer.indexOf(':')
		if (colon > 0 && stack.length > 0) {
			out.push({
				file: file.slice(dir.length),
				selector: stack.includes('@font-face')
					? '@font-face'
					: ([...stack].reverse().find((s) => !s.startsWith('@')) ?? ''),
				prop: buffer.slice(0, colon).trim(),
				value: buffer.slice(colon + 1).trim(),
			})
		}
		buffer = ''
	}
	for (const ch of css) {
		if (ch === '(') depth++
		if (ch === ')') depth--
		if (depth === 0 && ch === '{') {
			stack.push(buffer.trim().replace(/\s+/g, ' '))
			buffer = ''
		} else if (depth === 0 && ch === '}') {
			flush()
			stack.pop()
		} else if (depth === 0 && ch === ';') flush()
		else buffer += ch
	}
	return out
}

const all = files(dir, /\.css$/).flatMap(declarations)

const SCALE_PX = new Set(['12px', '13px', '14px', '15px', '17px', '20px', '28px'])
const TOKEN =
	/^var\(--(text-(caption|small|interface|reading|heading|title|display)|font-size-code)\)$/
const RELATIVE = /^(0\.9em|1em|inherit|initial|unset)$/

/** The sizes kept off the scale, each with the reason it cannot move. */
const SIZE_ALLOW: { file: string; selector: RegExp; reason: string }[] = [
	{
		file: 'style.css',
		selector: /^\.namzu-wordmark|^\.sidebar \.namzu-wordmark/,
		reason: 'The pixel wordmark is drawn from block characters; its size sets its pixel grid.',
	},
	{
		file: 'composer.css',
		selector: /namzu-wordmark/,
		reason: 'The wordmark inside a 16 px mark is sized to the mark, not to text.',
	},
	{
		file: 'mini.css',
		selector: /namzu-wordmark/,
		reason: 'The wordmark inside the mini window’s round mark is sized to the mark, not to text.',
	},
	{
		file: 'conversation-tabs.css',
		selector: /namzu-wordmark/,
		reason: 'The wordmark inside a tab mark is sized to the mark, not to text.',
	},
	{
		file: 'terminal-pane.css',
		selector: /namzu-wordmark/,
		reason: 'The wordmark inside a terminal mark is sized to the mark, not to text.',
	},
	{
		file: 'theme.css',
		selector: /^:root$/,
		reason:
			'The root size is the rem base (16 px) that every rem length in the renderer is measured from.',
	},
]

const allowed = (d: Declaration, list: { file: string; selector: RegExp }[]) =>
	list.some((a) => a.file === d.file && a.selector.test(d.selector))

describe('type scale', () => {
	it('finds the declarations it checks', () => {
		expect(all.filter((d) => d.prop === 'font-size').length).toBeGreaterThan(200)
		expect(all.filter((d) => d.prop === 'font-weight').length).toBeGreaterThan(100)
	})

	it('defines the seven sizes and three weights once, in theme.css', () => {
		const theme = new Map(
			all
				.filter((d) => d.file === 'theme.css' && d.selector === ':root')
				.map((d) => [d.prop, d.value]),
		)
		const sizes: [string, string, string][] = [
			['caption', '12px', '16px'],
			['small', '13px', '18px'],
			['interface', '14px', '20px'],
			['reading', '15px', '22px'],
			['heading', '17px', '24px'],
			['title', '20px', '28px'],
			['display', '28px', '36px'],
		]
		for (const [name, size, leading] of sizes) {
			expect(theme.get(`--text-${name}`), name).toBe(size)
			expect(theme.get(`--leading-${name}`), name).toBe(leading)
		}
		expect(theme.get('--weight-text')).toBe('400')
		expect(theme.get('--weight-control')).toBe('500')
		expect(theme.get('--weight-strong')).toBe('600')
	})

	it('keeps code at 13/20 and the diff viewer on the code size', () => {
		const theme = new Map(all.filter((d) => d.file === 'theme.css').map((d) => [d.prop, d.value]))
		expect(theme.get('--font-size-code')).toBe('13px')
		expect(theme.get('--leading-code')).toBe('20px')
		expect(theme.get('--diffs-font-size')).toBe('var(--font-size-code)')
	})

	it('draws every font-size from a token or a value of the scale', () => {
		const bad = all
			.filter((d) => d.prop === 'font-size')
			.filter((d) => !TOKEN.test(d.value) && !SCALE_PX.has(d.value) && !RELATIVE.test(d.value))
			.filter((d) => !allowed(d, SIZE_ALLOW))
			.map((d) => `${d.file}: ${d.selector} { font-size: ${d.value} }`)
		expect(bad).toEqual([])
	})

	it('writes no size inside the font shorthand', () => {
		const bad = all
			.filter((d) => d.prop === 'font' && !/^inherit$/.test(d.value))
			.map((d) => `${d.file}: ${d.selector} { font: ${d.value} }`)
		expect(bad).toEqual([])
	})

	it('has no weight above strong (600)', () => {
		const bad = all
			// A shipped face declares the range of weights its file can draw, not a weight the app uses.
			.filter((d) => d.prop === 'font-weight' && d.selector !== '@font-face')
			.filter((d) => {
				if (/^var\(--weight-(text|control|strong)\)$|^inherit$/.test(d.value)) return false
				const n = Number(d.value)
				return !(Number.isFinite(n) && n <= 600)
			})
			.map((d) => `${d.file}: ${d.selector} { font-weight: ${d.value} }`)
		expect(bad).toEqual([])
	})

	it('has no bold or off-scale size class in a component', () => {
		const bad: string[] = []
		for (const file of files(dir, /\.tsx$/)) {
			const text = readFileSync(file, 'utf8')
			for (const m of text.matchAll(/\b(font-(bold|extrabold|black)|text-\[\d[\d.]*(px|rem)\])/g)) {
				bad.push(`${file.slice(dir.length)}: ${m[0]}`)
			}
		}
		expect(bad).toEqual([])
	})

	it('holds the width of the durations and times in the transcript', () => {
		const tabular = all.filter(
			(d) => d.prop === 'font-variant-numeric' && d.value === 'tabular-nums',
		)
		const selectors = tabular.flatMap((d) => d.selector.split(',').map((s) => s.trim()))
		for (const name of ['.transcript-phase-text', '.transcript-date-separator', '.message-time']) {
			expect(selectors).toContain(name)
		}
	})
})

// The display face (Geist Pixel, shape Square) is declared and drawn nowhere: the home heading, its
// one place, is in the serif face. Its token and face are named in theme.css alone.
const DISPLAY_USE = /--font-display|Geist Pixel/

describe('the display face', () => {
	const uses = all.filter((d) => DISPLAY_USE.test(d.prop) || DISPLAY_USE.test(d.value))

	it('is named only in theme.css', () => {
		expect(uses.length).toBeGreaterThan(2)
		const bad = uses
			.filter(
				(d) =>
					!(
						d.file === 'theme.css' &&
						/^:root$|^:root\[data-interface-font="system"\]$|^@font-face$/.test(d.selector)
					),
			)
			.map((d) => `${d.file}: ${d.selector} { ${d.prop}: ${d.value} }`)
		expect(bad).toEqual([])
	})

	it('is never named in a component, which would style it with no size to check', () => {
		const bad = files(dir, /\.tsx?$/)
			.filter((file) => DISPLAY_USE.test(readFileSync(file, 'utf8')))
			.map((file) => file.slice(dir.length))
		expect(bad).toEqual([])
	})

	it('falls back to the interface face, and to the device font with the setting', () => {
		const theme = new Map(
			all
				.filter((d) => d.file === 'theme.css' && d.selector === ':root')
				.map((d) => [d.prop, d.value]),
		)
		expect(theme.get('--font-display-app')).toBe('"Geist Pixel", var(--font-sans-app)')
		expect(theme.get('--font-display')).toBe('var(--font-display-app)')
		const system = all.find(
			(d) =>
				d.file === 'theme.css' &&
				d.selector === ':root[data-interface-font="system"]' &&
				d.prop === '--font-display',
		)
		expect(system?.value).toBe('var(--font-sans-system)')
	})
})

// The serif face (Geist Serif) draws the word Namzu at the top of the sidebar (at the title size), the
// heading of a new conversation, the titles of Customize and Scheduled and the headings of a document
// page. It is named in a stylesheet only where this
// list allows, and never in a component.
describe('the serif face', () => {
	const SERIF_USE = /--font-brand|--font-document|--font-serif-system|Geist Serif/
	const uses = all.filter((d) => SERIF_USE.test(d.prop) || SERIF_USE.test(d.value))
	const DOCUMENT_HEADINGS =
		/^\.document-page-sheet \.document-markdown h[1-4](, \.document-page-sheet \.document-markdown h[1-4])*$/

	it('is named only in theme.css, on the sidebar wordmark, the home heading, the Customize, Scheduled and Library titles, the document headings and the new-project heading', () => {
		const bad = uses
			.filter(
				(d) =>
					!(
						(d.file === 'theme.css' &&
							/^:root$|^:root\[data-interface-font="system"\]$|^@font-face$/.test(d.selector)) ||
						(d.file === 'style.css' && d.selector === '.sidebar-wordmark') ||
						(d.file === 'home-screen.css' && d.selector === '.home-heading') ||
						(d.file === 'customize-page.css' && d.selector === '.customize-title') ||
						(d.file === 'projects-page.css' && d.selector === '.projects-title') ||
						(d.file === 'library-page.css' && d.selector === '.made-files-title') ||
						(d.file === 'schedule-page.css' &&
							(d.selector === '.schedule-title' || d.selector === '.schedule-detail-copy h2')) ||
						(d.file === 'document-page.css' && DOCUMENT_HEADINGS.test(d.selector)) ||
						// Owner design: the new-project screen's heading is a serif title.
						(d.file === 'new-project-screen.css' && d.selector === '.new-project-heading')
					),
			)
			.map((d) => `${d.file}: ${d.selector} { ${d.prop}: ${d.value} }`)
		expect(uses.some((d) => d.selector === '.sidebar-wordmark')).toBe(true)
		expect(uses.some((d) => d.selector === '.customize-title')).toBe(true)
		expect(uses.some((d) => d.file === 'document-page.css')).toBe(true)
		expect(bad).toEqual([])
	})

	it('is never named in a component', () => {
		const bad = files(dir, /\.tsx?$/)
			.filter((file) => !file.endsWith('type-scale.test.ts') && !file.endsWith('typeface.test.ts'))
			.filter((file) => SERIF_USE.test(readFileSync(file, 'utf8')))
			.map((file) => file.slice(dir.length))
		expect(bad).toEqual([])
	})

	it('draws the sidebar word at the title size, in the text colour', () => {
		const rule = all.filter((d) => d.file === 'style.css' && d.selector === '.sidebar-wordmark')
		const get = (prop: string) => rule.find((d) => d.prop === prop)?.value
		expect(get('font-size')).toBe('var(--text-title)')
		expect(get('font-weight')).toBe('400')
		expect(get('color')).toBe('var(--foreground)')
	})

	it('draws the home heading as the sidebar word is drawn, at the display or the title size', () => {
		const get = (file: string, selector: string, prop: string) =>
			all.find((d) => d.file === file && d.selector === selector && d.prop === prop)?.value
		for (const prop of ['font-family', 'letter-spacing'])
			expect(get('home-screen.css', '.home-heading', prop), prop).toBe(
				get('style.css', '.sidebar-wordmark', prop),
			)
		expect(get('home-screen.css', '.home-heading', 'font-weight')).toBe('var(--weight-text)')
		expect(get('home-screen.css', '.home-heading', 'font-size')).toBe('var(--text-display)')
		expect(get('home-screen.css', '.home-above[data-compact] .home-heading', 'font-size')).toBe(
			'var(--text-title)',
		)
		expect(
			get(
				'home-screen.css',
				'.home-heading .home-heading-name[data-face="interface"]',
				'font-family',
			),
		).toBe('var(--font-sans)')
	})

	it('is drawn only at weights 400 and 500, which the variable file covers', () => {
		const weights = all
			.filter((d) => d.prop === 'font-weight')
			.filter(
				(d) =>
					[
						'.sidebar-wordmark',
						'.customize-title',
						'.schedule-title',
						'.schedule-detail-copy h2',
					].includes(d.selector) ||
					(d.file === 'document-page.css' && DOCUMENT_HEADINGS.test(d.selector)),
			)
			.map((d) => d.value)
		expect(new Set(weights)).toEqual(new Set(['400', 'var(--weight-control)']))
	})
})
