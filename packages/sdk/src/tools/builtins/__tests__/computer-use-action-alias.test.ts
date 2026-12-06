import { describe, expect, it } from 'vitest'
import { describeValidationIssues } from '../../../toolsets/validation-issues.js'
import type { ComputerUseHost } from '../../../types/computer-use/index.js'
import { createComputerUseTool } from '../computer-use.js'

/**
 * Models trained on other computer-use tools name the operation `action`. The tool reads
 * it as `type`, and refuses plainly when the two disagree.
 */

const host: ComputerUseHost = {
	id: 'alias-host',
	capabilities: {
		displayServer: 'win32',
		screenshot: true,
		mouse: true,
		keyboard: true,
		cursorPosition: true,
		clipboard: false,
		windows: false,
		windowCapture: false,
		uiTree: false,
	},
	getDisplayGeometry: async () => ({ width: 64, height: 64, scaleFactor: 1 }),
	execute: async () => {
		throw new Error('not used')
	},
}

const schema = () => createComputerUseTool(host).inputSchema

describe('computer_use reads "action" as "type"', () => {
	it('accepts the alias', () => {
		const parsed = schema().safeParse({ action: 'screenshot' })
		expect(parsed.success).toBe(true)
		if (parsed.success) expect(parsed.data).toEqual({ type: 'screenshot' })
	})

	it('accepts both when they agree', () => {
		expect(schema().safeParse({ action: 'screenshot', type: 'screenshot' }).success).toBe(true)
	})

	it('still accepts the plain shape', () => {
		expect(schema().safeParse({ type: 'screenshot' }).success).toBe(true)
	})

	it('reads the alias inside a batch', () => {
		const parsed = schema().safeParse({ type: 'batch', actions: [{ action: 'wait', ms: 10 }] })
		expect(parsed.success).toBe(true)
	})

	it('leaves the action field of ui_do alone', () => {
		const parsed = schema().safeParse({ type: 'ui_do', action: 'invoke', target: 'Save' })
		expect(
			parsed.success || !describeValidationIssues(parsed.error.issues).includes('two operations'),
		).toBe(true)
	})

	it('refuses two different operations, in plain words', () => {
		const parsed = schema().safeParse({ action: 'screenshot', type: 'zoom' })
		expect(parsed.success).toBe(false)
		if (!parsed.success) {
			const text = describeValidationIssues(parsed.error.issues)
			expect(text).toContain('names two operations')
			expect(text).toContain('Send only "type"')
		}
	})
})
