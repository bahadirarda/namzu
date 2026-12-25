import type { ControlMark } from './control-ink.js'

type InkColor = NonNullable<ControlMark['color']>
const colorWords: Record<InkColor, readonly string[]> = {
	black: ['siyah'],
	blue: ['mavi'],
	cyan: ['camgöbeği', 'turkuaz'],
	gray: ['gri', 'grey'],
	green: ['yeşil'],
	orange: ['turuncu'],
	primary: ['birincil'],
	purple: ['mor'],
	red: ['kırmızı'],
	secondary: ['ikincil'],
	white: ['beyaz'],
	yellow: ['sarı'],
}
const colors = new Map<string, InkColor>()
for (const color of Object.keys(colorWords) as InkColor[]) {
	colors.set(color, color)
	for (const word of colorWords[color]) colors.set(word, color)
}

// Position-only drawing is local. No screen capture, application focus or model
// round trip is needed for a request such as “draw a red circle in the center”.
// These words cover only English and Turkish, because the model that answers typed
// or dictated text has no way to draw. A live screen session draws in any language
// through its structured “mark” command.
export function controlDrawing(text: string): ControlMark[] | undefined {
	// Check the standalone command before punctuation is stripped from natural speech.
	if (/annotations\.clear/iu.test(text)) return text.trim() === 'annotations.clear' ? [] : undefined
	const words = text
		.toLowerCase()
		.replace(/i\u0307/gu, 'i')
		.replace(/[^\p{L}]+/gu, ' ')
		.trim()
		.split(' ')
	const any = (...values: string[]) => values.some((value) => words.includes(value))
	if (
		any(
			'nasıl',
			'neden',
			'demedim',
			'istemiyorum',
			'anlat',
			'çizme',
			'örnek',
			'how',
			'not',
			'don',
			'why',
			'explain',
			'example',
		)
	)
		return
	if (
		any('temizle', 'sil', 'clear', 'erase') &&
		any('işaretleri', 'çizimleri', 'çizimi', 'işareti', 'drawing', 'marks', 'annotations') &&
		// A longer request may concern an app, so it goes to the model. Sending it clears
		// the overlay as well.
		words.every((w) =>
			/^(?:temizle|sil|işaretleri|çizimleri|çizimi|işareti|bu|şu|tüm|bütün|ekran|ekrandaki|ekrandan|lütfen|kanka|clear|erase|drawing|marks|annotations|the|this|that|these|those|all|my|your|of|from|on|off|screen|please|can|could|you)$/u.test(
				w,
			),
		)
	)
		return []
	if (!any('çiz', 'çizer', 'çizebilir', 'draw')) return
	// Never guess the position of an actual app control or act in a drawing program.
	if (
		!words.every(
			(w) =>
				colors.has(w) ||
				/^(?:çiz|çizer|çizebilir|misin|mısın|bir|bana|lütfen|kanka|ekran[aı]?|ekranın|ekranda|ortasına|ortada|ortaya|sağ|sağa|sol|sola|üst|üste|alt|alta|köşeye|köşede|köşesine|renkli|renkte|daire|çember|ok|çizgi|dikdörtgen|kutu|çerçeve|draw|please|a|an|the|can|could|you|me|in|at|on|of|my|screen|top|bottom|left|right|corner|center|middle|circle|line|arrow|rectangle|box)$/u.test(
					w,
				),
		)
	)
		return
	const kinds = [
		any('daire', 'çember', 'circle'),
		any('ok', 'arrow'),
		any('çizgi', 'line'),
		any('dikdörtgen', 'kutu', 'çerçeve', 'rectangle', 'box'),
	]
	if (kinds.filter(Boolean).length !== 1) return
	const requested = new Set(
		words.map((word) => colors.get(word)).filter((color) => color !== undefined),
	)
	if (requested.size > 1) return
	const color = requested.values().next().value ?? 'blue'
	const x = any('sol', 'sola', 'left') ? 140 : any('sağ', 'sağa', 'right') ? 860 : 500
	const y = any('üst', 'üste', 'top') ? 160 : any('alt', 'alta', 'bottom') ? 840 : 500
	if (kinds[0]) return [{ kind: 'circle', x, y, radius: 65, color }]
	if (kinds[1])
		return [
			{
				kind: 'arrow',
				x: x + (x < 500 ? 80 : -80),
				y: y + (y > 500 ? -90 : 90),
				x2: x,
				y2: y,
				color,
			},
		]
	if (kinds[2]) return [{ kind: 'line', x: x - 60, y, x2: x + 60, y2: y, color }]
	return [{ kind: 'box', x: x - 70, y: y - 60, x2: x + 70, y2: y + 60, color }]
}
