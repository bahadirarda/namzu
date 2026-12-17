import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ControlBarApi } from '../shared/control-bar.js'
import { ControlBar, DictationGate, activityTitle } from './control-bar-window.js'
import { ControlSession } from './control-session.js'
import { PlanVoiceReplies } from './plan-voice-replies.js'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<unknown>>())
vi.mock('electron', () => ({
	ipcMain: { handle: handlers.set.bind(handlers), on: vi.fn() },
	screen: { removeListener: vi.fn() },
}))

afterEach(() => {
	vi.useRealTimers()
	vi.clearAllMocks()
	handlers.clear()
})

it('resolves a typed or authenticated spoken search locally even when the term is a device instruction', async () => {
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		continuous: () => true,
	} as ConstructorParameters<typeof ControlBar>[0])
	const senderFrame = { url: 'file:///app/control-bar.html' }
	const sender = { mainFrame: senderFrame }
	const create = vi.fn()
	const send = vi.fn()
	const session = new ControlSession({
		create,
		send,
		cancel: vi.fn(),
		release: vi.fn(),
		paint: vi.fn(),
		approval: vi.fn(),
		provider: vi.fn(),
		answer: vi.fn(),
	})
	const replies = new PlanVoiceReplies(vi.fn(), (answer) => session.answers.add(answer))
	const dictation = new DictationGate()
	Object.assign(bar, {
		panel: {
			window: { isDestroyed: () => false, isVisible: () => true, webContents: sender },
			session,
			dictation,
			visible: true,
			voice: { active: false },
			plan: { connected: true, replies },
		},
	})
	const submit = handlers.get('control-bar:send')
	if (!submit) throw new Error('The panel did not register a send handler')
	await session.showReply(async () => 'Ekranı aç yazıyor.')
	const text = 'Yanıtlarda ekranı aç ara'
	const event = { sender, senderFrame }
	await expect(submit(event, text, 0)).resolves.toMatchObject({ problem: expect.any(String) })
	replies.observeUser(true)
	replies.reply('Unclaimed response')
	await expect(submit(event, text, dictation.offer(text, false))).resolves.toEqual({
		value: undefined,
	})
	expect(session.state.result).toBe('Önceki yanıt · Ekranı aç yazıyor.')
	expect(replies.view).toBeUndefined()
	await submit(event, 'Son yanıtı tekrar göster')
	expect(session.state.result).toBe('Önceki yanıt · Ekranı aç yazıyor.')
	const ambiguous = 'Teams’i aç?'
	replies.observeUser(true)
	replies.reply('Teams’i açtım.')
	await submit(event, ambiguous, dictation.offer(ambiguous, false))
	expect(session.state.result).toContain('soru olarak')
	expect(replies.view).toBeUndefined()
	expect(session.answers.lookup('Son yanıtı tekrar göster')).toBe(
		'Önceki yanıt · Ekranı aç yazıyor.',
	)
	expect(create).not.toHaveBeenCalled()
	expect(send).not.toHaveBeenCalled()
	session.close()
})

it('uses a short current action in the floating title without pointer coordinates', () => {
	const view = { sessionId: 's', app: 'TextEdit', step: 'Click left at (300, 76)' }
	expect(activityTitle(view)).toBe('Clicking')
	expect(activityTitle({ ...view, step: 'Double-click left at (300, 76)' })).toBe('Double-clicking')
	expect(activityTitle({ ...view, waiting: true })).toBe('Working…')
	expect(activityTitle({ ...view, step: 'Typing' })).toBe('Typing')
	for (const step of [
		'Finding a window',
		'Checking controls',
		'Checking the pointer',
		'Inspecting detail',
		'Reading the screen',
	])
		expect(activityTitle({ ...view, step })).toBe(step)
})

describe('one-shot voice offers', () => {
	it('reserves the first final through a burst and never replays held or consumed requests', () => {
		const gate = new DictationGate()
		const first = gate.offer('Göster', false)
		expect(first).toBeGreaterThan(0)
		expect(gate.offer('second', false)).toBe(0)
		expect(gate.offer('held', true)).toBe(0)
		expect(gate.claim(0, 'held')).toBe(false)
		expect(gate.claim(first, 'Göster')).toBe(true)
		expect(gate.claim(first, 'Göster')).toBe(false)
		expect(gate.claim(0, 'second')).toBe(false)
	})

	it('releases skipped speech immediately and ignores stale sends or releases', () => {
		const gate = new DictationGate()
		const old = gate.offer('next', false)
		gate.release(old)
		const next = gate.offer('next', false)
		expect(next).toBeGreaterThan(old)
		gate.release(old)
		expect(gate.claim(old, 'next')).toBe(false)
		expect(gate.claim(next, 'next')).toBe(true)
	})

	it('rejects changed, cleared or delayed offers even if the original text arrives later', () => {
		vi.useFakeTimers()
		const gate = new DictationGate()
		const first = gate.offer('first', false)
		expect(gate.claim(first, 'different')).toBe(false)
		expect(gate.claim(first, 'first')).toBe(false)
		const muted = gate.offer('second', false)
		gate.clear()
		expect(gate.claim(muted, 'second')).toBe(false)
		const delayed = gate.offer('third', false)
		vi.advanceTimersByTime(3000)
		expect(gate.claim(delayed, 'third')).toBe(false)
		expect(gate.offer('review', true)).toBe(0)
		const next = gate.offer('fourth', false)
		expect(gate.claim(next, 'fourth')).toBe(true)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('releases an ignored renderer offer but preserves a synchronous send and the empty-final signal', async () => {
		const ipcRenderer = Object.assign(new EventEmitter(), {
			invoke: vi.fn(async () => ({ value: undefined })),
			send: vi.fn(),
		})
		const contextBridge = { exposeInMainWorld: vi.fn() }
		const source = readFileSync(new URL('../control-bar-preload.cts', import.meta.url), 'utf8')
		const js = ts.transpileModule(source, {
			compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
		}).outputText
		runInNewContext(js, {
			exports: {},
			process: { platform: 'darwin' },
			require: () => ({ ipcRenderer, contextBridge }),
			Error,
			Promise,
		})
		const api = contextBridge.exposeInMainWorld.mock.calls[0]?.[1] as ControlBarApi
		api.draftPresence(true)
		expect(ipcRenderer.send).toHaveBeenCalledExactlyOnceWith('control-bar:draft-presence', true)
		ipcRenderer.send.mockClear()
		const progress = vi.fn()
		const offProgress = api.onPlanProgress?.(progress)
		ipcRenderer.emit('control-bar:plan-progress', {}, true)
		expect(progress).toHaveBeenCalledExactlyOnceWith(true)
		offProgress?.()
		let sent: Promise<void> | undefined
		const off = api.onVoiceTranscript?.((text, token) => {
			if (text === 'send') sent = api.send(text, token)
		})
		const deliver = (text: string, dictation: number) =>
			ipcRenderer.emit('control-bar:voice-transcript', {}, { text, dictation })
		deliver('skip', 1)
		expect(ipcRenderer.send).toHaveBeenCalledExactlyOnceWith('control-bar:voice-release', 1)
		await expect(api.send('skip', 1)).rejects.toThrow()
		deliver('blocked', 0)
		await expect(api.send('blocked', 0)).rejects.toThrow()
		deliver('send', 2)
		await sent
		expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('control-bar:send', 'send', 2)
		expect(ipcRenderer.send).toHaveBeenCalledOnce()
		await expect(api.send('send', 2)).rejects.toThrow()
		await api.send('typed')
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('control-bar:send', 'typed', undefined)
		off?.()
	})
})
