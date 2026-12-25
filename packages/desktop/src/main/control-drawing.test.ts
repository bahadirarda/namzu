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
	expect(controlDrawing('Clear annotations')).toEqual([])
	expect(controlDrawing('Ekrandaki tüm işaretleri sil lütfen')).toEqual([])
	expect(controlDrawing('Please clear all the marks from the screen')).toEqual([])
	expect(controlDrawing('annotations.clear')).toEqual([])
	expect(controlDrawing('  annotations.clear  ')).toEqual([])
})
it.each([
	['black', 'siyah'],
	['blue', 'mavi'],
	['cyan', 'camgöbeği'],
	['gray', 'gri'],
	['green', 'yeşil'],
	['orange', 'turuncu'],
	['primary', 'birincil'],
	['purple', 'mor'],
	['red', 'kırmızı'],
	['secondary', 'ikincil'],
	['white', 'beyaz'],
	['yellow', 'sarı'],
])('recognizes %s in English and Turkish', (color, word) => {
	expect(controlDrawing(`Draw a ${color} line`)?.[0]?.color).toBe(color)
	expect(controlDrawing(`${word} renkli bir çizgi çiz`)?.[0]?.color).toBe(color)
})
it.each([
	'annotations.clear; open Mail',
	'annotations.clear\ndraw a red line',
	'Do not use annotations.clear',
	'annotations.clear<img src="x">',
	'draw a red purple line',
	'draw a line with url(external)',
	'draw a constructor circle',
	'Bana nasıl daire çizilir anlat',
	'Daire çiz demedim',
	'Do not draw a circle',
	'Draw a circle around the save button',
	'Fotoğrafta bir çizgi çiz',
	'Draw a line and a circle',
	'Her şeyi sil',
	'Erase the drawing layer in Figma',
	'Clear the marks column in this spreadsheet',
	'Figma’daki çizimi sil',
	'Çember nedir?',
])('does not interpret %s as a local annotation', (text) => {
	expect(controlDrawing(text)).toBeUndefined()
})
