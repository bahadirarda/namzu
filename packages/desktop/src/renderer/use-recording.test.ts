import { expect, it, vi } from 'vitest'
import type { DesktopApi } from '../shared/protocol.js'
import type { RecordingNotice } from '../shared/recording-protocol.js'
import { holdNarrator } from './use-recording.js'

const started = vi.fn()
const stopped = vi.fn()
vi.mock('./voice-capture.js', () => ({
	browserEnvironment: () => ({}),
	VoiceCapture: class {
		start = async () => started()
		stop = () => stopped()
	},
}))

it('opens one narration microphone for a window, however many panes it has', () => {
	const listeners = new Set<(notice: RecordingNotice) => void>()
	const api = {
		onRecordingNotice: (listener: (notice: RecordingNotice) => void) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
	} as unknown as DesktopApi
	const say = (on: boolean) => {
		for (const listener of listeners) listener({ type: 'narration', on, microphone: '' })
	}
	const left = holdNarrator(api)
	const right = holdNarrator(api)
	say(true)
	expect(started).toHaveBeenCalledOnce()
	// Closing the pane that came first leaves the microphone to the other.
	left()
	expect(stopped).not.toHaveBeenCalled()
	say(false)
	expect(stopped).toHaveBeenCalledOnce()
	right()
	expect(listeners.size).toBe(0)
})
