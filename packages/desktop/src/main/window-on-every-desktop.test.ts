import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, '..')
const OWNER = join('main', 'window-on-every-desktop.ts')

const sources = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name)
		if (entry.isDirectory()) return sources(path)
		return /\.(ts|tsx|js|mjs|cjs)$/.test(entry.name) && !/\.test\.[a-z]+$/.test(entry.name)
			? [path]
			: []
	})

const asked = (options?: { overFullScreen?: boolean }) => {
	const setVisibleOnAllWorkspaces = vi.fn()
	showOnEveryDesktop({ setVisibleOnAllWorkspaces } as unknown as BrowserWindow, options)
	return setVisibleOnAllWorkspaces.mock.calls
}

describe('a window on every desktop', () => {
	it('stays above full screen without changing what kind of process the app is', () => {
		expect(asked()).toEqual([[true, { visibleOnFullScreen: true, skipTransformProcessType: true }]])
		expect(asked({ overFullScreen: false })).toEqual([
			[true, { visibleOnFullScreen: false, skipTransformProcessType: true }],
		])
	})

	// A direct call without `skipTransformProcessType` takes the app out of the Dock, the app
	// switcher and the menu bar on macOS.
	it('is asked for through the shared function by every window', () => {
		const callers = sources(src)
			.filter((file) => readFileSync(file, 'utf8').includes('setVisibleOnAllWorkspaces'))
			.map((file) => relative(src, file))
		expect(callers).toEqual([OWNER])
	})
})
