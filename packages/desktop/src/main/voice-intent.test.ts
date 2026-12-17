import { describe, expect, it } from 'vitest'
import { parseLiveIntent, parseVoiceIntent } from './voice-intent.js'

const result = (kind: string, text: string) => JSON.stringify({ kind, text })

describe('voice intent suggestions', () => {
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
