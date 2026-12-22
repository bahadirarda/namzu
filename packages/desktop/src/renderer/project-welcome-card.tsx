import { useEffect, useState } from 'react'
import { projectWelcome } from '../shared/project-threads.js'
import type { ProjectView } from '../shared/protocol.js'
import { Message } from './message.js'
import './project-welcome-card.css'

/**
 * The first item of a project's chat: a written welcome that reads like a message from Namzu. It belongs to
 * the screen, not to the conversation: it is never sent to the model and never saved as a message, so it
 * stays at the top however long the chat grows and reads the same every time.
 */
export function ProjectWelcomeCard({
	project,
}: { project: Pick<ProjectView, 'id' | 'name' | 'kind'> }) {
	// Only a project made in the app had its goal written into the instructions file; a folder's
	// own file says something else.
	const goal = useProjectGoal(project.id, project.kind === 'project')
	const welcome = projectWelcome(project.kind, project.name, goal)
	if (!welcome) return null
	return (
		<Message from="assistant" className="message assistant project-welcome" data-project-welcome>
			<div className="message-part">
				<div className="message-body">
					<p data-project-welcome-heading>{welcome.heading}</p>
					{welcome.goal && (
						<p className="project-welcome-goal" data-project-welcome-goal title={welcome.goal}>
							<span>Goal</span> {welcome.goal}
						</p>
					)}
					{welcome.lines.map((line) => (
						<p key={line}>{line}</p>
					))}
				</div>
			</div>
		</Message>
	)
}

/**
 * The project's goal, as the app keeps it and as it changes. A project made before goals were kept
 * there has it at the top of its instructions file, so that stands in when no goal is set.
 */
function useProjectGoal(projectId: string, inInstructions: boolean): string | undefined {
	const [goal, setGoal] = useState<{ projectId: string; text: string }>()
	useEffect(() => {
		let current = true
		// The latest answer wins: a change made while an older read is still on its way is kept.
		let latest = 0
		const api = typeof window === 'undefined' ? undefined : window.namzu
		const show = (brief: string | undefined) => {
			const turn = ++latest
			const put = (text: string) => {
				if (current && turn === latest) setGoal({ projectId, text })
			}
			if (brief?.trim()) return put(brief)
			const file = inInstructions ? api?.projectInstructions?.(projectId) : undefined
			if (!file) return put('')
			void file.then(
				(view) => put(view.text),
				() => put(''),
			)
		}
		const stop = api?.onEvent?.((event) => {
			if (event.kind === 'project-settings' && event.projectId === projectId)
				show(event.settings.brief)
		})
		const saved = api?.projectSettings?.(projectId)
		if (saved) {
			const asked = latest
			void saved.then(
				(settings) => latest === asked && show(settings.brief),
				() => latest === asked && show(undefined),
			)
		} else show(undefined)
		return () => {
			current = false
			stop?.()
		}
	}, [projectId, inInstructions])
	return goal?.projectId === projectId ? goal.text : undefined
}
