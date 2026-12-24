/**
 * Which drawing stands behind one pane's first screen. Nothing is made and no code is asked for when
 * the choice is Off, the first screen is not shown or the system forces its own colours.
 */
import type { HomeScene } from '../../shared/settings-protocol.js'
import { reducedMotion } from '../motion-setting.js'
import { type MountLoaded, type SceneName, loadScene } from './load.js'
import type { MountedScene } from './mount.js'

export interface StartSceneState {
	scene: HomeScene
	/** The pane shows its first screen. */
	shown: boolean
	/** Another pane is the one in front, or this one is moving: the picture stands. */
	held: boolean
	/** Settings or a side pane cover it: nothing is worked on until it is seen again. */
	covered: boolean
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
	// Every clearing begins a new one: a scene asked for before it is not put up after it.
	let turn = 0

	function clear() {
		turn++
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
		const asked = turn
		void load(name).then(
			(mount) => {
				if (asked !== turn || !state) return
				const node = document.createElement('div')
				node.className = 'start-scene'
				// It arrives once. A change of the motion setting later must not bring it in again.
				if (reducedMotion(window)?.matches) node.dataset.arrived = ''
				else
					node.addEventListener('animationend', () => {
						node.dataset.arrived = ''
					})
				host = node
				pane.prepend(node)
				mounted = mount(pane, node, { held: state.held, covered: state.covered })
			},
			// The screen stays empty; the next change asks again.
			() => {
				if (asked === turn) wanted = undefined
			},
		)
	}

	function apply() {
		if (!state) return
		const name = state.shown && state.scene !== 'off' && !forced.matches ? state.scene : undefined
		if (!name) return clear()
		if (name === wanted) {
			mounted?.hold(state.held)
			return mounted?.cover(state.covered)
		}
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
