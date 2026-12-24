import type { BrowserWindow } from 'electron'

/**
 * Keeps a window on every desktop and, unless told otherwise, above another program's full screen.
 * This is the only place that calls `setVisibleOnAllWorkspaces`.
 *
 * On macOS, Electron answers a request for full screen by turning the whole process into a
 * UIElement application unless `skipTransformProcessType` is set, and nothing turns it back: the app
 * leaves the Dock, the app switcher and the menu bar until it restarts.
 *
 * With the process left as it is, macOS keeps an ordinary window off another program's full screen,
 * so a window that has to be there is also created with `type: 'panel'` on macOS.
 */
export function showOnEveryDesktop(
	window: BrowserWindow,
	{ overFullScreen = true }: { overFullScreen?: boolean } = {},
): void {
	window.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: overFullScreen,
		skipTransformProcessType: true,
	})
}
