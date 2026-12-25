import { expect, it } from 'vitest'
import { languageLabel, matchesModel } from './model-language.js'

it('names detection and recognised languages and preserves unfamiliar codes', () => {
	expect(languageLabel('auto')).toBe('Detect automatically')
	expect(languageLabel('tr')).toBe('Turkish')
	expect(languageLabel('invalid_code')).toBe('invalid_code')
	expect(matchesModel('invalid_code', [], ['invalid_code'])).toBe(true)
})

it.each([
	['tr', 'Türkçe'],
	['tr', 'TURKCE'],
	['tr', 'Turkish'],
	['tr', 'TR'],
	['de', 'Deutsch'],
	['fr', 'francais'],
	['es', 'ESPAÑOL'],
	['ja', '日本語'],
	['ar', 'العربية'],
	['auto', 'detect automatically'],
])('finds %s using %s', (code, query) => {
	expect(matchesModel(query, [], [code])).toBe(true)
})

it('matches every term across provider, model, description, and language in any order', () => {
	const fields = ['Publisher/Ses', 'Kısa', 'İstanbul voice']
	expect(matchesModel('  turkce  KISA\tistanbul  publisher ', fields, ['tr', 'en'])).toBe(true)
	expect(matchesModel('istanbul Japanese', fields, ['tr', 'en'])).toBe(false)
	expect(matchesModel('   ', fields)).toBe(true)
	expect(matchesModel('ollama 4B', ['Qwen3-VL', 'qwen3-vl:4b', 'Ollama'])).toBe(true)
})
