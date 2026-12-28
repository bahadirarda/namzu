import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { shellLineToolEscalation } from '../shell-line-escalation.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-escalation-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('what a shell line reaches, as a review is handed it', () => {
	const read = (line: string) => shellLineToolEscalation(line, { roots: [root], sandboxed: false })

	it('is nothing for a line inside the working folder', async () => {
		await expect(read('PORT=3000 npm run dev')).resolves.toBeUndefined()
	})

	it('names a path outside the roots', async () => {
		const found = await read('cd /opt/elsewhere && cat notes.txt')
		expect(found?.outsidePaths?.length).toBeGreaterThan(0)
	})

	it('names a removal no mode approves by itself', async () => {
		const found = await read('rm -rf /')
		expect(found?.dangerousRemoval).toBeDefined()
	})
})
