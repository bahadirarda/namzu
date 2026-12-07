import {
	ArchiveRestore,
	Code,
	ExternalLink,
	File,
	FileArchive,
	FileAudio,
	FileCode,
	FileJson,
	FileSpreadsheet,
	FileText,
	FileType,
	FileVideo,
	FolderTree,
	Globe,
	Image,
	Presentation,
	Table,
} from 'lucide-react'
import type { ComponentType, SVGProps } from 'react'
import './file-icons.css'
import { type FileFormat, type FileKind, fileFormat, fileKind } from './file-kind.js'

type IconProps = SVGProps<SVGSVGElement>

export const FileIcon = (props: IconProps) => <File aria-hidden="true" {...props} />
/** A file's mark by its kind, so tabs of different files tell apart before their names are read. */
export function FileTypeIcon({ path, ...props }: IconProps & { path: string }) {
	const format = fileFormat(path)
	const Mark = format ? FORMAT_MARKS[format] : MARKS[fileKind(path)]
	// The colour comes from `data-format` in file-icons.css, with theme tokens for both themes.
	return <Mark aria-hidden="true" data-format={format} {...props} />
}
/** A glyph of its own for each office format, so a PDF and a Word file differ in shape as well as colour. */
const FORMAT_MARKS: Record<FileFormat, ComponentType<IconProps>> = {
	pdf: FileType,
	word: FileText,
	excel: FileSpreadsheet,
	powerpoint: Presentation,
	csv: Table,
}
const MARKS: Record<FileKind, ComponentType<IconProps>> = {
	web: Globe,
	table: Table,
	slides: Presentation,
	text: FileText,
	document: FileText,
	json: FileJson,
	image: Image,
	code: FileCode,
	archive: FileArchive,
	audio: FileAudio,
	video: FileVideo,
	other: File,
}
/** An attachment's mark: by its name, and a picture whose name says nothing still reads as a picture. */
export function AttachmentTypeIcon({
	name,
	kind,
	...props
}: IconProps & { name: string; kind: 'image' | 'text' }) {
	if (kind === 'image' && fileKind(name) === 'other') return <Image aria-hidden="true" {...props} />
	return <FileTypeIcon path={name} {...props} />
}
export const FolderTreeIcon = (props: IconProps) => <FolderTree aria-hidden="true" {...props} />
export const ArchiveRestoreIcon = (props: IconProps) => (
	<ArchiveRestore aria-hidden="true" {...props} />
)
export const CodeIcon = (props: IconProps) => <Code aria-hidden="true" {...props} />
export const ExternalLinkIcon = (props: IconProps) => <ExternalLink aria-hidden="true" {...props} />

/** The editor mark: a folded ribbon, drawn once so the menu and the split button agree. */
export function VsCodeIcon(props: IconProps) {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
			<path
				fill="#2489ca"
				d="M17.5 2.3 8.9 10.1 4.4 6.7 2.5 7.6v8.8l1.9.9 4.5-3.4 8.6 7.8 4-1.9V4.2zM4.5 14.2V9.8L7 12zm13 2.2L11 12l6.5-4.4z"
			/>
		</svg>
	)
}
