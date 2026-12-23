import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { useEffect, useState } from 'react'
import type { IndicatorView } from '../integrations/extensions/indicator.js'
import { namzuHomePath } from '../integrations/state/home.js'

/**
 * The always-visible mark of every extension that is running, for the terminal. It runs what is
 * enabled while this session lives (one owner per extension across processes) and re-reads the marks
 * on each change. Nothing is made unless the person has added an extension: a folder with none costs a
 * `stat`.
 */
export function useExtensionIndicators(): readonly IndicatorView[] {
	const [marks, setMarks] = useState<readonly IndicatorView[]>([])
	useEffect(() => {
		let active = true
		let stop: (() => void) | undefined
		const broken = () => {
			// a broken extensions folder never takes the terminal down
		}
		const run = async () => {
			if (!existsSync(join(namzuHomePath(), 'extensions'))) return
			// Loaded only here: without an extension no start reads the host and what runs under it.
			const { onExtensionState, sharedExtensionHost } = await import(
				'../commands/desktop-extensions.js'
			)
			if (!active) return
			const host = sharedExtensionHost('cli')
			const read = () => {
				if (active) setMarks(host.list().flatMap((v) => (v.indicator ? [v.indicator] : [])))
			}
			const off = onExtensionState(read)
			stop = () => {
				off()
				// The session is closing: stop what it was running, cleanly.
				void host.stopSupervision()
			}
			host.startSupervision()
			read()
		}
		void run().catch(broken)
		return () => {
			active = false
			stop?.()
		}
	}, [])
	return marks
}
