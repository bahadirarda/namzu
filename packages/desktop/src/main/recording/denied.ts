/**
 * The Denied apps list in a screen recording. As on a shared screen, the pictures are of a whole
 * display, so while a listed application is on it none is kept, and none is kept where that cannot
 * be told. Each picture is asked about before and after it is taken.
 */

import type { CapturedFrame, FrameSource } from './assembler.js'

export interface RecordingDenied {
	/** Whether a listed application is on the recorded display now, or that cannot be told. */
	hidden(): Promise<boolean>
	/** Whether this program is on the list. */
	lists(program: string): boolean
	close(): void
}

/** What stands for a picture that is not kept. */
const LEFT_OUT: CapturedFrame = {
	jpeg: new Uint8Array(),
	gray: new Uint8Array(64 * 36),
	black: true,
	listed: true,
}

export function keepingOut(frames: FrameSource, denied: RecordingDenied): FrameSource {
	return {
		async capture(cursor) {
			if (await denied.hidden()) return LEFT_OUT
			const frame = await frames.capture(cursor)
			return (await denied.hidden()) ? LEFT_OUT : frame
		},
	}
}
