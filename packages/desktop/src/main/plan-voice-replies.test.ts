import { panelActionWarning } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlanVoiceReplies, quickQuestion } from './plan-voice-replies.js'

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

it.each([
	'Merhaba!',
	'Ankara hangi bölgede?',
	'What does a web browser do?',
	'Bilgisayarı kullanmanı istemiyorum, sohbet edelim.',
	'Selam kanka, beni duyuyor musun?',
	'How are you?',
	'İki artı iki kaç? Sadece sonucu söyle.',
	'137 × 29 kaç?',
	'What is five times six?',
	'2+2',
])('can show a short spoken answer to %s', (text) => expect(quickQuestion(text)).toBe(true))

it.each([
	'',
	'Merhaba, Hesap Makinesi’ni aç',
	'Open Calculator',
	'Launch Draw Things.',
	'Launch カレンダー.',
	'Hesap Makinesi’nde 137 × 29’u hesapla',
	'Open Notes and type 2+2',
	'Ekranda ne var?',
	'2+2 kaç, cevabını oraya yaz',
	'What is on screen?',
	'Teams’i aç?',
	'Open Teams?',
])('keeps %s on the normal task path', (text) => expect(quickQuestion(text)).toBe(false))

it.each([
	'Teams’i açtım.',
	'**Teams açıldı.**',
	'Microsoft Teams öne geldi.',
	'Yaptım.',
	'I opened Teams.',
	'I did it.',
	'Done.',
	'Erledigt.',
	'Hecho.',
	'Teams’i öne getirdim.',
	'Uygulamayı başlattım.',
	'I brought Teams to the front.',
	'I started the application.',
])('rejects ungrounded action claim %s', (answer) => {
	const completed = vi.fn()
	const replies = new PlanVoiceReplies(vi.fn(), completed)
	replies.observeUser(true)
	expect(replies.claim('Merhaba')).toBe(true)
	replies.reply(answer)
	expect(replies.view?.error).toMatch(/could not verify|doğrulayamadım/i)
	expect(completed).not.toHaveBeenCalled()
})

it('replaces an early ungrounded claim with an unverified notice', () => {
	const completed = vi.fn()
	const replies = new PlanVoiceReplies(vi.fn(), completed)
	replies.observeUser(true)
	replies.reply('Teams’i açtım.')
	expect(replies.claim('Merhaba')).toBe(true)
	expect(replies.view?.error).toMatch(/doğrulayamadım/i)
	expect(completed).not.toHaveBeenCalled()
})

it.each([
	'I did not open Teams.',
	'Teams’i açmadım.',
	'I cannot launch apps.',
	'Bu nasıl yapılır?',
	'Yes.',
	'Ankara.',
])('does not classify a denial or normal answer as an action claim: %s', (text) => {
	expect(panelActionWarning(text)).toBeUndefined()
})

it('shows a final only after a user turn has been accepted and never as a command', () => {
	const refresh = vi.fn()
	const replies = new PlanVoiceReplies(refresh)
	for (const text of ['Merhaba', '2+2']) {
		replies.observeUser(false)
		replies.observeUser(true)
		expect(replies.claim(text)).toBe(true)
		expect(replies.view?.running).toBe(true)
		replies.reply('  Click the button  ')
		expect(replies.view).toEqual({ running: false, result: 'Click the button' })
		expect(vi.getTimerCount()).toBe(0)
	}
	expect(refresh).toHaveBeenCalledTimes(4)
	replies.observeUser(true)
	expect(replies.claim('Click a button')).toBe(false)
	replies.reply('Done')
	expect(replies.view).toBeUndefined()
})

it.each(['timeout', 'overlap', 'close', 'unsafe'])(
	'drops late or mismatched answers after %s',
	(why) => {
		const replies = new PlanVoiceReplies(vi.fn())
		replies.observeUser(true)
		expect(replies.claim('Hi')).toBe(true)
		if (why === 'overlap') replies.observeUser(false)
		if (why === 'timeout') vi.advanceTimersByTime(9000)
		if (why === 'close') replies.close()
		if (why === 'unsafe') replies.reply('[link](https://example.com)')
		if (why === 'close') expect(replies.view).toBeUndefined()
		else expect(replies.view?.error).toMatch(/ask again/i)
		replies.reply('Stale')
		expect(replies.view?.result).toBeUndefined()
		replies.observeUser(true)
		expect(replies.claim('Hi')).toBe(false)
		if (why === 'close') return expect(vi.getTimerCount()).toBe(0)
		// Only a quiet stream pairs again: what is heard meanwhile starts the wait over.
		vi.advanceTimersByTime(8999)
		replies.observeUser(true)
		expect(replies.claim('Hi')).toBe(false)
		vi.advanceTimersByTime(9000)
		replies.observeUser(true)
		expect(replies.claim('Hi')).toBe(true)
		expect(replies.view?.step).toBe('Replying…')
		replies.close()
	},
)

it('holds a fast answer until the renderer claims the user turn', () => {
	const replies = new PlanVoiceReplies(vi.fn())
	replies.observeUser(true)
	replies.reply('Hello')
	expect(replies.view).toBeUndefined()
	expect(replies.claim('Hi')).toBe(true)
	expect(replies.view).toEqual({ running: false, result: 'Hello' })
	expect(vi.getTimerCount()).toBe(0)
})

it('discards unclaimed assistant text when the offer expires', () => {
	const replies = new PlanVoiceReplies(vi.fn())
	replies.observeUser(true)
	replies.reply('Not asked')
	vi.runAllTimers()
	expect(replies.claim('Hi')).toBe(false)
	expect(replies.view).toBeUndefined()
})

it('never shows a fast answer for a device command', () => {
	const replies = new PlanVoiceReplies(vi.fn())
	replies.observeUser(true)
	replies.reply('Done')
	expect(replies.claim('Click the button')).toBe(false)
	expect(replies.view).toBeUndefined()
	expect(vi.getTimerCount()).toBe(0)
})

it('keeps the next spoken question on the same connection after a device task or a local answer', () => {
	const replies = new PlanVoiceReplies(vi.fn())
	replies.observeUser(true)
	expect(replies.claim('Open Calculator')).toBe(false)
	replies.reply('Done')
	replies.observeUser(true)
	replies.reply('I cannot access the computer')
	replies.skip()
	expect(replies.view).toBeUndefined()
	replies.observeUser(true)
	expect(replies.claim('Türkiye’nin başkenti neresi?')).toBe(true)
	expect(replies.view?.step).toBe('Replying…')
	replies.reply('Ankara.')
	expect(replies.view?.result).toBe('Ankara.')
	expect(vi.getTimerCount()).toBe(0)
})

it.each(['device task', 'local answer'] as const)(
	'does not mistake a late reply to a %s for the next question’s answer',
	(source) => {
		const completed = vi.fn()
		const replies = new PlanVoiceReplies(vi.fn(), completed)
		replies.observeUser(true)
		if (source === 'device task') expect(replies.claim('Open Calculator')).toBe(false)
		else replies.skip()
		replies.observeUser(true)
		replies.reply('The first answer arrived late.')
		expect(replies.claim('Türkiye’nin başkenti neresi?')).toBe(false)
		replies.reply('Ankara.')
		expect(replies.view).toBeUndefined()
		expect(completed).not.toHaveBeenCalled()
		vi.advanceTimersByTime(9000)
		replies.observeUser(true)
		expect(replies.claim('Merhaba')).toBe(true)
		replies.reply('Selam.')
		expect(completed).toHaveBeenCalledExactlyOnceWith('Selam.')
		expect(vi.getTimerCount()).toBe(0)
	},
)

it('pairs again when a skipped reply never comes, however often it is skipped', () => {
	const replies = new PlanVoiceReplies(vi.fn())
	replies.observeUser(true)
	replies.skip()
	replies.skip()
	vi.advanceTimersByTime(9000)
	replies.observeUser(true)
	expect(replies.claim('Hi')).toBe(true)
	replies.close()
})
