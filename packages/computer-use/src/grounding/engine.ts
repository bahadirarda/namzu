/** Which text engine this machine uses, and the marks of a window picture made with it. */

import { constants, access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { WindowMark } from '@namzu/sdk'
import { decodePngSize } from '../adapters/png.js'
import { type MarkSet, buildMarks, drawMarks } from './marks.js'
import {
	type HelperOcr,
	type OcrEngine,
	type OcrResult,
	type RunProgram,
	appleVisionEngine,
	helperOcrEngine,
	ocrEnabled,
	runProgram,
	tesseractEngine,
} from './ocr.js'

/** The first executable called `name` on PATH, or undefined. Windows suffixes are tried there. */
export async function findOnPath(
	name: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): Promise<string | undefined> {
	const suffixes = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
	for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
		if (!dir) continue
		for (const suffix of suffixes) {
			const candidate = join(dir, `${name}${suffix}`)
			try {
				await access(candidate, constants.X_OK)
				return candidate
			} catch {
				// not here
			}
		}
	}
	return undefined
}

export interface ResolveOcrOptions {
	readonly platform: NodeJS.Platform
	readonly env: NodeJS.ProcessEnv
	/** The Windows helper, when this host has one. */
	readonly helper?: HelperOcr
	readonly find?: (name: string) => Promise<string | undefined>
	readonly run?: RunProgram
}

/** An engine that tries each in turn and answers with the first that reads. */
function firstThatReads(engines: readonly OcrEngine[]): OcrEngine {
	const [only] = engines
	if (engines.length === 1 && only) return only
	return {
		id: engines.map((e) => e.id).join('>'),
		async read(png, signal) {
			let last: unknown
			for (const engine of engines) {
				try {
					return await engine.read(png, signal)
				} catch (error) {
					if (signal?.aborted) throw error
					last = error
				}
			}
			throw last instanceof Error ? last : new Error('no text engine could read the picture')
		},
	}
}

/**
 * The engines that exist here, best first: the system's own, then tesseract
 * if it is already installed. Undefined when none is, or when the person
 * turned text marks off. Nothing is downloaded.
 */
export async function resolveOcrEngine(options: ResolveOcrOptions): Promise<OcrEngine | undefined> {
	if (!ocrEnabled(options.env)) return undefined
	const find = options.find ?? ((name) => findOnPath(name, options.env, options.platform))
	const engines: OcrEngine[] = []
	if (options.platform === 'win32' && options.helper) engines.push(helperOcrEngine(options.helper))
	if (options.platform === 'darwin') {
		const swift = await find('swift')
		if (swift) engines.push(appleVisionEngine(swift, decodePngSize, options.run ?? runProgram))
	}
	const tesseract = await find('tesseract')
	if (tesseract) engines.push(tesseractEngine(tesseract, decodePngSize, options.run ?? runProgram))
	return engines.length === 0 ? undefined : firstThatReads(engines)
}

export interface MarkedWindow {
	/** The picture to show: boxes and numbers drawn on it when they could be. */
	readonly data: Buffer
	readonly marks: readonly WindowMark[]
	readonly drawn: boolean
	readonly omitted: number
	readonly engine: string
}

/** Reads the text of a window picture and numbers it. Throws when the engine cannot read. */
export async function markWindowPicture(
	engine: OcrEngine,
	png: Buffer,
	signal?: AbortSignal,
): Promise<MarkedWindow> {
	const result: OcrResult = await engine.read(png, signal)
	const { marks, omitted }: MarkSet = buildMarks(result)
	const drawn = marks.length > 0 ? drawMarks(png, marks) : undefined
	return {
		data: drawn ?? png,
		marks,
		drawn: drawn !== undefined,
		omitted,
		engine: engine.id,
	}
}
