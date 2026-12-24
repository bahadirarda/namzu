/**
 * The drawing behind a new conversation. It renders nothing of its own: the scene is put into the
 * pane behind everything there, and taken out again with the first screen.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import type { HomeScene } from '../../shared/settings-protocol.js'
import { HOME_SCENE_ATTRIBUTE } from '../appearance-prefs.js'
import { type StartSceneState, createStartScene } from './control.js'

/** The choice the last start left on the root element, for the moment before main answers. */
export function bootHomeScene(): HomeScene {
	const kept = document.documentElement?.getAttribute(HOME_SCENE_ATTRIBUTE)
	return (kept as HomeScene | null | undefined) ?? 'observatory'
}

/** Place it after the composer: the first message has then taken the drawing with the heading. */
export function StartScene({
	pane,
	scene,
	shown,
	held,
	covered,
}: StartSceneState & { pane: RefObject<HTMLElement | null> }) {
	const control = useRef<ReturnType<typeof createStartScene>>(undefined)
	const apply = () => {
		const node = pane.current
		if (!node) return
		control.current ??= createStartScene(node)
		control.current.set({ scene, shown, held, covered })
	}
	useLayoutEffect(apply)
	// The pane's element is not set yet during the very first commit.
	useEffect(apply)
	useLayoutEffect(
		() => () => {
			control.current?.dispose()
			control.current = undefined
		},
		[],
	)
	return null
}
