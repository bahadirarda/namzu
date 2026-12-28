import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { type RewindControls, RewindControlsContext, RewindLine } from './rewind-line.js'

const controls: RewindControls = { onSwitch: () => {}, onCancel: () => {} }
const draw = (value: RewindControls) =>
	renderToStaticMarkup(
		createElement(
			RewindControlsContext.Provider,
			{ value },
			createElement(RewindLine, {
				entry: { kind: 'rewind', id: 'r', turn: 0, state: 'pending' },
				entryKey: 'r',
			}),
		),
	)

it('says that files stay as they are only while the waiting rewind restored none', () => {
	expect(draw(controls)).toContain('Rewinds here when you send. Your files stay as they are.')
	const restored = draw({ ...controls, filesRestored: true })
	expect(restored).toContain('Rewinds here when you send.')
	expect(restored).not.toContain('Your files stay as they are.')
})
