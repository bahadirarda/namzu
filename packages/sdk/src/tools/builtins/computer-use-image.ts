/**
 * Screenshot sizing for `computer_use`.
 *
 * A model sees a screenshot at some size and answers with coordinates in that
 * size. If the host sends a native 3440x1440 capture, the provider shrinks it
 * before the model looks (or, for some computer-use tool results, rejects
 * it), and every coordinate the model returns is in a space the host never
 * observed: clicks land systematically off target. So the tool shrinks each
 * capture itself, to the largest size the model takes without a further
 * resize, remembers that size, and maps coordinates back.
 *
 * The size rule is the vision encoder's published reference implementation
 * (`resizedSize`), ported line for line — it is a policy, not an image
 * operation. The pixels are
 * decoded, resampled and encoded by maintained packages: `fast-png` (PNG
 * codec) and `pica` (Lanczos-3 resampling, pure JS with a bundled WASM
 * kernel). Neither needs a native build, and both load only when a capture
 * actually has to change size.
 */

/** Patch edge of the vision encoder: an image costs ⌈w/28⌉ × ⌈h/28⌉ visual tokens. */
const PATCH_PX = 28

/**
 * The limits a screenshot is fitted to: neither padded edge above
 * `maxLongEdge`, and no more than `maxTiles` 28-pixel patches.
 */
export interface ScreenshotLimits {
	readonly maxLongEdge: number
	readonly maxTiles: number
}

/**
 * Every current vision model takes this without resizing it: the standard
 * tier's limits exactly, and well inside the `detail: "high"` budget of the
 * Responses wire (2048 px, 2 500 32-pixel patches). The default.
 */
export const STANDARD_SCREENSHOT_LIMITS: ScreenshotLimits = Object.freeze({
	maxLongEdge: 1568,
	maxTiles: 1568,
})

/**
 * The high-resolution tier some newer models accept. Use it only when every
 * model the session can reach is on that tier: a standard-tier model rejects
 * such a screenshot in a tool result, the Responses wire's `high` detail
 * shrinks anything over 2048 px, and a request carrying more than 20 images
 * caps every image at 2000 px.
 */
export const HIGH_RES_SCREENSHOT_LIMITS: ScreenshotLimits = Object.freeze({
	maxLongEdge: 2576,
	maxTiles: 4784,
})

/**
 * The limits to fit a screenshot to for `model`: the high-resolution tier for
 * a model known to read it (the 4.7 and later models of the vendor behind that
 * tier, with or without a vendor prefix or a dated suffix), the standard tier for every
 * other model, including one the table does not know. A wrong "high" costs a
 * rejected tool result; a wrong "standard" only costs detail, so an unknown
 * model gets the standard tier.
 */
export function screenshotLimitsForModel(model: string | undefined): ScreenshotLimits {
	if (model === undefined) return STANDARD_SCREENSHOT_LIMITS
	const match = /claude-(?:opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2})(?!\d))?/i.exec(model)
	if (!match) return STANDARD_SCREENSHOT_LIMITS
	const major = Number(match[1])
	const minor = match[2] === undefined ? 0 : Number(match[2])
	// A dated id such as `claude-sonnet-4-20250514` has no minor: the date is not one.
	return major > 4 || (major === 4 && minor >= 7)
		? HIGH_RES_SCREENSHOT_LIMITS
		: STANDARD_SCREENSHOT_LIMITS
}

export interface ImageSize {
	readonly width: number
	readonly height: number
}

function tiles(width: number, height: number): number {
	return Math.ceil(width / PATCH_PX) * Math.ceil(height / PATCH_PX)
}

/** Python's `round()`: exact .5 ties go to the even neighbour, as the live API does. */
function roundTiesToEven(value: number): number {
	const floor = Math.floor(value)
	if (value - floor !== 0.5) return Math.round(value)
	return floor % 2 === 0 ? floor : floor + 1
}

/**
 * The largest aspect-preserving size within `limits`; the input unchanged
 * when it already fits. Never larger than the input.
 */
export function screenshotTargetSize(
	width: number,
	height: number,
	limits: ScreenshotLimits = STANDARD_SCREENSHOT_LIMITS,
): ImageSize {
	if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
		throw new RangeError(`screenshot size must be positive integers, got ${width}x${height}`)
	const fits = (w: number, h: number): boolean =>
		Math.ceil(w / PATCH_PX) * PATCH_PX <= limits.maxLongEdge &&
		Math.ceil(h / PATCH_PX) * PATCH_PX <= limits.maxLongEdge &&
		tiles(w, h) <= limits.maxTiles
	if (fits(width, height)) return { width, height }
	if (height > width) {
		const transposed = screenshotTargetSize(height, width, limits)
		return { width: transposed.height, height: transposed.width }
	}
	const aspect = width / height
	let lo = 1 // always fits
	let hi = width // never fits
	while (lo + 1 < hi) {
		const mid = Math.floor((lo + hi) / 2)
		if (fits(mid, Math.max(roundTiesToEven(mid / aspect), 1))) lo = mid
		else hi = mid
	}
	return { width: lo, height: Math.max(roundTiesToEven(lo / aspect), 1) }
}

/** Width and height from a PNG's IHDR chunk, without decoding it. */
export function pngSize(data: Uint8Array): ImageSize {
	const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
	if (data.length < 24 || signature.some((byte, index) => data[index] !== byte))
		throw new Error('computer_use: the host returned a screenshot that is not a PNG')
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
	return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** Width and height from a JPEG's first frame header, without decoding it. */
export function jpegSize(data: Uint8Array): ImageSize {
	let at = 2
	while (at + 9 < data.length) {
		if (data[at] !== 0xff) {
			at += 1
			continue
		}
		const marker = data[at + 1] as number
		if (marker === 0xff) {
			at += 1
			continue
		}
		// Frame headers: SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC).
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
			return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
		}
		at += 2 + (((data[at + 2] as number) << 8) | (data[at + 3] as number))
	}
	throw new Error('computer_use: cannot read the size of a JPEG picture')
}

/** 8-bit RGBA pixels, row-major, no padding. */
interface RgbaImage {
	readonly width: number
	readonly height: number
	readonly data: Uint8Array
}

type FastPng = typeof import('fast-png')
type PicaModule = typeof import('pica')
type JpegJs = typeof import('jpeg-js')

interface Codec {
	readonly png: FastPng
	readonly resizer: InstanceType<PicaModule['Pica']>
	readonly jpeg: JpegJs
}

let codec: Promise<Codec> | undefined

function loadCodec(): Promise<Codec> {
	codec ??= Promise.all([import('fast-png'), import('pica'), import('jpeg-js')]).then(
		([png, picaModule, jpegModule]) => ({
			png,
			// No `ww`/`cib`: those are browser features (Web Workers,
			// createImageBitmap). In Node pica resizes on the calling thread.
			resizer: new picaModule.Pica({ features: ['js', 'wasm'] }),
			// A CommonJS package: the namespace import carries it as `default`.
			jpeg: ((jpegModule as { default?: JpegJs }).default ?? jpegModule) as JpegJs,
		}),
	)
	return codec
}

/** How a picture sent to the model is encoded. */
export type ScreenshotFormat = 'png' | 'jpeg'

/** The JPEG quality of a picture sent to the model: text stays sharp. */
export const JPEG_QUALITY = 80

/**
 * A PNG at or under this many bytes is sent as it is: a small capture gains little from JPEG, and
 * the second encode costs more than it saves.
 */
export const JPEG_MIN_PNG_BYTES = 150_000

/** Width and height of the grey thumbnail two pictures are compared by. */
export const THUMBNAIL_WIDTH = 96
export const THUMBNAIL_HEIGHT = 60

/** A picture shrunk to {@link THUMBNAIL_WIDTH} x {@link THUMBNAIL_HEIGHT} grey levels, row-major. */
export type GrayThumbnail = Uint8Array

/** Width and height of a PNG or JPEG capture, from its header. */
export function imageSize(data: Uint8Array): ImageSize {
	return isJpeg(data) ? jpegSize(data) : pngSize(data)
}

function isJpeg(data: Uint8Array): boolean {
	return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
}

/** For each PNG channel count: where red, green, blue and alpha come from (-1: opaque). */
const CHANNEL_SOURCES: Readonly<Record<number, readonly [number, number, number, number]>> = {
	1: [0, 0, 0, -1],
	2: [0, 0, 0, 1],
	3: [0, 1, 2, -1],
	4: [0, 1, 2, 3],
}

async function decodeRgba(data: Uint8Array): Promise<RgbaImage> {
	if (isJpeg(data)) {
		const { jpeg } = await loadCodec()
		const decoded = jpeg.decode(data, { useTArray: true, formatAsRGBA: true })
		return { width: decoded.width, height: decoded.height, data: decoded.data as Uint8Array }
	}
	const { png } = await loadCodec()
	const decoded = png.decode(data)
	const { width, height } = decoded
	let source: ArrayLike<number> = decoded.data
	let channels = decoded.channels
	let depth: number = decoded.depth
	if (decoded.palette) {
		source = png.convertIndexedToRgb(decoded)
		channels = decoded.palette[0]?.length ?? 3
		depth = 8
	}
	const sources = CHANNEL_SOURCES[channels]
	if ((depth !== 8 && depth !== 16) || !sources)
		throw new Error(
			`computer_use: cannot read a ${depth}-bit, ${channels}-channel PNG screenshot; hosts should capture 8-bit RGB or RGBA`,
		)
	// The common capture — 8-bit RGBA — is already the layout the resampler takes.
	if (depth === 8 && channels === 4 && !decoded.palette) {
		const bytes = decoded.data
		return { width, height, data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) }
	}
	// Everything else becomes 8-bit RGBA; 16-bit samples keep their high byte.
	// No per-pixel branches: this runs once per pixel of a whole display.
	const shift = depth === 16 ? 8 : 0
	const [r, g, b, a] = sources
	const pixels = width * height
	const rgba = new Uint8Array(pixels * 4)
	if (a < 0) rgba.fill(255)
	for (let i = 0, s = 0, d = 0; i < pixels; i += 1, s += channels, d += 4) {
		rgba[d] = (source[s + r] as number) >> shift
		rgba[d + 1] = (source[s + g] as number) >> shift
		rgba[d + 2] = (source[s + b] as number) >> shift
	}
	if (a >= 0)
		for (let i = 0, s = a, d = 3; i < pixels; i += 1, s += channels, d += 4)
			rgba[d] = (source[s] as number) >> shift
	return { width, height, data: rgba }
}

/** Whether any pixel of `image` is not fully opaque: a real alpha channel, not an RGBA wrapper. */
function hasRealAlpha(image: RgbaImage): boolean {
	const { data } = image
	for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true
	return false
}

async function encodePng(image: RgbaImage): Promise<Buffer> {
	const { png } = await loadCodec()
	const { width, height, data } = image
	// An opaque capture (every desktop screenshot) is sent as RGB: a quarter
	// fewer bytes in every request that carries it.
	const opaque = !hasRealAlpha(image)
	if (!opaque) return Buffer.from(png.encode({ width, height, data, channels: 4, depth: 8 }))
	const rgb = new Uint8Array(width * height * 3)
	for (let s = 0, d = 0; s < data.length; s += 4, d += 3) {
		rgb[d] = data[s] as number
		rgb[d + 1] = data[s + 1] as number
		rgb[d + 2] = data[s + 2] as number
	}
	return Buffer.from(png.encode({ width, height, data: rgb, channels: 3, depth: 8 }))
}

async function encodeJpeg(image: RgbaImage): Promise<Buffer> {
	const { jpeg } = await loadCodec()
	// A desktop capture is opaque; the encoder ignores alpha.
	const encoded = jpeg.encode(
		{ width: image.width, height: image.height, data: image.data },
		JPEG_QUALITY,
	)
	return Buffer.from(encoded.data)
}

/**
 * A JPEG at or under this share of the PNG's estimated size is clearly smaller: the PNG is not
 * encoded to prove it.
 */
const JPEG_CLEARLY_SMALLER = 0.6
/** What a PNG of a desktop capture costs, as a share of its raw RGB bytes, when it is not known. */
const PNG_ESTIMATE_SHARE = 0.5
/**
 * A JPEG this small is of a flat picture, which a PNG packs about as small and cheaply: it is
 * weighed against one.
 */
const JPEG_FLAT_BYTES = 24_000

/**
 * The bytes of `image` in `format`. `jpeg` is a JPEG at {@link JPEG_QUALITY}. The JPEG is encoded
 * first, and the PNG only when it can win: a JPEG that is clearly smaller than a PNG of that
 * picture would be (not a flat page's, and under {@link JPEG_CLEARLY_SMALLER} of the estimate) is sent without encoding the PNG at all, which is the dearest step of a capture. A
 * flat, already well-packed window, a JPEG that is not clearly smaller, and a picture with a real
 * alpha channel (JPEG would flatten it) get the lossless PNG when it is not larger. `png` (the
 * capture's own, when the host's bytes already are the picture) is passed in to compare with
 * without encoding it again.
 */
async function encodeAs(
	format: ScreenshotFormat,
	image: RgbaImage,
	png?: Buffer,
): Promise<Pick<FittedImage, 'data' | 'mediaType'>> {
	if (format === 'png' || hasRealAlpha(image))
		return { data: png ?? (await encodePng(image)), mediaType: 'image/png' }
	if (png && png.length <= JPEG_MIN_PNG_BYTES) return { data: png, mediaType: 'image/png' }
	const jpeg = await encodeJpeg(image)
	const estimate = png ? png.length : image.width * image.height * 3 * PNG_ESTIMATE_SHARE
	if (!png && jpeg.length > JPEG_FLAT_BYTES && jpeg.length <= estimate * JPEG_CLEARLY_SMALLER)
		return { data: jpeg, mediaType: 'image/jpeg' }
	const lossless = png ?? (await encodePng(image))
	return jpeg.length < lossless.length
		? { data: jpeg, mediaType: 'image/jpeg' }
		: { data: lossless, mediaType: 'image/png' }
}

/** Box-average `image` down to the comparison thumbnail, in BT.601 grey. */
function thumbnailOfRgba(image: RgbaImage): GrayThumbnail {
	const out = new Uint8Array(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT)
	const { width, height, data } = image
	for (let ty = 0; ty < THUMBNAIL_HEIGHT; ty += 1) {
		const y0 = Math.floor((ty * height) / THUMBNAIL_HEIGHT)
		const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / THUMBNAIL_HEIGHT))
		for (let tx = 0; tx < THUMBNAIL_WIDTH; tx += 1) {
			const x0 = Math.floor((tx * width) / THUMBNAIL_WIDTH)
			const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / THUMBNAIL_WIDTH))
			let sum = 0
			let count = 0
			// A sparse sample inside the cell keeps a 4K capture cheap.
			const stepY = Math.max(1, Math.floor((y1 - y0) / 6))
			const stepX = Math.max(1, Math.floor((x1 - x0) / 6))
			for (let y = y0; y < y1 && y < height; y += stepY) {
				for (let x = x0; x < x1 && x < width; x += stepX) {
					const i = (y * width + x) * 4
					sum +=
						0.299 * (data[i] as number) +
						0.587 * (data[i + 1] as number) +
						0.114 * (data[i + 2] as number)
					count += 1
				}
			}
			out[ty * THUMBNAIL_WIDTH + tx] = count > 0 ? Math.round(sum / count) : 0
		}
	}
	return out
}

/** The comparison thumbnail of any PNG or JPEG picture. */
export async function thumbnailOf(data: Uint8Array): Promise<GrayThumbnail> {
	return thumbnailOfRgba(await decodeRgba(data))
}

/** How two thumbnails differ; see {@link compareThumbnails}. */
export interface ThumbnailDifference {
	/** Mean absolute grey difference, 0 to 255. */
	readonly mean: number
	/** Cells that moved by at least {@link CHANGED_CELL_LEVELS} grey levels. */
	readonly changedCells: number
	/** Whether the two pictures show the same screen, noise allowed. */
	readonly same: boolean
}

/**
 * A cell that moved this far is a real change: a cursor blink or a clock
 * digit stays under it, a toggled checkbox, an opened menu or one typed
 * character does not.
 */
export const CHANGED_CELL_LEVELS = 20
/** The mean difference under which scattered small changes are noise. */
const NOISE_MEAN_LEVELS = 1

export function compareThumbnails(a: GrayThumbnail, b: GrayThumbnail): ThumbnailDifference {
	if (a.length !== b.length) return { mean: 255, changedCells: a.length, same: false }
	let total = 0
	let changedCells = 0
	for (let i = 0; i < a.length; i += 1) {
		const d = Math.abs((a[i] as number) - (b[i] as number))
		total += d
		if (d >= CHANGED_CELL_LEVELS) changedCells += 1
	}
	const mean = total / a.length
	return { mean, changedCells, same: changedCells === 0 && mean < NOISE_MEAN_LEVELS }
}

/** Side of the full-resolution window compared around the action point, in source pixels. */
export const REGION_WIDTH = 160
export const REGION_HEIGHT = 100
/** A pixel that moved this many grey levels is a changed pixel. */
const REGION_PIXEL_LEVELS = 40
/** A change smaller than this many changed pixels, or thinner than this many pixels, is not a change. */
const REGION_MIN_PIXELS = 12
const REGION_MIN_SPAN = 4

/**
 * Whether two captures of the same screen differ in the {@link REGION_WIDTH} x {@link REGION_HEIGHT}
 * area around any of `centres` (fractions 0..1 of the picture), compared at the capture's own
 * resolution: the 96x60 thumbnail cannot see one typed glyph on a 4K display, this can. Changed
 * pixels must form a patch at least {@link REGION_MIN_SPAN} pixels across in both directions, which
 * a blinking caret (one or two pixels wide) never does. Each capture is decoded once, whatever the
 * number of centres. Pictures of different sizes count as changed.
 */
export async function regionsChanged(
	before: Uint8Array,
	after: Uint8Array,
	centres: readonly { readonly x: number; readonly y: number }[],
): Promise<boolean> {
	return (await changeAround(before, after, centres)).near
}

/** Width the whole-picture comparison works at: a 4K capture is averaged down to about this. */
export const WHOLE_COMPARE_WIDTH = 960
const WHOLE_MIN_PIXELS = 6
const WHOLE_MIN_SPAN = 2

/**
 * Where two captures of the same screen differ. `near` is {@link regionsChanged}. `anywhere` is
 * whether a patch changed anywhere, compared on a copy averaged down to about
 * {@link WHOLE_COMPARE_WIDTH} pixels wide, every pixel of it looked at: a status dot at the far
 * corner of a 4K display is seen. It is only worked out when `near` is false. Each capture is
 * decoded once. Pictures of different sizes count as changed.
 */
export async function changeAround(
	before: Uint8Array,
	after: Uint8Array,
	centres: readonly { readonly x: number; readonly y: number }[],
): Promise<{ readonly near: boolean; readonly anywhere: boolean }> {
	const [a, b] = await Promise.all([decodeRgba(before), decodeRgba(after)])
	if (a.width !== b.width || a.height !== b.height) return { near: true, anywhere: true }
	const width = Math.min(REGION_WIDTH, a.width)
	const height = Math.min(REGION_HEIGHT, a.height)
	for (const centre of centres) {
		const left = Math.max(0, Math.min(a.width - width, Math.round(centre.x * a.width - width / 2)))
		const top = Math.max(
			0,
			Math.min(a.height - height, Math.round(centre.y * a.height - height / 2)),
		)
		if (patchChanged(a, b, left, top, width, height)) return { near: true, anywhere: true }
	}
	const factor = Math.max(1, Math.floor(a.width / WHOLE_COMPARE_WIDTH))
	const small = (image: RgbaImage): RgbaImage => boxAverage(image, factor)
	const sa = small(a)
	const sb = small(b)
	const anywhere = patchChanged(sa, sb, 0, 0, sa.width, sa.height, WHOLE_MIN_PIXELS, WHOLE_MIN_SPAN)
	return { near: false, anywhere }
}

/** `image` with every `factor` x `factor` block replaced by its average, as a smaller RGBA picture. */
function boxAverage(image: RgbaImage, factor: number): RgbaImage {
	if (factor <= 1) return image
	const width = Math.floor(image.width / factor)
	const height = Math.floor(image.height / factor)
	const data = new Uint8Array(width * height * 4)
	const area = factor * factor
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			let r = 0
			let g = 0
			let b = 0
			for (let dy = 0; dy < factor; dy += 1) {
				let i = ((y * factor + dy) * image.width + x * factor) * 4
				for (let dx = 0; dx < factor; dx += 1, i += 4) {
					r += image.data[i] as number
					g += image.data[i + 1] as number
					b += image.data[i + 2] as number
				}
			}
			const at = (y * width + x) * 4
			data[at] = r / area
			data[at + 1] = g / area
			data[at + 2] = b / area
			data[at + 3] = 255
		}
	}
	return { width, height, data }
}

function patchChanged(
	a: RgbaImage,
	b: RgbaImage,
	left: number,
	top: number,
	width: number,
	height: number,
	minPixels: number = REGION_MIN_PIXELS,
	minSpan: number = REGION_MIN_SPAN,
): boolean {
	let count = 0
	let minX = Number.POSITIVE_INFINITY
	let maxX = -1
	let minY = Number.POSITIVE_INFINITY
	let maxY = -1
	for (let y = top; y < top + height; y += 1) {
		for (let x = left; x < left + width; x += 1) {
			const i = (y * a.width + x) * 4
			const grey = (d: Uint8Array): number =>
				0.299 * (d[i] as number) + 0.587 * (d[i + 1] as number) + 0.114 * (d[i + 2] as number)
			if (Math.abs(grey(a.data) - grey(b.data)) >= REGION_PIXEL_LEVELS) {
				count += 1
				if (x < minX) minX = x
				if (x > maxX) maxX = x
				if (y < minY) minY = y
				if (y > maxY) maxY = y
			}
		}
	}
	return count >= minPixels && maxX - minX + 1 >= minSpan && maxY - minY + 1 >= minSpan
}

async function resizeRgba(image: RgbaImage, target: ImageSize): Promise<RgbaImage> {
	if (target.width === image.width && target.height === image.height) return image
	const { resizer } = await loadCodec()
	const data = await resizer.resizeBuffer({
		src: image.data,
		width: image.width,
		height: image.height,
		toWidth: target.width,
		toHeight: target.height,
		filter: 'lanczos3',
	})
	return { width: target.width, height: target.height, data }
}

function cropRgba(
	image: RgbaImage,
	rect: { x: number; y: number; width: number; height: number },
): RgbaImage {
	const data = new Uint8Array(rect.width * rect.height * 4)
	for (let row = 0; row < rect.height; row += 1) {
		const from = ((rect.y + row) * image.width + rect.x) * 4
		data.set(image.data.subarray(from, from + rect.width * 4), row * rect.width * 4)
	}
	return { width: rect.width, height: rect.height, data }
}

/** A PNG ready for the model, and the size it was made from. */
export interface FittedImage {
	readonly data: Buffer
	/** What `data` is: a PNG unless the JPEG format was asked for. */
	readonly mediaType: 'image/png' | 'image/jpeg'
	/** The grey thumbnail, when making the picture produced it for free. */
	readonly thumbnail?: GrayThumbnail
	readonly width: number
	readonly height: number
	readonly sourceWidth: number
	readonly sourceHeight: number
	/** The capture's own bytes, before any resizing: what a full-resolution comparison reads. */
	readonly original?: Uint8Array
}

/**
 * Fit a PNG capture to `limits`. In the PNG format (the default), a capture
 * that already fits is returned byte for byte, without being decoded. In the
 * JPEG format every capture is decoded once, fitted and encoded at
 * {@link JPEG_QUALITY}, and the comparison thumbnail comes with it.
 */
export async function fitPng(
	data: Buffer,
	limits: ScreenshotLimits,
	format: ScreenshotFormat = 'png',
): Promise<FittedImage> {
	const source = imageSize(data)
	const target = screenshotTargetSize(source.width, source.height, limits)
	const sizes = { sourceWidth: source.width, sourceHeight: source.height, original: data }
	const unchanged = target.width === source.width && target.height === source.height
	// A small PNG that needs no resizing goes as it is: nothing a JPEG would save is worth a decode.
	const small = !isJpeg(data) && unchanged && data.length <= JPEG_MIN_PNG_BYTES
	if (format === 'jpeg' && !small) {
		try {
			const decoded = await decodeRgba(data)
			const resized = await resizeRgba(decoded, target)
			// The capture's own PNG stands in when nothing was resized: no second encode to compare.
			const sameAsSource = !isJpeg(data) && unchanged
			return {
				...(await encodeAs('jpeg', resized, sameAsSource ? data : undefined)),
				// From the capture itself, as every other thumbnail is: before and after must be alike.
				thumbnail: thumbnailOfRgba(decoded),
				width: resized.width,
				height: resized.height,
				...sizes,
			}
		} catch (error) {
			// A lighter picture is a nicety: a capture the codec cannot read goes the way it always
			// went, and only fails if it cannot be fitted at all.
			if (isJpeg(data) || !unchanged) throw error
		}
	}
	if (!isJpeg(data) && unchanged) return { data, mediaType: 'image/png', ...target, ...sizes }
	const resized = await resizeRgba(await decodeRgba(data), target)
	return {
		...(await encodeAs('png', resized)),
		width: resized.width,
		height: resized.height,
		...sizes,
	}
}

/**
 * Cut `rect` (pixels of `data`, already clamped to it) out of a PNG and fit
 * the piece to `limits`. Never enlarges: a small region stays at its native
 * size, which is still more detail than the downscaled screenshot showed.
 */
export async function cropAndFitPng(
	data: Buffer,
	rect: { x: number; y: number; width: number; height: number },
	limits: ScreenshotLimits,
	format: ScreenshotFormat = 'png',
): Promise<FittedImage> {
	const decoded = await decodeRgba(data)
	const piece = cropRgba(decoded, rect)
	const target = screenshotTargetSize(piece.width, piece.height, limits)
	const resized = await resizeRgba(piece, target)
	return {
		...(await encodeAs(format, resized)),
		width: resized.width,
		height: resized.height,
		sourceWidth: piece.width,
		sourceHeight: piece.height,
	}
}
