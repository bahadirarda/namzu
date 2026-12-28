/**
 * A repository's own instructions for code review: `REVIEW.md` at its root, and in the folders above
 * each changed file. They are read as they are on the default branch, so a change under review
 * cannot rewrite the rules it is reviewed by, and only in a folder the person trusts.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { promisify } from 'node:util'
import { hostGitEnv } from '@namzu/sdk'
import type { ReviewTarget } from './review-request.js'

const FILE = 'REVIEW.md'
/** The most of all the files together that a request carries; the rest is left out and said. */
export const REVIEW_RULES_MAX = 30_000
const MAX_FILES = 40
const MAX_FOLDERS = 200

const exec = promisify(execFile)

async function git(cwd: string, args: readonly string[]): Promise<string> {
	const { stdout } = await exec('git', [...args], {
		cwd,
		env: hostGitEnv(process.env),
		maxBuffer: 4 * 1024 * 1024,
		timeout: 10_000,
		windowsHide: true,
	})
	return stdout
}
const gitOrNothing = (cwd: string, args: readonly string[]) =>
	git(cwd, args).then(
		(out) => out,
		() => '',
	)

const listed = (out: string) => out.split('\0').filter(Boolean)

/** The files a review of the target looks at, from the repository's root. */
async function changedFiles(
	root: string,
	target: ReviewTarget,
	mergeBase: string | undefined,
): Promise<string[]> {
	if (target.kind === 'commit') {
		// A merge is read against its first parent, as its review is; a first commit has none.
		const parented = await gitOrNothing(root, ['rev-parse', '-q', '--verify', `${target.sha}^1`])
		return listed(
			await gitOrNothing(
				root,
				parented
					? ['diff', '--name-only', '-z', `${target.sha}^1`, target.sha]
					: ['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', target.sha],
			),
		)
	}
	const since = await gitOrNothing(root, ['diff', '--name-only', '-z', mergeBase ?? 'HEAD'])
	const untracked = await gitOrNothing(root, ['ls-files', '--others', '--exclude-standard', '-z'])
	return [...listed(since), ...listed(untracked)]
}

/** The root and every folder above a changed file, nearest the root first. */
function foldersOf(files: readonly string[]): string[] {
	const folders = new Set([''])
	for (const file of files)
		for (let folder = posix.dirname(file); folder !== '.'; folder = posix.dirname(folder))
			folders.add(folder)
	return [...folders]
		.sort((a, b) => a.split('/').length - b.split('/').length)
		.slice(0, MAX_FOLDERS)
}

async function defaultRef(root: string): Promise<string | undefined> {
	// "origin" first; a repository may call its remote anything.
	const remotes = (await gitOrNothing(root, ['remote']))
		.split('\n')
		.filter(Boolean)
		.sort((a, b) => Number(b === 'origin') - Number(a === 'origin'))
	// A local branch speaks for the default one only where there is no remote to ask: it may be
	// the very branch under review.
	const candidates = remotes.length ? [] : ['refs/heads/main', 'refs/heads/master']
	for (const remote of remotes) {
		const head = await gitOrNothing(root, ['symbolic-ref', '-q', `refs/remotes/${remote}/HEAD`])
		candidates.push(head.trim(), `refs/remotes/${remote}/main`, `refs/remotes/${remote}/master`)
	}
	for (const ref of candidates)
		if (ref && (await gitOrNothing(root, ['rev-parse', '-q', '--verify', `${ref}^{commit}`])))
			return ref
	return undefined
}

/** A folder the change removed is trusted as the nearest one above it that is still there. */
function standing(folder: string): string {
	let found = folder
	while (!existsSync(found) && dirname(found) !== found) found = dirname(found)
	return found
}

const nameOf = (ref: string) => ref.replace(/^refs\/(?:remotes|heads)\//u, '')

export interface ReviewRules {
	/** The files' own words, each under the folder it speaks for. */
	text?: string
	/** What was not followed, one sentence each. */
	notices: string[]
}

export async function reviewRules(
	cwd: string,
	target: ReviewTarget,
	/** Whether the person trusts a folder; its file is read only then. */
	trusted: (folder: string) => boolean,
	mergeBase?: string,
): Promise<ReviewRules> {
	const root = (await gitOrNothing(cwd, ['rev-parse', '--show-toplevel'])).trim()
	if (!root) return { notices: [] }
	const folders = foldersOf(await changedFiles(root, target, mergeBase))
	// Trusting a folder says nothing about the ones above it or beside it.
	const paths = folders
		.filter((folder) => trusted(standing(join(root, folder))))
		.map((folder) => (folder ? `${folder}/${FILE}` : FILE))
	if (!paths.length) return { notices: [] }
	const ref = await defaultRef(root)
	// What the default branch holds under these names, and whether each is a plain file.
	const merged = new Map<string, string>()
	if (ref) {
		for (const entry of listed(await gitOrNothing(root, ['ls-tree', '-z', ref, '--', ...paths]))) {
			const found = /^(\d+) blob [0-9a-f]+\t(.+)$/su.exec(entry)
			if (found) merged.set(found[2] as string, found[1] as string)
		}
	}
	const notices: string[] = []
	const parts: string[] = []
	let room = REVIEW_RULES_MAX
	for (const path of paths) {
		const mode = merged.get(path)
		if (mode === undefined) {
			const here = await access(join(root, path)).then(
				() => true,
				() => false,
			)
			if (here)
				notices.push(
					ref
						? `${path} was not followed: it is not on ${nameOf(ref)} yet.`
						: `${path} was not followed: no default branch was found.`,
				)
			continue
		}
		if (mode === '120000') {
			notices.push(`${path} was not followed: it is a link.`)
			continue
		}
		if (parts.length >= MAX_FILES || room <= 0) {
			notices.push(`${path} was not followed: the review rules are too long.`)
			continue
		}
		const words = await git(root, ['cat-file', 'blob', `${ref}:${path}`]).catch(() => undefined)
		if (words === undefined) {
			notices.push(`${path} was not followed: it could not be read.`)
			continue
		}
		if (words.length > room) notices.push(`${path} was cut: the review rules are too long.`)
		const folder = path === FILE ? '' : posix.dirname(path)
		parts.push(
			`--- ${path} (${folder ? `only for files in ${folder}/ and below` : 'the whole change'}) ---\n${words.slice(0, room).trimEnd()}`,
		)
		room -= words.length
	}
	return {
		...(parts.length ? { text: parts.join('\n\n') } : {}),
		notices,
	}
}
