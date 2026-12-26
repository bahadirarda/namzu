import { useEffect, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import { connectorRows } from './customize-model.js'
import type { AddedItem } from './plugins-view-model.js'

type Bridge = Pick<
	DesktopApi,
	'skillCatalog' | 'installedSkills' | 'plugins' | 'mcpServers' | 'userMcpServers'
>

/** The session and the separate folder of the conversation in front, as the Plugins page reads it. */
export interface InstalledAt {
	sessionId?: string
	connectorsOf?: string
}

/**
 * The connectors, plugins and skills a person has added, by name, so settings search can find
 * them. Read when a search is typed and not before; a list that cannot be read is left out.
 */
export function useInstalledNames(
	api: Partial<Bridge> | undefined,
	projectId: string | undefined,
	wanted: boolean,
	at?: InstalledAt,
): readonly AddedItem[] {
	const [names, setNames] = useState<readonly AddedItem[]>([])
	const { sessionId, connectorsOf } = at ?? {}
	useEffect(() => {
		if (!api || !wanted) return
		let live = true
		void readInstalledNames(api, projectId, { sessionId, connectorsOf }).then(
			(next) => live && setNames(next),
		)
		return () => {
			live = false
		}
	}, [api, projectId, wanted, sessionId, connectorsOf])
	return names
}

export async function readInstalledNames(
	api: Partial<Bridge>,
	projectId: string | undefined,
	at: { sessionId?: string | undefined; connectorsOf?: string | undefined } = {},
): Promise<AddedItem[]> {
	const connectors = at.connectorsOf ?? projectId
	const or = <T>(read: Promise<T> | undefined) =>
		(read ?? Promise.resolve(undefined)).catch(() => undefined)
	const [catalog, installed, inventory, servers, own] = await Promise.all([
		or(api.skillCatalog?.(projectId)),
		or(api.installedSkills?.(projectId)),
		or(projectId ? api.plugins?.(projectId, at.sessionId) : undefined),
		or(connectors ? api.mcpServers?.(connectors) : undefined),
		or(api.userMcpServers?.()),
	])
	// A built-in skill is not one the person added.
	const skills = catalog
		? catalog.skills.filter((skill) => skill.tier !== 'system')
		: (installed?.skills ?? []).filter((skill) => skill.where !== 'built-in')
	return [
		...connectorRows(servers ?? undefined, own?.servers).map(
			({ name }): AddedItem => ({ kind: 'connector', key: name, name }),
		),
		...(inventory?.plugins ?? []).map(
			(plugin): AddedItem => ({
				kind: 'plugin',
				key: `${plugin.scope}:${plugin.name}`,
				name: plugin.name,
			}),
		),
		...skills.map(({ name }): AddedItem => ({ kind: 'skill', key: name, name })),
	]
}
