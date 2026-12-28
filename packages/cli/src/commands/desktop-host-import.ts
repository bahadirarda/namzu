/**
 * Taking over another agent program's setup, as Desktop asks for it: what there is, then what the
 * person ticked. A folder is read and written only when it is trusted.
 */

import { isAbsolute } from 'node:path'

import { applySetup, detectSetup } from '../integrations/setup-import/index.js'
import type { SetupChoice } from '../integrations/setup-import/index.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'

export const IMPORT_DETECT_METHOD = 'namzu/import/detect'
export const IMPORT_APPLY_METHOD = 'namzu/import/apply'

const REFUSED = 'Invalid import request.'

function choicesOf(value: unknown): SetupChoice[] {
	if (!Array.isArray(value) || value.length > 64) throw new Error(REFUSED)
	return value.map((one: unknown) => {
		const choice = one as Partial<SetupChoice> | null
		if (
			typeof choice?.id !== 'string' ||
			choice.id.length > 64 ||
			!Array.isArray(choice.names) ||
			choice.names.length > 1000 ||
			!choice.names.every((name) => typeof name === 'string' && name.length <= 512)
		)
			throw new Error(REFUSED)
		return { id: choice.id, names: choice.names }
	})
}

export function createDesktopImportMethods(deps: {
	readonly pal: () => unknown
	readonly isTrusted: (folder: string) => boolean
}) {
	const options = (params: Record<string, unknown>, extra: readonly string[]) => {
		if (deps.pal()) throw new Error('Pals do not read the host settings.')
		if (
			!params ||
			typeof params !== 'object' ||
			Array.isArray(params) ||
			Object.keys(params).some((key) => !['project', 'projectOnly', ...extra].includes(key)) ||
			(params.projectOnly !== undefined && typeof params.projectOnly !== 'boolean') ||
			(params.project !== undefined &&
				(typeof params.project !== 'string' ||
					params.project.length > 4096 ||
					!isAbsolute(params.project)))
		)
			throw new Error(REFUSED)
		const project =
			typeof params.project === 'string' ? canonicalProjectPath(params.project) : undefined
		if (project !== undefined && !deps.isTrusted(project))
			throw new Error('Trust this folder before importing its setup.')
		return {
			...(project !== undefined ? { project } : {}),
			...(params.projectOnly === true ? { projectOnly: true } : {}),
		}
	}
	return {
		[IMPORT_DETECT_METHOD]: async (params: Record<string, unknown> = {}) => ({
			items: await detectSetup(options(params, [])),
		}),
		[IMPORT_APPLY_METHOD]: async (params: Record<string, unknown> = {}) => {
			const where = options(params, ['choices'])
			return applySetup(choicesOf(params.choices), where)
		},
	}
}
