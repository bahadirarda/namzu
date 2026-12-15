import { useMemo, useSyncExternalStore } from 'react'
import { type SetupChatBridge, SetupChatController } from './setup-chat-controller.js'

/**
 * One "Set it up for me" job per window: the offer card and Settings show the same state, because it
 * is the same conversation. The app gives the controller its conversation side (`connect`); until
 * then a click answers that this version cannot do it.
 */
let shared: { bridge: unknown; controller: SetupChatController } | undefined

export function sharedSetupChat(bridge: Partial<SetupChatBridge> | undefined): SetupChatController {
	if (!shared || shared.bridge !== bridge)
		shared = { bridge, controller: new SetupChatController(bridge, undefined) }
	return shared.controller
}

export function useSetupChat(bridge: Partial<SetupChatBridge> | undefined) {
	const controller = useMemo(() => sharedSetupChat(bridge), [bridge])
	const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
	return { state: state.value, controller }
}
