import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectUsageView } from '../shared/project-usage-protocol.js'
import { plainErrorText } from './plain-error.js'
import { projectUsageModel } from './project-usage-model.js'
import { Button } from './ui/button.js'
import './project-settings-environment.css'

/** Project settings, Usage: the tokens this project's conversations used, split four ways, by conversation. */
export function ProjectSettingsUsage({ projectId }: { projectId: string }) {
	const [view, setView] = useState<ProjectUsageView>()
	const [error, setError] = useState<string>()
	const [copied, setCopied] = useState(false)
	useEffect(() => {
		let live = true
		setView(undefined)
		setError(undefined)
		const api = window.namzu
		if (!api?.projectUsage) return
		api
			.projectUsage(projectId)
			.then((value) => live && setView(value))
			.catch((failure) => live && setError(plainErrorText(failure, 'read the usage')))
		return () => {
			live = false
		}
	}, [projectId])
	useEffect(() => {
		if (!copied) return
		const timer = setTimeout(() => setCopied(false), 1500)
		return () => clearTimeout(timer)
	}, [copied])
	if (error)
		return (
			<p role="alert" className="settings-error">
				{error}
			</p>
		)
	if (!view) return <p className="settings-empty">Reading usage…</p>
	const model = projectUsageModel(view)
	return (
		<div className="project-usage" data-project-usage>
			<section aria-label="Tokens">
				<div className="project-usage-total">
					<h3>Tokens</h3>
					<span className="project-usage-number" data-usage-total={model.total}>
						{model.totalText}
					</span>
					<Button
						type="button"
						variant="ghost-muted"
						size="icon-xs"
						aria-label={copied ? 'Copied' : 'Copy the total'}
						onClick={() => {
							void navigator.clipboard
								?.writeText(String(model.total))
								.then(() => setCopied(true))
								.catch(() => {})
						}}
					>
						{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
					</Button>
				</div>
				<div
					className="project-usage-bar"
					role="img"
					aria-label={model.segments.map((s) => `${s.label} ${s.text}`).join(', ')}
				>
					{model.segments.map(
						(segment) =>
							segment.width > 0 && (
								<span
									key={segment.key}
									data-segment={segment.key}
									style={{ width: `${segment.width}%` }}
								/>
							),
					)}
				</div>
				<ul className="project-usage-legend">
					{model.segments.map((segment) => (
						<li key={segment.key} data-segment={segment.key}>
							<span aria-hidden="true" className="project-usage-swatch" />
							<span>{segment.label}</span>
							<span className="project-usage-figure">{segment.text}</span>
						</li>
					))}
				</ul>
			</section>
			{model.empty ? (
				<p className="settings-note">
					Nothing has been counted yet. Usage appears here after a conversation in this project
					finishes a reply.
				</p>
			) : (
				<table className="project-usage-table">
					<thead>
						<tr>
							<th scope="col">Conversations</th>
							<th scope="col">Made</th>
							<th scope="col" className="project-usage-num">
								Tokens
							</th>
							<th scope="col" className="project-usage-num">
								Share
							</th>
						</tr>
					</thead>
					<tbody>
						{model.rows.map((row) => (
							<tr key={row.id}>
								<td className="project-usage-title" title={row.title}>
									{row.title}
								</td>
								<td>{row.made}</td>
								<td className="project-usage-num">{row.tokens}</td>
								<td className="project-usage-num">{row.share}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<p className="settings-note">Totals don’t include turns still in progress.</p>
			{model.unreadableNote && <p className="settings-note">{model.unreadableNote}</p>}
		</div>
	)
}

export const Component = ProjectSettingsUsage
