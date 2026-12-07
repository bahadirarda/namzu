import { Dialog } from '@base-ui/react/dialog'
import { LoaderCircle } from 'lucide-react'
import { EXPORT_RANGES, EXPORT_RANGE_LABELS, type ExportRange } from '../shared/export-protocol.js'
import {
	EXPORT_COPY,
	doneSummary,
	leftOutLine,
	leftOutMore,
	previewDetails,
	previewSummary,
	progressPercent,
	writingText,
} from './export-model.js'
import { SegmentedControl } from './settings-row.js'
import { Button } from './ui/button.js'
import type { DataExportControls } from './use-data-export.js'
import './export-dialog.css'

/**
 * Export your data. A range, what it would hold, and a warning; then Export asks where to save in
 * the system's dialog and writes there. While it writes the dialog stays and Cancel stops it.
 */
export function ExportDialog({
	exporting,
	onClose,
	returnFocus,
}: {
	exporting: DataExportControls
	onClose: () => void
	returnFocus?: () => HTMLElement | null
}) {
	const { state, preview } = exporting
	const running = state.kind === 'running'
	const options = EXPORT_RANGES.map((value) => ({ value, label: EXPORT_RANGE_LABELS[value] }))
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !running) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup export-dialog"
						data-export-dialog={state.kind}
						data-dialog-size="wide"
						finalFocus={returnFocus ? () => returnFocus() ?? true : undefined}
					>
						<Dialog.Title className="dialog-title">{EXPORT_COPY.title}</Dialog.Title>
						{state.kind === 'done' ? (
							<DoneBody outcome={state.outcome} />
						) : state.kind === 'too-large' ? (
							<Dialog.Description className="dialog-body">
								{EXPORT_COPY.tooLarge}
							</Dialog.Description>
						) : state.kind === 'failed' ? (
							<Dialog.Description className="dialog-body" role="alert">
								{state.message}
							</Dialog.Description>
						) : (
							<>
								<Dialog.Description className="dialog-body">
									{EXPORT_COPY.description}
								</Dialog.Description>
								<div className="export-body">
									<SegmentedControl<ExportRange>
										label={EXPORT_COPY.rangeLabel}
										value={exporting.range}
										options={options}
										disabled={running}
										onChange={exporting.setRange}
									/>
									<div className="export-preview" aria-live="polite">
										<p className="export-summary">
											{exporting.previewError ?? previewSummary(preview)}
										</p>
										{previewDetails(preview).map((line) => (
											<p key={line} className="settings-note">
												{line}
											</p>
										))}
									</div>
									<div>
										<p className="export-heading">{EXPORT_COPY.includeHeading}</p>
										<ul className="export-includes">
											{EXPORT_COPY.includes.map((line) => (
												<li key={line}>{line}</li>
											))}
										</ul>
									</div>
									<p className="settings-note">{EXPORT_COPY.notIncluded}</p>
									<p className="export-warning">{EXPORT_COPY.warning}</p>
									{running && <Progress state={state} />}
								</div>
							</>
						)}
						<div className="dialog-actions">
							{state.kind === 'done' && (
								<>
									<Button variant="outline" onClick={() => exporting.show(state.outcome.path)}>
										{EXPORT_COPY.showInFolder}
									</Button>
									<Button onClick={onClose}>{EXPORT_COPY.done}</Button>
								</>
							)}
							{state.kind === 'too-large' && (
								<>
									<Button variant="outline" onClick={onClose}>
										{EXPORT_COPY.cancel}
									</Button>
									<Button onClick={exporting.reset}>{EXPORT_COPY.shorten}</Button>
								</>
							)}
							{state.kind === 'failed' && (
								<>
									<Button variant="outline" onClick={onClose}>
										{EXPORT_COPY.cancel}
									</Button>
									<Button onClick={exporting.reset}>Try again</Button>
								</>
							)}
							{(state.kind === 'ready' || state.kind === 'running') && (
								<>
									<Button variant="outline" onClick={running ? exporting.cancel : onClose}>
										{EXPORT_COPY.cancel}
									</Button>
									<Button
										disabled={running || !preview || preview.conversations === 0}
										onClick={exporting.start}
									>
										{running && (
											<LoaderCircle
												aria-hidden="true"
												className="animate-spin motion-reduce:animate-none"
											/>
										)}
										{EXPORT_COPY.export}
									</Button>
								</>
							)}
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

function Progress({
	state,
}: { state: { kind: 'running'; progress?: { done: number; total: number } } }) {
	const percent = progressPercent(state.progress)
	return (
		<div className="export-progress">
			<progress
				className="export-bar"
				aria-label="Export progress"
				max={100}
				{...(percent === undefined ? {} : { value: percent })}
			/>
			<output>{writingText(state.progress)}</output>
		</div>
	)
}

function DoneBody({
	outcome,
}: {
	outcome: Extract<import('../shared/export-protocol.js').ExportOutcome, { status: 'done' }>
}) {
	const more = leftOutMore(outcome)
	return (
		<div className="export-body">
			<p className="export-summary">{doneSummary(outcome)}</p>
			<p className="export-path" title={outcome.path}>
				{outcome.path}
			</p>
			<p className="settings-note">{EXPORT_COPY.privacy}</p>
			{outcome.leftOutCount > 0 && (
				<details className="export-left-out" open>
					<summary>{EXPORT_COPY.leftOutHeading}</summary>
					<ul>
						{outcome.leftOut.map((item) => (
							<li key={`${item.name}-${item.reason}`}>{leftOutLine(item)}</li>
						))}
					</ul>
					{more > 0 && <p className="settings-note">and {more} more</p>}
				</details>
			)}
		</div>
	)
}
