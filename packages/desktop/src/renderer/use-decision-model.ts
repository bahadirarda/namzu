import { useCallback, useEffect, useRef, useState } from 'react'
import type {
	DecisionModelChange,
	DecisionModelTestResult,
	DecisionModelView,
} from '../shared/decision-model-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

export type DecisionModelBridge = Pick<
	DesktopApi,
	'decisionModel' | 'changeDecisionModel' | 'testDecisionModel' | 'getDecisionModel'
>

export interface DecisionModelControls {
	loading: boolean
	/** Null when this engine cannot say: the section is not drawn. */
	view: DecisionModelView | null
	error?: string
	busy: boolean
	test?: DecisionModelTestResult
	testing: boolean
	/** The model being downloaded, by id. */
	getting?: string
	getResult?: { ok: boolean; text: string }
	reload: () => void
	change: (change: DecisionModelChange) => Promise<boolean>
	runTest: () => void
	get: (id: string, url: string) => Promise<boolean>
}

/** Reads the section once and keeps the newest answer; every call goes through the engine bridge. */
export function useDecisionModel(
	bridge: Partial<DecisionModelBridge> | undefined,
): DecisionModelControls {
	const read = bridge?.decisionModel
	const [view, setView] = useState<DecisionModelView | null>(null)
	const [loading, setLoading] = useState(Boolean(read))
	const [error, setError] = useState<string>()
	const [busy, setBusy] = useState(false)
	const [test, setTest] = useState<DecisionModelTestResult>()
	const [testing, setTesting] = useState(false)
	const [getting, setGetting] = useState<string>()
	const [getResult, setGetResult] = useState<{ ok: boolean; text: string }>()
	const live = useRef(true)
	const newest = useRef(0)

	const reload = useCallback(() => {
		if (!read) {
			setLoading(false)
			return
		}
		const mine = ++newest.current
		setLoading(true)
		read().then(
			(next) => {
				if (!live.current || newest.current !== mine) return
				setView(next)
				setError(undefined)
				setLoading(false)
			},
			(failure) => {
				if (!live.current || newest.current !== mine) return
				setError(plainErrorText(failure, 'read the decision model'))
				setLoading(false)
			},
		)
	}, [read])

	useEffect(() => {
		live.current = true
		reload()
		return () => {
			live.current = false
		}
	}, [reload])

	const change = useCallback(
		async (next: DecisionModelChange) => {
			if (!bridge?.changeDecisionModel) return false
			setBusy(true)
			setError(undefined)
			try {
				const updated = await bridge.changeDecisionModel(next)
				if (!live.current) return false
				newest.current += 1
				setView(updated)
				setTest(undefined)
				return true
			} catch (failure) {
				if (live.current) setError(plainErrorText(failure, 'change the decision model'))
				return false
			} finally {
				if (live.current) setBusy(false)
			}
		},
		[bridge],
	)

	const runTest = useCallback(() => {
		const ask = bridge?.testDecisionModel
		if (!ask) return
		setTesting(true)
		setTest(undefined)
		ask().then(
			(result) => {
				if (!live.current) return
				setTest(result)
				setTesting(false)
			},
			(failure) => {
				if (!live.current) return
				setTest({
					ok: false,
					uncalibrated: false,
					text: `Not connected: ${plainErrorText(failure, 'run the test')}`,
				})
				setTesting(false)
			},
		)
	}, [bridge])

	const get = useCallback(
		async (id: string, url: string) => {
			if (!bridge?.getDecisionModel) return false
			setGetting(id)
			setGetResult(undefined)
			try {
				const result = await bridge.getDecisionModel({ id, url, confirmed: true })
				if (!live.current) return false
				setGetResult({ ok: result.ok, text: result.text })
				if (result.ok) reload()
				return result.ok
			} catch (failure) {
				if (live.current)
					setGetResult({ ok: false, text: plainErrorText(failure, 'download the model') })
				return false
			} finally {
				if (live.current) setGetting(undefined)
			}
		},
		[bridge, reload],
	)

	return {
		loading,
		view,
		error,
		busy,
		test,
		testing,
		getting,
		getResult,
		reload,
		change,
		runTest,
		get,
	}
}
