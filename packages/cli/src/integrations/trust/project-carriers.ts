/** The hooks a folder's own skill and agent files carry, read as text only, never run. */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { parseAgentMarkdown } from '@namzu/sdk'

import { readSkillHooks, withoutSessionStart } from '../../config/skill-hooks-reader.js'
import { discoverSkills, skillRoots } from '../../skills/store.js'
import { readAgentHooks } from '../subagents/agent-hooks.js'
import { projectAgentsDir } from '../subagents/definitions.js'
import { type ProjectEntry, type ProjectEntryUnit, carriedHookEntries } from './project-entries.js'

export interface HookCarrier {
	readonly kind: 'skill' | 'agent'
	readonly name: string
	readonly unit: ProjectEntryUnit
	readonly entries: readonly ProjectEntry[]
	/** A hook that would guard something cannot be read, so it is not among `entries`. */
	readonly guardLost: boolean
}

function carrier(
	kind: HookCarrier['kind'],
	name: string,
	file: string,
	read: ReturnType<typeof readSkillHooks>,
): HookCarrier {
	const unit: ProjectEntryUnit = `${kind} ${name}`
	return {
		kind,
		name,
		unit,
		entries: carriedHookEntries(unit, file, read.hooks),
		guardLost: read.guardLost,
	}
}

/**
 * The skill and agent files of the folder that could carry hooks, with the directories that list
 * them: what to look at to learn that one was added or changed, without reading any.
 */
export function projectCarrierPaths(cwd: string): readonly string[] {
	const skillDirs = skillRoots({ cwd })
		.filter(({ tier }) => tier.endsWith('project'))
		.map(({ dir }) => dir)
	const listed = (dir: string, fileOf: (name: string) => string): string[] => {
		let names: string[]
		try {
			names = readdirSync(dir).sort()
		} catch {
			return [dir]
		}
		return [dir, ...names.map(fileOf)]
	}
	const agentsDir = projectAgentsDir(cwd)
	return [
		// A skill is a folder whatever it is called, `docs.md` included.
		...skillDirs.flatMap((dir) => listed(dir, (name) => join(dir, name, 'SKILL.md'))),
		...listed(agentsDir, (name) => join(agentsDir, name)),
	]
}

export function projectSkillHookCarriers(
	options: Parameters<typeof discoverSkills>[0] & { readonly cwd: string },
): readonly HookCarrier[] {
	return discoverSkills(options).flatMap((skill) =>
		skill.source !== 'project' || skill.hooksSource === undefined
			? []
			: [
					carrier(
						'skill',
						skill.name,
						skill.path,
						withoutSessionStart(readSkillHooks(skill.hooksSource, `skill ${skill.name}`)),
					),
				],
	)
}

export function projectAgentHookCarriers(cwd: string): readonly HookCarrier[] {
	const dir = projectAgentsDir(cwd)
	let files: string[]
	try {
		files = readdirSync(dir, { withFileTypes: true })
			.filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
			.map((entry) => entry.name)
			.sort()
	} catch {
		return []
	}
	return files.flatMap((file) => {
		const path = join(dir, file)
		let text: string
		try {
			text = readFileSync(path, 'utf8')
		} catch {
			return []
		}
		const found = parseAgentMarkdown(text, path, 'project')
		if ('reason' in found || found.hooksSource === undefined) return []
		return [carrier('agent', found.name, path, readAgentHooks(found.hooksSource, found.name))]
	})
}
