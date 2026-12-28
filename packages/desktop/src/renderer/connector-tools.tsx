import { useCallback, useEffect, useRef, useState } from 'react'
import type {
	ConnectorToolEffect,
	ConnectorToolView,
	ConnectorToolsView,
} from '../shared/connector-tools-protocol.js'
import { CountChip } from './customize-parts.js'
import { BanIcon, ChevronDownIcon, CircleCheckIcon, HandIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { SelectControl, Switch } from './settings-row.js'
import type { McpRowActions } from './use-mcp-servers.js'
import './connector-tools.css'

const CHOICES = [
	{ value: 'allow', label: 'Always allow', Icon: CircleCheckIcon },
	{ value: 'ask', label: 'Needs approval', Icon: HandIcon },
	{ value: 'deny', label: 'Blocked', Icon: BanIcon },
] as const

const GROUPS = [
	{ id: 'read', title: 'Read-only tools' },
	{ id: 'write', title: 'Write/delete tools' },
	{ id: 'other', title: 'Other tools' },
] as const

const CHANGED =
	'This tool has changed since you chose to always allow it, so it needs your approval again.'

/** The one choice every tool of a group has, or `custom` when they differ. */
export function groupEffect(tools: readonly ConnectorToolView[]): ConnectorToolEffect | 'custom' {
	const first = tools[0]?.effect
	return first && tools.every((tool) => tool.effect === first) ? first : 'custom'
}

/** A connector asked about before every use offers no always allow. */
const offered = (asksAlways: boolean) =>
	asksAlways ? CHOICES.filter((choice) => choice.value !== 'allow') : CHOICES

function ToolRow({
	tool,
	asksAlways,
	onChoose,
}: {
	tool: ConnectorToolView
	asksAlways: boolean
	onChoose: (effect: ConnectorToolEffect) => void
}) {
	const [why, setWhy] = useState(false)
	return (
		<li className="connector-tool" data-effect={tool.effect}>
			<span className="connector-tool-name" title={tool.name}>
				{tool.title}
				{tool.changed && (
					<button
						type="button"
						className="connector-tool-why"
						aria-expanded={why}
						onClick={() => setWhy((open) => !open)}
					>
						Why this tool needs approval again
					</button>
				)}
				{tool.changed && why && <span className="connector-tool-reason">{CHANGED}</span>}
			</span>
			<fieldset className="settings-segmented connector-tool-choice">
				<legend className="sr-only">{`What ${tool.title} may do`}</legend>
				{offered(asksAlways).map(({ value, label, Icon }) => (
					<label key={value} className="settings-segment" title={label}>
						<input
							type="radio"
							aria-label={label}
							name={`connector-tool-${tool.name}`}
							value={value}
							checked={tool.effect === value}
							onChange={() => onChoose(value)}
							// Picking the value already shown says it again: a changed tool is allowed anew.
							onClick={() => tool.effect === value && onChoose(value)}
						/>
						<Icon aria-hidden="true" />
					</label>
				))}
			</fieldset>
		</li>
	)
}

function ToolGroup({
	title,
	tools,
	asksAlways,
	onChoose,
}: {
	title: string
	tools: readonly ConnectorToolView[]
	asksAlways: boolean
	onChoose: (tools: readonly ConnectorToolView[], effect: ConnectorToolEffect) => void
}) {
	const [open, setOpen] = useState(true)
	const shared = groupEffect(tools)
	return (
		<section className="connector-tool-group" aria-label={title}>
			<div className="connector-tool-heading">
				<button
					type="button"
					className="connector-tool-fold"
					aria-expanded={open}
					onClick={() => setOpen((shown) => !shown)}
				>
					<ChevronDownIcon aria-hidden="true" />
					{title}
					<CountChip count={Math.min(tools.length, 999)} />
				</button>
				<SelectControl
					label={`All ${title.toLowerCase()}`}
					value={shared}
					// The shown "Needs approval" may be nobody's choice yet: picking it makes it one.
					repeats
					onChange={(value) => {
						if (value !== 'custom') onChoose(tools, value as ConnectorToolEffect)
					}}
				>
					{offered(asksAlways).map((choice) => (
						<option key={choice.value} value={choice.value}>
							{choice.label}
						</option>
					))}
					{shared === 'custom' && <option value="custom">Custom</option>}
				</SelectControl>
			</div>
			{open && (
				<ul>
					{tools.map((tool) => (
						<ToolRow
							key={tool.name}
							tool={tool}
							asksAlways={asksAlways}
							onChoose={(effect) => onChoose([tool], effect)}
						/>
					))}
				</ul>
			)}
		</section>
	)
}

/** The tools as the list shows them; exported for the states a picture or a check needs. */
export function ConnectorToolList({
	view,
	onChoose,
	onSkills,
}: {
	view: Extract<ConnectorToolsView, { state: 'ok' }>
	onChoose: (tools: readonly ConnectorToolView[], effect: ConnectorToolEffect) => void
	onSkills: (on: boolean) => void
}) {
	return (
		<>
			{view.skills && (
				<div className="connector-skills">
					<div>
						<p>Skills from this connector</p>
						<p className="settings-note">
							Offers its skills to conversations; they are instructions its server wrote.
						</p>
					</div>
					<Switch label="Skills from this connector" checked={view.skills.on} onChange={onSkills} />
				</div>
			)}
			{view.tools.length > 0 && (
				<div className="connector-tools">
					<h3>Tool permissions</h3>
					<p className="settings-note">Choose when Namzu is allowed to use these tools.</p>
					{view.problem && (
						<p role="alert" className="settings-error">
							{view.problem}
						</p>
					)}
					{GROUPS.map((group) => {
						const tools = view.tools.filter((tool) => tool.group === group.id)
						return tools.length > 0 ? (
							<ToolGroup
								key={group.id}
								title={group.title}
								tools={tools}
								asksAlways={view.asksAlways === true}
								onChoose={onChoose}
							/>
						) : null
					})}
				</div>
			)}
		</>
	)
}

/** One connector's tools and skills switch, read when its page opens. */
export function ConnectorTools({ name, actions }: { name: string; actions: McpRowActions }) {
	const [view, setView] = useState<ConnectorToolsView>()
	const [error, setError] = useState<string>()
	// The actions are rebuilt at every render; only the project and the connector decide a read.
	const held = useRef(actions)
	held.current = actions
	const reading = useRef(0)
	const load = useCallback(async () => {
		const read = ++reading.current
		try {
			const next = await held.current.tools?.(name)
			if (read === reading.current) setView(next)
		} catch (failure) {
			if (read === reading.current) setError(plainErrorText(failure, 'list the tools'))
		}
	}, [name])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a connector of another project is another list.
	useEffect(() => {
		setView(undefined)
		setError(undefined)
		void load()
		return () => {
			reading.current += 1
		}
	}, [load, actions.projectId])

	/** Saves, shows the choice at once, and reads again if it could not be kept. */
	const save = async (next: ConnectorToolsView, write: () => Promise<void> | undefined) => {
		setView(next)
		setError(undefined)
		try {
			await write()
		} catch (failure) {
			setError(plainErrorText(failure, 'save the choice'))
			await load()
		}
	}

	if (!view)
		return error ? (
			<p role="alert" className="settings-error">
				{error}
			</p>
		) : (
			<p className="settings-note">Reading the tools…</p>
		)
	if (view.state !== 'ok')
		return view.reason ? <p className="settings-error">{view.reason}</p> : null
	return (
		<>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			<ConnectorToolList
				view={view}
				onChoose={(tools, effect) => {
					const names = new Set(tools.map((tool) => tool.name))
					void save(
						{
							...view,
							tools: view.tools.map((tool) => {
								if (!names.has(tool.name)) return tool
								const { changed: _changed, ...rest } = tool
								return { ...rest, effect }
							}),
						},
						() =>
							held.current.toolChoice?.(
								name,
								effect,
								tools.map((tool) => ({ name: tool.name, hash: tool.hash })),
							),
					)
				}}
				onSkills={(on) =>
					void save({ ...view, skills: { on } }, () => held.current.skills?.(name, on))
				}
			/>
		</>
	)
}
