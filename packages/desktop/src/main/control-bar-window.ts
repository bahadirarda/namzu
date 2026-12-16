import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	screen,
	session,
} from 'electron'
import type { ControlBarState } from '../shared/control-bar.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { ControlBarVoice } from './control-bar-voice.js'
import { ControlSession } from './control-session.js'
import type { LocalListeningService } from './local-listening.js'
import type { MacHelperSetup } from './mac-helper-setup.js'
import { decideMediaCheck, decideMediaRequest } from './media-permissions.js'
import type { Operator } from './operator.js'
import { markProtectedByDefault } from './recording/protection.js'
import type { WorkingPill } from './working-pill.js'

interface ControlOptions {
	page: string
	operator: Pick<Operator, 'newComputerSession' | 'closeComputerSession' | 'cancel' | 'send'>
	pill: WorkingPill
	helper?: MacHelperSetup
	listening: LocalListeningService
	accepted(): boolean
}

interface Panel {
	window: BrowserWindow
	session: ControlSession
	voice: ControlBarVoice
	projectId: string
	source?: string
	owner: BrowserWindow
	visible: boolean
	ready: boolean
}

/** No web pages or normal chat windows share the panel's IPC or microphone permission. */
export class ControlBar {
	private panel?: Panel
	private readonly url: string

	constructor(private readonly options: ControlOptions) {
		this.url = new URL('control-bar.html', options.page).href
		const call = (name: string, act: (panel: Panel, ...args: unknown[]) => unknown) => {
			ipcMain.handle(`control-bar:${name}`, async (event, ...args: unknown[]) => {
				const panel = this.authorized(event)
				if (!panel) return { problem: 'Control panel is not available.' }
				try {
					return { value: await act(panel, ...args) }
				} catch (error) {
					return {
						problem:
							error instanceof ExpectedHostAnswer
								? error.message
								: 'This action could not finish. Try again.',
					}
				}
			})
		}
		const on = (name: string, act: (panel: Panel, ...args: unknown[]) => void) => {
			ipcMain.on(`control-bar:${name}`, (event, ...args: unknown[]) => {
				const panel = this.authorized(event)
				if (panel) act(panel, ...args)
			})
		}
		call('state', (p) => p.session.state)
		call('send', (p, text) => {
			if (!p.window.isVisible() || p.voice.active)
				throw new ExpectedHostAnswer('Finish speaking before sending your task.')
			return p.session.send(text)
		})
		call('answer', (p, id, choice) => p.session.answer(id, choice))
		call('voice-start', (p) => {
			if (!p.window.isVisible() || p.session.state.running || !p.window.isFocused())
				throw new ExpectedHostAnswer('Focus the control bar before speaking.')
			return p.voice.start()
		})
		call('voice-audio', (p, data) => p.voice.push(data))
		call('voice-stop', (p) => p.voice.stop())
		call('voice-cancel', (p) => p.voice.cancel())
		const helper = options.helper
		if (helper) {
			call('helper-check', () => helper.permissions())
			call('helper-action', (p, action) =>
				helper.act(action, (item) => p.window.webContents.startDrag(item)),
			)
		}
		on('close', () => this.close())
		on('stop', (p) => p.session.stop())
		on('resize', (p, height) => {
			if (typeof height === 'number' && Number.isFinite(height)) this.place(p.window, height)
		})
		on('settings', (p) => {
			if (p.owner.isDestroyed()) return
			this.interruptVoice()
			p.owner.show()
			p.owner.focus()
			p.owner.webContents.send('namzu:event', {
				kind: 'open-settings',
				section: 'desktop',
				focusId: 'voice-input',
			} satisfies DesktopEvent)
		})
	}

	private authorized(event: IpcMainEvent | IpcMainInvokeEvent): Panel | undefined {
		const p = this.panel
		if (
			!p ||
			p.window.isDestroyed() ||
			event.sender !== p.window.webContents ||
			event.senderFrame !== event.sender.mainFrame ||
			event.senderFrame?.url !== this.url
		)
			return
		return p
	}

	private place(window: BrowserWindow, height: number) {
		const display = window.isVisible()
			? screen.getDisplayMatching(window.getBounds())
			: screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
		const area = display.workArea
		const width = Math.min(460, area.width)
		window.setBounds({
			x: area.x + Math.round((area.width - width) / 2),
			y: area.y + 6,
			width,
			height: Math.min(area.height - 6, 470, Math.max(54, Math.ceil(height))),
		})
	}

	private showState(p: Panel, state: ControlBarState) {
		if (this.panel !== p || !p.ready || p.window.isDestroyed()) return
		p.window.webContents.send('control-bar:state', state)
		const pill = this.options.pill.view()
		const covered =
			state.running &&
			pill?.sessionId === p.session.id &&
			!!p.session.id &&
			(!state.approval || pill?.approval?.requestId === state.approval.id)
		if (!p.visible || covered) {
			if (p.window.isVisible()) p.window.hide()
		} else if (!p.window.isVisible()) p.window.showInactive()
	}

	observe(event: DesktopEvent) {
		const p = this.panel
		if (!p) return
		if (event.kind === 'project-removed' && event.projectId === p.projectId) {
			this.close()
			return
		}
		p.session.observe(event)
		// Keep Stop in reach even if another tool replaces the working indicator.
		if (
			p.session.state.running &&
			((event.kind === 'update' && event.update.kind === 'tool_call') ||
				event.kind === 'computer-frame' ||
				event.kind === 'computer-step')
		)
			this.showState(p, p.session.state)
	}

	async toggle(owner: BrowserWindow, projectId: string, source?: string) {
		const prior = this.panel
		if (prior) {
			if (prior.session.state.running) {
				prior.session.stop()
				return
			}
			if (prior.projectId === projectId && prior.source === source && prior.owner === owner) {
				prior.visible = !prior.visible
				if (prior.visible && prior.ready) prior.window.show()
				else {
					this.interruptVoice()
					prior.window.hide()
				}
				return
			}
			this.close()
		}
		const partition = session.fromPartition('computer-control')
		const win = new BrowserWindow({
			show: false,
			frame: false,
			transparent: true,
			resizable: false,
			movable: false,
			fullscreenable: false,
			minimizable: false,
			maximizable: false,
			hasShadow: false,
			skipTaskbar: true,
			width: 460,
			height: 78,
			title: 'Control computer',
			webPreferences: {
				session: partition,
				preload: join(dirname(fileURLToPath(import.meta.url)), '../control-bar-preload.cjs'),
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				sandbox: true,
			},
		})
		const { operator, pill, accepted, listening } = this.options
		const task = new ControlSession({
			create: () => operator.newComputerSession(projectId, source),
			send: (id, text) => operator.send(id, text, { permissionMode: 'prompt' }),
			cancel: (id) => operator.cancel(id),
			release: (id) => operator.closeComputerSession(id),
			approval: (id) => {
				const a = pill.approvalFor(id)
				if (!a) return
				return {
					id: a.requestId,
					title: a.title,
					detail: [a.detail, a.warning].filter(Boolean).join(' '),
					once: a.choices.includes('once'),
				}
			},
			answer: (id, request, choice) => pill.answerFor(id, request, choice),
			paint: (state) => this.showState(panel, state),
		})
		const voice = new ControlBarVoice({
			service: listening,
			accepted,
			failed: (message) => {
				if (!win.isDestroyed()) win.webContents.send('control-bar:voice-failed', message)
			},
		})
		const panel: Panel = {
			window: win,
			session: task,
			projectId,
			source,
			voice,
			visible: true,
			ready: false,
			owner,
		}
		this.panel = panel
		const media = {
			page: () => this.url,
			isOwnWindow: (contents: unknown) => !win.isDestroyed() && contents === win.webContents,
			accepted: () => this.panel === panel && voice.active && win.isVisible() && accepted(),
		}
		partition.setPermissionRequestHandler((wc, permission, reply, details) =>
			reply(permission === 'media' && decideMediaRequest(media, wc, permission, details)),
		)
		partition.setPermissionCheckHandler(
			(wc, permission, _origin, details) =>
				permission === 'media' && decideMediaCheck(media, wc, permission, details),
		)
		const ownerClosed = () => {
			if (this.panel === panel) this.close()
		}
		owner.once('closed', ownerClosed)
		win.once('closed', () => {
			owner.removeListener('closed', ownerClosed)
			if (this.panel === panel) this.panel = undefined
			task.close()
			voice.cancel()
		})
		win.on('hide', () => {
			if (this.panel === panel) this.interruptVoice()
		})
		win.webContents.once('render-process-gone', ownerClosed)
		win.webContents.on('will-navigate', (event) => event.preventDefault())
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		win.setAlwaysOnTop(true, 'floating')
		if (process.platform !== 'linux')
			win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
		win.setContentProtection(true)
		markProtectedByDefault(win)
		this.place(win, 78)
		try {
			await win.loadURL(this.url)
			if (this.panel !== panel) return
			panel.ready = true
			if (panel.visible) win.show()
		} catch {
			if (this.panel !== panel) return
			this.close()
			throw new ExpectedHostAnswer('The computer control bar could not open.')
		}
	}

	interruptVoice() {
		const p = this.panel
		if (!p) return
		p.voice.cancel()
		if (!p.window.isDestroyed())
			p.window.webContents.send('control-bar:voice-failed', 'Voice input stopped.')
	}

	close() {
		const p = this.panel
		this.panel = undefined
		if (!p) return
		p.voice.cancel()
		p.session.close()
		if (!p.window.isDestroyed()) p.window.destroy()
	}
}
