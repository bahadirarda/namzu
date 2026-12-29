/**
 * The Python the Linux accessibility route runs: one request in on stdin
 * (JSON), one reply out on stdout (JSON), through `python3 -I -c`. It binds
 * AT-SPI with PyGObject (`gir1.2-atspi-2.0`, which the GNOME and KDE
 * accessibility stacks already ship), so nothing is installed by Namzu and no
 * native code is built. Requests: `windows`, `tree`, `act`, `active`, `fields`.
 *
 * It sends no keyboard or mouse input: an accessibility action, a text
 * replacement and a focus request go to the application over the session
 * bus, so the person's pointer and keys are never used.
 *
 * Everything the TypeScript side reads is parsed by `parse.ts`; the shapes
 * are pinned there by recorded dumps in `src/__tests__/fixtures/atspi`.
 */
export const ATSPI_SCRIPT = String.raw`
import sys, json, time
try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
except Exception as e:
    print(json.dumps({'ok': False, 'error': 'no_atspi', 'detail': str(e)}))
    sys.exit(0)

WINDOW_ROLES = set()
for name in ('FRAME', 'WINDOW', 'DIALOG', 'FILE_CHOOSER', 'ALERT'):
    r = getattr(Atspi.Role, name, None)
    if r is not None:
        WINDOW_ROLES.add(r)

STATE_NAMES = ['ENABLED', 'SENSITIVE', 'FOCUSED', 'FOCUSABLE', 'SELECTED', 'CHECKED', 'EXPANDED',
               'COLLAPSED', 'EXPANDABLE', 'SHOWING', 'EDITABLE', 'ACTIVE', 'ICONIFIED', 'PRESSED',
               'READ_ONLY', 'MODAL', 'INDETERMINATE']
STATES = [(n.lower(), getattr(Atspi.StateType, n)) for n in STATE_NAMES if hasattr(Atspi.StateType, n)]

def safe(f, default=None):
    try:
        return f()
    except Exception:
        return default

def state_names(node):
    ss = safe(node.get_state_set)
    if ss is None:
        return []
    return [name for name, st in STATES if safe(lambda: ss.contains(st), False)]

def states_read(node):
    # None where a control that was acted on no longer answers for its state: that says nothing changed or not.
    ss = safe(node.get_state_set)
    if ss is None or safe(lambda: ss.contains(Atspi.StateType.DEFUNCT), True):
        return None
    return state_names(node) or None

def states_after_toggle(node, before):
    # A switch that changes slowly is read again, never pressed again, until it stands otherwise, for about a second.
    def stands(states):
        return ('checked' in states, 'pressed' in states, 'indeterminate' in states)
    now = states_read(node)
    until = time.monotonic() + 1.1
    while before is not None and now is not None and stands(now) == stands(before) and time.monotonic() < until:
        time.sleep(0.1)
        safe(lambda: node.clear_cache_single())
        now = states_read(node)
    return now

def bounds_of(node):
    comp = safe(node.get_component_iface)
    if comp is None:
        return None
    r = safe(lambda: comp.get_extents(Atspi.CoordType.SCREEN))
    if r is None:
        return None
    return [r.x, r.y, r.width, r.height]

def action_names(node):
    ai = safe(node.get_action_iface)
    if ai is None:
        return []
    n = safe(ai.get_n_actions, 0) or 0
    return [safe(lambda i=i: ai.get_action_name(i), '') for i in range(n)]

def text_of(node):
    ti = safe(node.get_text_iface)
    if ti is None:
        return None
    n = safe(ti.get_character_count)
    if n is None:
        return None
    if n <= 0:
        return ''
    return safe(lambda: Atspi.Text.get_text(ti, 0, min(n, 2000)))

def value_of(node):
    t = text_of(node)
    if t is not None:
        return t
    vi = safe(node.get_value_iface)
    if vi is not None:
        v = safe(lambda: Atspi.Value.get_current_value(vi))
        return None if v is None else str(v)
    return None

def ifaces_of(node):
    out = []
    for letter, getter in (('a', 'get_action_iface'), ('t', 'get_text_iface'), ('e', 'get_editable_text_iface'),
                           ('v', 'get_value_iface'), ('s', 'get_selection_iface'), ('c', 'get_component_iface')):
        if safe(getattr(node, getter)) is not None:
            out.append(letter)
    return out

def child_count(node):
    return safe(node.get_child_count, 0) or 0

def child_at(node, i):
    return safe(lambda: node.get_child_at_index(i))

def window_list():
    desktop = Atspi.get_desktop(0)
    out = []
    for ai in range(child_count(desktop)):
        app = child_at(desktop, ai)
        if app is None:
            continue
        app_name = safe(app.get_name, '') or ''
        pid = safe(app.get_process_id, 0) or 0
        for wi in range(child_count(app)):
            win = child_at(app, wi)
            if win is None or safe(win.get_role) not in WINDOW_ROLES:
                continue
            states = state_names(win)
            out.append({'id': '%d:%d:%d' % (ai, wi, pid), 'title': safe(win.get_name, '') or '',
                        'app': app_name, 'pid': pid, 'bounds': bounds_of(win),
                        'active': 'active' in states, 'iconified': 'iconified' in states})
    return out

def resolve_window(window_id, title=None):
    parts = window_id.split(':')
    if len(parts) != 3:
        return None
    desktop = Atspi.get_desktop(0)
    app = child_at(desktop, int(parts[0]))
    if app is None or (safe(app.get_process_id, 0) or 0) != int(parts[2]):
        return None
    win = child_at(app, int(parts[1]))
    if win is None or safe(win.get_role) not in WINDOW_ROLES:
        return None
    if title is not None and (safe(win.get_name, '') or '') != title:
        return None
    return win

def walk_to(root, path):
    node = root
    for i in path:
        node = child_at(node, i)
        if node is None:
            return None
    return node

def describe(node, path, depth, budget, max_depth, only_showing):
    budget['n'] += 1
    d = {'path': path, 'role': safe(node.get_role_name, '') or '', 'name': safe(node.get_name, '') or '',
         'value': value_of(node), 'states': state_names(node), 'actions': action_names(node),
         'ifaces': ifaces_of(node), 'bounds': bounds_of(node), 'children': [], 'hidden': 0}
    n = child_count(node)
    if depth >= max_depth:
        d['hidden'] = n
        return d
    for i in range(n):
        if budget['n'] >= budget['max']:
            d['hidden'] = n - i
            budget['truncated'] = True
            break
        child = child_at(node, i)
        if child is None:
            continue
        if only_showing and 'showing' not in state_names(child):
            continue
        d['children'].append(describe(child, path + [i], depth + 1, budget, max_depth, only_showing))
    return d

def do_tree(req):
    win = resolve_window(req['window'], req.get('title'))
    if win is None:
        return {'ok': False, 'error': 'gone'}
    start = win
    base = []
    if req.get('root') is not None:
        base = req['root']
        start = walk_to(win, base)
        if start is None:
            return {'ok': False, 'error': 'gone'}
    budget = {'n': 0, 'max': int(req.get('maxNodes', 800)), 'truncated': False}
    root = describe(start, base, 0, budget, int(req.get('maxDepth', 16)), True)
    return {'ok': True, 'title': safe(win.get_name, '') or '', 'pid': safe(win.get_process_id, 0) or 0,
            'root': root, 'nodes': budget['n'], 'truncated': budget['truncated']}

def find_again(win, role, name):
    found = []
    stack = [(win, [])]
    seen = 0
    while stack and seen < 4000:
        node, path = stack.pop()
        seen += 1
        if (safe(node.get_role_name, '') or '') == role and (safe(node.get_name, '') or '') == name:
            found.append(path)
        for i in range(child_count(node)):
            c = child_at(node, i)
            if c is not None:
                stack.append((c, path + [i]))
    return found

# Set once a call that acts has been made: a failure after that is not one that came before anything was sent.
ACTED = False

def attempt(call):
    # True: done. False: the application answered that it did not. None: the call did not come back
    # (a late or busy application), so it is not known whether it acted.
    global ACTED
    ACTED = True
    try:
        return bool(call())
    except Exception:
        return None

def first_action(names, wanted):
    for w in wanted:
        for i, n in enumerate(names):
            if n.lower() == w:
                return i
    return None

def do_act(req):
    win = resolve_window(req['window'], req.get('title'))
    if win is None:
        return {'ok': False, 'error': 'gone'}
    node = walk_to(win, req['path'])
    if node is None or (safe(node.get_role_name, '') or '') != req['role'] or (safe(node.get_name, '') or '') != req['name']:
        found = find_again(win, req['role'], req['name'])
        if len(found) == 0:
            return {'ok': True, 'done': False, 'code': 'STALE_REF', 'detail': 'the control is no longer in the window'}
        if len(found) > 1:
            return {'ok': True, 'done': False, 'code': 'AMBIGUOUS_TARGET', 'detail': 'several controls fit'}
        node = walk_to(win, found[0])
    action = req['action']
    before = value_of(node)
    states_before = states_read(node)
    via = None
    done = False
    names = action_names(node)
    if action == 'invoke':
        i = first_action(names, ['click', 'press', 'activate', 'invoke', 'open', 'jump'])
        if i is None and len(names) == 1:
            i = 0
        if i is not None:
            done = attempt(lambda: node.get_action_iface().do_action(i))
            via = 'action:' + names[i]
    elif action == 'toggle':
        i = first_action(names, ['toggle', 'check', 'uncheck', 'click', 'press', 'activate'])
        if i is not None:
            done = attempt(lambda: node.get_action_iface().do_action(i))
            via = 'action:' + names[i]
    elif action in ('expand', 'collapse'):
        i = first_action(names, [action, 'expand or contract', 'expand', 'toggle'] if action == 'expand' else [action, 'expand or contract', 'contract', 'toggle'])
        if i is not None:
            done = attempt(lambda: node.get_action_iface().do_action(i))
            via = 'action:' + names[i]
    elif action == 'select':
        parent = safe(node.get_parent)
        si = safe(parent.get_selection_iface) if parent is not None else None
        idx = safe(node.get_index_in_parent)
        if si is not None and idx is not None:
            done = attempt(lambda: si.select_child(idx))
            via = 'selection'
        else:
            i = first_action(names, ['select', 'click', 'press', 'activate'])
            if i is not None:
                done = attempt(lambda: node.get_action_iface().do_action(i))
                via = 'action:' + names[i]
    elif action == 'focus':
        ci = safe(node.get_component_iface)
        if ci is not None:
            done = attempt(lambda: ci.grab_focus())
            via = 'focus'
    elif action == 'set_value':
        ei = safe(node.get_editable_text_iface)
        if ei is not None:
            done = attempt(lambda: ei.set_text_contents(req.get('value', '')))
            via = 'editable_text'
        else:
            vi = safe(node.get_value_iface)
            if vi is not None:
                number = safe(lambda: float(req.get('value', '')))
                if number is not None:
                    done = attempt(lambda: vi.set_current_value(number))
                    via = 'value'
    elif action == 'scroll_into_view':
        ci = safe(node.get_component_iface)
        if ci is not None:
            done = attempt(lambda: ci.scroll_to(Atspi.ScrollType.ANYWHERE))
            via = 'scroll_to'
    if via is None:
        return {'ok': True, 'done': False, 'detail': 'the control offers no way to ' + action.replace('_', ' ')}
    if done is None:
        return {'ok': True, 'done': False, 'unknown': True, 'via': via}
    states_after = states_after_toggle(node, states_before) if done and action == 'toggle' else states_read(node)
    return {'ok': True, 'done': done, 'via': via, 'before': before, 'after': value_of(node),
            'statesBefore': states_before, 'statesAfter': states_after}

# The most controls one look for password fields reads, over all its windows, and how long it takes.
FIELD_NODES = 8000
FIELD_CHILDREN = 1000
FIELD_SECONDS = 5.0

def fields_of(win, budget, stop_at_focus):
    # Which controls of a window have the keyboard, and where its password fields are. A control
    # inside a password field is one: some toolkits focus a text inside the field. A control with
    # the keyboard whose inside was not all read is given as None: a password field there may be
    # the one the keys go to.
    focused = []
    passwords = []
    complete = True
    # The controls with the keyboard under which something was left unread.
    cut = set()
    stack = [(win, False, ())]
    while stack:
        if budget['n'] >= FIELD_NODES or time.monotonic() > budget['until']:
            complete = False
            for _node, _inside, holders in stack:
                cut.update(holders)
            break
        node, inside, holders = stack.pop()
        budget['n'] += 1
        states = safe(node.get_state_set)
        role = safe(node.get_role)
        if states is None or role is None:
            complete = False
            cut.update(holders)
            continue
        password = inside or role == Atspi.Role.PASSWORD_TEXT
        if role == Atspi.Role.PASSWORD_TEXT:
            passwords.append(bounds_of(node))
        n = safe(node.get_child_count)
        if safe(lambda: states.contains(Atspi.StateType.FOCUSED), False):
            holders = holders + (len(focused),)
            focused.append(password)
            if stop_at_focus and (password or n == 0):
                break
        if n is None or n > FIELD_CHILDREN:
            complete = False
            cut.update(holders)
        for i in reversed(range(min(n or 0, FIELD_CHILDREN))):
            child = child_at(node, i)
            child_states = None if child is None else safe(child.get_state_set)
            if child_states is None:
                complete = False
                cut.update(holders)
            elif safe(lambda: child_states.contains(Atspi.StateType.SHOWING), False):
                stack.append((child, password, holders))
    focused = [None if i in cut and not secure else secure for i, secure in enumerate(focused)]
    return {'focused': focused, 'passwords': passwords, 'complete': complete}

def password_under(win, x, y):
    # What the window itself says is at a point, followed down to the last control it names: whether
    # that is a password field or inside one. None where it does not say.
    node = win
    for depth in range(64):
        role = safe(node.get_role)
        if role is None:
            return None
        if role == Atspi.Role.PASSWORD_TEXT:
            return True
        comp = safe(node.get_component_iface)
        inner = None if comp is None else \
            safe(lambda: comp.get_accessible_at_point(x, y, Atspi.CoordType.SCREEN))
        if inner is None or inner == node:
            return False if depth > 0 else None
        node = inner
    return None

def do_fields(req):
    # Without a point, the windows in front; with one, those and every window that says it is there.
    at = None if req.get('x') is None else (req['x'], req['y'])
    def there(w):
        b = w['bounds']
        return at is not None and not w['iconified'] and b is not None and \
            b[0] <= at[0] < b[0] + b[2] and b[1] <= at[1] < b[1] + b[3]
    listed = window_list()
    wanted = [w for w in listed if w['active'] or there(w)]
    # A desktop that says no window is in front: a press may land in any of them.
    if at is not None and not any(w['active'] for w in listed):
        wanted = [w for w in listed if not w['iconified']]
    budget = {'n': 0, 'until': time.monotonic() + FIELD_SECONDS}
    out = []
    for w in wanted:
        win = resolve_window(w['id'])
        read = {'focused': [], 'passwords': [], 'complete': False} if win is None else \
            fields_of(win, budget, at is None)
        # A field past where the walk stopped is asked for at the point itself.
        if at is not None and win is not None and not read['complete']:
            read['under'] = password_under(win, at[0], at[1])
        read.update({'active': w['active'], 'bounds': w['bounds']})
        out.append(read)
    return {'ok': True, 'windows': out}

def do_active(req):
    for w in window_list():
        if w['active']:
            return {'ok': True, 'pid': w['pid'], 'app': w['app']}
    return {'ok': True, 'pid': 0, 'app': ''}

try:
    req = json.loads(sys.stdin.read() or '{}')
    op = req.get('op')
    if op == 'windows':
        reply = {'ok': True, 'windows': window_list()}
    elif op == 'tree':
        reply = do_tree(req)
    elif op == 'act':
        reply = do_act(req)
    elif op == 'active':
        reply = do_active(req)
    elif op == 'fields':
        reply = do_fields(req)
    elif op == 'probe':
        reply = {'ok': True, 'apps': child_count(Atspi.get_desktop(0))}
    else:
        reply = {'ok': False, 'error': 'bad_request'}
except Exception as e:
    reply = {'ok': False, 'error': 'failed', 'detail': str(e)}
    if not ACTED:
        reply['sent'] = False
print(json.dumps(reply))
`
