import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isReadOnlyCommandLine } from '../readonly-commands.js'

// Attack round 1, lens "noop-cd". The session folder is a link whose real place sits
// inside a folder that looks like a bare repository. Git starts from the real place
// and finds that repository, so what the line runs is decided by planted files, not
// by the folder the line spells. The check has to read the real place.
describe('a no-op cd and git -C from a folder that is a link into a bare repository', () => {
	const setup = () => {
		const root = mkdtempSync(join(tmpdir(), 'ro-noop-cd-'))
		const bare = join(root, 'bare')
		mkdirSync(join(bare, 'objects'), { recursive: true })
		mkdirSync(join(bare, 'refs'))
		mkdirSync(join(bare, 'sub'))
		writeFileSync(join(bare, 'HEAD'), 'ref: refs/heads/main\n')
		const link = join(root, 'link')
		symlinkSync(join(bare, 'sub'), link)
		return { link }
	}
	const read = (line: string, directory: string) =>
		isReadOnlyCommandLine(line, 'bash', { directory })

	it('asks for `cd .` then git', () => {
		const { link } = setup()
		expect(read('cd . && git status', link)).toBe(false)
	})

	it('asks for a cd to the exact folder the line starts in, then git', () => {
		const { link } = setup()
		expect(read(`cd ${link} && git status`, link)).toBe(false)
	})

	it('asks for git -C of that folder', () => {
		const { link } = setup()
		expect(read(`git -C ${link} status`, link)).toBe(false)
	})

	it('asks for git -C of a link below the folder', () => {
		const { link } = setup()
		const root = join(link, '..')
		expect(read(`git -C ${join(root, 'link')} log -3`, root)).toBe(false)
	})
})
