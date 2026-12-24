/**
 * Which drawing stands behind one pane's first screen. Nothing is made and no code is asked for when
 * the choice is Off, the first screen is not shown or the system forces its own colours.
 */
import type { HomeScene } from '../../shared/settings-protocol.js'
import { type MountLoaded, type SceneName, loadScene } from './load.js'
import type { MountedScene } from './mount.js'

export interface StartSceneState {
	scene: HomeScene
	/** The pane shows its first screen. */
	shown: boolean
	/** Settings cover it, or another pane is the one in front: the picture stands. */
	held: boolean
}

export function createStartScene(
	pane: HTMLElement,
	load: (name: SceneName) => Promise<MountLoaded> = loadScene,
) {
	const forced = window.matchMedia('(forced-colors: active)')
	let state: StartSceneState | undefined
	let wanted: SceneName | undefined
	let host: HTMLElement | undefined
	let mounted: MountedScene | undefined
	let frame: number | undefined
	let timer: ReturnType<typeof setTimeout> | undefined

	function clear() {
		wanted = undefined
		if (frame !== undefined) cancelAnimationFrame(frame)
		clearTimeout(timer)
		frame = timer = undefined
		mounted?.release()
		mounted = undefined
		// One the first message carried off with the heading goes with the heading.
		if (host?.parentElement === pane) host.remove()
		host = undefined
	}

	function stand(name: SceneName) {
		void load(name).then(
			(mount) => {
				if (wanted !== name || !state) return
				host = document.createElement('div')
				host.className = 'start-scene'
				pane.prepend(host)
				mounted = mount(pane, host, state.held)
			},
			// The screen stays empty; the next change asks again.
			() => {
				if (wanted === name) wanted = undefined
			},
		)
	}

	function apply() {
		if (!state) return
		const name = state.shown && state.scene !== 'off' && !forced.matches ? state.scene : undefined
		if (!name) return clear()
		if (name === wanted) return mounted?.hold(state.held)
		clear()
		wanted = name
		// After the page's next picture: nothing of a scene stands in the way of the first paint.
		frame = requestAnimationFrame(() => {
			frame = undefined
			timer = setTimeout(() => {
				timer = undefined
				stand(name)
			})
		})
	}

	forced.addEventListener('change', apply)
	return {
		set(next: StartSceneState) {
			state = next
			apply()
		},
		dispose() {
			forced.removeEventListener('change', apply)
			clear()
		},
	}
}
