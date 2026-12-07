/**
 * Reading the text in a picture, locally and for free: the engine the
 * operating system already has. Nothing is sent anywhere.
 *
 * - Windows: `Windows.Media.Ocr`, asked through the native helper (`ocr`).
 * - macOS: Apple's Vision framework, through the `swift` that ships with the
 *   command line tools.
 * - Anywhere else, and as a second choice on those two: `tesseract`, only if
 *   it is already installed. It is never downloaded.
 *
 * Every engine answers in pixels of the picture it was given, so the words
 * can be pointed at in the same picture the model sees.
 */

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface OcrWord {
	readonly text: string
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

export interface OcrLine {
	readonly text: string
	readonly words: readonly OcrWord[]
}

export interface OcrResult {
	readonly width: number
	readonly height: number
	readonly lines: readonly OcrLine[]
}

export interface OcrEngine {
	/** For diagnosis: `windows-media-ocr`, `tesseract`, `apple-vision`. */
	readonly id: string
	read(png: Buffer, signal?: AbortSignal): Promise<OcrResult>
}

/** The env variable that turns text marks off (`off`, `0`, `false`, `no`). */
export const OCR_ENV = 'NAMZU_COMPUTER_USE_OCR'

export function ocrEnabled(env: NodeJS.ProcessEnv): boolean {
	return !/^(off|0|false|no)$/i.test((env[OCR_ENV] ?? '').trim())
}

/** What runs a program: injected in tests, `execFile` in production. */
export type RunProgram = (
	file: string,
	args: readonly string[],
	options: { readonly timeoutMs: number; readonly signal?: AbortSignal },
) => Promise<{ readonly stdout: string }>

export const runProgram: RunProgram = (file, args, { timeoutMs, signal }) =>
	new Promise((resolve, reject) => {
		execFile(
			file,
			[...args],
			{
				timeout: timeoutMs,
				maxBuffer: 16 * 1024 * 1024,
				windowsHide: true,
				...(signal ? { signal } : {}),
			},
			(error, stdout) => (error ? reject(error) : resolve({ stdout })),
		)
	})

const READ_TIMEOUT_MS = 15_000

/** A picture written for an engine that reads files, in a folder only this run can read, gone afterwards. */
async function withPictureFile<T>(
	png: Buffer,
	use: (path: string) => Promise<T>,
	root = tmpdir(),
): Promise<T> {
	await mkdir(root, { recursive: true })
	const dir = await mkdtemp(join(root, 'namzu-ocr-'))
	const file = join(dir, `${randomBytes(6).toString('hex')}.png`)
	try {
		await chmod(dir, 0o700).catch(() => undefined)
		await writeFile(file, png, { mode: 0o600 })
		return await use(file)
	} finally {
		await unlink(file).catch(() => undefined)
		await rmdir(dir).catch(() => undefined)
	}
}

// --- Windows: the native helper -------------------------------------------

/** What the helper side of the Windows engine needs: {@link NativeA11yBackend} has it. */
export interface HelperOcr {
	/** True when the helper is up and listed `ocr` in its `hello`. */
	readonly canOcr: boolean
	ocrFile(
		path: string,
		options?: { readonly language?: string },
		signal?: AbortSignal,
	): Promise<{
		readonly width: number
		readonly height: number
		readonly lines: readonly OcrLine[]
	}>
}

export function helperOcrEngine(helper: HelperOcr, tempRoot?: string): OcrEngine {
	return {
		id: 'windows-media-ocr',
		read: (png, signal) =>
			withPictureFile(
				png,
				async (path) => {
					const reply = await helper.ocrFile(path, {}, signal)
					return { width: reply.width, height: reply.height, lines: reply.lines }
				},
				tempRoot,
			),
	}
}

// --- tesseract, only if already installed -----------------------------------

/**
 * Reads tesseract's TSV: one row per word, with block, paragraph and line
 * numbers. Words with no text or a confidence below `minConfidence` (tesseract
 * says -1 for a row that is not a word) are left out.
 */
export function parseTesseractTsv(
	tsv: string,
	size: { readonly width: number; readonly height: number },
	minConfidence = 30,
): OcrResult {
	const groups = new Map<string, OcrWord[]>()
	const order: string[] = []
	for (const row of tsv.split(/\r?\n/)) {
		const cols = row.split('\t')
		if (cols.length < 12 || cols[0] === 'level') continue
		const text = cols.slice(11).join('\t').trim()
		const conf = Number(cols[10])
		const [left, top, width, height] = [cols[6], cols[7], cols[8], cols[9]].map(Number) as [
			number,
			number,
			number,
			number,
		]
		if (!text || !(conf >= minConfidence) || ![left, top, width, height].every(Number.isFinite))
			continue
		const key = `${cols[2]}.${cols[3]}.${cols[4]}`
		let words = groups.get(key)
		if (!words) {
			words = []
			groups.set(key, words)
			order.push(key)
		}
		words.push({ text, x: left, y: top, width, height })
	}
	return {
		width: size.width,
		height: size.height,
		lines: order.map((key) => {
			const words = groups.get(key) as OcrWord[]
			return { text: words.map((w) => w.text).join(' '), words }
		}),
	}
}

export function tesseractEngine(
	executable: string,
	size: (png: Buffer) => { width: number; height: number } | undefined,
	run: RunProgram = runProgram,
	tempRoot?: string,
): OcrEngine {
	return {
		id: 'tesseract',
		read: (png, signal) =>
			withPictureFile(
				png,
				async (path) => {
					const dims = size(png)
					if (!dims) throw new Error('not a PNG')
					const { stdout } = await run(executable, [path, 'stdout', 'tsv'], {
						timeoutMs: READ_TIMEOUT_MS,
						...(signal ? { signal } : {}),
					})
					return parseTesseractTsv(stdout, dims)
				},
				tempRoot,
			),
	}
}

// --- macOS: Vision, through the swift that ships with the command line tools ---

/** Read by `swift`; prints `{"lines":[{"text","words":[{"text","x","y","width","height"}]}]}` in picture pixels. */
export const VISION_SCRIPT = `import Foundation
import Vision
import AppKit
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let image = NSImage(contentsOf: url),
  let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(2) }
let w = Double(cg.width), h = Double(cg.height)
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request])
var lines: [[String: Any]] = []
for observation in request.results ?? [] {
  guard let top = observation.topCandidates(1).first else { continue }
  let text = top.string
  var words: [[String: Any]] = []
  var from = text.startIndex
  for part in text.split(separator: " ", omittingEmptySubsequences: true) {
    guard let range = text.range(of: part, range: from..<text.endIndex) else { continue }
    from = range.upperBound
    if let box = try? top.boundingBox(for: range) {
      let b = box.boundingBox
      words.append(["text": String(part), "x": Int(floor(b.minX * w)), "y": Int(floor((1 - b.maxY) * h)),
        "width": Int(ceil(b.width * w)), "height": Int(ceil(b.height * h))])
    }
  }
  lines.append(["text": text, "words": words])
}
let data = try JSONSerialization.data(withJSONObject: ["lines": lines])
print(String(data: data, encoding: .utf8) ?? "{}")
`

export function parseVisionJson(
	json: string,
	size: { readonly width: number; readonly height: number },
): OcrResult {
	const parsed = JSON.parse(json) as { lines?: unknown }
	const lines: OcrLine[] = []
	for (const raw of Array.isArray(parsed.lines) ? parsed.lines : []) {
		const line = raw as { text?: unknown; words?: unknown }
		if (typeof line.text !== 'string' || !Array.isArray(line.words)) continue
		const words: OcrWord[] = []
		for (const w of line.words as Record<string, unknown>[]) {
			const { text, x, y, width, height } = w
			if (
				typeof text === 'string' &&
				[x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))
			)
				words.push({
					text,
					x: x as number,
					y: y as number,
					width: width as number,
					height: height as number,
				})
		}
		if (words.length > 0) lines.push({ text: line.text, words })
	}
	return { width: size.width, height: size.height, lines }
}

export function appleVisionEngine(
	swift: string,
	size: (png: Buffer) => { width: number; height: number } | undefined,
	run: RunProgram = runProgram,
	tempRoot?: string,
): OcrEngine {
	return {
		id: 'apple-vision',
		read: (png, signal) =>
			withPictureFile(
				png,
				async (path) => {
					const dims = size(png)
					if (!dims) throw new Error('not a PNG')
					const script = `${path}.swift`
					await writeFile(script, VISION_SCRIPT, { mode: 0o600 })
					try {
						const { stdout } = await run(swift, [script, path], {
							timeoutMs: 60_000,
							...(signal ? { signal } : {}),
						})
						return parseVisionJson(stdout, dims)
					} finally {
						await unlink(script).catch(() => undefined)
					}
				},
				tempRoot,
			),
	}
}
