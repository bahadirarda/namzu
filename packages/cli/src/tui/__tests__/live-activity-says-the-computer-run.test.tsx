/**
 * The working row for a computer-use run: the run-wide words with the stop key, and, while the
 * person's own use of the computer holds the run, the reason in plain words. Drawn by the real
 * working row, not only by the label function.
 */

import { render } from 'ink-testing-library'
import { expect, it } from 'vitest'

import { LiveActivity } from '../LiveActivity.js'
import { computerRunLabel } from '../computer-run-row.js'

const tools = [{ id: 't1', label: 'computer_use', startedAt: Date.now() }]

it('draws the run words with the stop key on the working row, then the pause reason in plain words', () => {
	const view = render(
		<LiveActivity
			activeTools={tools}
			working
			animate={false}
			activityLabel={computerRunLabel('active')}
		/>,
	)
	try {
		expect(view.lastFrame()).toContain('Using your computer · Esc to stop')
		view.rerender(
			<LiveActivity
				activeTools={tools}
				working
				animate={false}
				activityLabel={computerRunLabel(
					'active',
					'Paused: you are using Notepad. Going on when you stop.',
				)}
			/>,
		)
		const paused = view.lastFrame() ?? ''
		expect(paused).toContain('Paused: you are using Notepad. Going on when you stop.')
		expect(paused).toContain('Esc to stop')
	} finally {
		view.unmount()
	}
})
