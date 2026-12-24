/** Long exposure: the observatory on its hill, the whole sky turning over it round the three points. */
import { comet, dome, house, valley } from './ground.js'
import { smooth } from './ink.js'
import type { Draw, Place, Scene } from './pen.js'
import { scattered, trails } from './star-trails.js'

/** Where the telescope looks: up and across the sky. */
const AIM = -2.18

function observatory(p: Place) {
	const { W, H, B, s } = p
	const x = 0.831 * W
	const y = H - (B * 103) / 220
	const z = Math.min(1.77 * s, W / 478, B / 93)
	// Under a shallow bank the house would be a flattened speck: leave the hill to itself.
	if (z <= 0.14 || B <= 58) return
	const g = p.plate(x - 43 * z, y - 56 * z, 87 * z, 64 * z, smooth((B - 58) / 30))
	g.c.save()
	g.c.translate(x, y)
	g.c.scale(z, z)
	house(g, p)
	g.c.translate(0, -18)
	dome(g, p, AIM, true)
	g.c.restore()
}

function create(p: Place): Draw | undefined {
	const px = p.W * 0.79
	const py = p.top + p.sky * 0.4
	// Behind first, in front last: the lights, the exposure, the comet, the hill, the dome.
	let turn: Draw | undefined
	if (p.sky > 8) {
		// The still lights and the exposure share one canvas; each mark keeps its own distance from
		// the words.
		const floor = p.H - p.B * 0.55
		const night = p.layer(0, 0, p.W, floor)
		scattered(p, night, {
			grains: 0.7,
			floor,
			avoid: (x, y) => smooth((Math.hypot(x - px, y - py) - 20) / 90),
		})
		turn = trails(p, px, py, night, floor)
	}
	const cross = comet(p, 0.23, 0.4)
	if (p.B > 30) {
		const hill = p.ground(220, smooth((p.B - 30) / 56))
		valley(p, hill)
		p.soften(hill)
		observatory(p)
	}
	if (!turn && !cross) return undefined
	return (t) => {
		turn?.(t)
		cross?.(t)
	}
}

export default {
	look: 'ink',
	fps: 24,
	still: 40,
	seed: 1,
	create,
} satisfies Scene
