import { useEffect, useState } from 'react'
import type { BundledProgramStatus } from '../shared/bundled-programs-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { bundledProgramRowView } from './bundled-programs-model.js'

export function useBundledPrograms(api: DesktopApi | undefined): BundledProgramStatus[] {
	const [programs, setPrograms] = useState<BundledProgramStatus[]>([])
	useEffect(() => {
		if (!api?.bundledProgramsStatus) return
		let live = true
		void api
			.bundledProgramsStatus?.()
			.then((next) => {
				if (live) setPrograms(next.programs)
			})
			.catch(() => undefined)
		return () => {
			live = false
		}
	}, [api])
	return programs
}

/** One row per program the app carries: its name, what it is for, Installed or Missing. */
export function BundledProgramRows({ programs }: { programs: readonly BundledProgramStatus[] }) {
	return (
		<>
			{programs.map((program) => {
				const view = bundledProgramRowView(program)
				return (
					<li key={program.id} id={`setting-program-${program.id}`} data-tone={view.tone}>
						<div className="engine-update-copy">
							<div className="engine-update-heading">
								<h4>{view.title}</h4>
							</div>
							<p
								className="engine-update-status"
								data-tone={view.tone === 'error' ? 'error' : 'ok'}
							>
								{view.status}
							</p>
							<p className="engine-update-note">{view.purpose}</p>
							{view.note && <p className="engine-update-note">{view.note}</p>}
						</div>
					</li>
				)
			})}
		</>
	)
}
