import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// The window's notice is the first row of the workspace, under the header's left controls and under the
// window's own buttons. Its margins keep it clear of both.
const css = readFileSync(new URL('./workspace-host.css', import.meta.url), 'utf8')

it('keeps the window notice clear of the header controls and the window buttons', () => {
	const rule = /\.workspace-window-error \{([^}]*)\}/u.exec(css)?.[1] ?? ''
	expect(rule).toContain(
		'margin-inline: var(--frame-header-start, 16px) calc(16px + var(--frame-controls-inset, 0px));',
	)
})
