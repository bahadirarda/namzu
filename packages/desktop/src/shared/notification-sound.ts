/**
 * What a notification sounds like: the system's own sound, none, one of a few sounds macOS ships,
 * or a short file the person chose, kept by the app as `custom:<id>:<name of the file>`.
 */
export const MAC_NOTICE_SOUNDS = ['Basso', 'Glass', 'Ping', 'Pop', 'Purr', 'Tink'] as const
export type MacNoticeSound = (typeof MAC_NOTICE_SOUNDS)[number]
export type CustomNoticeSound = `custom:${string}`
export type NoticeSound = 'system' | 'none' | MacNoticeSound | CustomNoticeSound

/** What a chosen file may be: these kinds, this large and this long at most. */
export const NOTICE_SOUND_FILES = '.mp3,.wav,.flac,.ogg'
export const NOTICE_SOUND_MAX_BYTES = 10 * 1024 * 1024
export const NOTICE_SOUND_MAX_SECONDS = 30
export const NOTICE_SOUND_REFUSED =
	'This file cannot be used. Choose an MP3, WAV, FLAC or Ogg file under 30 seconds and 10 MB.'

export function customNoticeSound(value: unknown): { id: string; name: string } | undefined {
	if (typeof value !== 'string') return undefined
	const found = /^custom:([a-f0-9]{16}):([^\p{Cc}]{1,200})$/u.exec(value)
	return found ? { id: found[1] as string, name: found[2] as string } : undefined
}

export function isMacNoticeSound(value: unknown): value is MacNoticeSound {
	return (MAC_NOTICE_SOUNDS as readonly unknown[]).includes(value)
}

/** Decoded samples as a 16-bit WAV file, the one form every system can play. */
export function wavOf(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
	const frames = channels[0]?.length ?? 0
	const count = Math.min(channels.length, 2)
	const bytes = new Uint8Array(44 + frames * count * 2)
	const view = new DataView(bytes.buffer)
	const tag = (at: number, text: string) => {
		for (let index = 0; index < text.length; index++)
			view.setUint8(at + index, text.charCodeAt(index))
	}
	tag(0, 'RIFF')
	view.setUint32(4, bytes.length - 8, true)
	tag(8, 'WAVE')
	tag(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, count, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * count * 2, true)
	view.setUint16(32, count * 2, true)
	view.setUint16(34, 16, true)
	tag(36, 'data')
	view.setUint32(40, frames * count * 2, true)
	let at = 44
	for (let frame = 0; frame < frames; frame++)
		for (let channel = 0; channel < count; channel++) {
			const sample = Math.max(-1, Math.min(1, channels[channel]?.[frame] ?? 0))
			view.setInt16(at, Math.round(sample * 32_767), true)
			at += 2
		}
	return bytes
}
