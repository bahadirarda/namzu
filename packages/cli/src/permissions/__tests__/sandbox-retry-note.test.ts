import { describe, expect, it } from 'vitest'

import { permissionEscalationNotes } from '../../tui/PermissionOverlay.js'
import { sandboxRetryNote } from '../sandbox-retry-note.js'

describe('the question after a command failed inside the sandbox', () => {
	it('says what failed and that a yes runs the same command once outside it', () => {
		expect(sandboxRetryNote('network-cut')).toMatch(/^Run outside the sandbox: .*no network.*once/)
		expect(sandboxRetryNote('denial')).toMatch(/^Run outside the sandbox: .*refused/)
	})

	it('replaces the plain escape note on the overlay, never adds to it', () => {
		const notes = permissionEscalationNotes([
			{
				id: 'b1',
				name: 'bash',
				input: { command: 'git fetch', dangerously_disable_sandbox: true },
				isDestructive: false,
				escalation: { sandboxEscape: true, afterSandboxFailure: 'network-cut' },
			},
		])

		expect(notes).toEqual([sandboxRetryNote('network-cut')])
	})
})
