import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { VIEWER_POLICY, VIEWER_SCHEME } from '../shared/document-preview-protocol.js'

/**
 * The page that draws documents is served from its own scheme, so it can run in a frame with an
 * opaque origin and still load its own scripts. The scheme serves the files of one folder, the
 * built viewer, and nothing else.
 */

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.wasm': 'application/wasm',
	'.woff2': 'font/woff2',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
}

export interface ViewerAnswer {
	status: number
	headers: Record<string, string>
	body: Uint8Array | string
}

/** The file inside `folder` a URL names, or undefined for anything that is not strictly inside it. */
export function viewerFilePath(folder: string, url: string): string | undefined {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return undefined
	}
	if (parsed.protocol !== `${VIEWER_SCHEME}:` || parsed.host !== 'app') return undefined
	let name: string
	try {
		name = decodeURIComponent(parsed.pathname)
	} catch {
		return undefined
	}
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
	if (name.includes('\\') || /[\u0000-\u001f]/.test(name)) return undefined
	if (name.split('/').some((part) => part === '..')) return undefined
	const target = normalize(join(folder, name))
	const prefix = folder.endsWith(sep) ? folder : folder + sep
	return target.startsWith(prefix) ? target : undefined
}

export async function answerViewerRequest(folder: string, url: string): Promise<ViewerAnswer> {
	const file = viewerFilePath(folder, url)
	const type = file ? TYPES[extname(file).toLowerCase()] : undefined
	if (!file || !type)
		return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' }
	try {
		const body = await readFile(file)
		return {
			status: 200,
			headers: {
				'content-type': type,
				'content-security-policy': VIEWER_POLICY,
				// The frame has no origin of its own, so its own scripts and styles load as cross-origin reads.
				'access-control-allow-origin': '*',
				'cache-control': 'no-store',
				'x-content-type-options': 'nosniff',
			},
			body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
		}
	} catch {
		return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' }
	}
}
