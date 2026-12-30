import { describe, expect, it } from 'vitest'
import { OFFLINE_LINE, holdsSend, releaseHeld } from './offline-hold.js'

describe('offline hold', () => {
	it('says the line in plain words', () => {
		expect(OFFLINE_LINE).toBe('You are offline. Namzu will continue when the connection is back.')
	})
	it('holds a send only when offline and the model is not on this computer', () => {
		expect(holdsSend({ online: false, providerVia: 'key' })).toBe(true)
		expect(holdsSend({ online: false })).toBe(true)
		expect(holdsSend({ online: false, providerVia: 'local' })).toBe(false)
		expect(holdsSend({ online: true, providerVia: 'key' })).toBe(false)
	})
	it('releases the held message when the network is back and its draft is open', () => {
		expect(releaseHeld({ online: true, held: 'a', draftOwner: 'a', filesKnown: true })).toBe('send')
		// Another conversation in front: the hold is dropped, nothing goes out later or elsewhere.
		expect(releaseHeld({ online: true, held: 'a', draftOwner: 'b', filesKnown: true })).toBe('drop')
		expect(releaseHeld({ online: false, held: 'a', draftOwner: 'b', filesKnown: true })).toBe(
			'drop',
		)
		expect(releaseHeld({ online: false, held: 'a', draftOwner: 'a', filesKnown: true })).toBe(
			'wait',
		)
		expect(releaseHeld({ online: true, held: undefined, draftOwner: 'a', filesKnown: true })).toBe(
			'none',
		)
	})
	it('sends nothing once what the message would take with it has changed', () => {
		for (const online of [true, false])
			expect(
				releaseHeld({ online, held: 'a', draftOwner: 'a', changed: true, filesKnown: true }),
			).toBe('drop')
	})
	it('waits, back online, for files that are being read or changed', () => {
		const held = { held: 'a', draftOwner: 'a', filesKnown: false }
		expect(releaseHeld({ ...held, online: true })).toBe('wait')
		expect(releaseHeld({ ...held, online: true, changed: true })).toBe('drop')
	})
})
