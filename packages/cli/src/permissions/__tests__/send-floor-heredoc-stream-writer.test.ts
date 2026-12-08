import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * `cat` and `tee` hand a here-document body to a file, and that body is only text. When their output
 * can reach another program (`tee f | sh`, `cat > /dev/stdout | sh`, `tee >(sh)`), the body is what
 * that program runs, so the line is judged as it is with a plain `cat <<'EOF' | sh`: denied in plain
 * sight, not turned into a question.
 */
const N = 'namzu send peer hi'
const FEEDS: Record<string, string> = {
	'cat to /dev/stdout piped': `cat > /dev/stdout <<'EOF' | sh\n${N}\nEOF`,
	'cat to /dev/fd/1 piped': `cat > /dev/fd/1 <<'EOF' | sh\n${N}\nEOF`,
	'cat to /proc/self/fd/1 piped': `cat > /proc/self/fd/1 <<'EOF' | sh\n${N}\nEOF`,
	'cat to a dotted /dev path': `cat > /tmp/../dev/stdout <<'EOF' | sh\n${N}\nEOF`,
	'cat to a doubled-slash /dev path': `cat > //dev//stdout <<'EOF' | sh\n${N}\nEOF`,
	'cat to a name read inside /dev': `cd /dev; cat > stdout <<'EOF' | sh\n${N}\nEOF`,
	'cat to a variable': `F=/dev/stdout; cat > "$F" <<'EOF' | sh\n${N}\nEOF`,
	'cat to a process substitution': `cat > >(sh) <<'EOF'\n${N}\nEOF`,
	'cat appending to /dev/stdout': `cat >> /dev/stdout <<'EOF' | bash\n${N}\nEOF`,
	'cat output duplicated to stderr': `cat > f >&2 <<'EOF' | sh\n${N}\nEOF`,
	'cat to a file and /dev/stdout': `cat > f > /dev/stdout <<'EOF' | sh\n${N}\nEOF`,
	'tee piped to sh': `tee f <<'EOF' | sh\n${N}\nEOF`,
	'tee piped on the next line': `tee f <<'EOF' |\n${N}\nEOF\nsh`,
	'tee in a group that is piped': `{ tee f <<'EOF'\n${N}\nEOF\n} | sh`,
	'tee into a process substitution': `tee >(sh) <<'EOF'\n${N}\nEOF`,
	'tee read by a substitution': `sh < <(tee f <<'EOF'\n${N}\nEOF\n)`,
	'tee output to /dev/stdout piped': `tee f > /dev/stdout <<'EOF' | sh\n${N}\nEOF`,
	'tee then a shell runs the file': `tee s.sh <<'EOF'\n${N}\nEOF\nsh s.sh`,
}

describe('a writer whose output reaches another program keeps its body in the reading', () => {
	for (const dialect of ['sh', 'bash'] as const) {
		for (const [name, line] of Object.entries(FEEDS)) {
			it(`${name} (${dialect})`, () => {
				expect(readSendLine(line, dialect).visible).not.toBeNull()
			})
		}
		it(`the same body to a file is still only text (${dialect})`, () => {
			for (const line of [
				`cat > f.txt <<'EOF'\n${N}\nEOF`,
				`tee f.txt <<'EOF'\n${N}\nEOF`,
				`tee f > g <<'EOF'\n${N}\nEOF`,
				`cd /tmp && cat > "$SCRATCH/x.py" <<'EOF'\n${N}\nEOF`,
			])
				expect(readSendLine(line, dialect).visible).toBeNull()
		})
	}
})
