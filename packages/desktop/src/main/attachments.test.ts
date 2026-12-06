import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isHeifPicture } from '../shared/attachment-limits.js'
import {
	admitAttachment,
	hasBinaryByte,
	readChosenFile,
	validateAttachmentBatch,
} from './attachments.js'

const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBz8AAAAASUVORK5CYII=',
	'base64',
)
it('sniffs actual image bytes and makes a safe preview rather than trusting an extension', () => {
	const admitted = admitAttachment({ name: 'wrong.txt', bytes: png })
	expect(admitted.view).toMatchObject({
		name: 'wrong.txt',
		kind: 'image',
		mediaType: 'image/png',
		size: png.byteLength,
	})
	expect(admitted.image?.data).toBe(png.toString('base64'))
	expect(admitted.view.preview).toBe(`data:image/png;base64,${png.toString('base64')}`)
})
it('snapshots text bytes and sanitizes display names', () => {
	const bytes = Buffer.from('owned text')
	const admitted = admitAttachment({ name: 'notes\n.txt', bytes })
	bytes.fill(0)
	expect(admitted.text).toBe('owned text')
	expect(admitted.view.name).toBe('notes .txt')
})
it('keeps PDFs, Office files and binary files as files for the model to read', () => {
	const pdf = admitAttachment({ name: 'report.pdf', bytes: Buffer.from('%PDF-1.7 body') })
	expect(pdf.view).toMatchObject({ kind: 'text', mediaType: 'application/pdf' })
	expect(pdf.text).toBeUndefined()
	expect(pdf.document?.toString('latin1')).toBe('%PDF-1.7 body')
	const docx = admitAttachment({
		name: 'letter.docx',
		bytes: Buffer.from([0x50, 0x4b, 3, 4, 0, 1, 2]),
	})
	expect(docx.view.mediaType).toBe(
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	)
	expect(admitAttachment({ name: 'blob', bytes: Buffer.from([0, 1, 2]) }).view.mediaType).toBe(
		'application/octet-stream',
	)
	const longText = admitAttachment({ name: 'big.txt', bytes: Buffer.alloc(300 * 1024, 65) })
	expect(longText.document?.byteLength).toBe(300 * 1024)
	expect(longText.text).toBeUndefined()
})
it('reads older Windows text and ANSI logs instead of refusing them', () => {
	const turkish = admitAttachment({
		name: 'tr.txt',
		bytes: Buffer.from([0xfd, 0xfe, 0xf0, 0x20, 0x41]),
	})
	expect(turkish.text).toBe('ışğ A')
	expect(turkish.view.size).toBe(Buffer.byteLength('ışğ A'))
	const ansi = admitAttachment({ name: 'build.log', bytes: Buffer.from('\u001b[31mred\u001b[0m') })
	expect(ansi.text).toBe('\u001b[31mred\u001b[0m')
})
it('tells a person who picks a HEIC photo what Namzu reads and what to do, before any size or text message', () => {
	const heic = Buffer.concat([
		Buffer.from([0, 0, 0, 24]),
		Buffer.from('ftypheic'),
		Buffer.alloc(4 * 1024 * 1024),
	])
	expect(() => admitAttachment({ name: 'IMG_0001.HEIC', bytes: heic })).toThrow(
		'“IMG_0001.HEIC” is an unsupported file type. Namzu reads PNG, JPEG, GIF and WebP pictures; save this one as JPEG or PNG.',
	)
	expect(isHeifPicture(Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypmif1')]))).toBe(true)
	expect(isHeifPicture(Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypmp42')]))).toBe(false)
	expect(isHeifPicture(Buffer.from('short'))).toBe(false)
})
it('bounds count and aggregate picture, file and text budgets', () => {
	expect(() =>
		validateAttachmentBatch(
			Array.from({ length: 21 }, () =>
				admitAttachment({ name: 'small.txt', bytes: Buffer.from('x') }),
			),
		),
	).toThrow('Maximum of 20 file attachments per message.')
	expect(() =>
		admitAttachment({ name: 'huge.pdf', bytes: Buffer.alloc(31 * 1024 * 1024, 65) }),
	).toThrow('“huge.pdf” is over the 30 MB limit. Choose a smaller file.')
	expect(() =>
		validateAttachmentBatch(
			Array.from({ length: 21 }, (_, index) =>
				admitAttachment({ name: `${index}.png`, bytes: png }),
			),
		),
	).toThrow('Maximum of 20 images allowed.')
	const image = Buffer.alloc(7 * 1024 * 1024)
	png.copy(image)
	expect(() =>
		validateAttachmentBatch(
			Array.from({ length: 4 }, (_, index) =>
				admitAttachment({ name: `${index}.png`, bytes: image }),
			),
		),
	).toThrow('Pictures can add up to 24 MB per message.')
	expect(() =>
		validateAttachmentBatch(
			Array.from({ length: 3 }, () =>
				admitAttachment({
					name: 'a.pdf',
					bytes: Buffer.from(`%PDF-${'x'.repeat(24 * 1024 * 1024)}`),
				}),
			),
		),
	).toThrow('Files to read can add up to 60 MB per message.')
	expect(() =>
		validateAttachmentBatch(
			Array.from({ length: 3 }, () =>
				admitAttachment({ name: 'text.txt', bytes: Buffer.alloc(128 * 1024, 65) }),
			),
		),
	).toThrow('Attached text can add up to 256 KB per message.')
})
it('names the file and the limit in the same units a person reads', () => {
	expect(() =>
		admitAttachment({ name: 'big.txt', bytes: Buffer.alloc(31 * 1024 * 1024, 65) }),
	).toThrow('“big.txt” is over the 30 MB limit. Choose a smaller file.')
	expect(() => admitAttachment({ name: 'empty.txt', bytes: Buffer.alloc(0) })).toThrow(
		'“empty.txt” is empty. Choose another file.',
	)
})
it('lets the picker read an image for resizing and bounds source and admitted bytes separately', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-attachments-'))
	try {
		const path = join(directory, 'screen.png')
		await writeFile(path, png)
		const size = Math.floor(12 * 1024 * 1024)
		await truncate(path, size)
		const input = await readChosenFile(path)
		expect(input.bytes.byteLength).toBe(size)
		expect(() => admitAttachment(input)).toThrow(
			'“screen.png” is over the 8 MB limit. Choose a smaller file.',
		)
		await truncate(path, 60 * 1024 * 1024)
		await expect(readChosenFile(path)).rejects.toThrow(
			'“screen.png” is over the 30 MB limit. Choose a smaller file.',
		)
	} finally {
		await rm(directory, { recursive: true })
	}
})

it('tells bytes no text uses from the control characters text does use', () => {
	expect(hasBinaryByte(new TextEncoder().encode('line\r\n\ttab\f\u001b[0m'))).toBe(false)
	expect(hasBinaryByte(new Uint8Array([104, 105, 0, 106]))).toBe(true)
	expect(hasBinaryByte(new Uint8Array([104, 105, 31]))).toBe(true)
	expect(hasBinaryByte(new Uint8Array())).toBe(false)
})
