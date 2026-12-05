import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VIEWER_POLICY } from '../shared/document-preview-protocol.js'
import { answerViewerRequest, viewerFilePath } from './viewer-scheme.js'

let folder: string
let base: string
beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'namzu-viewer-'))
	folder = join(base, 'viewer-app')
	await mkdir(join(folder, 'assets'), { recursive: true })
	await writeFile(join(folder, 'viewer.html'), '<!doctype html>')
	await writeFile(join(folder, 'assets', 'a.js'), 'export {}')
	await writeFile(join(base, 'secret.html'), 'secret')
})
afterEach(() => rm(base, { recursive: true, force: true }))

describe('the viewer scheme', () => {
	it('serves the page and its files with the exact policy', async () => {
		const page = await answerViewerRequest(folder, 'namzu-viewer://app/viewer.html')
		expect(page.status).toBe(200)
		expect(page.headers['content-security-policy']).toBe(VIEWER_POLICY)
		expect(page.headers['content-type']).toContain('text/html')
		const script = await answerViewerRequest(folder, 'namzu-viewer://app/assets/a.js')
		expect(script.status).toBe(200)
		expect(script.headers['content-type']).toContain('text/javascript')
	})

	it('refuses traversal, encoded or not, and absolute paths', async () => {
		for (const url of [
			'namzu-viewer://app/../secret.html',
			'namzu-viewer://app/%2e%2e/secret.html',
			'namzu-viewer://app/assets/..%2f..%2fsecret.html',
			'namzu-viewer://app/assets/%2e%2e%2f%2e%2e%2fsecret.html',
			`namzu-viewer://app/${join(base, 'secret.html')}`,
			'namzu-viewer://app/assets\\..\\..\\secret.html',
			'namzu-viewer://app/%00viewer.html',
		]) {
			const answer = await answerViewerRequest(folder, url)
			expect(answer.status, url).toBe(404)
			expect(String(answer.body)).not.toContain('secret')
		}
	})

	it('answers a missing file and a foreign address with 404', async () => {
		expect((await answerViewerRequest(folder, 'namzu-viewer://app/nope.js')).status).toBe(404)
		expect((await answerViewerRequest(folder, 'namzu-viewer://other/viewer.html')).status).toBe(404)
		expect((await answerViewerRequest(folder, 'https://app/viewer.html')).status).toBe(404)
		expect((await answerViewerRequest(folder, 'not a url')).status).toBe(404)
	})

	it('does not serve a file type it does not know', async () => {
		await writeFile(join(folder, 'x.exe'), 'x')
		expect((await answerViewerRequest(folder, 'namzu-viewer://app/x.exe')).status).toBe(404)
	})

	it('maps a name inside the folder and nothing else', () => {
		expect(viewerFilePath(folder, 'namzu-viewer://app/viewer.html')).toBe(
			join(folder, 'viewer.html'),
		)
		// The address is normalised before it is read, so a leading .. cannot climb out.
		expect(viewerFilePath(folder, 'namzu-viewer://app/../x')).toBe(join(folder, 'x'))
		expect(viewerFilePath(folder, 'namzu-viewer://app/%2e%2e/x')).toBe(join(folder, 'x'))
		expect(viewerFilePath(folder, 'namzu-viewer://app/a%2f..%2f..%2fx')).toBeUndefined()
	})
})
