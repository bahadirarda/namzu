import { useCallback, useEffect, useRef, useState } from 'react'
import type { PalComputerSetupState } from '../shared/pal-computer-setup.js'
import type { DesktopApi } from '../shared/protocol.js'

type SetupApi = Pick<
	DesktopApi,
	'palComputerSetup' | 'runPalComputerSetup' | 'restartPc' | 'onPalComputerSetup'
>

/**
 * What this PC needs before a Pal's computer can run. Main owns the answer and the run; this keeps
 * the latest of both in view. Where the app has no host for it, `state` stays undefined and the
 * Pal computer row behaves as it always did.
 *
 * Nothing is asked until the window shows something that needs the answer (`ask`): on Windows the
 * check starts eight processes, and a person with no Pal in view needs none of them. What main
 * says by itself, such as a setup that goes on after a restart, is heard from the start.
 */
export function usePalComputerSetup(api: SetupApi) {
	const [state, setState] = useState<PalComputerSetupState | undefined>()
	const latest = useRef(api)
	latest.current = api
	const available = Boolean(api.palComputerSetup)
	useEffect(() => {
		if (!available) return
		let live = true
		const off = latest.current.onPalComputerSetup?.((next) => {
			if (live) setState(next)
		})
		return () => {
			live = false
			off?.()
		}
	}, [available])
	const asked = useRef(false)
	/** Asks once; a failed ask is asked again the next time something needs the answer. */
	const ask = useCallback(() => {
		if (asked.current || !latest.current.palComputerSetup) return
		asked.current = true
		void latest.current
			.palComputerSetup()
			// A newer event may already have arrived; the event is the later word.
			.then((next) => setState((current) => current ?? next))
			.catch(() => {
				asked.current = false
			})
	}, [])
	const refresh = useCallback(async () => {
		try {
			const next = await latest.current.palComputerSetup?.(true)
			if (next) setState(next)
		} catch {
			// The row keeps what it knew.
		}
	}, [])
	const run = useCallback(
		async (planId: string, palId: string) => {
			try {
				const next = await latest.current.runPalComputerSetup?.(planId, palId)
				if (next) setState(next)
			} catch {
				// Main refused or the plan changed; the state it published says what is true now.
				await refresh()
			}
		},
		[refresh],
	)
	const restart = useCallback(async () => {
		try {
			await latest.current.restartPc?.()
		} catch {
			await refresh()
		}
	}, [refresh])
	return { state, ask, refresh, run, restart }
}
