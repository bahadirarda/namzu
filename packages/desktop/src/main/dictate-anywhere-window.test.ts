import type { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { DictatePill } from './dictate-anywhere-window.js'

const fake = vi.hoisted(() => ({ windows: [] as unknown[] }))

vi.mock('electron', async () => {
	const { EventEmitter } = await import('node:events')
	class BrowserWindow extends EventEmitter {
		webContents = Object.assign(new EventEmitter(), {
			send: vi.fn(),
			setWindowOpenHandler: vi.fn(),
		})
		private destroyed = false
		constructor() {
			super()
			fake.windows.push(this)
		}
		setAlwaysOnTop() {}
		setVisibleOnAllWorkspaces() {}
		setBounds() {}
		showInactive() {}
		hide() {}
		async loadURL() {}
		isDestroyed() {
			return this.destroyed
		}
		destroy() {
			this.destroyed = true
			this.emit('closed')
		}
	}
	return {
		BrowserWindow,
		ipcMain: { handle: () => {}, on: () => {} },
		screen: {},
		session: {
			fromPartition: () => ({
				setPermissionRequestHandler: () => {},
				setPermissionCheckHandler: () => {},
			}),
		},
	}
})

type Made = { webContents: EventEmitter; isDestroyed(): boolean }

describe('the pill page', () => {
	it('is thrown away when its process is gone, and the next take gets a new one', () => {
		const gone = vi.fn()
		const pill = new DictatePill({
			page: 'file:///app/renderer/index.html',
			listening: () => true,
			askMicrophone: () => true,
			opened: () => {},
			audio: () => {},
			ended: () => {},
			failed: () => {},
			gone,
			settings: () => {},
			workArea: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
		})
		pill.show({ state: 'listening', take: 1 })
		const [first] = fake.windows as Made[]
		first?.webContents.emit('render-process-gone')
		expect(first?.isDestroyed()).toBe(true)
		expect(gone).toHaveBeenCalledOnce()
		pill.show({ state: 'listening', take: 2 })
		expect(fake.windows).toHaveLength(2)
	})
})
