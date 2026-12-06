import { describe, expect, it } from 'vitest'
import {
	PAUSE_NOTICE_GAP_MS,
	RUN_PAUSE_BODY,
	RUN_START_BODY,
	RUN_START_TITLE,
	createComputerRunSignal,
} from './computer-run-signal.js'

function rig(overrides: { enabled?: boolean; shown?: boolean } = {}) {
	const log: string[] = []
	let clock = 1_000
	let enabled = overrides.enabled ?? true
	const signal = createComputerRunSignal({
		enabled: () => enabled,
		notify: (title, body) => log.push(`notify:${title}|${body}`),
		bell: () => log.push('bell'),
		onChange: (using) => log.push(`using:${using}`),
		screenSignalShown: () => overrides.shown ?? false,
		now: () => clock,
	})
	return {
		signal,
		log,
		tick: (ms: number) => {
			clock += ms
		},
		enable: (value: boolean) => {
			enabled = value
		},
	}
}

describe('the terminal signal for a computer-use run', () => {
	it('notifies once at the start, however many state changes follow', () => {
		const { signal, log } = rig()
		signal.state('active')
		signal.state('waiting')
		signal.state('active')
		expect(log).toEqual(['using:true', `notify:${RUN_START_TITLE}|${RUN_START_BODY}`])
		expect(signal.using).toBe(true)
	})

	it('goes quiet at the end and starts again with the next run', () => {
		const { signal, log } = rig()
		signal.state('active')
		signal.state('idle')
		expect(signal.using).toBe(false)
		signal.state('active')
		expect(log.filter((l) => l.startsWith('notify:'))).toHaveLength(2)
		expect(log).toContain('using:false')
	})

	it('rings and notifies on a pause, at most once in the gap', () => {
		const { signal, log, tick } = rig()
		signal.state('active')
		log.length = 0
		signal.paused()
		signal.paused()
		expect(log).toEqual(['bell', `notify:Namzu is waiting|${RUN_PAUSE_BODY}`])
		tick(PAUSE_NOTICE_GAP_MS)
		log.length = 0
		signal.paused()
		expect(log[0]).toBe('bell')
	})

	it('says nothing about a pause when no run is going on', () => {
		const { signal, log } = rig()
		signal.paused()
		expect(log).toEqual([])
	})

	it('is silent when the setting is off, and clears the title when it goes off mid-run', () => {
		const { signal, log, enable } = rig({ enabled: false })
		signal.state('active')
		signal.paused()
		expect(log).toEqual([])
		enable(true)
		signal.state('active')
		enable(false)
		signal.state('waiting')
		expect(signal.using).toBe(false)
	})

	it('keeps the title but sends no notice when the host draws its own signal', () => {
		const { signal, log } = rig({ shown: true })
		signal.state('active')
		signal.paused()
		expect(log).toEqual(['using:true', 'bell'])
	})
})
