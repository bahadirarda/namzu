import {
	BookOpen,
	Code,
	FlaskConical,
	Folder,
	Globe,
	Heart,
	Leaf,
	type LucideIcon,
	Rocket,
	Star,
	Zap,
} from 'lucide-react'
import { useState } from 'react'
import {
	PROJECT_ICON_COLORS,
	PROJECT_ICON_NAMES,
	type ProjectIcon,
} from '../shared/project-settings-protocol.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'

const GLYPHS: Record<ProjectIcon['name'], LucideIcon> = {
	folder: Folder,
	code: Code,
	book: BookOpen,
	star: Star,
	bolt: Zap,
	flask: FlaskConical,
	globe: Globe,
	heart: Heart,
	leaf: Leaf,
	rocket: Rocket,
}
export const PROJECT_ICON_CSS: Record<ProjectIcon['color'], string> = {
	gray: '#8b8b92',
	red: '#e5484d',
	orange: '#f76b15',
	yellow: '#d6a60a',
	green: '#30a46c',
	teal: '#12a594',
	blue: '#3e63dd',
	purple: '#8e4ec6',
	pink: '#d6409f',
}
export const DEFAULT_PROJECT_ICON: ProjectIcon = { name: 'folder', color: 'gray' }

/** A project's icon, drawn in its colour; the default is the plain grey folder. */
export function ProjectIconGlyph({ icon, size = 18 }: { icon?: ProjectIcon; size?: number }) {
	const value = icon ?? DEFAULT_PROJECT_ICON
	const Glyph = GLYPHS[value.name]
	return <Glyph aria-hidden="true" size={size} color={PROJECT_ICON_CSS[value.color]} />
}

/** The icon button beside the project's name: a popup of icons and colours, saved on each pick. */
export function ProjectIconPicker({
	icon,
	onChange,
}: {
	icon?: ProjectIcon
	onChange(icon: ProjectIcon): void
}) {
	const [open, setOpen] = useState(false)
	const value = icon ?? DEFAULT_PROJECT_ICON
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={<button type="button" className="project-icon-button" aria-label="Project icon" />}
			>
				<ProjectIconGlyph icon={value} />
			</PopoverTrigger>
			<PopoverPopup>
				<fieldset className="project-icon-grid" aria-label="Icon">
					{PROJECT_ICON_NAMES.map((name) => {
						const Glyph = GLYPHS[name]
						return (
							<button
								key={name}
								type="button"
								aria-pressed={name === value.name}
								aria-label={name}
								onClick={() => onChange({ ...value, name })}
							>
								<Glyph aria-hidden="true" size={18} />
							</button>
						)
					})}
				</fieldset>
				<fieldset className="project-icon-grid" aria-label="Colour">
					{PROJECT_ICON_COLORS.map((color) => (
						<button
							key={color}
							type="button"
							aria-pressed={color === value.color}
							aria-label={color}
							onClick={() => onChange({ ...value, color })}
						>
							<span
								className="project-icon-swatch"
								style={{ ['--project-icon-color' as string]: PROJECT_ICON_CSS[color] }}
							/>
						</button>
					))}
				</fieldset>
			</PopoverPopup>
		</Popover>
	)
}
