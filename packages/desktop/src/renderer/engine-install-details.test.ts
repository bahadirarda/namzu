import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

// The dialog is opened from the engine list, which is a popover and stays open behind it. Popovers
// stack above ordinary dialogs, so without its own tier the popover would cover the dialog's buttons.
it('opens the install steps over the engine list it was opened from', () => {
	const component = read('./engine-install-details.tsx')
	expect(component).toContain('className="dialog-scrim dialog-over-popover"')
	expect(component).toContain('className="dialog-viewport dialog-over-popover"')
	expect(read('./dialog.css')).toMatch(
		/\.dialog-scrim\.dialog-over-popover,\s*\.dialog-viewport\.dialog-over-popover\s*\{\s*z-index: var\(--z-popover-dialog\);/,
	)
})
