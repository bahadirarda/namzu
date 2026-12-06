/**
 * Moves a Windows task that still runs the old launch (a hidden, encoded PowerShell), or that
 * names a program inside an `app-<version>` folder of the versioned Desktop layout (which a
 * cleanup removes), to the stable launcher form, under the same name with the same triggers: `installService` registers the
 * definition with `/Create /F`, which replaces the task only when the new one is accepted, so a
 * failed registration leaves the old task where it was and nobody is left without one.
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type ServiceContext, installService } from './index.js'
import { readManifest, writeManifest } from './manifest.js'
import { xmlText } from './quote.js'
import {
	isPowerShellTaskAction,
	versionFolderTaskProgram,
	versionedLauncher,
} from './windows-task.js'

export interface LauncherMigration {
	readonly status: 'none' | 'migrated' | 'failed'
	readonly note?: string
}

/** One line in `<daemon folder>/launcher-migration.log`; a log that cannot be written is not a failure. */
function record(ctx: ServiceContext, line: string): void {
	try {
		mkdirSync(ctx.paths.daemon, { recursive: true })
		appendFileSync(
			join(ctx.paths.daemon, 'launcher-migration.log'),
			`${new Date().toISOString()} ${line}\n`,
		)
	} catch {}
}

/**
 * The old PowerShell form was only ever written for the Desktop app, so the program the manifest
 * pinned is the app's executable and the new action is its launcher, whichever host runs this.
 */
export async function migrateLegacyWindowsTask(
	ctx: ServiceContext,
	exists?: (path: string) => boolean,
): Promise<LauncherMigration> {
	let manifest: ReturnType<typeof readManifest>
	try {
		manifest = readManifest(ctx.paths)
	} catch {
		return { status: 'none' }
	}
	if (manifest?.platform !== 'windows-task') return { status: 'none' }
	const schtasks = manifest.windows?.schtasks ?? 'schtasks.exe'
	const queried = await ctx.run(schtasks, [
		'/Query',
		'/TN',
		manifest.windows?.taskPath ?? '',
		'/XML',
	])
	if (queried.code !== 0) return { status: 'none' }
	const powerShell = isPowerShellTaskAction(queried.stdout)
	// A task that names a program in a version folder: its program, when the install is versioned.
	const versioned = powerShell ? undefined : versionFolderTaskProgram(queried.stdout)
	if (
		!powerShell &&
		(versioned === undefined || versionedLauncher(versioned, exists) === undefined)
	)
		return { status: 'none' }
	// The program the manifest pinned must be the app, not a plain Node: the launcher switch is the app's.
	if (/(^|[\\/])node(\.exe)?$/i.test(manifest.nodePath)) return { status: 'none' }
	// Task names are per user, not per home: only a task whose description names this home is ours to
	// replace. A task another home registered under the same name is left alone.
	const owner = `NAMZU_HOME=${xmlText(manifest.namzuHome)}</Description>`.toLowerCase()
	if (!queried.stdout.toLowerCase().includes(owner)) return { status: 'none' }
	record(
		ctx,
		powerShell
			? `task ${manifest.name} runs the old PowerShell launch; registering the launcher form`
			: `task ${manifest.name} names a program inside a version folder; registering the stable launcher`,
	)
	try {
		const result = await installService(ctx, {
			platform: 'windows-task',
			name: manifest.name,
			program: {
				// The program the task named: for a version folder, one whose launcher is found from it.
				node: versioned ?? manifest.nodePath,
				bin: manifest.binPath,
				namzuHome: manifest.namzuHome,
			},
			electron: true,
			...(exists !== undefined ? { exists } : {}),
			...(manifest.enabledLinger !== undefined ? { atBoot: manifest.enabledLinger } : {}),
		})
		if (result.problems.length > 0) {
			const note = `the task kept its old action: ${result.problems.join('; ')}`
			record(ctx, note)
			return { status: 'failed', note }
		}
		writeManifest(ctx.paths, { ...result.manifest, installedAt: manifest.installedAt })
		record(
			ctx,
			`task ${manifest.name} now starts the stable launcher; no PowerShell, no version folder`,
		)
		return { status: 'migrated' }
	} catch (error) {
		const note = error instanceof Error ? error.message : String(error)
		record(ctx, `migration failed: ${note}`)
		return { status: 'failed', note }
	}
}
