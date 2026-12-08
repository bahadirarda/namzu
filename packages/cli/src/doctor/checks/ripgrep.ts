import { type RipgrepLookup, bundledRipgrep, describeRipgrep } from '@namzu/sdk'
import type { DoctorCheck } from '@namzu/sdk'

/** Whether the ripgrep that ships with Namzu is present and runs; without it grep and glob search in process. */
export function ripgrepCheck(
	lookup: () => RipgrepLookup = bundledRipgrep,
	describe: typeof describeRipgrep = describeRipgrep,
): DoctorCheck {
	return {
		id: 'runtime.bundled-ripgrep',
		category: 'runtime',
		async run() {
			const status = await describe(lookup())
			return {
				status: status.status,
				message: status.message,
				...(status.remediation ? { remediation: status.remediation } : {}),
			}
		},
	}
}
