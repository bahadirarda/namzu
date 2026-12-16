import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ControlBarApi } from '../shared/control-bar.js'
import { DictationGate, activityTitle } from './control-bar-window.js'

vi.mock('electron', () => ({}))

afterEach(() => {
	vi.useRealTimers()
	vi.clearAllMocks()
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
