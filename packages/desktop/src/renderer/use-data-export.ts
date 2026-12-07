import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExportPreview, ExportRange } from '../shared/export-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { EXPORT_COPY, type ExportState, stateAfter } from './export-model.js'
import { plainErrorText } from './plain-error.js'

type Bridge = Pick<
	DesktopApi,
	'exportPreview' | 'exportRun' | 'exportCancel' | 'exportShow' | 'onExportProgress'
>

export interface DataExportControls {
	range: ExportRange
	setRange: (range: ExportRange) => void
	preview?: ExportPreview
	previewError?: string
	state: ExportState
	start: () => void
	cancel: () => void
	show: (path: string) => void
	/** Back to choosing a range, for "Shorten date range" and after a failure. */
	reset: () => void
}

/**
 * Export your data, as the dialog drives it: the live preview for the chosen range, the run, its
 * progress and its end. The path is chosen in main's save dialog; this never sees one before the
 * file is written.
 */
export function useDataExport(api: Bridge | undefined, active: boolean): DataExportControls {
	const [range, setRange] = useState<ExportRange>('all')
	const [preview, setPreview] = useState<ExportPreview>()
	const [previewError, setPreviewError] = useState<string>()
	const [state, setState] = useState<ExportState>({ kind: 'ready' })
	const live = useRef(true)
	useEffect(() => {
		live.current = true
		return () => {
			live.current = false
		}
	}, [])
	useEffect(() => {
		if (!active || !api?.exportPreview) return
		let current = true
		setPreview(undefined)
		setPreviewError(undefined)
		api
			.exportPreview(range)
			.then((value) => current && setPreview(value))
			.catch(
				(failure) =>
					current && setPreviewError(plainErrorText(failure, 'count your conversations')),
			)
		return () => {
			current = false
		}
	}, [api, active, range])
	useEffect(() => {
		if (!active || !api?.onExportProgress) return
		return api.onExportProgress((progress) => {
			setState((held) => (held.kind === 'running' ? { kind: 'running', progress } : held))
		})
	}, [api, active])
	const start = useCallback(() => {
		if (!api?.exportRun) return
		setState({ kind: 'running' })
		api.exportRun(range).then(
			(outcome) => live.current && setState(stateAfter(outcome)),
			(failure) =>
				live.current &&
				setState({
					kind: 'failed',
					message:
						failure instanceof Error && failure.message ? failure.message : EXPORT_COPY.interrupted,
				}),
		)
	}, [api, range])
	const cancel = useCallback(() => {
		void api?.exportCancel?.()
	}, [api])
	const show = useCallback(
		(path: string) => {
			api?.exportShow?.(path).catch(() => undefined)
		},
		[api],
	)
	const reset = useCallback(() => setState({ kind: 'ready' }), [])
	return { range, setRange, preview, previewError, state, start, cancel, show, reset }
}
