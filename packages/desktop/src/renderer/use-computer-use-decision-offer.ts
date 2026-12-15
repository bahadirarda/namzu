import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
	ComputerUseDecisionOfferController,
	type OfferBridge,
} from './computer-use-decision-offer-controller.js'
import { sharedSetupChat } from './use-setup-chat.js'

/**
 * The offer to set up a faster decision model. It is made after a computer-use run the host reported
 * live in the open conversation in this app session (never for an old conversation that merely holds
 * computer history), and after the reply: `running` is whether the reply is still being written, so
 * the offer never lands in the middle of one.
 */
export function useComputerUseDecisionOffer(
	bridge: Partial<OfferBridge> | undefined,
	sessionId: string | undefined,
	running: boolean,
) {
	const controller = useMemo(
		() => new ComputerUseDecisionOfferController(bridge, sharedSetupChat(bridge)),
		[bridge],
	)
	// Attach on every mount: a mount, unmount, mount again (StrictMode) leaves it live.
	useEffect(() => controller.attach(), [controller])
	useEffect(() => controller.focus(sessionId, running), [controller, sessionId, running])
	const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
	return { stage: state.stage, controller }
}
