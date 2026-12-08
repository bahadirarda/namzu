import { describe, expect, it } from 'vitest'
import {
	PASTE_FROM,
	isSecretField,
	isTextRole,
	judgeTyped,
	linesOf,
	looksLikeHint,
	sameWindow,
} from '../adapters/cua-driver/text-field.js'

describe('looksLikeHint', () => {
	it('reads a one-line value with a trailing break as the hint of an empty rich box', () => {
		expect(looksLikeHint({ role: 'Edit', name: 'Message', value: 'Type a message\n' })).toBe(true)
	})
	it('does not read a document with one line and a final break as a hint', () => {
		expect(looksLikeHint({ role: 'Document', name: 'Editor', value: 'x = 1\n' })).toBe(false)
	})

	it('reads a value equal to the name as a hint', () => {
		expect(looksLikeHint({ role: 'Edit', name: 'Search', value: 'Search' })).toBe(true)
	})
	it('keeps real content, several lines and other roles', () => {
		expect(looksLikeHint({ role: 'Edit', name: 'Message', value: 'hello' })).toBe(false)
		expect(looksLikeHint({ role: 'Edit', name: 'Message', value: 'a\nb\n' })).toBe(false)
		expect(looksLikeHint({ role: 'Button', name: 'x', value: 'Type\n' })).toBe(false)
		expect(looksLikeHint({ role: 'Edit', name: 'Message' })).toBe(false)
		expect(looksLikeHint({ role: 'Edit', name: 'Message', value: '' })).toBe(false)
	})
})

describe('judgeTyped', () => {
	const facts = { role: 'Edit', name: 'Message' }
	it('verifies text that is there, whitespace collapsed', () => {
		expect(judgeTyped(facts, 'a\nb', { value: 'a b' }, 'Typed.').delivery).toBe(
			'delivered_verified',
		)
	})
	it('verifies an empty box after a clear, hint or not', () => {
		expect(judgeTyped(facts, '', { value: 'Type a message\n' }, 'x').delivery).toBe(
			'delivered_verified',
		)
		expect(judgeTyped(facts, '', { value: 'left' }, 'x').delivery).toBe('delivered_unverified')
	})
	it('does not verify what cannot be read', () => {
		expect(judgeTyped(facts, 'a', undefined, 'x').delivery).toBe('delivered_unverified')
		expect(judgeTyped(facts, 'a', {}, 'x').delivery).toBe('delivered_unverified')
	})
})

describe('small helpers', () => {
	it('splits lines on any break', () => {
		expect(linesOf('a\r\nb\rc\nd')).toEqual(['a', 'b', 'c', 'd'])
	})
	it('names text roles, secret fields and equal handles', () => {
		expect(isTextRole('Edit')).toBe(true)
		expect(isTextRole('ComboBox')).toBe(false)
		expect(isSecretField({ name: 'Password' })).toBe(true)
		expect(isSecretField({ name: 'Şifre' })).toBe(true)
		expect(isSecretField({ name: 'Message', automationId: 'pinBox' })).toBe(false)
		expect(isSecretField({ name: 'Message' })).toBe(false)
		expect(sameWindow('0x64', '100')).toBe(true)
		expect(sameWindow('0x64', '0x65')).toBe(false)
		expect(PASTE_FROM).toBeGreaterThan(100)
	})
})
