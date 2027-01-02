import { useEffect, useMemo, useState } from 'react'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import { rememberSidebar, sidebarSeed } from './startup-restore.js'

/**
 * The icon each project chose, by project id. The first frame has those main handed over with the
 * page; each is read once more when its project first shows up and kept current by the settings change
 * event. A project that chose none is simply absent, and the row draws the default.
 */
export function useProjectIcons(
	api: Pick<DesktopApi, 'projectSettings' | 'onEvent'> | undefined,
	projects: readonly Pick<ProjectView, 'id' | 'palId' | 'isChat'>[],
): ReadonlyMap<string, ProjectIcon> {
	const [icons, setIcons] = useState<ReadonlyMap<string, ProjectIcon>>(
		() => new Map(Object.entries(sidebarSeed()?.projectIcons ?? {})),
	)
	useEffect(() => rememberSidebar({ projectIcons: Object.fromEntries(icons) }), [icons])
	const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set())
	const wanted = useMemo(
		() =>
			projects
				.filter((item) => !item.palId && !item.isChat)
				.map((item) => item.id)
				.sort()
				.join('\n'),
		[projects],
	)
	useEffect(() => {
		if (!api?.projectSettings) return
		const read = api.projectSettings
		const fresh = wanted === '' ? [] : wanted.split('\n').filter((id) => !asked.has(id))
		if (fresh.length === 0) return
		setAsked((current) => new Set([...current, ...fresh]))
		for (const id of fresh)
			void read(id).then(
				(settings) =>
					setIcons((current) => {
						const known = current.get(id)
						if (known?.name === settings.icon?.name && known?.color === settings.icon?.color)
							return current
						const next = new Map(current)
						if (settings.icon) next.set(id, settings.icon)
						else next.delete(id)
						return next
					}),
				() => undefined,
			)
	}, [api, wanted, asked])
	useEffect(() => {
		if (!api) return
		return api.onEvent((event) => {
			if (event.kind !== 'project-settings') return
			setIcons((current) => {
				const next = new Map(current)
				if (event.settings.icon) next.set(event.projectId, event.settings.icon)
				else next.delete(event.projectId)
				return next
			})
		})
	}, [api])
	return icons
}
