/**
 * The copy, edit and resume pickers draw their key line on one row and keep
 * the key that leaves, at the widths a person's terminal really has. The resume
 * picker has a second line under it, for what can be done with the highlighted
 * row without opening it; that one is a single row too.
 *
 * Found in a real terminal: at 40 columns the edit picker lost `enter` and
 * `esc` altogether and the copy picker wrapped `esc cancel` onto a second row
 * (the width it fitted to ignored the host's inset).
 */

import { Box } from 'ink'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'

import { CopyPicker } from '../CopyPicker.js'
import { ResumePicker } from '../ResumePicker.js'
import { RewindPicker } from '../RewindPicker.js'
import { buildRewindRows, openRewind } from '../rewind.js'
import { renderToScreen } from './support/screen.js'

/** Picker, its drawing, the choosing key, and how the line under the key line begins, if any. */
const pickers: readonly (readonly [string, () => ReactNode, RegExp, RegExp | null])[] = [
	[
		'copy',
		() => (
			<CopyPicker
				targets={[{ kind: 'response', label: 'Latest response', text: 'hello' } as any]}
				selected={0}
			/>
		),
		/enter/,
		null,
	],
	[
		'rewind',
		() => (
			<RewindPicker
				rows={buildRewindRows(
					[{ userOrdinal: 1, displayText: 'first', message: { role: 'user' } } as any],
					undefined,
					[],
				)}
				state={openRewind(2)}
				options={[]}
				checkpointing={false}
				now={0}
			/>
		),
		/enter/,
		null,
	],
	[
		'resume',
		() => (
			<ResumePicker
				conversations={[
					{
						id: 'a',
						title: 'T',
						named: true,
						updatedAt: new Date(0).toISOString(),
						count: 1,
					} as any,
				]}
				selected={0}
			/>
		),
		/enter/,
		/^\s*│\s*ctrl\+t (transcript|preview)/,
	],
]

describe.each(pickers)('the %s picker key line', (_name, picker, enter, under) => {
	it.each([40, 50, 60, 80, 116, 160])(
		'is one row with enter and esc at %i columns',
		async (cols) => {
			const screen = await renderToScreen(<Box paddingX={1}>{picker()}</Box>, { cols, rows: 24 })
			try {
				await screen.waitForRender()
				const view = screen.viewport().filter((line) => line.trim() !== '')
				const text = view.join('\n')
				const bottom = view.findIndex((line) => line.includes('╰'))
				expect(bottom, text).toBeGreaterThan(0)
				const key = view[bottom - (under ? 2 : 1)] ?? ''
				// The second line begins on the row above the border, so it did not wrap.
				if (under) {
					const last = view[bottom - 1] ?? ''
					expect(last, text).toMatch(under)
					expect(last.replace(/[│\s]+$/, ''), text).not.toMatch(/[·]\s*$/)
				}
				// The key row holds the choosing key and the leaving one, so it did not
				// wrap either.
				expect(key, text).toMatch(enter)
				expect(key, text).toMatch(/\besc\b/)
				expect(key.replace(/[│\s]+$/, ''), text).not.toMatch(/[·]\s*$/)
			} finally {
				await screen.unmount()
			}
		},
	)
})

describe('the resume picker key line keeps the rename key reachable', () => {
	it.each([60, 80])('names rename at %i columns', async (cols) => {
		const screen = await renderToScreen(
			<Box paddingX={1}>
				<ResumePicker
					conversations={[
						{
							id: 'a',
							title: 'T',
							named: true,
							updatedAt: new Date(0).toISOString(),
							count: 1,
						} as any,
					]}
					selected={0}
				/>
			</Box>,
			{ cols, rows: 24 },
		)
		try {
			await screen.waitForRender()
			const view = screen.viewport().filter((line) => line.trim() !== '')
			const bottom = view.findIndex((line) => line.includes('╰'))
			const key = view[bottom - 2] ?? ''
			expect(view[bottom - 1] ?? '', view.join('\n')).toMatch(/ctrl\+t (transcript|preview)/)
			expect(key, view.join('\n')).toMatch(/ctrl\+r (rename|name)/)
			expect(key, view.join('\n')).toMatch(/\besc\b/)
		} finally {
			await screen.unmount()
		}
	})
})
