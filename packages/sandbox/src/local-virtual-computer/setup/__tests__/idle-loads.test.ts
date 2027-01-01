import { expect, it, vi } from 'vitest'

// The SDK is about a thousand files. The stop of an idle machine runs while the app closes, and a
// scanner that looks at each of them made it outlast the time a quit gives it.
const sdk = vi.hoisted(() => ({ loaded: false }))
vi.mock('@namzu/sdk', async (importOriginal) => {
	sdk.loaded = true
	return importOriginal()
})

import { stopIdleWslcSession } from '../index.js'
import { fakeHost, fakeRunner } from './fakes.js'

it('stops an idle machine without loading the SDK', async () => {
	const runner = fakeRunner({
		'wslc system session list':
			'ID   Creator PID   Display Name\r\n5    59652         wslc-cli-A\r\n',
		'wslc list -q': '',
		'wslc system session terminate': '',
	})
	const host = fakeHost({ stateDirectory: '/unused', runner })
	expect(await stopIdleWslcSession({ host })).toEqual({ outcome: 'stopped' })
	expect(sdk.loaded).toBe(false)
})
