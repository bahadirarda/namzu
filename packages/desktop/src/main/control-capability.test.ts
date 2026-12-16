import { describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import {
	controlCapabilityReply,
	isControlCapabilityQuestion,
	resolveControlCapability,
	terminalEditReply,
} from './control-capability.js'

describe('terminal input limits', () => {
	it.each([
		'Terminal’e Selam yaz.',
		'Terminale Selam yazar mısın?',
		'Terminal penceresine Selam yaz',
		'Terminal’deki Selam yazısını sil.',
		'Terminal oturumundaki son kelimeyi sil',
		'Please type hello into the Terminal window.',
		'Erase hello from Terminal',
	])('can answer without reading the desktop for %s', (text) => {
		expect(terminalEditReply(text)).toContain('Terminal')
	})
	it.each([
		'Terminal’e tıkla.',
		'Terminal’i öne getir',
		'Terminal’e Selam yazma.',
		'Terminal’e nasıl yazı yazılır?',
		'Terminal hakkında şiir yaz',
		'Type Terminal in TextEdit',
		'Do not type anything in Terminal',
		'Terminal’e tıkla ve Selam yaz.',
		'Şimdi Selam yaz',
		'Sil',
	])('leaves other intents and ambiguous follow-ups alone for %s', (text) => {
		expect(terminalEditReply(text)).toBeUndefined()
	})
})

describe('computer capability questions', () => {
	it.each([
		'bilgisayarı kullanabiliyor musn?',
		'Bilgisayarımı kullanabilir misin?',
		'Ekranı görebiliyor musun?',
		'Bilgisayara erişimin var mı?',
		'Can you use my computer?',
		'Could you see the screen?',
	])('accepts a standalone question: %s', (text) => {
		expect(isControlCapabilityQuestion(text)).toBe(true)
	})
	it.each([
		'Bilgisayarı kullan ve Notlar’ı aç',
		'Bilgisayarı kullanabiliyor musun? Notları aç.',
		'Bilgisayarı kullanabiliyor musun ve metni sil',
		'TextEdit penceresini görebiliyor musun?',
		'Can you use my computer and open Notes?',
		'Use my computer',
		'',
		'a'.repeat(161),
	])('does not intercept a task or unrelated text: %s', (text) => {
		expect(isControlCapabilityQuestion(text)).toBe(false)
	})
	it('reports only verified access and names missing permissions', () => {
		expect(
			controlCapabilityReply('Can you use my computer?', {
				accessibility: true,
				screenCapture: true,
			}),
		).toContain('Yes, I can')
		expect(controlCapabilityReply('Can you use my computer?', undefined)).toContain('can’t verify')
		expect(controlCapabilityReply('', { accessibility: true, screenCapture: true })).toBe(
			'Evet, belirli bir görev verdiğinde bilgisayarını kullanabilirim.',
		)
		expect(controlCapabilityReply('', undefined)).toContain('doğrulayamıyorum')
		expect(controlCapabilityReply('', { accessibility: false, screenCapture: false })).toContain(
			'Erişilebilirlik ve Ekran Kaydı',
		)
		expect(controlCapabilityReply('', { accessibility: false, screenCapture: true })).toContain(
			'Erişilebilirlik izni',
		)
		expect(controlCapabilityReply('', { accessibility: true, screenCapture: false })).toContain(
			'Ekran Kaydı izni',
		)
	})
	it('respects project policy, including a revocation while permissions are read', async () => {
		const permissions = vi.fn(async () => ({ accessibility: true, screenCapture: true }))
		expect(
			await resolveControlCapability('Can you use my computer?', () => false, permissions),
		).toContain('turned off')
		expect(permissions).not.toHaveBeenCalled()
		const allowed = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)
		expect(
			await resolveControlCapability('bilgisayarı kullanabiliyor musn?', allowed, permissions),
		).toContain('kapalı')
	})
})
