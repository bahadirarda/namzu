import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DictatePillApi, DictatePillView } from '../shared/dictate-anywhere.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
	failureKind,
} from './voice-capture.js'
import { VOICE_CUE_MS, playVoiceCue } from './voice-cue.js'
import './theme.css'
import './dictate-anywhere.css'

/** How many moments of sound the line shows. */
const MOMENTS = 16

/** How loud a piece of audio is, from 0 to 1. */
export function soundLevel(samples: Float32Array): number {
	let sum = 0
	for (const sample of samples) sum += sample * sample
	return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 8)
}

/**
 * One take's microphone, which says once it is open. With `sounds`, the start sound plays then and
 * what the microphone hears meanwhile is not sent. The returned call closes it, sends what it still
 * holds and then says that all of the take has been sent.
 */
export function recordTake(
	api: Pick<DictatePillApi, 'audio' | 'failed' | 'ended' | 'listening'>,
	take: number,
	environment: CaptureEnvironment,
	heard: (samples: Float32Array) => void,
	sounds = false,
	play: typeof playVoiceCue = playVoiceCue,
): () => void {
	let cue: ReturnType<typeof setTimeout> | undefined
	const capture = new VoiceCapture(
		environment,
		(samples) => {
			api.audio(take, samples)
			heard(samples)
		},
		(error) => api.failed(take, error.kind),
		() => cue !== undefined,
	)
	let over = false
	void capture
		.start()
		.then(() => {
			if (over) return
			if (sounds && play('start'))
				cue = setTimeout(() => {
					cue = undefined
				}, VOICE_CUE_MS)
			api.listening(take)
		})
		.catch((error) => {
			if (!over) api.failed(take, error instanceof CaptureError ? error.kind : failureKind(error))
		})
	return () => {
		over = true
		clearTimeout(cue)
		capture.finish()
		api.ended(take)
	}
}

/**
 * The pill: it records while it says so and draws the sound it hears, spins while the words are
 * written, and otherwise says one line.
 */
export function DictatePillPage({
	api,
	environment = browserEnvironment,
}: {
	api: DictatePillApi
	environment?: typeof browserEnvironment
}) {
	const [view, setView] = useState<DictatePillView>({ state: 'idle' })
	const [levels, setLevels] = useState<number[]>(() => Array<number>(MOMENTS).fill(0))
	const note = useRef<HTMLOutputElement>(null)
	useEffect(() => {
		let told = false
		const off = api.onView((next) => {
			told = true
			setView(next)
		})
		void api.ready().then((current) => {
			if (!told) setView(current)
		})
		return off
	}, [api])

	useEffect(() => api.onEndSound(() => void playVoiceCue('end')), [api])

	const take = view.state === 'listening' ? view.take : undefined
	const microphone = view.state === 'listening' ? view.microphone : undefined
	const sounds = view.state === 'listening' && view.sounds === true
	useEffect(() => {
		if (take === undefined) return
		setLevels(Array<number>(MOMENTS).fill(0))
		return recordTake(
			api,
			take,
			environment(undefined, microphone),
			(samples) => setLevels((earlier) => [...earlier.slice(1), soundLevel(samples)]),
			sounds,
		)
	}, [api, environment, take, microphone, sounds])

	const line = view.state === 'note' ? view.text : undefined
	useLayoutEffect(() => {
		if (line !== undefined && note.current) api.width(note.current.scrollWidth)
	}, [api, line])

	if (view.state === 'idle') return null
	if (view.state === 'listening')
		return (
			<output className="dictate-pill" aria-label="Listening">
				<span className="dictate-line" aria-hidden="true">
					{levels.map((level, index) => (
						// The line moves: each place shows a later moment.
						// biome-ignore lint/suspicious/noArrayIndexKey: the places never change.
						<i key={index} style={{ height: `${2 + level * 16}px` }} />
					))}
				</span>
			</output>
		)
	if (view.state === 'writing')
		return (
			<output className="dictate-pill" aria-label="Writing">
				<span className="dictate-spinner" aria-hidden="true" />
			</output>
		)
	return (
		<output ref={note} className="dictate-pill dictate-note">
			<span>{view.text}</span>
			{view.settings && (
				<button type="button" onClick={() => api.settings()}>
					System Settings
				</button>
			)}
		</output>
	)
}

const root = typeof document === 'undefined' ? null : document.getElementById('root')
const bridge = (globalThis as { dictate?: DictatePillApi }).dictate
if (root && bridge) createRoot(root).render(<DictatePillPage api={bridge} />)
