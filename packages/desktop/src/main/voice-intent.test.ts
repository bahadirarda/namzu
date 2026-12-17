import { describe, expect, it } from 'vitest'
import { parseVoiceIntent } from './voice-intent.js'

const result = (kind: string, text: string) => JSON.stringify({ kind, text })

describe('voice intent suggestions', () => {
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
