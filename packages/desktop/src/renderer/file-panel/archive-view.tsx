import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ARCHIVE_MAX_BYTES } from '../../shared/archive-protocol.js'
import {
	DOCUMENT_PREVIEW_MAX_BYTES,
	type ProjectDocument,
	signatureMatches,
	sniffDocument,
} from '../../shared/document-preview-protocol.js'
import { sniffImage } from '../../shared/image-sniff.js'
import type { DesktopApi } from '../../shared/protocol.js'
import { sizeWords } from '../customize-actions-model.js'
import { DocumentPage } from '../document-page.js'
import { DocumentPreview } from '../document-preview/document-preview.js'
import { LineFeedback } from '../line-feedback.js'
import type { DocumentOptions } from '../message.js'
import { plainErrorText } from '../plain-error.js'
import { Button } from '../ui/button.js'
import { type Archive, ArchiveRefusal, EntryTooLarge, openArchive } from './archive.js'
import { FoundPage } from './file-find.js'
import { FileTree } from './file-tree.js'
import { SourceView } from './file-view.js'
import { baseNameOf, isMarkdownPath } from './project-refs.js'
import './archive-view.css'

const PICTURE_MAX_BYTES = 4 * 1024 * 1024
const TEXT_MAX_BYTES = 2 * 1024 * 1024
/** Past either of these a text is shown plain, without colours or a drawn page. */
const COLOURED_MAX_BYTES = 128 * 1024
const COLOURED_MAX_LINES = 2_000

const CANNOT_OPEN = 'Could not open file'

// An entry's links and pictures name places in the archive or on the web; none is followed.
const INERT: DocumentOptions = {
	link: (_href, children) => <span className="document-inert-link">{children}</span>,
	image: (_src, alt) => <span className="notice">{alt || 'Image'}</span>,
}

function TooLarge({ size, limit }: { size: number; limit: number }) {
	return (
		<div className="file-view-note">
			<p>File is too large to preview</p>
			<p>
				{sizeWords(size)} exceeds the {sizeWords(limit)} preview limit
			</p>
		</div>
	)
}

type Member =
	| { status: 'loading' }
	| { status: 'failed'; reason: string }
	| { status: 'too-large'; size: number; limit: number }
	| { status: 'picture'; src: string }
	| { status: 'text'; text: string; bytes: number }

function picture(bytes: Uint8Array, mime: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve(reader.result as string)
		reader.onerror = () => reject(new ArchiveRefusal(CANNOT_OPEN))
		reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }))
	})
}

async function readMember(archive: Archive, path: string): Promise<Member> {
	// The documents the preview draws from inside an archive are PDFs; the rest do not open here.
	if (/\.(docx|xlsx|pptx|docm|xlsm|pptm|doc|xls|ppt)$/i.test(path))
		return { status: 'failed', reason: CANNOT_OPEN }
	const drawing = /\.(png|jpe?g|gif|webp|avif)$/i.test(path)
	const bytes = await archive.read(path, drawing ? PICTURE_MAX_BYTES : TEXT_MAX_BYTES)
	const mime = sniffImage(bytes.subarray(0, 16), 'image')
	if (mime) return { status: 'picture', src: await picture(bytes, mime) }
	if (bytes.includes(0)) return { status: 'failed', reason: CANNOT_OPEN }
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
		return { status: 'text', text, bytes: bytes.length }
	} catch {
		return { status: 'failed', reason: CANNOT_OPEN }
	}
}

function PdfMember({
	api,
	projectId,
	archive,
	path,
	dark,
}: {
	api: DesktopApi
	projectId: string
	archive: Archive
	path: string
	dark: boolean
}) {
	const source = useCallback(async (): Promise<ProjectDocument> => {
		try {
			const bytes = await archive.read(path, DOCUMENT_PREVIEW_MAX_BYTES)
			return signatureMatches('pdf', sniffDocument(bytes))
				? {
						kind: 'document',
						format: 'pdf',
						name: baseNameOf(path),
						size: bytes.length,
						bytes,
					}
				: {
						kind: 'refused',
						reason: 'This file is not what its name says, so it cannot be previewed.',
					}
		} catch (error) {
			if (error instanceof EntryTooLarge)
				return {
					kind: 'refused',
					reason: `File is too large to preview. ${sizeWords(error.size)} exceeds the ${sizeWords(error.limit)} preview limit`,
				}
			return {
				kind: 'refused',
				reason: error instanceof ArchiveRefusal ? error.message : CANNOT_OPEN,
			}
		}
	}, [archive, path])
	return <DocumentPreview api={api} projectId={projectId} path={path} dark={dark} source={source} />
}

function TextMember({ path, member, dark }: { path: string; member: Member; dark: boolean }) {
	if (member.status !== 'text') return null
	const coloured =
		member.bytes <= COLOURED_MAX_BYTES && member.text.split('\n').length <= COLOURED_MAX_LINES
	if (!coloured)
		return (
			<FoundPage text={member.text}>
				<pre className="archive-plain">{member.text}</pre>
			</FoundPage>
		)
	return isMarkdownPath(path) ? (
		<FoundPage text={member.text}>
			<DocumentPage text={member.text} options={INERT} />
		</FoundPage>
	) : (
		<SourceView path={path} text={member.text} dark={dark} />
	)
}

function MemberView({ archive, path, dark }: { archive: Archive; path: string; dark: boolean }) {
	const [member, setMember] = useState<Member>({ status: 'loading' })
	useEffect(() => {
		let current = true
		readMember(archive, path).then(
			(read) => current && setMember(read),
			(error) => {
				if (!current) return
				setMember(
					error instanceof EntryTooLarge
						? { status: 'too-large', size: error.size, limit: error.limit }
						: {
								status: 'failed',
								reason: error instanceof ArchiveRefusal ? error.message : CANNOT_OPEN,
							},
				)
			},
		)
		return () => {
			current = false
		}
	}, [archive, path])
	if (member.status === 'loading')
		return <p className="file-view-note">Opening {baseNameOf(path)}…</p>
	if (member.status === 'too-large') return <TooLarge size={member.size} limit={member.limit} />
	if (member.status === 'failed') return <p className="file-view-note">{member.reason}</p>
	if (member.status === 'picture')
		return (
			<div className="file-image">
				<img src={member.src} alt={baseNameOf(path)} />
			</div>
		)
	// Lines of an entry are not lines of a project file, so none is selected into a message.
	return (
		<LineFeedback.Provider value={null}>
			<TextMember path={path} member={member} dark={dark} />
		</LineFeedback.Provider>
	)
}

type Opened =
	| { status: 'loading' }
	| { status: 'refused'; reason: string }
	| { status: 'too-large'; size: number }
	| { status: 'ready'; archive: Archive; id: string }

let opened = 0

const sameBytes = (left: Uint8Array, right: Uint8Array) =>
	left.length === right.length && left.every((byte, index) => byte === right[index])

/** A ZIP's folders and, beside them, the entry chosen. It is only ever read. */
export function ArchiveView({
	api,
	projectId,
	path,
	dark,
	refreshToken,
	onFolder,
}: {
	api: DesktopApi
	projectId: string
	path: string
	dark: boolean
	refreshToken?: number
	onFolder?: () => void
}) {
	const [state, setState] = useState<Opened>({ status: 'loading' })
	const [chosen, setChosen] = useState<string>()
	/** The bytes the archive on screen was opened from. */
	const shown = useRef<{ path: string; bytes: Uint8Array }>(undefined)

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new token reads the archive again.
	useEffect(() => {
		let current = true
		const read = api.readProjectArchive
		if (!read) return
		read(projectId, path)
			.then(async (answer): Promise<Opened | undefined> => {
				if (answer.kind === 'too-large') return { status: 'too-large', size: answer.size }
				const before = shown.current
				// Unchanged: what is open in it, and where, is left alone.
				if (before?.path === `${projectId}\0${path}` && sameBytes(before.bytes, answer.bytes))
					return
				const archive = await openArchive(answer.bytes)
				if (current) shown.current = { path: `${projectId}\0${path}`, bytes: answer.bytes }
				return { status: 'ready', archive, id: `zip:${++opened}:${path}` }
			})
			.then(
				(next) => {
					if (!current || !next) return
					if (next.status !== 'ready') shown.current = undefined
					setState(next)
				},
				(error) => {
					if (!current) return
					shown.current = undefined
					setState({
						status: 'refused',
						reason:
							error instanceof ArchiveRefusal
								? error.message
								: plainErrorText(error, 'read the file'),
					})
				},
			)
		return () => {
			current = false
		}
	}, [api, projectId, path, refreshToken])

	const archive = state.status === 'ready' ? state.archive : undefined
	// The project's own tree draws an archive's folders, asked through the same two questions.
	const listing = useMemo(
		() =>
			({
				listProjectDirectory: async (_id: string, folder: string) => archive?.list(folder) ?? [],
				projectFileIndex: async () => ({ paths: archive?.paths ?? [], truncated: false }),
			}) as unknown as DesktopApi,
		[archive],
	)

	if (state.status === 'loading')
		return <p className="file-view-note">Opening {baseNameOf(path)}…</p>
	if (state.status === 'too-large') return <TooLarge size={state.size} limit={ARCHIVE_MAX_BYTES} />
	if (state.status === 'refused')
		return (
			<div className="file-view-note">
				<p>{state.reason}</p>
				{onFolder && (
					<Button type="button" size="xs" variant="outline" onClick={onFolder}>
						Show in folder
					</Button>
				)}
			</div>
		)
	const entry = chosen && state.archive.paths.includes(chosen) ? chosen : undefined
	return (
		<div className="archive-view">
			<div className="archive-split">
				<div className="archive-tree">
					{state.archive.list('').length === 0 ? (
						<p className="file-tree-empty">No files in this folder</p>
					) : (
						<FileTree
							key={state.id}
							api={listing}
							projectId={state.id}
							label={`Files in ${baseNameOf(path)}`}
							activePath={entry}
							onOpen={setChosen}
						/>
					)}
				</div>
				<div className="archive-member">
					{entry &&
						(/\.pdf$/i.test(entry) ? (
							<PdfMember
								key={`${state.id}:${entry}`}
								api={api}
								projectId={projectId}
								archive={state.archive}
								path={entry}
								dark={dark}
							/>
						) : (
							<MemberView
								key={`${state.id}:${entry}`}
								archive={state.archive}
								path={entry}
								dark={dark}
							/>
						))}
				</div>
			</div>
		</div>
	)
}
