/**
 * Finds a project's development servers by reading its files: the scripts of `package.json`, the
 * lock file and the build tool's configuration file. Nothing is run and no model is asked.
 */

import { lstat, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export interface DevServerCandidate {
	/** The script's name, which the entry written for it takes too. */
	readonly name: string
	readonly argv: readonly string[]
	/** The port this kind of project listens on unless it says otherwise. A guess. */
	readonly port: number
	/** The build tool, where a configuration file of it is there. */
	readonly framework?: string
}

/** The scripts that start a development server, in the order they are offered. */
const SCRIPTS = ['dev', 'start', 'serve', 'develop']
const SCRIPT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,63}$/u
const MANIFEST_BYTES = 1024 * 1024
const OTHERWISE_PORT = 3000

const FRAMEWORKS: readonly {
	files: readonly string[]
	framework: string
	port: number
}[] = [
	{
		files: ['next.config.js', 'next.config.ts', 'next.config.mjs'],
		framework: 'Next.js',
		port: 3000,
	},
	{
		files: ['vite.config.js', 'vite.config.ts', 'vite.config.mjs'],
		framework: 'Vite',
		port: 5173,
	},
	{
		files: ['nuxt.config.js', 'nuxt.config.ts'],
		framework: 'Nuxt',
		port: 3000,
	},
	{
		files: ['astro.config.js', 'astro.config.ts', 'astro.config.mjs'],
		framework: 'Astro',
		port: 4321,
	},
	{
		files: ['svelte.config.js', 'svelte.config.ts'],
		framework: 'SvelteKit',
		port: 5173,
	},
	{ files: ['angular.json'], framework: 'Angular', port: 4200 },
	{
		files: ['remix.config.js', 'remix.config.ts'],
		framework: 'Remix',
		port: 3000,
	},
	{
		files: ['gatsby-config.js', 'gatsby-config.ts'],
		framework: 'Gatsby',
		port: 8000,
	},
]

const there = async (path: string): Promise<boolean> =>
	stat(path).then(
		() => true,
		() => false,
	)

/** The scripts of the folder's `package.json`; none where it cannot be read as one. */
async function scriptsOf(root: string): Promise<Record<string, unknown>> {
	try {
		const path = join(root, 'package.json')
		const found = await lstat(path)
		if (!found.isFile() || found.size > MANIFEST_BYTES) return {}
		const manifest = JSON.parse(await readFile(path, 'utf8')) as {
			scripts?: unknown
		}
		const scripts = manifest?.scripts
		return scripts !== null && typeof scripts === 'object' && !Array.isArray(scripts)
			? (scripts as Record<string, unknown>)
			: {}
	} catch {
		return {}
	}
}

/** The package manager the lock file beside `package.json` belongs to. */
async function managerOf(root: string): Promise<string> {
	if (await there(join(root, 'yarn.lock'))) return 'yarn'
	if (await there(join(root, 'pnpm-lock.yaml'))) return 'pnpm'
	return 'npm'
}

async function frameworkOf(root: string): Promise<{ framework?: string; port: number }> {
	for (const each of FRAMEWORKS) {
		const found = await Promise.all(each.files.map((file) => there(join(root, file))))
		if (found.includes(true)) return { framework: each.framework, port: each.port }
	}
	return { port: OTHERWISE_PORT }
}

export async function findDevServers(root: string): Promise<DevServerCandidate[]> {
	const scripts = await scriptsOf(root)
	const names = SCRIPTS.filter(
		(name) =>
			Object.hasOwn(scripts, name) && typeof scripts[name] === 'string' && SCRIPT_NAME.test(name),
	)
	if (names.length === 0) return []
	const manager = await managerOf(root)
	const kind = await frameworkOf(root)
	return names.map((name) => ({ name, argv: [manager, 'run', name], ...kind }))
}
