import { homedir } from 'node:os'
import {
	type PythonHealth,
	type PythonRuntime,
	checkPythonRuntime,
	findPythonRuntime,
	inspectPythonLayer,
	readAddedPackages,
} from '@namzu/sdk'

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
	if (!runtime) return { found: false, added }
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

/** The status as a person reads it. */
export function renderRuntimeStatus(status: RuntimeStatus): string {
	if (!status.found) {
		return [
			'Document runtime: not installed',
			'Desktop installs include it. In the terminal, `namzu runtime setup` explains how to get it.',
		].join('\n')
	}
	const lines = [
		`Document runtime: ${status.healthy ? 'ready' : 'not working'}`,
		`  Found: ${status.root} (${SOURCE_WORDS[status.source ?? 'home']})`,
		`  Version: ${status.runtimeVersion} (Python ${status.pythonVersion})`,
		`  Healthy: ${status.healthy ? 'yes, every document library loads' : 'no'}`,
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
