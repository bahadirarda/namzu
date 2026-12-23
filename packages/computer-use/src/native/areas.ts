/**
 * Where the windows are, read by the native Windows helper, for pictures that have to leave
 * applications out. It reads; it offers no input. Nothing is started until the first read, and
 * `close` lets the helper go.
 */

import type { ScreenArea } from '@namzu/sdk'

import { screenAreasOf } from '../a11y/interface.js'
import type { NativeWinProcessOptions } from './process.js'
import { type NativeHelper, shareNativeProcess } from './shared.js'

const REQUEST_MS = 5_000

export function createNativeScreenAreaReader(options: NativeWinProcessOptions): {
	read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	close(): Promise<void>
} {
	let helper: NativeHelper | undefined
	return {
		async read(signal) {
			helper ??= shareNativeProcess(options)
			if (!(await helper.ready())) throw new Error('the native Windows helper did not start')
			const reply = await helper.request(
				{ op: 'windows', includeOwned: true, surfaces: true },
				REQUEST_MS,
				signal,
			)
			return screenAreasOf(reply.windows)
		},
		async close() {
			const open = helper
			helper = undefined
			await open?.close()
		},
	}
}
