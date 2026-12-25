import { expect, it } from 'vitest'
import { screenTaskTop } from './screen-task-placement.js'

function display(width: number, height: number, reserved: number, y = 0) {
	return {
		internal: true,
		bounds: { x: 20, y, width, height },
		workArea: { x: 20, y: y + reserved, width, height: height - reserved - 60 },
	}
}

it('docks just beneath the camera only when requested on a compatible built-in display', () => {
	for (const screen of [
		display(1512, 982, 37),
		display(1728, 1117, 37),
		display(1470, 956, 38, -956),
		display(2056, 1329, 37),
	]) {
		expect(screenTaskTop(screen, true, 10)).toBe(screen.workArea.y)
		expect(screenTaskTop(screen, false, 10)).toBe(screen.workArea.y + 10)
		expect(screenTaskTop({ ...screen, internal: false }, true, 6)).toBe(screen.workArea.y + 6)
	}
})

it('respects the normal inset on ordinary displays, hidden menus and unrelated work area offsets', () => {
	for (const screen of [
		display(1440, 900, 24),
		display(1440, 900, 37),
		display(1512, 982, 0),
		display(1512, 982, 24),
		display(1512, 982, 80),
		display(1920, 1080, 40),
	]) {
		expect(screenTaskTop(screen, true, 6)).toBe(screen.workArea.y + 6)
	}
})
