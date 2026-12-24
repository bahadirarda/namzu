import { afterEach, describe, expect, it } from 'vitest'
import { COMPUTER_RUN_LABEL, computerRunLabel, plainRunLines } from './computer-run-row.js'
import { workingWord } from './working-line.js'

describe('the working row while Namzu uses the computer', () => {
	it('shows for a running run and while it waits for the model, and not when it is over', () => {
		expect(computerRunLabel('active')).toBe(COMPUTER_RUN_LABEL)
		expect(computerRunLabel('waiting')).toBe(COMPUTER_RUN_LABEL)
		expect(computerRunLabel('idle')).toBeUndefined()
	})

	it('says it in plain words with the stop key', () => {
		expect(COMPUTER_RUN_LABEL).toBe('Using your computer · Esc to stop')
	})

	it('is the word on the working line, over the call being run', () => {
		const word = workingWord({
			activityLabel: COMPUTER_RUN_LABEL,
			retrying: false,
			tools: [{ toolName: 'computer_use', shell: false, waitsOnAgent: false }],
			running: 1,
			thinking: false,
			tokens: false,
			sinceProgressMs: 0,
		})
		expect(word).toBe(COMPUTER_RUN_LABEL)
	})
})

describe('the working row while the person holds the run', () => {
	it('says why in plain words and keeps the stop key', () => {
		const pause = 'Paused: you are using Notepad. Going on when you stop.'
		expect(computerRunLabel('active', pause)).toBe(`${pause} · Esc to stop`)
		expect(computerRunLabel('waiting', pause)).toContain('Paused: you are using Notepad.')
	})

	it('shows nothing once the run is over, even with a pause line left behind', () => {
		expect(computerRunLabel('idle', 'Paused: you are using Notepad.')).toBeUndefined()
	})
})

describe('the lines of a run with no screen of ours (exec, -p)', () => {
	const platform = Object.getOwnPropertyDescriptor(process, 'platform')
	const onPlatform = (value: NodeJS.Platform) =>
		Object.defineProperty(process, 'platform', { configurable: true, value })
	afterEach(() => {
		if (platform) Object.defineProperty(process, 'platform', platform)
	})

	// Only Windows watches the physical Escape key for a run with no screen of ours.
	it.each([
		['win32', COMPUTER_RUN_LABEL],
		['darwin', 'Using your computer · Ctrl+C to stop'],
		['linux', 'Using your computer · Ctrl+C to stop'],
	] as const)('on %s says the run once, the hold once per hold, and the resume', (host, run) => {
		onPlatform(host)
		const said: string[] = []
		const lines = plainRunLines(
			(line) => said.push(line),
			() => true,
		)
		lines.onComputerRunState('s', 'active')
		lines.onComputerRunState('s', 'waiting')
		lines.onComputerRunState('s', 'active')
		lines.onComputerPause('s', 'Paused: you are using Notepad. Going on when you stop.')
		lines.onComputerPause('s', 'Paused: you are using Notepad. Going on when you stop.')
		lines.onComputerPause('s', undefined)
		lines.onComputerPause('s', undefined)
		lines.onComputerRunState('s', 'idle')
		lines.onComputerRunState('s', 'active')
		expect(said).toEqual([
			run,
			'Paused: you are using Notepad. Going on when you stop.',
			'Going on.',
			run,
		])
	})

	it('is silent when the screen signal is switched off', () => {
		const said: string[] = []
		const lines = plainRunLines(
			(line) => said.push(line),
			() => false,
		)
		lines.onComputerRunState('s', 'active')
		lines.onComputerPause('s', 'Paused: you are using Notepad.')
		expect(said).toEqual([])
	})
})

describe('pause words from the machine', () => {
	it('never carry a control character to the terminal', () => {
		expect(computerRunLabel('active', 'Paused: you are using \u001b[2Jx.')).not.toContain('\u001b')
		const said: string[] = []
		const lines = plainRunLines(
			(l) => said.push(l),
			() => true,
		)
		lines.onComputerPause('s', 'Paused: \u001b]0;x\u0007y')
		expect(said.join('')).not.toContain('\u001b')
		expect(said.join('')).not.toContain('\u0007')
	})
})
