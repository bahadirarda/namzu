import { LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { BundledProgramStatus } from '../shared/bundled-programs-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { bundledProgramRowView } from './bundled-programs-model.js'

/** While a program is being prepared, ask again this often. */
const ASK_AGAIN_MS = 1500

export function useBundledPrograms(api: DesktopApi | undefined): BundledProgramStatus[] {
	const [programs, setPrograms] = useState<BundledProgramStatus[]>([])
	useEffect(() => {
		if (!api?.bundledProgramsStatus) return
		let live = true
		let timer: ReturnType<typeof setTimeout> | undefined
		const ask = () => {
			void api
				.bundledProgramsStatus?.()
				.then((next) => {
					if (!live) return
					setPrograms(next.programs)
					if (next.programs.some((program) => program.state === 'preparing'))
						timer = setTimeout(ask, ASK_AGAIN_MS)
				})
				.catch(() => undefined)
		}
		ask()
		return () => {
			live = false
			if (timer) clearTimeout(timer)
		}
	}, [api])
	return programs
}

/** One row per program the app carries: its name, what it is for, Ready / Preparing / Not working. */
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
								{view.busy && (
									<LoaderCircle
										aria-hidden="true"
										className="inline animate-spin motion-reduce:animate-none"
									/>
								)}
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
