import { type ToolContext, type ToolResult, createComputerUseTool } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import { observationTool } from './panel-observe.js'

function fixture() {
	const execute = vi.fn(async (): Promise<ToolResult> => ({ success: true, output: 'observed' }))
	const tool = {
		...createComputerUseTool({
			id: 'inspection-test',
			capabilities: {
				displayServer: 'win32',
				screenshot: true,
				mouse: true,
				keyboard: true,
				cursorPosition: false,
				clipboard: false,
				windows: true,
			},
			getDisplayGeometry: async () => ({ width: 800, height: 400, scaleFactor: 1 }),
			execute: async () => ({ type: 'ok' }),
		}),
		isReadOnly: (input: { type: string }) => input.type === 'screenshot',
		isDestructive: (input: { type: string }) => input.type !== 'screenshot',
		requiresApproval: () => false,
		capturesScreen: () => true,
		execute,
	} as never
	return { wrapped: observationTool(tool), execute }
}

describe('observationTool', () => {
	it('marks visual inspection actions read-only and retains the underlying tool policy', () => {
		const { wrapped } = fixture()
		for (const type of [
			'list_windows',
			'screenshot',
			'ui_snapshot',
			'zoom',
			'cursor_position',
			'wait',
			'wait_for',
		]) {
			expect(wrapped.isReadOnly?.({ type } as never)).toBe(true)
			expect(wrapped.isDestructive?.({ type } as never)).toBe(false)
			expect(wrapped.capturesScreen?.({ type } as never)).toBe(true)
		}
		expect(wrapped.isReadOnly?.({ type: 'screenshot' } as never)).toBe(true)
	})

	it('forces forbidden, batch and unknown actions through approval classification', () => {
		const { wrapped } = fixture()
		for (const type of [
			'batch',
			'mouse_click',
			'key',
			'type_text',
			'focus_window',
			'clipboard',
			'unknown',
		]) {
			expect(wrapped.isReadOnly?.({ type } as never)).toBe(false)
			expect(wrapped.isDestructive?.({ type } as never)).toBe(true)
			expect(wrapped.requiresApproval?.({ type } as never)).toBe(true)
		}
		expect(wrapped.isReadOnly?.({} as never)).toBe(false)
	})

	it('blocks forbidden actions at execution and forwards only approved observations', async () => {
		const { wrapped, execute } = fixture()
		const context = {} as ToolContext
		const blocked = await wrapped.execute({ type: 'batch', actions: [] } as never, context)
		expect(blocked.success).toBe(false)
		expect(execute).not.toHaveBeenCalled()
		await wrapped.execute({ type: 'ui_snapshot' } as never, context)
		expect(execute).toHaveBeenCalledOnce()
	})
})

it('rejects input before permission review and advertises only visual actions', () => {
	const { wrapped } = fixture()
	const schema = wrapped.modelInputSchema?.properties as { type: { enum: string[] } }
	expect(schema.type.enum).toContain('screenshot')
	expect(wrapped.description).toContain('Do not capture each listed window')
	expect(wrapped.description).toContain('ui_snapshot with query')
	expect(schema.type.enum).not.toContain('mouse_click')
	expect(wrapped.inputSchema.safeParse({ type: 'screenshot' }).success).toBe(true)
	expect(wrapped.inputSchema.safeParse({ type: 'mouse_click', at: { x: 2, y: 3 } }).success).toBe(
		false,
	)
})
