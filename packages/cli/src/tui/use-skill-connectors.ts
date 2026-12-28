/**
 * A skill the person named may list connectors nothing has: in the terminal they are offered before
 * the line goes on.
 */

import { useCallback, useEffect, useRef } from 'react'

import type { SkillsConfig } from '../config/schema.js'
import { missingSkillServers, offerSkillServers } from '../integrations/mcp/skill-servers.js'
import { discoverSkills } from '../skills/store.js'
import { MCP_SKILL_COMMAND_PATH_PREFIX } from '../user-commands/mcp-skill-commands.js'
import type { UserCommand } from '../user-commands/store.js'
import type { AgentSession, QuestionFn } from './agent.js'
import { type SlashCommand, resolveSlashCommand } from './slashCommands.js'

export interface SkillConnectorHost {
	readonly session: AgentSession | null
	readonly ctx: {
		readonly cwd: string
		readonly skills?: SkillsConfig
		readonly strictMcpConfig?: boolean
		readonly palId?: string
	}
	readonly hostCommands: readonly SlashCommand[]
	readonly userCommands: readonly UserCommand[]
	/** Read when the question is put, not before. */
	readonly asks: { readonly current: { readonly question: QuestionFn } | null }
	readonly conversation: { readonly current: number }
	readonly say: (role: 'system', text: string) => void
}

/** A skill picked by name, or a slash line as it was typed. */
export type NamedSkill = { readonly name: string } | { readonly line: string }

function skillPathOf(host: SkillConnectorHost, named: NamedSkill): string | undefined {
	if ('name' in named) {
		return discoverSkills({
			cwd: host.ctx.cwd,
			...(host.ctx.skills ? { config: host.ctx.skills } : {}),
		}).find((skill) => skill.name === named.name)?.path
	}
	const name = named.line.slice(1).split(/\s/u, 1)[0] ?? ''
	const command = resolveSlashCommand(name, host.hostCommands, host.userCommands).user
	// A skill a server offers has no files beside it.
	if (command?.source !== 'skill' || command.path.startsWith(MCP_SKILL_COMMAND_PATH_PREFIX)) return
	return command.path
}

/**
 * Asks once per session to install what the named skill lists and nothing has, then calls `again`.
 * False, with nothing asked, when there is nothing to offer.
 */
export function useSkillConnectors(
	host: SkillConnectorHost,
): (named: NamedSkill, again?: () => void) => boolean {
	const held = useRef(host)
	held.current = host
	// What was passed over, by conversation: a new one is asked again.
	const passed = useRef(new Map<number, Set<string>>())
	const closed = useRef(new AbortController())
	useEffect(() => {
		const controller = new AbortController()
		closed.current = controller
		return () => controller.abort()
	}, [])
	return useCallback((named: NamedSkill, again?: () => void): boolean => {
		const { session, ctx, conversation } = held.current
		// A launch that names its own servers, or a Pal, takes no others.
		if (!session || ctx.strictMcpConfig || ctx.palId) return false
		const skillPath = skillPathOf(held.current, named)
		if (!skillPath) return false
		const generation = conversation.current
		const mine = passed.current.get(generation) ?? new Set<string>()
		passed.current.set(generation, mine)
		const missing = missingSkillServers({
			skillPath,
			cwd: ctx.cwd,
			held: session.toolServerDefinitions?.() ?? {},
			passed: mine,
		})
		if (missing.length === 0) return false
		const signal = closed.current.signal
		void offerSkillServers({
			missing,
			cwd: ctx.cwd,
			passed: mine,
			ask: (question, given) =>
				held.current.asks.current?.question(question, given) ?? Promise.resolve({ kind: 'abort' }),
			session,
			signal,
			say: (text) => held.current.say('system', text),
		}).then(() => {
			if (!signal.aborted && conversation.current === generation) again?.()
		})
		return true
	}, [])
}
