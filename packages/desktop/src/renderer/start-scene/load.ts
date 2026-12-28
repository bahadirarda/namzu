/** Each scene is a chunk of its own, asked for only when it is the one chosen. */
import type { HomeScene } from '../../shared/settings-protocol.js'
import type { MountedScene } from './mount.js'
import type { Scene } from './pen.js'

export type SceneName = Exclude<HomeScene, 'off'>

export const SCENES: Record<SceneName, () => Promise<{ default: Scene }>> = {
	observatory: () => import('./observatory.js'),
	snow: () => import('./snow.js'),
	moon: () => import('./moon.js'),
	sprout: () => import('./sprout.js'),
	frost: () => import('./frost.js'),
	exposure: () => import('./exposure.js'),
	viaduct: () => import('./viaduct.js'),
	balloons: () => import('./balloons.js'),
	'paper-fish': () => import('./paper-fish.js'),
	whales: () => import('./whales.js'),
}

export type MountLoaded = (
	pane: HTMLElement,
	host: HTMLElement,
	state: { held: boolean; covered: boolean },
) => MountedScene

export async function loadScene(name: SceneName): Promise<MountLoaded> {
	const [{ mountStartScene }, { default: scene }] = await Promise.all([
		import('./mount.js'),
		SCENES[name](),
	])
	return (pane, host, state) => mountStartScene(pane, host, scene, state)
}
