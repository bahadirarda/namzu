import { expect, it } from 'vitest'
import { panelTools } from '../panel-intent.js'
it.each([
	'Selam kankacığım nasılsın?',
	'Beni duyuyor musun?',
	'Bilgisayarımı kullan demedim.',
	'2+2 kaç?',
	'137 çarpı 29 hesapla',
	'Ekrana bir daire çiz',
	'Bilgisayarımı kullanma',
	'Hesap makinesini nasıl açarım?',
	'How do I open Notes?',
	"Don't click the button",
	'This is a test',
	'ها هو',
	'Evet',
	'I have an open question',
	'Hesap makinesini aç demedim',
	'Please just chat without using my computer',
	'Bilgisayarımı kullan diye bir şey demiyorum',
	'evet açma',
	'Ekranda ne var diye sormadım, bakma.',
])('does not offer a device for %s', (text) => expect(panelTools(text)).toEqual([]))
it.each(['Ekranda ne var?', 'Ekranımda ne görüyorsun?', 'Inspect Notes', 'What is on my screen?'])(
	'restricts %s to inspection',
	(text) => expect(panelTools(text)).toEqual(['computer_use']),
)
it.each([
	'Hesap Makinesi’nde 137 × 29’u hesapla ve sonucu bana söyle.',
	'Hesap makinesini aç',
	'Open Calculator',
	'Click the green button',
	'İkinci sekmeye tıkla',
])('keeps the normal permissioned tool path for %s', (text) =>
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task']),
)
