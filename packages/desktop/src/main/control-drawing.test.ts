import { expect, it } from 'vitest'
import { controlDrawing } from './control-drawing.js'
it('draws only explicit, unambiguous display-relative marks', () => {
	expect(controlDrawing('Ekranın ortasına kırmızı bir daire çiz.')).toEqual([
		{ kind: 'circle', x: 500, y: 500, radius: 65, color: 'red' },
	])
	expect(controlDrawing('Sağ üst köşeye beyaz bir ok çizer misin?')?.[0]).toMatchObject({
		kind: 'arrow',
		x2: 860,
		y2: 160,
		color: 'white',
	})
	expect(controlDrawing('Draw a green box in the bottom left corner')?.[0]).toMatchObject({
		kind: 'box',
		color: 'green',
		x: 70,
		y: 780,
	})
	expect(controlDrawing('Draw a line')?.[0]?.kind).toBe('line')
	expect(controlDrawing('Çizimleri temizle')).toEqual([])
})
it.each([
	'Bana nasıl daire çizilir anlat',
	'Daire çiz demedim',
	'Do not draw a circle',
	'Draw a circle around the save button',
	'Fotoğrafta bir çizgi çiz',
	'Draw a line and a circle',
	'Her şeyi sil',
	'Çember nedir?',
])('does not interpret %s as a local annotation', (text) => {
	expect(controlDrawing(text)).toBeUndefined()
})
