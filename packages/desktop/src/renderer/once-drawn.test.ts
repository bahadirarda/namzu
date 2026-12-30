import { expect, it, vi } from 'vitest'
import { onceDrawn } from './once-drawn.js'

/** A page whose frames come when the test says. */
function page(hidden = false) {
	let last = 0
	const asked = new Map<number, () => void>()
	return {
		on: {
			hidden: () => hidden,
			request: (run: () => void) => {
				asked.set(++last, run)
				return last
			},
			cancel: (id: number) => void asked.delete(id),
		},
		frame: () => {
			const now = [...asked.values()]
			asked.clear()
			for (const run of now) run()
		},
	}
}

it('runs once, behind the frame that draws what the page holds', () => {
	const { on, frame } = page()
	const run = vi.fn()
	onceDrawn(run, on)
	frame()
	expect(run).not.toHaveBeenCalled()
	frame()
	frame()
	expect(run).toHaveBeenCalledTimes(1)
})

it('runs at once in a window that draws no frames', () => {
	const { on } = page(true)
	const run = vi.fn()
	onceDrawn(run, on)
	expect(run).toHaveBeenCalledTimes(1)
})

it('is called off before or between the frames', () => {
	const { on, frame } = page()
	const run = vi.fn()
	onceDrawn(run, on)()
	const stop = onceDrawn(run, on)
	frame()
	stop()
	frame()
	expect(run).not.toHaveBeenCalled()
})
