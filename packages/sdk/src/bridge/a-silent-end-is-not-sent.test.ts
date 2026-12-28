import { describe, expect, it } from 'vitest'

import { createToolPresenter } from '../registry/tool/presentation.js'
import { ToolManager } from '../toolsets/manager.js'
import type { SessionEvent } from '../types/session/index.js'
import { toAcpSessionUpdate } from './acp/update.js'
import { mapSessionEventToStreamEvent } from './sse/mapper.js'

/**
 * The report that a command ended repeats its last line. One that printed nothing has nothing
 * to repeat, so the protocols that carry only the line and the output send nothing.
 */

const presenter = createToolPresenter(new ToolManager({ toolsets: [], messages: () => [] }))
const progress = (more: Record<string, unknown>) =>
	({
		type: 'tool_progress',
		sessionId: '5b2f0c1d-7e3a-4c9b-8f10-2a3b4c5d6e7f',
		turnId: 'f4e0af37-43f7-48fd-82b0-f1b1c68881d3',
		toolUseId: 'call_1',
		toolName: 'bash',
		message: '',
		...more,
	}) as unknown as SessionEvent

describe('a command that ended having printed nothing', () => {
	it('sends no progress on either protocol', () => {
		const silent = progress({ ended: { failed: false } })
		expect(toAcpSessionUpdate(silent, presenter)).toBeNull()
		expect(mapSessionEventToStreamEvent(silent)).toBeNull()
	})

	it('still sends one that printed a line', () => {
		const spoke = progress({ message: 'built', ended: { failed: false } })
		expect(toAcpSessionUpdate(spoke, presenter)).toMatchObject({ progress: { message: 'built' } })
		expect(mapSessionEventToStreamEvent(spoke)).not.toBeNull()
	})
})
