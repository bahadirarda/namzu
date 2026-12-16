import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	app,
	ipcMain,
	screen,
	session,
	systemPreferences,
} from 'electron'
import { BAR_VOICE_MESSAGES } from '../shared/control-bar-voice.js'
import type { ControlBarState } from '../shared/control-bar.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { planLanguage, preferredLanguage } from '../shared/plan-voice-language.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { ControlBarPosition } from './control-bar-position.js'
import { ControlBarVoice } from './control-bar-voice.js'
import { controlDrawing } from './control-drawing.js'
import { ControlInk } from './control-ink.js'
import { ControlSession } from './control-session.js'
import type { LocalListeningService } from './local-listening.js'
import type { MacHelperSetup } from './mac-helper-setup.js'
import { decideMediaCheck, decideMediaRequest } from './media-permissions.js'
import type { Operator } from './operator.js'
import { PlanVoiceInput } from './plan-voice-input.js'
import { PlanVoiceServer } from './plan-voice-server.js'
import { markProtectedByDefault } from './recording/protection.js'
import type { PillView, WorkingPill } from './working-pill.js'

interface ControlOptions {
	page: string
	operator: Pick<
		Operator,
		'newComputerSession' | 'closeComputerSession' | 'cancel' | 'send' | 'answerQuestion'
	>
	pill: WorkingPill
	helper?: MacHelperSetup
	listening: LocalListeningService
	accepted(): boolean
	continuous(): boolean
	notch(): boolean
}

interface Panel {
	position: ControlBarPosition
	window: BrowserWindow
	session: ControlSession
	voice: ControlBarVoice
	plan?: { server: PlanVoiceServer; input: PlanVoiceInput; connected: boolean }
	projectId: string
	source?: string
	owner: BrowserWindow
	visible: boolean
	ready: boolean
	status?: PillView
	dictation?: { id: number; text: string }
}

/** No web pages or normal chat windows share the panel's IPC or microphone permission. */
export class ControlBar {
	private panel?: Panel
	private sequence = 0
	private readonly ink = new ControlInk()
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
		call('state', (p) => this.snapshot(p, p.session.state))
		call('send', (p, text, dictation) => {
			if (dictation !== undefined) {
				const token = p.dictation
				p.dictation = undefined
				if (
					!token ||
					token.id !== dictation ||
					token.text !== text ||
					(!p.voice.continuous && !p.plan?.connected) ||
					!options.continuous() ||
					p.session.state.running
				)
					throw new ExpectedHostAnswer('Review the request before sending.')
			}
			if (!p.window.isVisible() || (p.voice.active && !p.voice.continuous))
				throw new ExpectedHostAnswer('Finish speaking before sending your task.')
			if (
				typeof text === 'string' &&
				text.trim() &&
				text.length <= 4000 &&
				!p.session.state.running
			) {
				const marks = controlDrawing(text)
				this.ink.clear()
				if (marks) {
					if (marks.length) this.ink.show(screen.getDisplayMatching(p.window.getBounds()), marks)
					return
				}
			}
			return p.session.send(text)
		})
		call('answer', (p, id, choice) => p.session.answer(id, choice))
		call('plan-voice-start', (p, sdp, confirmed, language) =>
			this.connectPlan(
				p,
				sdp,
				confirmed,
				planLanguage(language) === 'auto'
					? preferredLanguage(app.getPreferredSystemLanguages(), app.getLocaleCountryCode())
					: planLanguage(language),
			),
		)
		call('voice-start', (p, continuous) => {
			if (p.plan) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
			if (
				!p.window.isVisible() ||
				(p.session.state.running && (!options.continuous() || continuous !== true)) ||
				!p.window.isFocused()
			)
				throw new ExpectedHostAnswer('Focus the control bar before speaking.')
			if (continuous === true && !options.continuous())
				throw new ExpectedHostAnswer('Voice input stopped.')
			p.dictation = undefined
			p.voice.noteTask(p.session.state.running || !!p.session.state.approval)
			return p.voice.start(continuous === true).then(() => {
				if (p.voice.active && this.panel === p && p.visible) p.session.prepare()
			})
		})
		call('voice-audio', (p, data) => p.voice.push(data))
		call('voice-stop', (p) => p.voice.stop())
		call('voice-cancel', (p) => this.cancelVoice(p))
		const helper = options.helper
		if (helper) {
			call('helper-check', () => helper.permissions())
			call('helper-action', (p, action) =>
				helper.act(action, (item) => p.window.webContents.startDrag(item)),
			)
		}
		on('close', () => this.close())
		on('stop', () => this.stop())
		on('hit-regions', (p, regions) => p.position.setHitRegions(regions))
		on('pointer-held', (p, value) => p.position.setPointerHeld(value === true))
		on('drag-start', (p) => p.position.beginDrag())
		on('drag-end', (p) => p.position.endDrag())
		on('resize', (p, height) => {
			if (typeof height === 'number' && Number.isFinite(height)) p.position.place(height)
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

	private cancelVoice(p: Panel) {
		p.dictation = undefined
		p.voice.cancel()
		p.session.discardPreparation()
		const plan = p.plan
		p.plan = undefined
		plan?.server.close()
	}

	private transcript(p: Panel, text: string, review: boolean) {
		if (
			this.panel !== p ||
			!p.visible ||
			p.window.isDestroyed() ||
			!p.window.isVisible() ||
			!this.options.continuous()
		)
			return
		const dictation =
			review || p.session.state.running || p.session.state.approval ? 0 : ++this.sequence
		p.dictation = dictation ? { id: dictation, text: text.trim() } : undefined
		p.window.webContents.send('control-bar:voice-transcript', { text, dictation })
	}

	/** Remote voice is explicitly chosen for this bar. It does not read the local speech model. */
	private async connectPlan(p: Panel, sdp: unknown, confirmed: unknown, language: string) {
		if (!p.window.isFocused()) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.focus)
		if (p.voice.active || p.plan) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		if (
			confirmed !== true ||
			typeof sdp !== 'string' ||
			!this.options.continuous() ||
			!p.visible ||
			!p.window.isVisible()
		)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.plan)
		this.cancelVoice(p)
		const input = new PlanVoiceInput(
			() => {
				if (!p.window.isDestroyed()) p.window.webContents.send('control-bar:plan-progress')
			},
			(text, review) => this.transcript(p, text, review),
			language,
		)
		input.noteTask(p.session.state.running || !!p.session.state.approval)
		const server = new PlanVoiceServer({
			failed: (message) => {
				if (p.plan?.server !== server) return
				this.cancelVoice(p)
				if (!p.window.isDestroyed()) p.window.webContents.send('control-bar:voice-failed', message)
			},
			event: (method, params) => {
				if (this.panel === p && p.plan?.server === server && p.plan.connected && p.visible)
					input.receive(method, params)
			},
		})
		p.plan = { input, server, connected: false }
		try {
			const answer = await server.start(sdp, language)
			if (
				this.panel !== p ||
				p.plan?.server !== server ||
				!p.visible ||
				p.window.isDestroyed() ||
				!p.window.isVisible() ||
				!this.options.continuous()
			)
				throw new Error()
			p.plan.connected = true
			p.session.prepare()
			return answer
		} catch (error) {
			if (p.plan?.server === server) this.cancelVoice(p)
			const known =
				error instanceof Error && Object.values(BAR_VOICE_MESSAGES).find((m) => m === error.message)
			throw new ExpectedHostAnswer(known || BAR_VOICE_MESSAGES.plan)
		}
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

	private snapshot(p: Panel, state: ControlBarState): ControlBarState {
		const docked = p.position.docked
		const status = state.running ? p.status : undefined
		return {
			...state,
			continuous: this.options.continuous(),
			docked,
			...(status
				? {
						step: status.waiting ? 'Thinking…' : status.step,
						app: status.app === 'your computer' ? undefined : status.app,
					}
				: {}),
		}
	}

	private showState(p: Panel, state: ControlBarState) {
		p.voice.noteTask(state.running || !!state.approval)
		p.plan?.input.noteTask(state.running || !!state.approval)
		if (state.running || state.approval) p.dictation = undefined
		if (this.panel !== p || !p.ready || p.window.isDestroyed()) return
		if (!state.running) p.status = undefined
		p.window.webContents.send('control-bar:state', this.snapshot(p, state))
	}

	/** Keep one visible, protected surface. Hiding an active microphone would be misleading. */
	present(view: PillView): boolean {
		const p = this.panel
		if (!p || !p.visible || p.session.id !== view.sessionId || p.window.isDestroyed()) return false
		p.status = view
		this.showState(p, p.session.state)
		return true
	}

	preferencesChanged() {
		const p = this.panel
		if (!p || p.window.isDestroyed()) return
		if (!this.options.continuous() && (p.voice.continuous || p.plan)) this.interruptVoice()
		p.position.place(p.window.getBounds().height)
		this.showState(p, p.session.state)
	}

	observe(event: DesktopEvent) {
		const p = this.panel
		if (!p) return
		if (event.kind === 'project-removed' && event.projectId === p.projectId) {
			this.close()
			return
		}
		p.session.observe(event)
	}

	async toggle(owner: BrowserWindow, projectId: string, source?: string) {
		const prior = this.panel
		if (prior) {
			if (prior.session.state.running) {
				this.stop()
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
			provider: (id, request, selected) =>
				operator.answerQuestion(id, request, {
					kind: 'answer',
					answers: [{ questionId: 'computer-use-other-provider', selectedOptionIds: [selected] }],
				}),
			answer: (id, request, choice) => pill.answerFor(id, request, choice),
			paint: (state) => this.showState(panel, state),
		})
		const voice = new ControlBarVoice({
			service: listening,
			accepted,
			transcript: (text, review) => this.transcript(panel, text, review),
			failed: (message) => {
				if (!win.isDestroyed()) win.webContents.send('control-bar:voice-failed', message)
			},
		})
		const panel: Panel = {
			position: new ControlBarPosition(win, screen, {
				notch: this.options.notch,
				interactive: process.platform === 'darwin',
				reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
				changed: () => this.showState(panel, task.state),
			}),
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
			accepted: () =>
				this.panel === panel &&
				panel.visible &&
				win.isVisible() &&
				((voice.active && accepted()) || (!!panel.plan?.connected && this.options.continuous())),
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
		const updatePosition = () => {
			if (this.panel === panel) this.preferencesChanged()
		}
		screen.on('display-metrics-changed', updatePosition)
		screen.on('display-removed', updatePosition)
		owner.once('closed', ownerClosed)
		win.once('closed', () => {
			panel.position.close()
			owner.removeListener('closed', ownerClosed)
			screen.removeListener('display-metrics-changed', updatePosition)
			screen.removeListener('display-removed', updatePosition)
			if (this.panel === panel) {
				this.panel = undefined
				this.ink.clear()
			}
			task.close()
			this.cancelVoice(panel)
		})
		win.on('show', () => panel.position.show())
		win.on('hide', () => {
			panel.position.hide()
			this.ink.clear()
			if (this.panel === panel) this.interruptVoice()
		})
		win.webContents.once('render-process-gone', ownerClosed)
		win.webContents.on('will-navigate', (event) => event.preventDefault())
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		win.setAlwaysOnTop(true, 'screen-saver')
		if (process.platform !== 'linux')
			win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
		win.setContentProtection(true)
		markProtectedByDefault(win)
		panel.position.place(78)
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

	stop(id?: string) {
		const p = this.panel
		if (!p || (id !== undefined && id !== p.session.id)) return false
		this.ink.clear()
		this.interruptVoice()
		p.session.stop()
		return true
	}

	interruptVoice(localOnly = false) {
		const p = this.panel
		if (!p || (localOnly && p.plan)) return
		this.cancelVoice(p)
		if (!p.window.isDestroyed())
			p.window.webContents.send('control-bar:voice-failed', 'Voice input stopped.')
	}

	close() {
		const p = this.panel
		this.panel = undefined
		this.ink.clear()
		if (!p) return
		this.cancelVoice(p)
		p.session.close()
		if (!p.window.isDestroyed()) p.window.destroy()
	}
}
