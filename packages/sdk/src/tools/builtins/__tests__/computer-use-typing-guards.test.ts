import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'
import type { ComputerUseHost, UiSnapshot, WindowInfo } from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { createComputerUseTool } from '../computer-use.js'

const png = Buffer.from(
	encode({
		width: 640,
		height: 400,
		data: new Uint8Array(640 * 400 * 3).fill(90),
		channels: 3,
		depth: 8,
	}),
)

function windowOf(app: string): WindowInfo {
	return {
		id: '0x1',
		title: 'Window',
		app,
		pid: 5,
		bounds: { x: 0, y: 0, width: 640, height: 400 },
		focused: true,
		minimized: false,
	}
}

function makeHost(app: string) {
	const win = windowOf(app)
	const touched: string[] = []
	const host: ComputerUseHost = {
		id: 'tier-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windows: true,
			windowCapture: true,
			windowScroll: true,
			uiTree: true,
		},
		getDisplayGeometry: async () => ({
			width: 640,
			height: 400,
			scaleFactor: 1,
		}),
		execute: async () => {
			touched.push('execute')
			return { type: 'ok' }
		},
		listWindows: async () => [win],
		captureWindow: async () => ({
			data: png,
			mimeType: 'image/png',
			width: 640,
			height: 400,
			window: win,
			captureId: 'w1',
		}),
		executeWindow: async () => {
			touched.push('executeWindow')
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		},
		uiSnapshot: async () => ({
			title: 'Window',
			root: {
				ref: '',
				role: 'Window',
				name: 'Window',
				children: [{ ref: 'h:0', role: 'Button', name: 'OK', actions: ['invoke'] }],
			},
		}),
		uiAct: async () => {
			touched.push('uiAct')
			return { ok: true }
		},
	}
	return { host, touched }
}

function context(): ToolContext {
	return {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
		workingDirectory: '/tmp',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
}

async function run(
	tool: ReturnType<typeof createComputerUseTool>,
	input: unknown,
): Promise<ToolResult> {
	return tool.execute(tool.inputSchema.parse(input), context())
}

const PASSWORD_PAGE: UiSnapshot = {
	title: 'Sign in',
	root: {
		ref: '',
		role: 'Window',
		name: 'Sign in',
		children: [
			{
				ref: 'h:0',
				role: 'Edit',
				name: 'Field',
				states: ['focused', 'password'],
				actions: ['set_value'],
			},
		],
	},
}

describe('keys and text are not sent where they would be read by something else', () => {
	it.each(['mstsc', 'AnyDesk', 'TeamViewer', 'vmconnect'])(
		'sends no text and no key into %s, a window onto another computer',
		async (app) => {
			const { host, touched } = makeHost(app)
			const tool = createComputerUseTool(host, { settleMs: 0 })
			await run(tool, { type: 'screenshot', window_id: '0x1' })
			for (const input of [
				{ type: 'type_text', text: 'hello' },
				{ type: 'key', keys: 'ENTER' },
			]) {
				const result = await run(tool, input)
				expect(result.success).toBe(false)
				expect(result.error).toContain('another computer')
			}
			expect(touched).toEqual([])
		},
	)

	it('still clicks in a remote-desktop window', async () => {
		const { host, touched } = makeHost('mstsc')
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x1' })
		const result = await run(tool, { type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' })
		expect(result.success).toBe(true)
		expect(touched).toContain('executeWindow')
	})

	it('types no text and no letters into a password field of an ordinary program', async () => {
		const { host, touched } = makeHost('notepad')
		host.uiSnapshot = async () => PASSWORD_PAGE
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x1' })
		for (const input of [
			{ type: 'type_text', text: 'hunter2' },
			{ type: 'key', keys: 'h' },
		]) {
			const result = await run(tool, input)
			expect(result.success).toBe(false)
			expect(result.error).toContain('password field')
		}
		expect(touched).toEqual([])
	})

	it('still lets Tab leave a password field', async () => {
		const { host, touched } = makeHost('notepad')
		host.uiSnapshot = async () => PASSWORD_PAGE
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x1' })
		await run(tool, { type: 'screenshot', window_id: '0x1' })
		const result = await run(tool, { type: 'key', keys: 'TAB' })
		expect(result.success).toBe(true)
		expect(touched).toContain('executeWindow')
	})

	it('says in its description what a "Not sent" result means', () => {
		const { host } = makeHost('notepad')
		const tool = createComputerUseTool(host, { settleMs: 0 })
		expect(tool.description).toContain('Not sent: the user is using')
	})
})
