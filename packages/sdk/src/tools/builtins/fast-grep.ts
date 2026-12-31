/**
 * A recursive `grep` in a shell command, answered by the bundled ripgrep.
 *
 * A plain recursive `grep` opens one file after another, so over a few hundred
 * thousand files it takes longer than a command may; ripgrep reads the same
 * folders on every core. So a line that searches recursively starts with a
 * shell function named `grep` that turns the call into a ripgrep one.
 *
 * What stays grep's own: the options, the pattern syntax, the shape of the
 * output and the exit status. A call the function cannot turn into an equal one
 * (an option it does not know, a back-reference, `[[:space:]]` and its kind,
 * `-v` with `-l`, a single file, no `-r` at all, more paths or a longer pattern
 * than the shell reads quickly) goes to the real program, unchanged. The order
 * of the files may differ, which grep does not promise either, and a file that
 * cannot be read is reported in ripgrep's words. macOS' own grep finds nothing
 * at all under a `.` its `--exclude=.*` matches; here that names files only.
 *
 * What is left out: files a `.gitignore` in the searched folders names, and the
 * folders version control keeps for itself. A path given by name is searched
 * whatever a file above it says. A file is read up to its first NUL byte: one
 * that begins with binary data shows nothing, and one that matched before the
 * NUL ends with ripgrep's line saying that it stopped there. The tool's
 * description tells the model so (`FAST_GREP_NOTE`); `command grep` is the
 * plain program.
 *
 * Only on the host and only in a POSIX shell: a sandbox has no bundled binary
 * inside it, and a Windows shell hands its programs paths in another spelling.
 */

import type { CommandShell } from '../command-shell.js'
import { hostCommandShell } from '../command-shell.js'
import { bundledRipgrep } from './ripgrep.js'

/** What the `bash` tool's description says where {@link withFastGrep} applies. */
export const FAST_GREP_NOTE =
	'Unsandboxed, `grep -r` skips .git, binary data and .gitignored files unless named.'

/**
 * The function, one shell statement per line, for a POSIX shell: `@{` stands
 * for `${`, and the names between `%` are filled in for the machine. The text
 * ships as it is written, so what it needs said is said here. It is a subshell:
 * none of its names reach the command around it.
 *
 * `_re` writes the pattern in `$_p` for ripgrep in `$_x`, and fails on anything
 * the two could read differently. `_s`: 0 nothing to repeat yet, 1 after
 * something that can repeat, 2 after a repeat, 3 after an anchor. Counted for
 * the options that depend on how much a pattern takes: `_j` parts, `_q` repeats
 * (`_z`: one that may take nothing), `_o` groups and choices, `_b` word edges
 * (`_bu`: one not beside a letter known here), `_nw` a part that takes more than
 * letters, digits and _. `_u8`: false where the locale is not UTF-8, so a
 * pattern that says what one letter is, or holds one outside ASCII, is grep's
 * to answer.
 *
 * `_rg` reads the whole call and returns only when the real program must answer
 * it. For every part the shell takes from a text it copies the rest again, so a
 * long call or pattern goes to the real program at once. First the options, in
 * the spellings and clusters grep takes; then the combinations whose answer
 * differs between the two; then ripgrep's own arguments, which leave out its
 * settings file and every ignore file but .gitignore; last the paths.
 */
const FAST_GREP = String.raw`
grep() (
{ set +euvx -f; } 2>/dev/null; IFS=' ';
case a in A) exec grep "$@";; esac;
[ -x %RG% ] || exec grep "$@";
_n=$(printf '\nx'); _n=@{_n%x};
_re() {
	_x=; _s=0; _d=0; _q=0; _o=0; _g=0; _j=0; _z=0; _b=0; _bu=0; _nw=0; _lw=0;
	[ @{#_p} -le 500 ] || return 1;
	while [ -n "$_p" ]; do
		_c=@{_p%"@{_p#?}"}; _p=@{_p#?}; _k=$_c; _was=$_g; _g=0; [ $_s != 1 ] || _j=$((_j+1)); _lp=$_lw; _lw=0;
		case $_c in
			\\) _e=@{_p%"@{_p#?}"}; _p=@{_p#?};
			case $_e in
				[\]\[.*^$\\]) _x=$_x\\$_e; _s=1; _nw=1; continue;;
				[/\",:=@%\&!\;~#\ -]) _x=$_x$_e; _s=1; _nw=1; continue;;
				w) $_u8 || return 1; _x=$_x\\w; _s=1; _lw=1; continue;;
				[WsS]) $_u8 || return 1; _x=$_x\\$_e; _s=1; _nw=1; continue;;
				[bB\<\>]) $_u8 || return 1; _x=$_x\\$_e; _s=3; _b=1;
				case $_lp$_p in 1*) ;; 0[%W%][*?{\\]*|0\\w[*?{\\]*) _bu=1;; 0[%W%]*|0\\w*) ;; *) _bu=1;; esac; continue;;
				['+?|(){}']) if [ $_m = E ]; then _x=$_x\\$_e; _s=1; _nw=1; continue; fi; _k=$_e;;
				*) return 1;;
			esac;;
			['+?|(){}']) if [ $_m = G ]; then _x=$_x\\$_c; _s=1; _nw=1; continue; fi;;
		esac;
		case $_k in
			['*+?']) [ $_s = 1 ] || return 1; _x=$_x$_k; _s=2; _q=$((_q+1)); if [ "$_k" = + ]; then _lw=$_lp; else _z=1; fi;;
			'{') [ $_s$_was = 10 ] || return 1;
			if [ $_m = E ]; then _e='}'; else _e='\}'; fi;
			_i=@{_p%%"$_e"*}; [ "$_i" != "$_p" ] || return 1; _p=@{_p#*"$_e"};
			case $_i in
				[0-9]|[0-9][0-9]|[0-9],|[0-9][0-9],) ;;
				[0-9],[0-9]|[0-9],[0-9][0-9]|[0-9][0-9],[0-9][0-9]) [ "@{_i%,*}" -le "@{_i#*,}" ] || return 1;;
				*) return 1;;
			esac;
			_x=$_x{$_i}; _s=2; _q=$((_q+1)); _z=1;;
			\() _x="$_x(?:"; _d=$((_d+1)); _s=0; _o=1;;
			\)) if [ $_d = 0 ] || [ $_s = 0 ]; then return 1; fi; _x="$_x)"; _d=$((_d-1)); _s=1; _g=1;;
			'|') [ $_s != 0 ] || return 1; _x="$_x|"; _s=0; _o=1;;
			'}') return 1;;
			'^') if [ $_m = G ] && [ $_s != 0 ]; then _x=$_x'\^'; _s=1; _nw=1; else _x=$_x^; _s=3; fi;;
			'$') if [ $_m = G ]; then case $_p in ''|'\)'*|'\|'*) _x=$_x$; _s=3;; *) _x=$_x'\$'; _s=1; _nw=1;; esac; else _x=$_x$; _s=3; fi;;
			.) $_u8 || return 1; _x=$_x.; _s=1; _nw=1;;
			']') _x=$_x'\]'; _s=1; _nw=1;;
			'[') _x=$_x[; _s=1; _f=1; _nw=1;
			case $_p in '^'*) $_u8 || return 1; _x=$_x^; _p=@{_p#^};; esac;
			while :; do
				[ -n "$_p" ] || return 1;
				_c=@{_p%"@{_p#?}"}; _p=@{_p#?};
				case $_c in
					']') if [ $_f = 1 ]; then _x=$_x'\]'; else _x=$_x]; break; fi;;
					'[') case $_p in [.:=]*) return 1;; *) _x=$_x'\[';; esac;;
					\\) return 1;;
					[\&~^]) _x=$_x\\$_c;;
					-) if [ $_f = 1 ]; then _x=$_x'\-'; else case $_p in
							']'*) _x=$_x'\-';;
							*) _e=@{_p%"@{_p#?}"}; case $_l$_e in [0-9][0-9]|[%LOW%][%LOW%]|[%UP%][%UP%]) ;; *) return 1;; esac;
							case 0123456789%LOW%%UP% in *"$_l"*"$_e"*) ;; *) return 1;; esac;
							_x=$_x-$_e; _p=@{_p#?}; case $_p in -[!]]*) return 1;; esac;;
						esac; fi;;
					*) _x=$_x$_c;;
				esac;
				_f=0; _l=$_c;
			done;;
			[%W%]) _x=$_x$_k; _s=1; _lw=1;;
			*) _x=$_x$_k; _s=1; _nw=1;;
		esac;
	done;
	[ $_s != 1 ] || _j=$((_j+1));
	if [ $_bu = 1 ]; then if [ $_z$_nw != 00 ] || [ $_j = 0 ]; then return 1; fi; fi;
	[ $_d = 0 ] && [ $_s != 0 ];
};
_rg() {
	_c="$*"; [ @{#_c} -le 4000 ] || return 1;
	_m=G; _r=; _a=; _w=; _u=; _v=; _l1=; _cn=; _on=; _i1=; _h=; _q1=; _s1=; _I=; _ln=-N; _mx=; _P=; _O=; _in=; _ex=; _ty=; _xd=; _no=; _B=; _u8=:;
	case @{LC_ALL:-@{LC_CTYPE:-$LANG}} in *[Uu][Tt][Ff]8*|*[Uu][Tt][Ff]-8*) ;; *) _u8=false;; esac;
	while [ $# -gt 0 ]; do
		_c=$1; shift;
		case $_c in ''|*"$_n"*) return 1;; esac;
		_k=;
		if [ -n "$_no" ]; then _O=$_O$_c$_n; continue; fi;
		case $_c in
			--) _no=1; continue;;
			--recursive) _c=-r;;
			--ignore-case) _c=-i;; --word-regexp) _c=-w;; --line-regexp) _c=-x;; --line-number) _c=-n;;
			--files-with-matches) _c=-l;; --count) _c=-c;; --only-matching) _c=-o;; --no-filename) _c=-h;;
			--with-filename) _c=-H;; --no-messages) _c=-s;; --invert-match) _c=-v;; --text) _c=-a;;
			--quiet|--silent) _c=-q;; --extended-regexp) _c=-E;; --fixed-strings) _c=-F;; --basic-regexp) _c=-G;;
			--colo*r=never|--colo*r=auto) continue;;
			--binary-files=without-match) _c=-I;; --binary-files=text) _c=-a;;
			--regexp=?*) _c=-e@{_c#*=};; --max-count=?*) _c=-m@{_c#*=};;
			--context=?*) _c=-C@{_c#*=};; --after-context=?*) _c=-A@{_c#*=};; --before-context=?*) _c=-B@{_c#*=};;
			--include=?*|--exclude=?*|--exclude-dir=?*) _k=@{_c%%=*}; _c=@{_c#*=};;
			--include|--exclude|--exclude-dir) _k=$_c; [ $# -gt 0 ] || return 1; _c=$1; shift;;
			--*) return 1;;
			-) return 1;;
			-[0-9]|-[0-9][0-9]|-[0-9][0-9][0-9]) _c=-C@{_c#-};;
			-*) ;;
			*) _O=$_O$_c$_n; continue;;
		esac;
		if [ -n "$_k" ]; then
			case $_c in ''|*[\]\[\{\}\\/!,:\ ]*|*'**'*|*"$_n"*) return 1;; esac;
			case $_k in
				--include) [ -z "$_ex" ] || return 1; _in=1; _ty=@{_ty}namzuin:$_c$_n;;
				--exclude) _ex=1; _ty=@{_ty}namzuex:$_c$_n;;
				*) _xd=$_xd$_c$_n;;
			esac; continue; fi;
		_c=@{_c#-};
		while [ -n "$_c" ]; do
			_k=@{_c%"@{_c#?}"}; _c=@{_c#?};
			case $_k in
				r) _r=1;; R) %R%;; i) _i1=1;; w) _w=1;; x) _u=1;; n) _ln=-n;; l) _l1=1;; c) _cn=1;; o) _on=1;;
				h) _h=-I;; H) _h=-H;; s) _s1=1;; v) _v=1;; a) _a=1;; I) _I=1;; q) _q1=1;; E|F|G) _m=$_k;;
				e|m|A|B|C) if [ -z "$_c" ]; then [ $# -gt 0 ] || return 1; _c=$1; shift; fi;
				case $_c in ''|*"$_n"*) return 1;; esac;
				if [ $_k = e ]; then _P=$_P$_c$_n; else
					case $_c in *[!0-9]*|0*|?????????*) return 1;; esac;
					if [ $_k = m ]; then _mx=$_c; else _B=$_B$_k$_c$_n; fi; fi; _c=;;
				*) return 1;;
			esac; done;
	done;
	[ -n "$_r" ] || return 1;
	if [ -z "$_P" ]; then [ -n "$_O" ] || return 1; _P=@{_O%%"$_n"*}$_n; _O=@{_O#*"$_n"}; fi;
	[ -z "$_a" ] || [ -z "$_I" ] || return 1;
	[ -z "$_w" ] || $_u8 || return 1;
	[ -z "$_v" ] || [ -z "$_l1$_on$_q1" ] || return 1;
	[ -z "$_cn" ] || [ -z "$_l1$_on$_B$_q1" ] || return 1;
	[ -z "$_B" ] || [ -z "$_on$_mx" ] || return 1;
	[ -z "$_h" ] || [ -z "$_l1" ] || return 1;
	if [ -n "$_on" ] && [ -n "@{_P#*"$_n"}" ]; then return 1; fi;
	case $_B in *C*[ABC]*|*[AB]*C*) return 1;; esac;
	set -- --no-config --color=never --no-heading --hidden --encoding=none --no-ignore-dot --no-ignore-global --no-ignore-exclude --no-ignore-parent --no-ignore-messages --no-require-git $_ln $_h -g !.git/ -g !.svn/ -g !.hg/ -g !.bzr/ -g !.jj/ -g !.sl/;
	while [ -n "$_P" ]; do
		_p=@{_P%%"$_n"*}; _P=@{_P#*"$_n"};
		if [ "$_i1$_u8" != : ]; then case $_p in *[!\]\[\ \!\"#$%\&\'\(\)*+,./0123456789:\;\<=\>?@%UP%\\^_\`%LOW%{\|}~-]*) return 1;; esac; fi;
		if [ $_m = F ]; then set -- "$@" -F -e "$_p"; else
			_re || return 1;
			if [ -n "$_on" ]; then if [ $_o$_b != 00 ] || [ $_q -gt 1 ] || [ $_j -le $_z ]; then return 1; fi; fi;
			if [ -n "$_w" ]; then if [ $_q != 0 ] || [ $_o$_nw = 11 ]; then return 1; fi; fi;
			set -- "$@" -e "$_x"; fi; done;
	set -- "$@" @{_i1:+-i} @{_w:+-w} @{_u:+-x} @{_l1:+-l} @{_cn:+-c --include-zero} @{_on:+-o} @{_s1:+--no-messages} @{_v:+-v} @{_a:+-a} @{_q1:+-q} @{_mx:+-m $_mx} @{_in:+-t namzuin} @{_ex:+-T namzuex};
	while [ -n "$_B" ]; do set -- "$@" "-@{_B%%"$_n"*}"; _B=@{_B#*"$_n"}; done;
	while [ -n "$_ty" ]; do set -- "$@" --type-add "@{_ty%%"$_n"*}"; _ty=@{_ty#*"$_n"}; done;
	_k=$_xd; while [ -n "$_k" ]; do set -- "$@" -g "!@{_k%%"$_n"*}/"; _k=@{_k#*"$_n"}; done;
	set -- "$@" --;
	_miss=; _dirs=;
	[ -n "$_O" ] || %NOPATH%;
	while [ -n "$_O" ]; do
		_p=@{_O%%"$_n"*}; _O=@{_O#*"$_n"};
		%LINK%
		if [ -d "$_p" ]; then _dirs=1;
			_k=$_xd; while [ -n "$_k" ]; do _e=@{_k%%"$_n"*}; _k=@{_k#*"$_n"}; case /$_p/ in */$_e/) return 1;; esac; done;
		elif [ -f "$_p" ]; then [ -z "$_in$_ex$_I" ] || return 1;
		elif [ -e "$_p" ] || [ -L "$_p" ]; then return 1;
		else %MISS% _miss=@{_miss}"grep: $_p: No such file or directory$_n"; continue; fi;
		set -- "$@" "$_p"; done;
	[ -n "$_dirs" ] || return 1;
	[ -n "$_miss" ] || exec %RG% "$@";
	[ -z "$_q1" ] || return 1;
	[ -n "$_s1" ] || printf %s "$_miss" >&2;
	%RG% "$@"; exit 2;
};
_rg "$@"; exec grep "$@"
)
`

/** Single-quote `text` for a POSIX shell. */
function quoted(text: string): string {
	return `'${text.replace(/'/g, `'\\''`)}'`
}

/**
 * Where the two `grep` families differ: macOS has the BSD one, which names
 * `./` for a call without a path, takes `-R` for `-r`, passes over a link given
 * by name and says nothing of a missing path beside `--include`.
 */
function fillIns(ripgrep: string, platform: NodeJS.Platform): Readonly<Record<string, string>> {
	return platform === 'darwin'
		? {
				RG: ripgrep,
				R: '[ "$(unset -f grep; command -v grep)" = /usr/bin/grep ] || return 1; _r=1',
				NOPATH: '_O=.$_n',
				LINK: '[ ! -L "$_p" ] || return 1;',
				MISS: '[ -z "$_in" ] || continue;',
			}
		: {
				RG: ripgrep,
				R: 'return 1',
				// Without a path ripgrep counts a search that found no file to read as an error, and
				// says so; grep does not. So its messages are looked at first.
				NOPATH: `{ [ -z "$_s1" ] || return 1; exec </dev/null; ${ripgrep} --no-messages "$@"; _k=$?; [ $_k = 2 ] || exit $_k; _e=$(${ripgrep} "$@" 2>&1 >/dev/null); case $_e in 'rg: No files were searched'*) exit 1;; esac; printf '%s\\n' "$_e" >&2; exit 2; }`,
				LINK: '',
				MISS: '',
			}
}

/** Spelled out: a range such as `a-z` takes other letters in some languages. */
const LOW = 'abcdefghijklmnopqrstuvwxyz'
const UP = LOW.toUpperCase()

/** The function on one line, so a message about the command's own lines keeps their numbers low. */
export function fastGrepFunction(ripgrepPath: string, platform: NodeJS.Platform): string {
	const fill = fillIns(quoted(ripgrepPath), platform)
	return FAST_GREP.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.join(' ')
		.replaceAll('@{', '${')
		.replaceAll('%W%', '%UP%%LOW%0123456789_')
		.replaceAll('%LOW%', LOW)
		.replaceAll('%UP%', UP)
		.replace(/%([A-Z]+)%/g, (_, name: string) => fill[name] ?? '')
}

/** Whether a line may hold a recursive `grep`. A wrong yes costs nothing: the function hands the call on. */
function mayGrepRecursively(command: string): boolean {
	return (
		/\bgrep\b/.test(command) &&
		/(?:^|\s)-(?:[A-Za-z]*[rR]|-(?:dereference-)?recursive\b)/.test(command)
	)
}

export interface FastGrepHost {
	readonly shell?: CommandShell
	readonly platform?: NodeJS.Platform
	/** The bundled program's path; undefined for a machine without it. Looked up when left out. */
	readonly ripgrep?: string | undefined
}

/** The shells the function is written for and tested in. */
const FUNCTION_SHELLS = /(?:^|\/)(?:ba|da)?sh$/

/** The ripgrep that answers a recursive `grep` in this host's shell, or undefined where grep itself does. */
function answeringRipgrep(host: FastGrepHost): string | undefined {
	const shell = host.shell ?? hostCommandShell()
	if (shell.path === undefined || shell.windows === true || shell.powershell === true) {
		return undefined
	}
	if (!FUNCTION_SHELLS.test(shell.path)) return undefined
	if ('ripgrep' in host) return host.ripgrep
	const found = bundledRipgrep()
	return found.found ? found.path : undefined
}

/** Whether a recursive `grep` typed in this host's shell is answered by ripgrep. */
export function hasFastGrep(host: FastGrepHost = {}): boolean {
	return answeringRipgrep(host) !== undefined
}

/** `command` as the host's shell should run it: with the function in front when it may be used. */
export function withFastGrep(command: string, host: FastGrepHost = {}): string {
	if (!mayGrepRecursively(command)) return command
	const ripgrep = answeringRipgrep(host)
	return ripgrep === undefined
		? command
		: `${fastGrepFunction(ripgrep, host.platform ?? process.platform)}\n${command}`
}
