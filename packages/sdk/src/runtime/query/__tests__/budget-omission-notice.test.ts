import { describe, expect, it } from 'vitest'
import { toAcpSessionUpdate } from '../../../bridge/acp/update.js'
import { createToolPresenter } from '../../../registry/tool/presentation.js'
import { fixtureId } from '../../../test-support/ids.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { Message } from '../../../types/message/index.js'
import {
	type BudgetOmittedPicture,
	describeBudgetOmission,
	projectRequestRichContent,
} from '../request-rich-content.js'

const MIB = 1024 * 1024
const picture = (bytes: number) => ({
	type: 'image' as const,
	data: 'A'.repeat(Math.ceil((bytes * 4) / 3)),
	mediaType: 'image/png',
})
const user = (count: number, bytes: number): Message => ({
	role: 'user',
	content: 'look at these',
	attachments: Array.from({ length: count }, () => picture(bytes)),
})

describe('a picture left out of a request only for its size', () => {
	it('is reported to the host, one by one, with its place in its message', () => {
		const told: BudgetOmittedPicture[] = []
		const out = projectRequestRichContent([user(3, 2 * MIB)], 5 * MIB, {
			onBudgetOmission: (item) => told.push(item),
		})
		// Oldest first: the budget holds one of the three.
		expect(told.map((item) => item.position)).toEqual([1, 2])
		expect(told.every((item) => item.of === 3)).toBe(true)
		expect(out[0]).toMatchObject({ attachments: [expect.anything()] })
	})

	it('is not reported when everything fits', () => {
		const told: BudgetOmittedPicture[] = []
		projectRequestRichContent([user(3, MIB)], 64 * MIB, { onBudgetOmission: (i) => told.push(i) })
		expect(told).toEqual([])
	})

	it('is described in plain words naming which pictures and why', () => {
		const text = describeBudgetOmission(
			[
				{ position: 1, of: 3, bytes: 2 * MIB, messageText: 'x' },
				{ position: 2, of: 3, bytes: 2 * MIB, messageText: 'x' },
			],
			64 * MIB,
		)
		expect(text).toContain('2 pictures were left out')
		expect(text).toContain('picture 1 of 3 (2 MB), picture 2 of 3 (2 MB)')
		expect(text).toContain('64 MB')
		expect(text).toContain('stay in the conversation')
	})

	it('reaches a client as a media_omitted update, and other warnings stay silent', () => {
		const presenter = createToolPresenter(new ToolManager({ toolsets: [], messages: () => [] }))
		const base = {
			type: 'capability_warning' as const,
			sessionId: fixtureId.session('b'),
			capability: 'vision' as const,
			providerId: 'p',
			message: 'Two pictures were left out.',
		}
		expect(toAcpSessionUpdate({ ...base, contentSource: 'media-budget' }, presenter)).toEqual({
			kind: 'media_omitted',
			text: 'Two pictures were left out.',
		})
		expect(toAcpSessionUpdate({ ...base, contentSource: 'history' }, presenter)).toBeNull()
	})
})
