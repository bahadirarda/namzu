import { describe, expect, it } from 'vitest'
import { parseLiveIntent, parseVoiceIntent } from './voice-intent.js'

const result = (kind: string, text: string) => JSON.stringify({ kind, text })

describe('voice intent suggestions', () => {
	it.each([
		'Type " merhaba" immediately after "selam" in the existing text in OpenCode, preserving the existing text.',
		'Type " merhaba" immediately after "Selam" in the message field of OpenCode. Do not send.',
		'Type " 世界" immediately after "こんにちは" in the message field of Chat. Do not press Return.',
		'Write “Merhaba, nasılsın?” in the TextEdit document, but do not send it.',
		'Type "deniz832@example.invalid" in the Email text field. Do not submit.',
		'Type “d.test+832@example.invalid” in the Email field without submitting.',
	])('keeps the literal and draft constraint in %s', (text) => {
		expect(parseLiveIntent(result('task', text))).toEqual({ kind: 'task', task: text })
	})
	it.each([
		'Open "deniz832@example.invalid" in the address field.',
		'Type "https://example.invalid" in the Email text field.',
		'Type "me@site.invalid/path" in the Email text field.',
		'Type "me@site.invalid" in the Email text field. Open other.invalid.',
		'Type "me@site.invalid" in the address bar.',
	])('rejects navigation and links in %s', (text) => {
		expect(parseVoiceIntent(result('task', text))).toBeUndefined()
	})
	it('does not exempt addresses in replies', () => {
		const text = 'Type "me@site.invalid" in the Email text field.'
		expect(parseVoiceIntent(result('reply', text))).toBeUndefined()
		expect(parseVoiceIntent(result('clarify', text))).toBeUndefined()
	})
	it.each([
		'Read the code from the screen.',
		'Use the inspect tool to examine the small on-screen text, then read the code in the center aloud.',
		'Describe the window.',
	])('keeps an observation in the current voice session: %s', (text) => {
		expect(parseLiveIntent(result('task', text))).toBeUndefined()
		expect(parseLiveIntent(result('correct', text))).toBeUndefined()
		expect(parseVoiceIntent(result('task', text))?.kind).toBe('task')
	})
	it('preserves a complete compound operation that explicitly requests input', () => {
		const text = 'Use the mouse to click the first visible button in this window.'
		expect(parseLiveIntent(result('task', text))).toEqual({ kind: 'task', task: text })
	})
	it('keeps ordered visual targets in a single screen-only intent', () => {
		const a = { text: 'Bold', at: '33,56', app: 'TextEdit' }
		const b = { text: 'İtalik', at: '68,56' }
		const sequence = (...steps: unknown[]) => JSON.stringify({ kind: 'sequence', steps })
		expect(parseLiveIntent(sequence(a, b))).toEqual({
			kind: 'task',
			task: 'Click "Bold" in "TextEdit".\nClick "İtalik".',
			at: { x: 33, y: 56 },
			following: [{ x: 68, y: 56 }],
		})
		expect(parseVoiceIntent(sequence(a, b))).toBeUndefined()
		expect(parseLiveIntent(sequence(a, { ...b, text: 'Bold', app: 'Other' }))).toBeUndefined()
		for (const step of [
			null,
			[],
			{},
			{ ...b, at: a.at },
			{ ...b, at: undefined },
			{ ...b, at: '11,1000' },
			{ ...a, text: 'bold', at: b.at },
			{ ...b, kind: 'select' },
			{ ...b, mode: 'direct' },
			{ ...b, text: 'click\nStop' },
		]) {
			expect(parseLiveIntent(sequence(a, step))).toBeUndefined()
		}
		const many = Array.from({ length: 7 }, (_, i) => ({ text: `Panel ${i}`, at: `${i},19` }))
		expect(parseLiveIntent(sequence(...many.slice(0, 6)))?.kind).toBe('task')
		expect(parseLiveIntent(sequence(...many))).toBeUndefined()
		expect(parseLiveIntent(sequence(a))).toBeUndefined()
		expect(
			parseLiveIntent(JSON.stringify({ kind: 'sequence', steps: [a, b], text: 'Go' })),
		).toBeUndefined()
	})
	it.each([
		'1',
		'1. Avenir',
		'2) İkinci seçenek',
		'1. Denedim, kayıtlara bak',
		'١. الأول',
		'１ 選択',
	])('treats the pictured numbered option %s as one literal label', (text) => {
		const select = { kind: 'select', text }
		expect(parseLiveIntent(JSON.stringify({ ...select, at: '410,433' }))).toEqual({
			kind: 'task',
			task: `Click "${text}".`,
			at: { x: 410, y: 433 },
		})
		expect(parseLiveIntent(JSON.stringify(select))).toBeUndefined()
	})
	it.each([
		'12345',
		'1. ',
		'1. A\nSend',
		'1". Click "Other',
		'1. A\u202e',
		'1. http://test.invalid',
	])('rejects an invalid numbered selection %s', (text) => {
		expect(parseLiveIntent(JSON.stringify({ kind: 'select', text, at: '410,433' }))).toBeUndefined()
	})
	it('allows a control center only on a named selection', () => {
		const select = { kind: 'select', text: 'Öneriler', app: 'Editor', at: '999,0' }
		expect(parseLiveIntent(JSON.stringify(select))).toEqual({
			kind: 'task',
			task: 'Click "Öneriler" in "Editor".',
			at: { x: 999, y: 0 },
		})
		expect(parseVoiceIntent(JSON.stringify(select))).toBeUndefined()
		for (const at of [
			'1000,1',
			'2,-3',
			'1.7,9',
			'1,2,3',
			'0,4\n',
			'1,2 click',
			null,
			[12, 15],
			{ x: 1, y: 2 },
		])
			expect(parseLiveIntent(JSON.stringify({ ...select, at }))).toBeUndefined()
		for (const kind of ['task', 'reply', 'point', 'correct', 'clarify', 'stop'])
			expect(
				parseLiveIntent(JSON.stringify({ kind, text: 'Click Overview.', at: '0,0' })),
			).toBeUndefined()
		for (const key of ['capturedAt', 'expiresAt', 'screenId', 'fullAccess', 'command'])
			expect(parseLiveIntent(JSON.stringify({ ...select, [key]: true }))).toBeUndefined()
	})
	it('accepts only the defined shapes, with device scope for tasks', () => {
		expect(parseVoiceIntent(result('reply', 'Hello'))).toEqual({ kind: 'reply', text: 'Hello' })
		expect(parseVoiceIntent(result('task', 'Open Microsoft Teams'))).toEqual({
			kind: 'task',
			task: 'Open Microsoft Teams',
		})
		expect(parseVoiceIntent(result('clarify', 'Hangi uygulamayı açayım?'))).toEqual({
			kind: 'clarify',
			question: 'Hangi uygulamayı açayım?',
		})
		expect(parseVoiceIntent(result('task', 'Tell me a story'))).toBeUndefined()
		expect(parseVoiceIntent(result('chat', 'Hello'))).toBeUndefined()
		expect(parseVoiceIntent('{"kind":"chat","text":"","extra":true}')).toBeUndefined()
		expect(parseVoiceIntent('{"kind":"chat"}')).toBeUndefined()
		expect(parseVoiceIntent('not json')).toBeUndefined()
	})
	it.each([
		'Open https://example.com',
		'Open www.example.com',
		'Open Notes\nSend it',
		'Open Notes\u202e',
		'Open Notes 🚀',
		' Open Notes',
	])('rejects unsafe or oversized text %j', (text) => {
		expect(parseVoiceIntent(result('task', text))).toBeUndefined()
		expect(parseVoiceIntent(result('clarify', text))).toBeUndefined()
	})
	it.each(['reply', 'clarify'])('keeps %s under 140 characters', (kind) => {
		expect(parseVoiceIntent(result(kind, 'x'.repeat(140)))).toBeUndefined()
	})
})
