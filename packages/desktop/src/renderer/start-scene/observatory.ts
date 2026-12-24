/**
 * Open dome: the observatory with its telescope raised, under a night of scattered stars with a
 * swallow drawn in them and a slow comet.
 */
import { comet, dome as drawDome, house, valley } from './ground.js'
import { TAU, smooth, star } from './ink.js'
import { skyfield } from './night-sky.js'
import type { Place, Scene } from './pen.js'

const swallow = new Path2D(
	'M-61 18L-31 3-15 5-23-15-44-31-7-21 19 0 42-9 57-7 37 1 19 17-1 12-31 3-54-1 M19 0L19 17 34 28 3 22-15 5',
)
const points = [
	[-61, 18, 2.1],
	[-54, -1, 1.6],
	[-15, 5, 2.5],
	[-23, -15, 2.92],
	[-44, -31, 1.87],
	[-7, -21, 2.3],
	[19, 0, 2.45],
	[42, -9, 3.14],
	[57, -7, 1.71],
	[3, 22, 2.24],
	[34, 28, 1.8],
]
function create(p: Place) {
	const { W, H, B, u, s, top, sky, layer, light } = p
	const tx = 0.245 * W
	const ty = top + sky * 0.52
	const k = Math.min(1.18 * u, sky / 79, W / 463)
	skyfield(p, 1.04, (x, y) => smooth((Math.hypot(x - tx, y - ty) - 69 * k) / (39 * u)))
	const cross = comet(p, 0.714, 0.365)
	// A small broken constellation. The telescope tracks its bright end.
	const target =
		k > 0.04 && p.inView(tx - 104 * k, 212 * k)
			? layer(tx - 104 * k, ty - 57 * k, 212 * k, 116 * k, smooth(sky / 47))
			: null
	if (B > 2) valley(p, p.ground(220, smooth(B / 52)))
	const x = 0.831 * W
	const y = H - (B * 103) / 220
	const z = p.inView(x - W * 0.1, W * 0.2) ? Math.min(1.77 * s, W / 478, B / 93) : 0
	const strength = smooth((B - 16) / 43)
	if (z > 0.14) {
		const g = p.plate(x - 43 * z, y - 23 * z, 87 * z, 31 * z, strength)
		g.c.translate(x, y)
		g.c.scale(z, z)
		house(g, p)
	}
	const cupola = z > 0.14 ? layer(x - 34 * z, y - 53 * z, 54 * z, 36 * z, strength) : null
	if (!target && !cupola) return cross
	let heading: number | undefined
	let frame = 0
	return (t: number) => {
		const a = (TAU * t) / 106
		const X = tx + 34 * k * Math.sin(a)
		const Y = ty + k * (3 - 3 * Math.cos(a) - 11 * Math.sin(a))
		const rotation = -0.16 * Math.sin(a) - 0.064 * Math.sin(2.4 * a)
		const angle = Math.atan2(
			Y + k * (17 * Math.cos(rotation) + 19 * Math.sin(rotation)) - y + 18 * z,
			X + k * (19 * Math.cos(rotation) - 17 * Math.sin(rotation)) - x,
		)
		// Distant parts of the window never need damage in the same tick.
		const turn = cupola && (heading === undefined || Math.abs(angle - heading) * 28 * z >= 0.065)
		if (cross && (heading === undefined || (!turn && (!target || frame++ % 2 === 0)))) {
			cross(t)
			if (heading !== undefined) return
		}
		if (target && (!turn || heading === undefined)) {
			const { c, line, box, three } = target
			target.clear()
			c.save()
			c.translate(X, Y)
			c.scale(k, k)
			c.rotate(rotation)
			// A swallow in the star chart, with a long near wing, a shorter
			// far wing and a forked tail. Its breast is the telescope's target.
			line(swallow, 0.58, 0.94)
			for (const [sx, sy, d] of points) box(sx - d / 2, sy - d / 2, d, d, 0.98)
			star(target, -31, 3, 0.87, 0.98)
			star(target, 19, 17, 1.49 + 0.15 * Math.sin(0.41 * t), 1)
			three(2, -1, 1.22, 1, light)
			c.restore()
		}
		// A barrel this short only needs repainting after a subpixel of travel.
		if (!turn || !cupola) return
		heading = angle
		const { c, clear } = cupola
		clear()
		c.save()
		c.translate(x, y - 18 * z)
		c.scale(z, z)
		drawDome(cupola, p, angle, false)
		c.restore()
	}
}

export default {
	look: 'glass',
	fps: 1000 / 34,
	still: 0,
	seed: 1,
	sideLift: 0.79,
	create,
} satisfies Scene
