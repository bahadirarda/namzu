/**
 * The skills of a connector whose skills switch is on, for a `/` menu that opens before any
 * conversation has started the server: a new conversation, or one that was open when the switch
 * went on. The server is asked once, apart from any conversation, and closed again.
 */

import type { McpConnection, McpServersConfig } from './servers.js'
import { connectMcpServers } from './servers.js'
import { type ToolChoices, serverIdentity } from './tool-choices.js'

export interface ListedSkill {
	readonly name: string
	readonly description: string
}

/** How long one opening of the menu waits for a server; the answer is kept for the next one. */
export const LISTED_SKILLS_WAIT_MS = 5_000

/** How long a server that could not be read is left alone before it is asked again. */
export const LISTED_SKILLS_RETRY_MS = 60_000

export interface ConnectorSkillList {
	/**
	 * `servers` are the ones a conversation in `folder` would start; `listed` the skills it already
	 * has, whose servers are not asked again.
	 */
	list(input: {
		readonly folder: string
		readonly servers: McpServersConfig | undefined
		readonly choices: Pick<ToolChoices, 'skills'>
		readonly listed: readonly ListedSkill[]
	}): Promise<ListedSkill[]>
}

export function createConnectorSkillList(
	connect: (
		...args: Parameters<typeof connectMcpServers>
	) => Promise<Pick<McpConnection, 'skills' | 'current' | 'close'>> = connectMcpServers,
): ConnectorSkillList {
	const read = new Map<string, Promise<readonly ListedSkill[]>>()
	/** When each server that could not be read may be asked again. */
	const retryAt = new Map<string, number>()
	/** Answers still out after one wait for them: nothing waits for those again. */
	const late = new Set<Promise<readonly ListedSkill[]>>()

	const ask = async (
		folder: string,
		name: string,
		spec: McpServersConfig[string],
		key: string,
	): Promise<readonly ListedSkill[]> => {
		try {
			const connection = await connect(
				{ [name]: spec },
				// Nobody is asked anything to list what a menu offers.
				{ cwd: folder, unattended: true, roots: () => [folder], skillsChoice: () => true },
			)
			try {
				// One that did not answer is asked again, but not at every opening and every `/` message.
				if (connection.current().failed.length > 0)
					retryAt.set(key, Date.now() + LISTED_SKILLS_RETRY_MS)
				return (
					connection.skills?.list().map((item) => ({
						name: item.name,
						description: item.skill.metadata.description,
					})) ?? []
				)
			} finally {
				await connection.close()
			}
		} catch {
			retryAt.set(key, Date.now() + LISTED_SKILLS_RETRY_MS)
			return []
		}
	}

	return {
		async list({ folder, servers, choices, listed }) {
			const held = new Set(listed.map((item) => item.name.split(':', 1)[0]))
			const wanted = Object.entries(servers ?? {}).filter(
				([name, spec]) =>
					!held.has(name) &&
					// A server that asks before use contributes none, as in a conversation.
					spec.requireApproval !== true &&
					(choices.skills(name, serverIdentity(spec, folder)) ?? spec.skills === true),
			)
			const rows = await Promise.all(
				wanted.map(async ([name, spec]) => {
					const key = JSON.stringify([folder, name, spec])
					let asked = read.get(key)
					if (!asked || Date.now() >= (retryAt.get(key) ?? Number.POSITIVE_INFINITY)) {
						const again = asked !== undefined
						retryAt.delete(key)
						const answer = ask(folder, name, spec, key).finally(() => late.delete(answer))
						asked = answer
						read.set(key, asked)
						// One that could not be read before is not waited for: a later opening has it.
						if (again) late.add(asked)
					}
					if (late.has(asked)) return []
					let waited: ReturnType<typeof setTimeout> | undefined
					const tooLong = new Promise<'late'>((resolve) => {
						waited = setTimeout(resolve, LISTED_SKILLS_WAIT_MS, 'late')
					})
					try {
						const first = await Promise.race([asked, tooLong])
						if (first !== 'late') return first
						late.add(asked)
						return []
					} finally {
						clearTimeout(waited)
					}
				}),
			)
			return rows.flat()
		},
	}
}
