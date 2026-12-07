import { useEffect, useRef, useState } from 'react'
import {
	type DocumentFormat,
	type ToViewer,
	VIEWER_FRAME_SANDBOX,
	VIEWER_URL,
	readFromViewer,
} from '../../shared/document-preview-protocol.js'
import type { DesktopApi } from '../../shared/protocol.js'
import { plainErrorText } from '../plain-error.js'
import { Button } from '../ui/button.js'
import './document-preview.css'

type State =
	| { status: 'loading' }
	| { status: 'refused'; reason: string }
	| { status: 'frame'; format: DocumentFormat; name: string; bytes: Uint8Array }

type Shown =
	| { state: 'waiting' }
	| { state: 'shown'; summary?: string }
	| { state: 'failed'; reason: string }

/** Whether `source` is the frame this pane embedded; any other sender is ignored. */
export function isFromFrame(source: unknown, frame: { contentWindow: unknown } | null): boolean {
	return Boolean(frame) && source !== null && source === frame?.contentWindow
}

/**
 * One document drawn by the viewer page. The pane reads the bytes through the host (which decides
 * what may be read), hands them to a frame that has no access to the app, and shows what the frame
 * answers. A file the page cannot draw gets a plain sentence and a way to find it in its folder.
 */
export function DocumentPreview({
	api,
	projectId,
	path,
	dark,
	format,
	onFolder,
}: {
	api: DesktopApi
	projectId: string
	path: string
	dark: boolean
	/** Only for a text table: the format to ask for instead of the one the name gives. */
	format?: DocumentFormat
	onFolder?: () => void
}) {
	const [state, setState] = useState<State>({ status: 'loading' })
	const [shown, setShown] = useState<Shown>({ state: 'waiting' })
	const frame = useRef<HTMLIFrameElement>(null)

	useEffect(() => {
		let current = true
		setState({ status: 'loading' })
		setShown({ state: 'waiting' })
		const read = api.readProjectDocument
		if (!read) {
			setState({
				status: 'refused',
				reason: 'Documents cannot be previewed in this version of Namzu.',
			})
			return
		}
		read(projectId, path).then(
			(document) => {
				if (!current) return
				if (document.kind === 'refused') setState({ status: 'refused', reason: document.reason })
				else
					setState({
						status: 'frame',
						format: format ?? document.format,
						name: document.name,
						bytes: document.bytes,
					})
			},
			(failure) =>
				current &&
				setState({ status: 'refused', reason: plainErrorText(failure, 'read the file') }),
		)
		return () => {
			current = false
		}
	}, [api, projectId, path, format])

	useEffect(() => {
		if (state.status !== 'frame') return
		let handedOver = false
		const listener = (event: MessageEvent) => {
			if (!isFromFrame(event.source, frame.current)) return
			const message = readFromViewer(event.data)
			if (!message) return
			if (message.type === 'ready') {
				// The bytes go to the page once; a frame that was sent elsewhere and says ready again gets nothing.
				if (handedOver) return
				handedOver = true
				const copy = new ArrayBuffer(state.bytes.byteLength)
				new Uint8Array(copy).set(state.bytes)
				const open: ToViewer = {
					type: 'open',
					format: state.format,
					name: state.name,
					bytes: copy,
					dark,
				}
				// The frame has no origin of its own, so the only target it can be named by is '*'.
				frame.current?.contentWindow?.postMessage(open, '*', [copy])
			} else if (message.type === 'print') {
				// The system dialog is the host's; a failed print is its own plain message there.
				void api.printDocumentPages?.(state.name, message.pages)?.catch(() => undefined)
			} else if (message.type === 'shown')
				setShown({ state: 'shown', ...(message.summary ? { summary: message.summary } : {}) })
			else
				setShown({
					state: 'failed',
					reason: message.reason || 'This file could not be shown here.',
				})
		}
		window.addEventListener('message', listener)
		return () => window.removeEventListener('message', listener)
	}, [state, dark, api])

	if (state.status === 'loading') return <p className="file-view-note">Opening {nameOf(path)}…</p>
	if (state.status === 'refused') return <Fallback reason={state.reason} onFolder={onFolder} />
	return (
		<div className="document-preview" data-state={shown.state}>
			{shown.state === 'failed' && <Fallback reason={shown.reason} onFolder={onFolder} />}
			<iframe
				ref={frame}
				className="document-preview-frame"
				title={`Preview of ${nameOf(path)}`}
				src={VIEWER_URL}
				sandbox={VIEWER_FRAME_SANDBOX}
				referrerPolicy="no-referrer"
				data-hidden={shown.state === 'failed' || undefined}
			/>
			{shown.state === 'shown' && shown.summary && (
				<span className="document-preview-summary">{shown.summary}</span>
			)}
		</div>
	)
}

function nameOf(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1)
}

function Fallback({ reason, onFolder }: { reason: string; onFolder?: () => void }) {
	return (
		<div className="file-view-note">
			<p>{reason}</p>
			{onFolder && (
				<Button type="button" size="xs" variant="outline" onClick={onFolder}>
					Show in folder
				</Button>
			)}
		</div>
	)
}
