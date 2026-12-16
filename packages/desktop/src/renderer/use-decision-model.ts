import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
	type DecisionModelBridge,
	DecisionModelController,
	type DecisionModelState,
} from './decision-model-controller.js'

export type { DecisionModelBridge } from './decision-model-controller.js'

export interface DecisionModelControls extends DecisionModelState {
	reload: () => void
	choosePlace: (place: DecisionModelState['place']) => Promise<void>
	change: DecisionModelController['change']
	runTest: () => void
	get: DecisionModelController['get']
	cancelGet: () => void
}

/** Reads the section once and keeps the newest answer; every call goes through the engine bridge. */
export function useDecisionModel(
	bridge: Partial<DecisionModelBridge> | undefined,
	sessionId?: string,
): DecisionModelControls {
	const controller = useMemo(
		() => new DecisionModelController(bridge, sessionId),
		[bridge, sessionId],
	)
	useEffect(() => {
		controller.start()
		return () => controller.dispose()
	}, [controller])
	const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
	return useMemo(
		() => ({
			...state,
			reload: controller.reload,
			choosePlace: controller.choosePlace,
			change: controller.change,
			runTest: controller.runTest,
			get: controller.get,
			cancelGet: controller.cancelGet,
		}),
		[state, controller],
	)
}
