import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
	ComputerUseDecisionOfferController,
	type OfferBridge,
} from './computer-use-decision-offer-controller.js'

/**
 * The offer to set up a faster decision model. `computerUsed` turns true when computer use ran in the
 * open conversation, and `running` is whether a reply is still being written: the engine is asked
 * once, after the reply, so the offer never lands in the middle of one.
 */
export function useComputerUseDecisionOffer(
	bridge: Partial<OfferBridge> | undefined,
	computerUsed: boolean,
	running: boolean,
) {
	const controller = useMemo(() => new ComputerUseDecisionOfferController(bridge), [bridge])
	useEffect(() => () => controller.dispose(), [controller])
	useEffect(() => {
		if (computerUsed && !running) void controller.consider()
	}, [controller, computerUsed, running])
	const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
	return { stage: state.stage, controller }
}
