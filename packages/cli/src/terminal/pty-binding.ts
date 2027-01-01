/**
 * Loading the pseudo-terminal binding, without `@namzu/sdk`: the process that only holds a
 * terminal (`keep/holder.ts`) opens one with this and loads nothing of the engine.
 */
import { chmod, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** What the host uses of a spawned pseudo-terminal. A superset of the kernel's slice. */
export interface HostPty {
	readonly pid: number
	write(data: string): void
	resize(cols: number, rows: number): void
	pause(): void
	resume(): void
	kill(signal?: string): void
	onData(listener: (data: string) => void): { dispose(): void }
	onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void }
}

export interface HostPtyModule {
	spawn(
		file: string,
		args: string[],
		options: {
			name: string
			cols: number
			rows: number
			cwd: string
			env: Record<string, string>
			encoding?: string | null
			/** Windows: the console host the binding carries, not the system's. */
			useConptyDll?: boolean
		},
	): HostPty
}

export type HostPtyLoader = () => Promise<HostPtyModule>

const requireFromCli = createRequire(import.meta.url)

export function hostPtyInstalled(): boolean {
	return ['@lydell/node-pty', 'node-pty'].some((name) => {
		try {
			requireFromCli.resolve(name)
			return true
		} catch {
			return false
		}
	})
}

/** The fallback's macOS prebuilds may be unpacked without execute bits. */
export async function makePtyHelpersExecutable(packageRoot: string): Promise<void> {
	for (const arch of ['arm64', 'x64']) {
		const helper = join(packageRoot, 'prebuilds', `darwin-${arch}`, 'spawn-helper')
		const info = await stat(helper).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return undefined
			throw error
		})
		if (info?.isFile() && (info.mode & 0o111) !== 0o111) {
			await chmod(helper, (info.mode & 0o777) | 0o111)
		}
	}
}

export const importHostPty: HostPtyLoader = async () => {
	let loaded: { default?: HostPtyModule } & HostPtyModule
	try {
		loaded = (await import('@lydell/node-pty')) as unknown as typeof loaded
	} catch {
		if (process.platform === 'darwin') {
			await makePtyHelpersExecutable(dirname(requireFromCli.resolve('node-pty/package.json')))
		}
		loaded = (await import('node-pty')) as unknown as typeof loaded
	}
	return typeof loaded.spawn === 'function' ? loaded : (loaded.default as HostPtyModule)
}
