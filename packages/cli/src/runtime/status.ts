import { homedir } from 'node:os'
import {
	type PythonHealth,
	type PythonRuntime,
	checkPythonRuntime,
	findPythonRuntime,
	inspectPythonLayer,
	readAddedPackages,
} from '@namzu/sdk'

import { BUNDLED_PYTHON_BROKEN, PYTHON_ASSETS } from './python-assets.js'
import {
	PYTHON_FAILURE_WORDS,
	type PythonInstallState,
	readPythonInstallState,
} from './python-install-state.js'
import { appCarriesPythonRuntime } from './python-install.js'

export interface RuntimeStatus {
	found: boolean
	root?: string
	source?: PythonRuntime['source']
	runtimeVersion?: string
	pythonVersion?: string
	healthy?: boolean
	/** Why it does not run, when it does not. */
	problem?: string
	layer?: { path: string; created: boolean; restored: boolean }
	added: string[]
	/** When none was found: a download that is running, or the one that failed last. */
	install?: Pick<PythonInstallState, 'phase' | 'percent' | 'reason'>
	/** When none was found: whether there is a download for this computer. */
	downloadable?: boolean
	/** When none was found: this runs under an app whose own runtime is missing or damaged. */
	bundled?: boolean
}

const SOURCE_WORDS: Record<PythonRuntime['source'], string> = {
	env: 'named by NAMZU_PYTHON_RUNTIME',
	home: 'in your Namzu folder',
	desktop: 'in the Namzu Desktop install',
}

export async function readRuntimeStatus(
	options: { env?: NodeJS.ProcessEnv; home?: string } = {},
): Promise<RuntimeStatus> {
	const env = options.env ?? process.env
	const home = options.home ?? homedir()
	const runtime = await findPythonRuntime({ env, home, fresh: true })
	const added = await readAddedPackages({ env, home })
	if (!runtime) {
		const bundled = appCarriesPythonRuntime()
		// An app with its own runtime fetches none, so another copy's download is not its news.
		const install = bundled ? undefined : readPythonInstallState(home)
		const downloadable =
			!bundled &&
			PYTHON_ASSETS.base !== undefined &&
			PYTHON_ASSETS.platforms[`${process.platform}-${process.arch}`] !== undefined
		return {
			found: false,
			added,
			downloadable,
			...(bundled ? { bundled } : {}),
			...(install
				? {
						install: {
							phase: install.phase,
							...(install.percent === undefined ? {} : { percent: install.percent }),
							...(install.reason === undefined ? {} : { reason: install.reason }),
						},
					}
				: {}),
		}
	}
	const health: PythonHealth = await checkPythonRuntime(runtime, { env, home })
	const layer = await inspectPythonLayer(runtime, { env, home })
	return {
		found: true,
		root: runtime.root,
		source: runtime.source,
		runtimeVersion: runtime.runtimeVersion,
		pythonVersion: runtime.pythonVersion,
		healthy: health.ok,
		...(health.ok ? {} : { problem: `${health.reason}: ${health.detail}`.trim() }),
		layer: { path: layer.root, created: layer.created, restored: layer.restored },
		added,
	}
}

function missingLine(status: RuntimeStatus): string {
	if (status.bundled) return BUNDLED_PYTHON_BROKEN
	const install = status.install
	if (install?.phase === 'failed' && install.reason && install.reason !== 'unsupported') {
		const again = status.downloadable ? ' `namzu runtime setup` tries again.' : ''
		return `The last download failed: ${PYTHON_FAILURE_WORDS[install.reason]}.${again}`
	}
	if (install?.phase === 'downloading') {
		const percent = install.percent === undefined ? '' : ` (${install.percent}%)`
		return `It is being downloaded${percent}.`
	}
	if (install?.phase === 'unpacking') return 'It is being unpacked.'
	return status.downloadable
		? '`namzu runtime setup` downloads it.'
		: 'There is no download for this computer yet.'
}

/** The status as a person reads it. */
export function renderRuntimeStatus(status: RuntimeStatus): string {
	if (!status.found) return ['Python: not installed', missingLine(status)].join('\n')
	const lines = [
		`Python: ${status.healthy ? 'ready' : 'not working'}`,
		`  Found: ${status.root} (${SOURCE_WORDS[status.source ?? 'home']})`,
		`  Version: ${status.runtimeVersion} (Python ${status.pythonVersion})`,
		`  Healthy: ${status.healthy ? 'yes, every library that comes with it loads' : 'no'}`,
	]
	if (status.problem) lines.push(`  Problem: ${status.problem}`)
	if (status.layer) {
		const state = status.layer.created
			? status.layer.restored
				? 'ready'
				: 'ready, bringing back earlier libraries'
			: 'made the first time a command installs a library'
		lines.push(`  Added libraries go to: ${status.layer.path} (${state})`)
	}
	lines.push(
		status.added.length === 0
			? '  Added packages: none'
			: `  Added packages: ${status.added.length} (${status.added.join(', ')})`,
	)
	return lines.join('\n')
}
