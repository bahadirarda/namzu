import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')

describe('the capture processor under the page’s script policy', () => {
	const html = read('../../index.html')
	const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? ''
	const directive = (name: string) =>
		policy
			.split(';')
			.map((part) => part.trim())
			.find((part) => part.startsWith(`${name} `))
	const worklet = read('../../public/voice-capture-worklet.js')

	it('the page allows its own files as scripts, and loads no code from strings or blobs', () => {
		expect(directive('script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'")
		expect(policy).not.toContain('blob:')
		expect(policy).not.toContain("'unsafe-eval'")
		expect(directive('script-src')).not.toContain('data:')
		// Worklet modules follow script-src; no separate worker policy is needed or added.
		expect(directive('worker-src')).toBeUndefined()
	})

	it('the processor is a plain file in public/, which the build copies beside the page', () => {
		expect(worklet).toContain("registerProcessor('namzu-voice-capture'")
		expect(worklet).not.toMatch(/\beval\s*\(|new Function|importScripts|fetch\(|import\s*\(/)
	})

	it('the processor name the window creates is the one the file registers', () => {
		expect(read('./voice-capture.ts')).toContain("'namzu-voice-capture'")
		expect(read('./voice-capture.ts')).toContain('voice-capture-worklet.js')
		const turns = read('./control-bar-turns.ts')
		expect(turns).toContain("'namzu-microphone-level'")
		expect(turns).toContain('voice-capture-worklet.js')
	})

	it.each([16_000, 44_100, 48_000])(
		'posts only RMS and audio time at the first complete 32 ms window, including silence at %i Hz',
		(sampleRate) => {
			type Processor = new () => { process(inputs: Float32Array[][]): boolean }
			const processors = new Map<string, Processor>()
			const postMessage = vi.fn()
			const audio = {
				sampleRate,
				currentTime: 0,
				AudioWorkletProcessor: class {
					readonly port = { postMessage }
				},
				registerProcessor(name: string, processor: Processor) {
					expect(processors.has(name)).toBe(false)
					processors.set(name, processor)
				},
			}
			runInNewContext(worklet, audio)
			const Level = processors.get('namzu-microphone-level')
			if (!Level) throw new Error('The microphone level processor was not registered.')
			const meter = new Level()
			expect(meter.process([])).toBe(true)
			expect(meter.process([[]])).toBe(true)
			expect(postMessage).not.toHaveBeenCalled()

			// A worklet processes whole render quanta. At 44.1 kHz the threshold
			// falls inside a quantum, so it must wait for that block to finish.
			const frames = 128
			const blocks = Math.ceil((sampleRate * 0.032) / frames)
			for (let window = 0; window < 2; window++) {
				for (let block = 0; block < blocks; block++) {
					audio.currentTime = 4.25 + ((window * blocks + block) * frames) / sampleRate
					const amplitude = window === 1 ? 0 : block < blocks / 2 ? -0.75 : 0.25
					expect(meter.process([[new Float32Array(frames).fill(amplitude)]])).toBe(true)
					if (block < blocks - 1) expect(postMessage).toHaveBeenCalledTimes(window)
				}
				const rms = window === 0 ? Math.sqrt((0.75 ** 2 + 0.25 ** 2) / 2) : 0
				// Check every argument, including the absence of a transfer list.
				expect(postMessage).toHaveBeenCalledTimes(window + 1)
				expect(postMessage).toHaveBeenLastCalledWith([rms, audio.currentTime])
			}
		},
	)

	it('the processor writes no output, so nothing the microphone hears is played back', () => {
		expect(worklet).not.toMatch(/outputs\s*\[/)
	})
})
