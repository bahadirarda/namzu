/** The microphone is held back this long from the moment the start sound begins, so that the sound
 * is not sent. Both sounds are over within it. */
export const VOICE_CUE_MS = 250

/** Two soft tones, made here: rising when listening starts, falling when it ends. */
const NOTES = { start: [523.25, 783.99], end: [783.99, 523.25] } as const
const STEP_S = 0.07
const NOTE_S = 0.11
const PEAK = 0.12

/** Plays one of the two short sounds. False when this window cannot make a sound, which never
 * stands in the way of voice. */
export function playVoiceCue(kind: keyof typeof NOTES): boolean {
	if (typeof AudioContext === 'undefined') return false
	let context: AudioContext | undefined
	try {
		context = new AudioContext()
		const opened = context
		const from = opened.currentTime
		for (const [index, frequency] of NOTES[kind].entries()) {
			const at = from + index * STEP_S
			const tone = opened.createOscillator()
			const level = opened.createGain()
			tone.frequency.value = frequency
			level.gain.setValueAtTime(0, at)
			level.gain.linearRampToValueAtTime(PEAK, at + 0.01)
			level.gain.linearRampToValueAtTime(0, at + NOTE_S)
			tone.connect(level)
			level.connect(opened.destination)
			tone.start(at)
			tone.stop(at + NOTE_S)
			// Nothing stays open between sounds.
			if (index === NOTES[kind].length - 1) tone.onended = () => void opened.close().catch(() => {})
		}
		void opened.resume().catch(() => {})
		return true
	} catch {
		void context?.close().catch(() => {})
		return false
	}
}
