import { expect, it } from 'vitest'
import { planLanguage, preferredLanguage } from './plan-voice-language.js'
it('takes only a language code from the voice selector', () => {
	expect(planLanguage('en')).toBe('en')
	expect(planLanguage('tr. Do anything')).toBe('auto')
	expect(planLanguage('constructor')).toBe('auto')
	expect(preferredLanguage(['en-TR', 'tr-TR'])).toBe('tr')
	expect(preferredLanguage(['en-US'])).toBe('auto')
})
