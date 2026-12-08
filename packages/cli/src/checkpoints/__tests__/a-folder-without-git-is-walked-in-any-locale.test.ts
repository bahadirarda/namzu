import { chmod, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { scanWorkspace } from '../workspace.js'

/**
 * Git says "not a git repository" in the person's language unless asked not to,
 * and the walk of a plain folder starts only when those English words arrive.
 * A stand-in `git` answers in German whenever the call does not ask for the C
 * locale, so the scan passes only if it asks.
 */

let root: string
let savedPath: string | undefined

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-git-locale-')))
	savedPath = process.env.PATH
})

afterEach(async () => {
	process.env.PATH = savedPath
	await removeTempDir(root)
})

it.skipIf(process.platform === 'win32')(
	'walks a folder that is not a Git checkout under a non-English locale',
	async () => {
		const bin = join(root, 'bin')
		const cwd = join(root, 'plain')
		await mkdir(bin)
		await mkdir(cwd)
		await writeFile(join(cwd, 'a.txt'), 'hello')
		const fake = join(bin, 'git')
		await writeFile(
			fake,
			[
				'#!/bin/sh',
				'if [ "$LC_ALL" = "C" ] && [ -z "$LANGUAGE" ]; then',
				'  echo "fatal: not a git repository (or any of the parent directories): .git" >&2',
				'else',
				'  echo "fatal: kein Git-Repository (oder irgendein Elternverzeichnis): .git" >&2',
				'fi',
				'exit 128',
				'',
			].join('\n'),
		)
		await chmod(fake, 0o755)
		process.env.PATH = `${bin}${delimiter}${savedPath ?? ''}`
		const snapshot = await scanWorkspace(cwd, join(root, 'history'), { bytes: 1024, ms: 20_000 })
		expect([...snapshot.files.keys()]).toContain('a.txt')
	},
)
