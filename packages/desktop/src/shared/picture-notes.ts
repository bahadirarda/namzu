/**
 * The numbered notes pinned on a picture: one line each, naming where on the picture the pin
 * stands. The same lines go to the model under the picture's name and are read back from there.
 */
export const MAX_PICTURE_NOTES = 30
export const PICTURE_NOTE_LIMIT = 2_000

const LINE = /^[1-9]\d?\. \(x: \d{1,3}\.\d%, y: \d{1,3}\.\d%\) [^\n]+$/

export const isPictureNote = (line: string): boolean =>
	line.length <= PICTURE_NOTE_LIMIT + 40 && LINE.test(line)

/** `x` and `y` are shares of the picture's width and height, from its top left corner. */
export function pictureNote(number: number, x: number, y: number, text: string): string {
	const percent = (share: number) => `${(100 * Math.min(Math.max(share, 0), 1)).toFixed(1)}%`
	const words = text.replace(/\s+/g, ' ').trim().slice(0, PICTURE_NOTE_LIMIT)
	return `${number}. (x: ${percent(x)}, y: ${percent(y)}) ${words}`
}

/** Whether `notes` is nothing but note lines, as a picture may carry them. */
export function arePictureNotes(notes: string): boolean {
	const lines = notes.split('\n')
	return lines.length <= MAX_PICTURE_NOTES && lines.every(isPictureNote)
}
