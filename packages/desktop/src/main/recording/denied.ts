/**
 * The Denied apps list in a screen recording. As on a shared screen, the pictures are of a whole
 * display, so while a listed application is on it none is kept, and none is kept where that cannot
 * be told. Each picture is asked about before and after it is taken.
 */

import type { CapturedFrame, FrameSource } from './assembler.js'

export interface RecordingDenied {
	/** Whether a listed application is on the recorded display now, or that cannot be told.
	 * `unread`: the list itself could not be read. */
	hidden(): Promise<boolean | 'unread'>
	/** Whether this program is on the list, or `unread` where there is no saying. */
	lists(program: string): boolean | 'unread'
	close(): void
}

/** What stands for a picture that is not kept, with why. */
const leftOut = (why: true | 'unread'): CapturedFrame => ({
	jpeg: new Uint8Array(),
	gray: new Uint8Array(64 * 36),
	black: true,
	...(why === 'unread' ? { unread: true } : { listed: true }),
})

export function keepingOut(frames: FrameSource, denied: RecordingDenied): FrameSource {
	return {
		async capture(cursor) {
			const before = await denied.hidden()
			if (before) return leftOut(before)
			const frame = await frames.capture(cursor)
			const after = await denied.hidden()
			return after ? leftOut(after) : frame
		},
	}
}
