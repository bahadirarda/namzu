import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ControlBarApi } from '../shared/control-bar.js'
import { ControlBarAccess, ControlBarAccessView, watchScreenAccess } from './control-bar-access.js'

afterEach(() => vi.unstubAllGlobals())

type Access = Awaited<ReturnType<NonNullable<ControlBarApi['screenAccess']>>>

function render(access?: Access, checking = false) {
	return renderToStaticMarkup(
		createElement(ControlBarAccessView, {
			access,
			checking,
			check: vi.fn(),
			act: vi.fn(),
			dismiss: vi.fn(),
		}),
	)
}

it('names the actual app and offers the direct settings, Finder, drag, check and dismiss controls', () => {
	const html = render({ appName: 'Namzu Beta', granted: false })
	expect(html).toContain('Turn on Namzu Beta in Screen &amp; System Audio Recording')
	expect(html).toContain('quit and reopen Namzu Beta')
	expect(html).toContain('aria-label="Open Screen Recording Settings"')
	expect(html).toContain('aria-label="Show Namzu Beta in Finder"')
	expect(html.match(/draggable="true"/gu)).toHaveLength(1)
	expect(html).toContain('Check again')
	expect(html).toContain('Dismiss')
	expect(html).not.toContain('Namzu Computer Use')
})

it('uses Namzu when unavailable and keeps native actions usable during an access check', () => {
	const html = render(undefined, true)
	expect(html).toContain('Turn on Namzu in Screen')
	expect(html).toContain('Checking…')
	expect(html).toMatch(/<button[^>]*disabled[^>]*>Checking…/u)
	expect(html).toMatch(/<button[^>]*draggable="true"[^>]*>Show in Finder/u)
})

it('offers a manual restart from the microphone after access is granted', () => {
	const html = render({ appName: 'Namzu Beta', granted: true })
	expect(html).toContain('Screen access allowed')
	expect(html).toContain('Start again from the microphone when you’re ready.')
	expect(html).toContain('Dismiss')
	expect(html).not.toContain('Open Settings')
	expect(html).not.toContain('Show in Finder')
})

it('keeps permission guidance when the bridge offers neither check nor native navigation', () => {
	const html = renderToStaticMarkup(
		createElement(ControlBarAccess, { api: {} as ControlBarApi, dismiss: vi.fn() }),
	)
	expect(html).toContain('Screen Recording access needed')
	expect(html).toContain('Turn on Namzu')
	expect(html).toContain('Dismiss')
	expect(html).not.toContain('Open Settings')
	expect(html).not.toContain('Check again')
})

it('rechecks on focus and on demand while ignoring stale and closed requests', async () => {
	const target = new EventTarget()
	vi.stubGlobal('window', target)
	const reads: ((status: Access) => void)[] = []
	const read = vi.fn(() => new Promise<Access>((resolve) => reads.push(resolve)))
	const show = vi.fn()
	const status = { appName: 'Namzu Beta', granted: true }
	const watch = watchScreenAccess(read, show)
	target.dispatchEvent(new Event('focus'))
	const manual = watch.check()
	expect(read).toHaveBeenCalledTimes(3)
	reads[2]?.(status)
	await manual
	reads[1]?.({ ...status, granted: false })
	reads[0]?.({ ...status, granted: false })
	await Promise.resolve()
	expect(show.mock.calls).toEqual([
		[undefined, true],
		[undefined, true],
		[undefined, true],
		[status, false],
	])
	const closed = watch.check()
	watch.stop()
	reads[3]?.({ ...status, granted: false })
	await closed
	target.dispatchEvent(new Event('focus'))
	expect(read).toHaveBeenCalledTimes(4)
	expect(show.mock.calls.at(-1)).toEqual([undefined, true])
})
