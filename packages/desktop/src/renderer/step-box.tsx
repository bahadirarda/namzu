import { CopyButton } from './copy-button.js'
import { PreviewRows } from './diff-rows.js'
import { ScrollBox } from './scroll-box.js'
import type { StepCode } from './step-code.js'
import './step-box.css'

/** A long path is cut in its middle: where it starts and what it is named both stay. */
const PATH_CHARS = 72

function shortPath(path: string): string {
	if (path.length <= PATH_CHARS) return path
	const head = Math.floor(PATH_CHARS / 3)
	return `${path.slice(0, head)}…${path.slice(-(PATH_CHARS - head - 1))}`
}

/**
 * What an opened read or edit step shows: the path, which opens the file, over the changed rows, the
 * lines read or the notebook cell, in one box that scrolls on its own.
 */
export function StepBox({ code, onOpen }: { code: StepCode; onOpen?: () => void }) {
	const label =
		code.kind === 'diff'
			? `Changes to ${code.path}`
			: code.kind === 'read'
				? `Lines read from ${code.path}`
				: `${code.title} of ${code.path}`
	const copy =
		code.kind === 'diff'
			? code.copy
			: code.kind === 'cell' && code.source && !code.cut
				? { label: 'Copy cell', text: code.source }
				: undefined
	return (
		<div className="step-box" data-step-box={code.kind}>
			<div className="step-box-head">
				{onOpen ? (
					<button type="button" className="step-box-path" title={code.path} onClick={onOpen}>
						{shortPath(code.path)}
					</button>
				) : (
					<span className="step-box-path" title={code.path}>
						{shortPath(code.path)}
					</span>
				)}
				{copy && <CopyButton className="step-box-copy" label={copy.label} text={copy.text} />}
			</div>
			<ScrollBox label={label} className="step-scroll" content={code}>
				{code.kind === 'cell' ? (
					<div className="step-cell" data-change={code.change}>
						<pre className="step-cell-source">{code.source}</pre>
					</div>
				) : code.kind === 'read' ? (
					<PreviewRows preview={{ rows: code.rows }} wrap numbered />
				) : (
					code.hunks.map((rows, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a finished call's changes never reorder
						<div className="step-hunk" key={index}>
							<PreviewRows preview={{ rows }} wrap numbered={code.numbered} />
						</div>
					))
				)}
				{code.cut && <p className="step-box-note">Not all of it is shown here.</p>}
			</ScrollBox>
		</div>
	)
}
