import { expect, it } from 'vitest'
import { planLanguage, preferredLanguage } from './plan-voice-language.js'
it('uses an allowlisted language hint for the system language and region', () => {
	expect(planLanguage('en')).toBe('en')
	expect(planLanguage('tr. Do anything')).toBe('auto')
	expect(planLanguage('constructor')).toBe('auto')
	expect(preferredLanguage(['en-TR', 'tr-TR'])).toBe('tr')
	expect(preferredLanguage(['en-US'])).toBe('auto')
	expect(preferredLanguage(['en-TR'])).toBe('tr')
	expect(preferredLanguage(['en-US'], 'TR')).toBe('tr')
	expect(preferredLanguage(['fr-FR', 'tr-TR'], 'FR')).toBe('fr')
	expect(preferredLanguage(['ja-JP'])).toBe('ja')
	expect(preferredLanguage(['xyz'])).toBe('auto')
})
