/**
 * The facts the ticked items of `/statusline` and `/title` need that take a
 * read: the branch, the usage limits, what was spent. Read again shortly after
 * one of `triggers` changes, and only while something shows them.
 */

import { useEffect, useRef, useState } from 'react'

import { readBranch, runCommand } from './pr-status.js'
import { STATUS_LINE_DEBOUNCE_MS } from './status-line/controller.js'
import type { StatusLinePayloadInput } from './status-line/payload.js'

export type FooterReadInput = Omit<StatusLinePayloadInput, 'gitWorktree' | 'repo' | 'now'>

export interface FooterReadings {
	readonly input: FooterReadInput
	readonly branch: string | null
}

export function useFooterReadings(options: {
	readonly enabled: boolean
	/** Something shows the branch. */
	readonly branch: boolean
	readonly cwd: string
	readonly read: () => Promise<FooterReadInput>
	readonly triggers: readonly unknown[]
}): FooterReadings | undefined {
	const [readings, setReadings] = useState<FooterReadings>()
	const latest = useRef(options)
	latest.current = options
	// biome-ignore lint/correctness/useExhaustiveDependencies: the trigger list is the dependency list
	useEffect(() => {
		if (!options.enabled) return
		let current = true
		const timer = setTimeout(() => {
			const { read, cwd, branch } = latest.current
			void Promise.all([read(), branch ? readBranch(runCommand, cwd) : null]).then(
				([input, branch]) => {
					if (current) setReadings({ input, branch })
				},
				// A reading that fails leaves the last one; the items it feeds are not worth a message.
				() => {},
			)
		}, STATUS_LINE_DEBOUNCE_MS)
		return () => {
			current = false
			clearTimeout(timer)
		}
	}, [options.enabled, options.cwd, ...options.triggers])
	return options.enabled ? readings : undefined
}
