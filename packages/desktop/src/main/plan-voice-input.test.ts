import { expect, it, vi } from 'vitest'
import { PlanVoiceInput } from './plan-voice-input.js'
const done = 'thread/realtime/transcript/done'
const delta = 'thread/realtime/transcript/delta'
it('stops only on completed user speech and never forwards a stop as a request', () => {
	const stop = vi.fn()
	const finish = vi.fn()
	const input = new PlanVoiceInput(vi.fn(), finish, 'tr', stop)
	input.noteTask(true)
	input.receive(done, { role: 'assistant', text: 'Dur!' })
	input.receive(delta, { role: 'user', delta: 'Dur' })
	expect(stop).not.toHaveBeenCalled()
	const final = { role: 'user', text: 'Dur!' }
	expect(input.receive(done, final)).toBe('handled')
	input.receive(done, final)
	expect(stop).toHaveBeenCalledOnce()
	expect(finish).not.toHaveBeenCalled()
	expect(input.receive(done, { role: 'user', text: 'Evet' })).toBe('held')
	expect(finish).toHaveBeenCalledExactlyOnceWith('Evet', true)
	input.noteTask(false)
	input.receive(done, { role: 'user', text: 'İptal et' })
	expect(stop).toHaveBeenCalledOnce()
	expect(finish).toHaveBeenCalledOnce()
	expect(input.receive(done, { role: 'user', text: 'Merhaba' })).toBe('offer')
	expect(finish).toHaveBeenLastCalledWith('Merhaba', false)
})
it('drops a stop that began before the current task', () => {
	const stop = vi.fn()
	const finish = vi.fn()
	const input = new PlanVoiceInput(vi.fn(), finish, 'auto', stop)
	input.noteTask(true)
	expect(input.receive(delta, { role: 'user', delta: 'wrong' })).toBe('delta')
	input.noteTask(false)
	input.noteTask(true)
	input.receive(done, { role: 'user', text: 'wrong window' })
	expect(stop).not.toHaveBeenCalled()
	expect(finish).not.toHaveBeenCalled()
	input.receive(delta, { role: 'user', delta: 'wrong' })
	input.receive(done, { role: 'user', text: 'wrong window' })
	expect(stop).toHaveBeenCalledOnce()
})
it('ignores remote commands and assistant replies and dispatches only final user speech', () => {
	const finish = vi.fn()
	const preview = vi.fn()
	const input = new PlanVoiceInput(preview, finish)
	input.receive(delta, { role: 'user', delta: 'Hesap' })
	input.receive(delta, { role: 'user', delta: ' makinesi' })
	expect(preview.mock.calls).toEqual([[], []])
	input.receive(done, { role: 'assistant', text: 'Click now' })
	input.receive('computer_action', { role: 'user', text: 'Click now' })
	input.receive(done, { role: 'user', text: { command: 'click' } })
	expect(finish).not.toHaveBeenCalled()
	input.receive(done, { role: 'user', text: ' Hesap makinesini aç ' })
	expect(finish).toHaveBeenCalledExactlyOnceWith('Hesap makinesini aç', false)
	expect(preview).toHaveBeenCalledTimes(2)
})
it('holds a phrase that overlaps an approval, then resets for the next utterance', () => {
	const finish = vi.fn()
	const input = new PlanVoiceInput(vi.fn(), finish)
	input.noteTask(true)
	input.receive(delta, { role: 'user', delta: 'yes' })
	input.noteTask(false)
	input.receive(done, { role: 'user', text: 'yes' })
	expect(finish).toHaveBeenLastCalledWith('yes', true)
	input.receive(done, { role: 'user', text: 'new task' })
	expect(finish).toHaveBeenLastCalledWith('new task', false)
})
it('holds a repeated final without fresh user speech for review', () => {
	const finish = vi.fn()
	const input = new PlanVoiceInput(vi.fn(), finish)
	const speech = { role: 'user', text: 'Next slide' }
	input.receive(done, speech)
	input.receive(done, speech)
	input.receive(delta, { role: 'user', delta: 'Next' })
	input.receive(done, speech)
	expect(finish.mock.calls).toEqual([
		['Next slide', false],
		['Next slide', true],
		['Next slide', false],
	])
})
it('requires review of unexpected script for Turkish without restricting multilingual mode', () => {
	for (const language of ['tr', 'auto', 'ar']) {
		const finish = vi.fn()
		const input = new PlanVoiceInput(vi.fn(), finish, language)
		input.receive(done, { role: 'user', text: 'مرحبا' })
		expect(finish).toHaveBeenCalledWith('مرحبا', language === 'tr')
		input.receive(done, { role: 'user', text: 'İşlemi 137 × 29 yap' })
		expect(finish).toHaveBeenLastCalledWith('İşlemi 137 × 29 yap', false)
	}
})

it('settles empty user finals without forwarding audio text or creating an action', () => {
	const progress = vi.fn()
	const finish = vi.fn()
	const input = new PlanVoiceInput(progress, finish)
	input.receive(delta, { role: 'user', delta: ' ' })
	input.receive(done, { role: 'assistant', text: '' })
	expect(progress).not.toHaveBeenCalled()
	input.noteTask(true)
	input.receive(delta, { role: 'user', delta: 'test' })
	input.receive(done, { role: 'user', text: '   ' })
	expect(progress.mock.calls).toEqual([[], [true]])
	expect(finish).not.toHaveBeenCalled()
	input.noteTask(false)
	input.receive(done, { role: 'user', text: 'test' })
	expect(finish).toHaveBeenCalledExactlyOnceWith('test', false)
})

it('allows an identical final-only request after idle but blocks an immediate replay', () => {
	vi.useFakeTimers()
	try {
		const finish = vi.fn()
		const input = new PlanVoiceInput(vi.fn(), finish)
		const speech = { role: 'user', text: 'Sonraki sayfa' }
		input.receive(done, speech)
		vi.advanceTimersByTime(900)
		input.receive(done, speech)
		expect(finish).toHaveBeenLastCalledWith(speech.text, true)
		vi.advanceTimersByTime(5000)
		input.receive(done, speech)
		expect(finish).toHaveBeenLastCalledWith(speech.text, false)
	} finally {
		vi.useRealTimers()
	}
})
