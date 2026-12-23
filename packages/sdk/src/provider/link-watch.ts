/**
 * Signs that the connection a waiting request was sent over is gone.
 *
 * A connection that dies without being closed says nothing: after a sleep, or
 * when the computer leaves its network, the request just stays quiet until the
 * whole idle limit has passed. Two things visible from here make that likely:
 * the clock jumped, and an address that led out of this computer is gone.
 * Neither proves it, so nothing is ended on the sign alone. From then on the
 * request only has to be heard from within {@link SILENCE_MS}.
 */

import { networkInterfaces } from 'node:os'

const LOOK_EVERY_MS = 2_000
/** A look this late means the computer slept; a busy process is not this late. */
const SLEPT_MS = 15_000
/** How long a doubted connection may stay quiet before the request is given up. */
const SILENCE_MS = 10_000

/** Addresses that reach no further than the local wire. */
const LINK_LOCAL = /^(?:fe80:|169\.254\.)/i

/** The ways out of this computer, one entry an interface; `undefined` if unreadable. */
function waysOut(): readonly string[] | undefined {
	try {
		return Object.entries(networkInterfaces()).flatMap(([name, addresses]) => {
			const outside = (addresses ?? []).filter((a) => !a.internal && !LINK_LOCAL.test(a.address))
			if (outside.length === 0) return []
			// IPv6 privacy addresses change by themselves, so only IPv4 ones
			// are compared by value.
			const fixed = outside.filter((a) => a.family === 'IPv4').map((a) => a.address)
			return [`${name} ${fixed.sort().join(' ')}`]
		})
	} catch {
		return undefined
	}
}

export interface LinkWatch {
	/** A request is now waiting for data. */
	waiting(): void
	/** Data, or a sign of life from the service, arrived. */
	heard(): void
	/** Nothing is being waited for. */
	settled(): void
	stop(): void
}

/** Watch one request; `giveUp` is called while it waits on a connection that looks gone. */
export function watchLink(giveUp: (cause: string) => void): LinkWatch {
	let lookedAt = Date.now()
	// Read now: a change before the first look is a change too.
	let known = waysOut()
	let doubt: { readonly at: number; readonly cause: string } | undefined
	let quietSince: number | undefined
	const timer = setInterval(() => {
		const now = Date.now()
		const slept = now - lookedAt > SLEPT_MS
		lookedAt = now
		const found = waysOut()
		// Only a way out that is gone can have taken the connection with it. One
		// that appears beside it (a VPN, a virtual machine's bridge) took nothing.
		const moved = found !== undefined && known?.some((way) => !found.includes(way)) === true
		known = found ?? known
		if (slept) doubt = { at: now, cause: 'the computer slept' }
		else if (moved) doubt = { at: now, cause: 'the network changed' }
		if (doubt && quietSince !== undefined && now - Math.max(quietSince, doubt.at) >= SILENCE_MS) {
			giveUp(doubt.cause)
		}
	}, LOOK_EVERY_MS)
	// The wait it watches keeps the process alive; this must not.
	timer.unref?.()
	return {
		waiting() {
			quietSince = Date.now()
		},
		heard() {
			const now = Date.now()
			if (quietSince !== undefined) quietSince = now
			// Data long after the sign came over a working connection. Data right
			// after it may only be what had already arrived, so the doubt stays.
			if (doubt && now - doubt.at > SILENCE_MS) doubt = undefined
		},
		settled() {
			quietSince = undefined
		},
		stop() {
			clearInterval(timer)
		},
	}
}
