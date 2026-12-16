import { execFile } from 'node:child_process'
import type { Display } from 'electron'

type Geometry = { x: number; y: number; width: number; height: number }
type AppKitScreen = {
	id: number
	main: boolean
	frame: Geometry
	left: Geometry
	right: Geometry
	safeTop: number
}

const APPKIT_QUERY = `
ObjC.import("AppKit");
function number(value) { return Number(ObjC.unwrap(value)); }
function rect(value) {
  return { x: number(value.origin.x), y: number(value.origin.y),
    width: number(value.size.width), height: number(value.size.height) };
}
var screens = $.NSScreen.screens;
var output = [];
for (var i = 0; i < screens.count; i++) {
  var screen = screens.objectAtIndex(i);
  var description = screen.deviceDescription;
  output.push({
    id: number(description.objectForKey("NSScreenNumber")),
    main: i === 0,
    frame: rect(screen.frame),
    left: rect(screen.auxiliaryTopLeftArea),
    right: rect(screen.auxiliaryTopRightArea),
    safeTop: number(screen.safeAreaInsets.top)
  });
}
JSON.stringify(output);
`

const close = (a: number, b: number): boolean => Math.abs(a - b) <= 1
const finiteRect = (rect: Geometry): boolean =>
	[rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
	rect.width > 0 &&
	rect.height > 0

function notchForDisplay(
	display: Pick<Display, 'id' | 'internal' | 'bounds'>,
	screens: AppKitScreen[],
): { x: number; width: number; height: number } | undefined {
	if (process.platform !== 'darwin' || !display.internal || !Number.isSafeInteger(display.id))
		return undefined
	const bounds = display.bounds
	if (
		![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
		bounds.width <= 0 ||
		bounds.height <= 0
	)
		return undefined
	const matches = screens.filter((screen) => screen.id === display.id)
	const primary = screens.filter((screen) => screen.main)
	if (matches.length !== 1 || primary.length !== 1) return undefined
	const screen = matches[0]
	const main = primary[0]
	if (
		!screen ||
		!main ||
		!finiteRect(screen.frame) ||
		!finiteRect(main.frame) ||
		!finiteRect(screen.left) ||
		!finiteRect(screen.right) ||
		!Number.isFinite(screen.safeTop) ||
		screen.safeTop < 28 ||
		screen.safeTop > 56
	)
		return undefined

	// NSScreen uses a bottom-left origin; Electron uses the primary display's
	// top-left. Match the complete rectangle before trusting the notch areas.
	const expected = {
		x: screen.frame.x - main.frame.x,
		y: main.frame.y + main.frame.height - (screen.frame.y + screen.frame.height),
		width: screen.frame.width,
		height: screen.frame.height,
	}
	if (
		!close(bounds.x, expected.x) ||
		!close(bounds.y, expected.y) ||
		!close(bounds.width, expected.width) ||
		!close(bounds.height, expected.height)
	)
		return undefined

	const top = screen.frame.y + screen.frame.height
	const leftEnd = screen.left.x + screen.left.width
	const rightEnd = screen.right.x + screen.right.width
	const gap = screen.right.x - leftEnd
	if (
		!close(screen.left.x, screen.frame.x) ||
		!close(rightEnd, screen.frame.x + screen.frame.width) ||
		!close(screen.left.y + screen.left.height, top) ||
		!close(screen.right.y + screen.right.height, top) ||
		!close(screen.left.height, screen.safeTop) ||
		!close(screen.right.height, screen.safeTop) ||
		gap <= 1 ||
		gap > Math.min(400, screen.frame.width / 2)
	)
		return undefined

	return { x: bounds.x + screen.left.width, width: gap, height: screen.safeTop }
}

/** Reads the built-in display's notch geometry without opening any UI. */
export async function readControlNotch(
	display: Pick<Display, 'id' | 'internal' | 'bounds'>,
): Promise<{ x: number; width: number; height: number } | undefined> {
	if (process.platform !== 'darwin' || !display.internal || !Number.isSafeInteger(display.id))
		return undefined
	try {
		const stdout = await new Promise<string>((resolve, reject) => {
			execFile(
				'/usr/bin/osascript',
				['-l', 'JavaScript', '-e', APPKIT_QUERY],
				{ encoding: 'utf8', timeout: 1500, windowsHide: true },
				(error, output) => {
					if (error) reject(error)
					else resolve(String(output))
				},
			)
		})
		const screens: unknown = JSON.parse(stdout)
		if (!Array.isArray(screens)) return undefined
		return notchForDisplay(display, screens as AppKitScreen[])
	} catch {
		return undefined
	}
}
