/** Applies a spreadsheet tint (-1 darkest, 1 lightest) to a six-digit colour. */
export function tinted(hex: string, tint: number): string {
	if (!tint) return hex
	const r = Number.parseInt(hex.slice(0, 2), 16) / 255
	const g = Number.parseInt(hex.slice(2, 4), 16) / 255
	const b = Number.parseInt(hex.slice(4, 6), 16) / 255
	const max = Math.max(r, g, b)
	const min = Math.min(r, g, b)
	let h = 0
	let s = 0
	let l = (max + min) / 2
	if (max !== min) {
		const d = max - min
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
		if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
		else if (max === g) h = (b - r) / d + 2
		else h = (r - g) / d + 4
		h /= 6
	}
	l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
	const hue = (p: number, q: number, t: number) => {
		let x = t
		if (x < 0) x += 1
		if (x > 1) x -= 1
		if (x < 1 / 6) return p + (q - p) * 6 * x
		if (x < 1 / 2) return q
		if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
		return p
	}
	let out: [number, number, number]
	if (s === 0) out = [l, l, l]
	else {
		const q = l < 0.5 ? l * (1 + s) : l + s - l * s
		const p = 2 * l - q
		out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
	}
	return out
		.map((v) =>
			Math.round(Math.min(1, Math.max(0, v)) * 255)
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')
		.toUpperCase()
}
