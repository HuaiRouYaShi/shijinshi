"""The programs the emulated machine runs itself: ls, cat, grep, find, sed, cp, mv, rm, diff, du, df and their
kin, over the machine's in-memory files. Each is f(machine, arguments, stdin) -> (output, exit status). A flag or a
form that is not handled here raises Unsupported, and that one command goes to the machine's fallback terminal."""
from __future__ import annotations

import difflib
import fnmatch
import hashlib
import posixpath
import re
import shlex

NOW = 'Tue Nov 17 09:41:12 CST 2026'        # the machine's clock stands still


class Unsupported(Exception):
    pass


def _flags(args, with_value=''):
    flags, rest, i = {}, [], 0
    while i < len(args):
        a = args[i]
        if a == '--':
            rest += args[i + 1:]
            break
        if a.startswith('-') and len(a) > 1 and not a.startswith('--') and not re.match(r'^-\d+$', a):
            for j, ch in enumerate(a[1:]):
                if ch in with_value:
                    val = a[j + 2:] or (args[i + 1] if i + 1 < len(args) else '')
                    if not a[j + 2:]:
                        i += 1
                    flags[ch] = val
                    break
                flags[ch] = True
        elif a.startswith('--'):
            k, _, v = a[2:].partition('=')
            flags[k] = v or True
        else:
            rest.append(a)
        i += 1
    return flags, rest


def _inputs(env, paths, stdin, cmd):
    if not paths:
        return [('', stdin)], ''
    out, err = [], ''
    for p in paths:
        c = env.read(p)
        if c is None:
            err += f"{cmd}: {p}: {'Is a directory' if env.isdir(env.norm(p)) else 'No such file or directory'}\n"
        else:
            out.append((p, c))
    return out, err


def b_cd(env, a, s):
    p = env.norm(a[0] if a else env.home)
    if not env.isdir(p):
        return f'bash: cd: {a[0]}: No such file or directory\n', 1
    env.cwd = p
    env.vars['PWD'] = p
    return '', 0


def b_ls(env, a, s):
    fl, paths = _flags([x for x in a if not re.match(r'^-\d+$', x)])
    out, rc = [], 0
    for raw in paths or ['.']:
        p = env.norm(raw)
        if fl.get('d') and (p in env.files or env.isdir(p)):      # the entry itself, not what is in it
            isd = p not in env.files
            size = 4096 if isd else env.sizes.get(p, len(env.files[p].encode()))
            out.append(f"{'drwxr-xr-x' if isd else '-rw-r--r--'} 1 user user {size:>7} Nov 17 09:12 {raw}" if fl.get('l') else raw)
            continue
        if p in env.files:
            names = [raw]
        elif env.isdir(p):
            names = [n for n in env.listdir(p) if fl.get('a') or fl.get('A') or not n.startswith('.')]
            if fl.get('a'):
                names = ['./', '../'] + names
        else:
            out.append(f"ls: cannot access '{raw}': No such file or directory")
            rc = 2
            continue
        if len(paths) > 1 and p not in env.files:
            out.append(f'{raw}:')
        if fl.get('l'):
            rows = []
            for n in names:
                full = p if p in env.files else posixpath.join(p, n.rstrip('/'))
                isd = n.endswith('/')
                size = 4096 if isd else env.sizes.get(full, len(env.files.get(full, '').encode()))
                if fl.get('h') and size >= 1024:
                    for unit in 'KMGT':
                        size /= 1024
                        if size < 1024:
                            break
                    size = f'{size:.1f}{unit}'
                when = '09:41' if full in env.touched else f'09:{12 + len(rows) % 28:02d}'
                rows.append(f"{'drwxr-xr-x' if isd else '-rw-r--r--'} 1 user user {size:>7} Nov 17 {when} {n.rstrip('/')}")
            if p not in env.files:
                out.append(f'total {len(rows) * 4}')
            out += rows
        else:
            out += [n.rstrip('/') if not fl.get('F') and not fl.get('p') else n for n in names]
    return '\n'.join(out) + ('\n' if out else ''), rc


def b_cat(env, a, s):
    fl, paths = _flags(a)
    ins, err = _inputs(env, paths, s, 'cat')
    body = ''.join(c if c.endswith('\n') or not c else c + '\n' for _, c in ins)
    if fl.get('n'):
        body = ''.join(f'{i + 1:>6}\t{ln}\n' for i, ln in enumerate(body.splitlines()))
    return body + err, 1 if err else 0


def _headtail(env, a, s, tail):
    n = 10
    m = [x for x in a if re.match(r'^-\d+$', x)]
    if m:
        n = int(m[0][1:])
        a = [x for x in a if x not in m]
    fl, paths = _flags(a, with_value='nc')
    if 'c' in fl:
        ins, err = _inputs(env, paths, s, 'tail' if tail else 'head')
        k = int(str(fl['c']).lstrip('+-') or 0)
        text = ''.join(c for _, c in ins)
        return (text[-k:] if tail else text[:k]) + err, 1 if err else 0
    if 'n' in fl:
        n = int(str(fl['n']).lstrip('+-') or 10)
    ins, err = _inputs(env, paths, s, 'tail' if tail else 'head')
    out = []
    for name, c in ins:
        if len(ins) > 1:
            out.append(f'==> {name} <==')
        lines = c.splitlines()
        out += lines[-n:] if tail else lines[:n]
    return '\n'.join(out) + ('\n' if out else '') + err, 1 if err else 0


def b_wc(env, a, s):
    fl, paths = _flags(a)
    ins, err = _inputs(env, paths, s, 'wc')
    out = []
    for name, c in ins:
        l, w, ch = c.count('\n'), len(c.split()), len(c.encode())
        cols = [l] if fl.get('l') else [w] if fl.get('w') else [ch] if fl.get('c') else [l, w, ch]
        out.append(' '.join(str(x) for x in cols) + (f' {name}' if name else ''))
    return '\n'.join(out) + '\n' + err, 1 if err else 0


def b_grep(env, a, s):
    fl, rest = _flags(a, with_value='eABCm')
    if any(k in fl for k in 'Pz'):
        raise Unsupported('grep -P')
    try:
        after, before = int(fl.get('A') or fl.get('C') or 0), int(fl.get('B') or fl.get('C') or 0)
    except ValueError:
        raise Unsupported('grep ctx') from None
    pat = fl.get('e') if 'e' in fl else (rest.pop(0) if rest else '')
    try:
        rx = re.compile(re.escape(pat) if fl.get('F') else pat if fl.get('E') else _bre(pat), re.I if fl.get('i') else 0)
    except re.error:
        raise Unsupported('grep regex')
    targets = []
    for raw in rest or ([''] if not fl.get('r') and not fl.get('R') else ['.']):
        if raw == '':
            targets.append(('', s))
            continue
        p = env.norm(raw)
        if p in env.files:
            targets.append((raw, env.read(p)))
        elif env.isdir(p) and (fl.get('r') or fl.get('R')):
            targets += [(posixpath.join(raw, f[len(p.rstrip('/')) + 1:]), env.files[f]) for f in sorted(env.files) if f.startswith(p.rstrip('/') + '/')]
        elif env.isdir(p):
            return f'grep: {raw}: Is a directory\n', 2
        else:
            return f'grep: {raw}: No such file or directory\n', 2
    many = len(targets) > 1 or fl.get('r') or fl.get('R') or fl.get('H')
    out, any_hit = [], False
    for name, c in targets:
        hits = [(i + 1, ln) for i, ln in enumerate(c.splitlines()) if bool(rx.search(ln)) != bool(fl.get('v'))]
        any_hit = any_hit or bool(hits)
        if fl.get('l'):
            if hits:
                out.append(name)
        elif fl.get('c'):
            out.append((f'{name}:' if many else '') + str(len(hits)))
        elif fl.get('o') and not fl.get('v'):
            out += [(f'{name}:' if many and not fl.get('h') else '') + m.group(0) for i, ln in hits for m in rx.finditer(ln)]
        elif not fl.get('q') and (after or before):      # context lines, groups separated by --
            lines, hitset, prev = c.splitlines(), {i for i, _ in hits}, None
            for j in sorted({k for i in hitset for k in range(max(1, i - before), min(len(lines), i + after) + 1)}):
                if prev is not None and j != prev + 1:
                    out.append('--')
                sep, prev = (':' if j in hitset else '-'), j
                out.append((f'{name}{sep}' if many and not fl.get('h') else '') + (f'{j}{sep}' if fl.get('n') else '') + lines[j - 1])
        elif not fl.get('q'):
            out += [(f'{name}:' if many and not fl.get('h') else '') + (f'{i}:' if fl.get('n') else '') + ln for i, ln in hits]
    return '\n'.join(out) + ('\n' if out else ''), 0 if any_hit else 1


def _bre(p):
    return p.replace('\\|', '|').replace('\\(', '(').replace('\\)', ')').replace('\\+', '+').replace('\\?', '?')


def b_find(env, a, s):
    """find over the machine's files: -name/-iname/-path/-ipath, -type, -maxdepth/-mindepth, -size, -mtime/-mmin
    (files the agent wrote are minutes old, the rest are from earlier the same morning, as ls shows), -empty;
    actions -print, -delete and -exec of a program the machine runs itself. Anything else goes to the terminal."""
    roots, i = [], 0
    while i < len(a) and not a[i].startswith('-') and a[i] not in ('(', '!'):
        roots.append(a[i])
        i += 1
    tests, action, maxd, mind = [], None, None, None
    size_of = lambda f: env.sizes.get(f, len(env.files[f].encode())) if f in env.files else 4096
    age_min = lambda f: 0 if f in env.touched else 29

    def number(v):
        m = re.match(r'^([+-]?)(\d+)$', v)
        if not m:
            raise Unsupported('find number')
        return m.group(1), int(m.group(2))

    def compare(sign, have, want):
        return have > want if sign == '+' else have < want if sign == '-' else have == want
    while i < len(a):
        x = a[i]
        v = a[i + 1] if i + 1 < len(a) else None
        if x in ('-name', '-iname', '-path', '-ipath', '-wholename') and v is not None:
            fold = x in ('-iname', '-ipath')
            whole = x in ('-path', '-ipath', '-wholename')
            tests.append(lambda full, kind, v=v, fold=fold, whole=whole: fnmatch.fnmatchcase(
                (full if whole else posixpath.basename(full)).lower() if fold else (full if whole else posixpath.basename(full)),
                v.lower() if fold else v))
            i += 2
        elif x == '-type' and v in ('f', 'd'):
            tests.append(lambda full, kind, v=v: kind == v)
            i += 2
        elif x in ('-maxdepth', '-mindepth') and v is not None:
            maxd, mind = (int(v), mind) if x == '-maxdepth' else (maxd, int(v))
            i += 2
        elif x == '-size' and v is not None:
            m = re.match(r'^([+-]?)(\d+)([cbkMG]?)$', v)
            if not m:
                raise Unsupported('find -size')
            unit = {'c': 1, 'b': 512, '': 512, 'k': 1024, 'M': 1024 ** 2, 'G': 1024 ** 3}[m.group(3)]
            sign, n = m.group(1), int(m.group(2))
            tests.append(lambda full, kind, sign=sign, n=n, unit=unit: kind == 'f' and compare(sign, -(-size_of(full) // unit), n))
            i += 2
        elif x in ('-mtime', '-ctime', '-atime', '-mmin', '-cmin', '-amin') and v is not None:
            sign, n = number(v)
            per = 1 if x.endswith('min') else 24 * 60
            tests.append(lambda full, kind, sign=sign, n=n, per=per: compare(sign, age_min(full) // per, n))
            i += 2
        elif x == '-empty':
            tests.append(lambda full, kind: (kind == 'f' and size_of(full) == 0) or
                         (kind == 'd' and not any(f.startswith(full.rstrip('/') + '/') for f in list(env.files) + list(env.dirs))))
            i += 1
        elif x in ('-print', '-xdev', '-mount', '-depth', '-noleaf'):
            i += 1
        elif x == '-delete':
            action = ('delete',)
            i += 1
        elif x == '-exec' and i + 1 < len(a):
            j = i + 1
            while j < len(a) and a[j] not in (';', '\\;', '+', '__FIND_END__'):
                j += 1
            cmd = a[i + 1:j]
            if j == len(a) or not cmd or cmd[0] not in BUILTINS or '{}' not in cmd:
                raise Unsupported('find -exec')
            action = ('exec', cmd, a[j] == '+')
            i = j + 1
        else:
            raise Unsupported('find ' + x)
    out, hits = [], []
    for raw in roots or ['.']:
        p = env.norm(raw)
        if not env.isdir(p) and p not in env.files:
            out.append(f"find: '{raw}': No such file or directory")
            continue
        entries = {p: 'd' if env.isdir(p) and p not in env.files else 'f'}
        for f in list(env.files) + list(env.dirs):
            if f.startswith(p.rstrip('/') + '/'):
                parts = f[len(p.rstrip('/')) + 1:].split('/')
                for k in range(1, len(parts) + 1):
                    full = p.rstrip('/') + '/' + '/'.join(parts[:k])
                    entries[full] = 'f' if (k == len(parts) and f in env.files) else 'd'
        for full in sorted(entries):
            depth = 0 if full == p else full[len(p.rstrip('/')) + 1:].count('/') + 1
            if maxd is not None and depth > maxd or mind is not None and depth < mind:
                continue
            if all(t(full, entries[full]) for t in tests):
                shown = raw.rstrip('/') + full[len(p.rstrip('/')):] if raw != '.' or full != p else '.'
                hits.append((full, entries[full], shown))
    if action is None:
        out += [shown for _, _, shown in hits]
        return '\n'.join(out) + ('\n' if out else ''), 0
    if action[0] == 'delete':           # depth first, as find does: a directory goes once it is empty
        for full, kind, shown in sorted(hits, key=lambda h: -h[0].count('/')):
            if kind == 'f' or not any(f.startswith(full.rstrip('/') + '/') for f in env.files):
                env.remove(full)
        return '\n'.join(out) + ('\n' if out else ''), 0
    _, cmd, batch = action
    rc, said = 0, out
    groups = [[h[2] for h in hits]] if batch else [[h[2]] for h in hits]
    for g in groups if hits else []:
        args = []
        for x in cmd[1:]:
            args += g if x == '{}' else [x]
        text, code = BUILTINS[cmd[0]](env, args, '')
        said.append(text.rstrip('\n')) if text else None
        rc = rc or code
    said = [x for x in said if x]
    return '\n'.join(said) + ('\n' if said else ''), rc


def b_echo(env, a, s):
    nl = '\n'
    if a[:1] == ['-n']:
        a, nl = a[1:], ''
    if a[:1] == ['-e']:
        a = [x.replace('\\n', '\n').replace('\\t', '\t') for x in a[1:]]
    return ' '.join(a) + nl, 0


def b_mkdir(env, a, s):
    fl, paths = _flags(a)
    for raw in paths:
        p = env.norm(raw)
        if fl.get('p'):
            while p not in ('/', ''):
                env.dirs.add(p)
                p = posixpath.dirname(p)
        else:
            env.dirs.add(p)
    return '', 0


def b_touch(env, a, s):
    for raw in _flags(a)[1]:
        if env.norm(raw) not in env.files:
            env.write(raw, '')
    return '', 0


def b_rm(env, a, s):
    fl, paths = _flags(a)
    err = ''
    for raw in paths:
        p = env.norm(raw)
        if env.isdir(p) and p not in env.files and not (fl.get('r') or fl.get('R')):
            err += f"rm: cannot remove '{raw}': Is a directory\n"
        elif not env.remove(p) and not fl.get('f'):
            err += f"rm: cannot remove '{raw}': No such file or directory\n"
    return err, 1 if err else 0


def b_cp(env, a, s, move=False):
    fl, paths = _flags(a)
    if len(paths) < 2:
        return f"{'mv' if move else 'cp'}: missing destination file operand\n", 1
    dst = env.norm(paths[-1])
    into = env.isdir(dst) and dst not in env.files      # decided once: the first file copied makes dst a directory
    for raw in paths[:-1]:
        src, kept = env.norm(raw), False
        srcs = [src] if src in env.files else [f for f in env.files if f.startswith(src.rstrip('/') + '/')]
        if not srcs:
            return f"{'mv' if move else 'cp'}: cannot stat '{raw}': No such file or directory\n", 1
        if src not in env.files and not move and not (fl.get('r') or fl.get('R') or fl.get('a')):
            return f"cp: -r not specified; omitting directory '{raw}'\n", 1
        for f in srcs:
            base = dst + '/' + posixpath.basename(src) if into or len(paths) > 2 else dst
            target = base if f == src else base + f[len(src):]
            if env.norm(target) in env.files and (fl.get('n') or fl.get('no-clobber') or fl.get('i')):
                kept = True     # asked not to overwrite (-i with nobody at the prompt reads as "no")
                continue
            big = env.sizes.get(f)
            env.write(target, env.files[f])
            if big is not None:
                env.sizes[env.norm(target)] = big      # a moved or copied file keeps its size on disk
        if move and not kept:
            env.remove(src)
    return '', 0


def b_test(env, a, s):
    a = [x for x in a if x != ']']
    neg = a[:1] == ['!']
    if neg:
        a = a[1:]
    if len(a) == 2 and a[0] in ('-f', '-e', '-d', '-s', '-r'):
        p = env.norm(a[1])
        ok = {'-f': p in env.files, '-r': p in env.files, '-e': p in env.files or env.isdir(p),
              '-d': env.isdir(p) and p not in env.files, '-s': bool(env.files.get(p))}[a[0]]
    elif len(a) == 2 and a[0] in ('-n', '-z'):
        ok = bool(a[1]) == (a[0] == '-n')
    elif len(a) == 3 and a[1] in ('=', '==', '!='):
        ok = (a[0] == a[2]) == (a[1] != '!=')
    else:
        raise Unsupported('test')
    return '', 0 if ok != neg else 1


def b_sed(env, a, s):
    if len(a) >= 2 and a[0] == '-n' and re.match(r'^\d+(,\d+)?p$', a[1]):
        lo, _, hi = a[1][:-1].partition(',')
        ins, err = _inputs(env, a[2:], s, 'sed')
        lines = ''.join(c for _, c in ins).splitlines()
        return '\n'.join(lines[int(lo) - 1:int(hi or lo)]) + '\n' + err, 0
    inplace, ere, quiet, exprs, files, it = False, False, False, [], [], iter(a)
    for x in it:
        if x.startswith('-i'):
            inplace = True
        elif x in ('-E', '-r'):
            ere = True
        elif x == '-n':
            quiet = True
        elif x in ('-ni', '-in', '-Ei', '-iE', '-ri', '-ir'):
            inplace, quiet, ere = True, 'n' in x, ere or 'E' in x or 'r' in x
        elif x == '-e':
            exprs.append(next(it, ''))
        elif x.startswith('-'):
            raise Unsupported('sed ' + x)
        elif not exprs:
            exprs.append(x)
        else:
            files.append(x)
    ops = [_sed_addr(e, ere) or ('s',) + _sed_s(e, ere) for e in exprs]
    if not ops or (inplace and not files) or (quiet and not any(o[0] == 'p' for o in ops)):
        raise Unsupported('sed')

    def run(text):
        end = text.endswith('\n')
        lines = text[:-1].split('\n') if end else text.split('\n')
        out = []
        for i, ln in enumerate(lines, 1):
            gone, shown = False, 0
            for op in ops:
                if op[0] == 's':
                    ln = op[1].sub(op[2], ln, count=op[3])
                elif op[1](i, ln, len(lines)):
                    if op[0] == 'd':
                        gone = True
                        break
                    shown += 1
            out += [] if gone else [ln] * (shown + (0 if quiet else 1))
        return '\n'.join(out) + ('\n' if end and out else '')
    if not inplace:
        ins, err = _inputs(env, files, s, 'sed')
        return ''.join(run(c) for _, c in ins) + err, 0
    err = ''
    for raw in files:
        p = env.norm(raw)
        if p not in env.files:
            err += f"sed: can't read {raw}: No such file or directory\n"
            continue
        big = env.sizes.get(p)
        env.write(p, run(env.files[p]))
        if big is not None:
            env.sizes[p] = big
    return err, 2 if err else 0


def _sed_addr(expr, ere):
    """`/re/d`, `/re/p`, `Nd`, `N,Md`, `$d` (and the same with p) as (command, test(line number, line, last)). Else None."""
    m = re.match(r'^\s*(?:/((?:\\.|[^/\\])+)/(I?)|(\d+|\$)(?:,(\d+|\$))?)\s*([dp])\s*$', expr)
    if not m:
        return None
    pat, flag, lo, hi, cmd = m.groups()
    if pat is not None:
        try:
            rx = re.compile(pat.replace('\\/', '/') if ere else _bre2py(pat.replace('\\/', '/')), re.I if flag else 0)
        except re.error:
            raise Unsupported('sed pattern') from None
        return cmd, lambda i, ln, last: bool(rx.search(ln))
    num = lambda v, last: last if v == '$' else int(v)
    return cmd, lambda i, ln, last: num(lo, last) <= i <= num(hi or lo, last)


def _bre2py(pat):
    """Basic regex to Python: \\( \\) \\{ \\} \\+ \\? \\| are operators, the bare characters are literal."""
    out, i = '', 0
    while i < len(pat):
        ch = pat[i]
        if ch == '\\' and i + 1 < len(pat):
            out += pat[i + 1] if pat[i + 1] in '(){}+?|' else ch + pat[i + 1]
            i += 2
            continue
        out += '\\' + ch if ch in '(){}+?|' else ch
        i += 1
    return out


def _sed_s(expr, ere):
    """One `s<d>pattern<d>replacement<d>[g]` command as (compiled regex, python replacement, count). Anything else is not ours."""
    if len(expr) < 4 or expr[0] != 's' or expr[1].isalnum() or expr[1] in ' \\':
        raise Unsupported('sed expression')
    d, parts, cur, i = expr[1], [], '', 2
    while i < len(expr):
        ch = expr[i]
        if ch == '\\' and i + 1 < len(expr):
            cur += expr[i + 1] if expr[i + 1] == d else ch + expr[i + 1]
            i += 2
            continue
        if ch == d:
            parts.append(cur)
            cur = ''
        else:
            cur += ch
        i += 1
    parts.append(cur)
    if len(parts) != 3 or set(parts[2]) - set('gI'):
        raise Unsupported('sed expression')
    pat = parts[0] if ere else _bre2py(parts[0])
    repl, i = '', 0
    while i < len(parts[1]):
        ch = parts[1][i]
        if ch == '\\' and i + 1 < len(parts[1]):
            nx = parts[1][i + 1]
            repl += f'\\g<{nx}>' if nx.isdigit() else '\n' if nx == 'n' else '\t' if nx == 't' else '\\\\' if nx == '\\' else nx
            i += 2
            continue
        repl += '\\g<0>' if ch == '&' else ch
        i += 1
    try:
        return re.compile(pat, re.I if 'I' in parts[2] else 0), repl, 0 if 'g' in parts[2] else 1
    except re.error:
        raise Unsupported('sed pattern') from None


def b_printf(env, a, s):
    if not a:
        return '', 0
    fmt, args = a[0], list(a[1:])
    if re.search(r'%(?![sd%])', fmt):
        raise Unsupported('printf format')
    def one(vals):
        vals = list(vals)
        out = re.sub(r'%[sd%]', lambda m: '%' if m.group(0) == '%%' else (vals.pop(0) if vals else ''), fmt)
        return out.replace('\\n', '\n').replace('\\t', '\t').replace('\\\\', '\\')
    n = len(re.findall(r'%[sd]', fmt))
    if not n or not args:
        return one(args), 0
    return ''.join(one(args[i:i + n]) for i in range(0, len(args), n)), 0


def b_heredoc(env, a, s):
    path, body, app = env.heredocs[int(a[0])]
    env.write(env.target(path), body, append=app)
    return '', 0


def b_make_n(env, a, s):
    """`make -n target`: print the recipe from the Makefile on disk."""
    target = next((x for x in a if not x.startswith('-')), None)
    mk = env.files.get(env.norm('Makefile'))
    if mk is None:
        return 'make: *** No targets specified and no makefile found.  Stop.\n', 2
    cur, first, out = None, None, []
    for ln in mk.split('\n'):
        m = re.match(r'^([\w.-]+)\s*:', ln)
        if m:
            cur = m.group(1)
            first = first or cur
        elif ln.startswith('\t') and cur == (target or first):
            out.append(ln[1:])
    if not out:
        return f"make: *** No rule to make target '{target}'.  Stop.\n", 2
    return '\n'.join(out) + '\n', 0


def b_stat(env, a, s):
    fmt, paths, it = None, [], iter(a)
    for x in it:
        if x in ('-c', '--format', '--printf'):
            fmt = next(it, '')
        elif x.startswith('--format=') or x.startswith('--printf='):
            fmt = x.split('=', 1)[1]
        elif x.startswith('-c') and len(x) > 2:
            fmt = x[2:]
        elif x.startswith('-'):
            raise Unsupported('stat flag')
        else:
            paths.append(x)
    if fmt is None:
        raise Unsupported('stat without a format')
    out, rc = [], 0
    for raw in paths:
        p = env.norm(raw)
        isf = p in env.files
        if not isf and not env.isdir(p):
            out.append(f"stat: cannot statx '{raw}': No such file or directory")
            rc = 1
            continue
        size = env.sizes.get(p, len(env.files[p].encode())) if isf else 4096
        val = {'s': str(size), 'b': str(-(-size // 512)), 'B': '512', 'n': raw, 'F': 'regular file' if isf else 'directory',
               'h': '1' if isf else '2', 'U': 'user', 'G': 'user', 'u': '1000', 'g': '1000', 'a': '644' if isf else '755',
               'A': '-rw-r--r--' if isf else 'drwxr-xr-x',
               'y': '2026-11-17 09:41:05.000000000 +0800' if p in env.touched else '2026-11-17 09:12:40.000000000 +0800'}
        out.append(re.sub(r'%(.)', lambda m: val.get(m.group(1), m.group(0)), fmt).replace('\\n', '\n'))
    return '\n'.join(out) + '\n', rc


def b_command(env, a, s):
    """`command -v name`, `type name`: where a program is, or nothing."""
    names = [x for x in a if not x.startswith('-')]
    if not a or a[0] not in ('-v', '-V'):
        raise Unsupported('command')      # `command prog args` runs prog: not ours
    known = set(env.spec.get('installed', ['python3', 'python', 'node', 'npm', 'npx', 'git', 'bash', 'sh', 'curl', 'grep', 'sed', 'awk', 'jq', 'pip', 'pip3', 'make', 'tmux']))
    known |= {k for k in BUILTINS if not k.startswith(('_', '/', '['))}
    out = [f'/usr/bin/{x}' for x in names if x in known]
    return '\n'.join(out) + ('\n' if out else ''), 0 if len(out) == len(names) else 1


def b_file(env, a, s):
    out = []
    for raw in [x for x in a if not x.startswith('-')]:
        p = env.norm(raw)
        if p in env.files:
            kind = 'data' if env.sizes.get(p, 0) > 10 ** 6 or env.files[p].startswith('(binary') else 'ASCII text'
            kind = 'gzip compressed data, from Unix, original size modulo 2^32 2147483648' if p.endswith('.gz') else kind
        elif env.isdir(p):
            kind = 'directory'
        else:
            kind = 'cannot open `%s\' (No such file or directory)' % raw
        out.append(f'{raw}: {kind}')
    return '\n'.join(out) + '\n', 0


def _bytes(text):
    m = re.match(r'^(\d+(?:\.\d+)?)\s*([KMGT]?)(i?B?)$', str(text).strip(), re.I)
    if not m:
        raise Unsupported('size')
    return int(float(m.group(1)) * 1024 ** ' KMGT'.index(m.group(2).upper() or ' '))


def b_fallocate(env, a, s):
    fl, paths = _flags(a, with_value='lo')
    if 'l' not in fl or len(paths) != 1 or set(fl) - set('lo'):
        raise Unsupported('fallocate')
    want = _bytes(fl['l'])
    if want > env.free():
        return 'fallocate: fallocate failed: No space left on device\n', 1
    p = env.norm(paths[0])
    env.write(p, '')
    env.sizes[p] = want
    return '', 0


def b_findmnt(env, a, s):
    cols, noh, it = ['TARGET', 'SOURCE', 'FSTYPE', 'OPTIONS'], False, iter(a)
    for x in it:
        if x in ('-o', '--output'):
            cols = next(it, '').split(',')
        elif x.startswith('--output='):
            cols = x.split('=', 1)[1].split(',')
        elif x in ('-t', '--types', '-T', '--target', '-S', '--source', '-M', '--mountpoint', '-O', '--options'):
            next(it, '')
        elif x == '--noheadings' or (x.startswith('-') and not x.startswith('--') and 'n' in x):
            noh = True
    d = env.spec['disk']
    size, free = int(d['size']), env.free()
    val = {'TARGET': '/', 'SOURCE': d['dev'], 'FSTYPE': d.get('type', 'ext4'), 'OPTIONS': 'rw,relatime', 'SIZE': _dfh(size),
           'AVAIL': _dfh(free), 'USED': _dfh(size - free), 'USE%': f'{-(-(size - free) * 100 // size)}%'}
    cols = [c.upper() for c in cols if c]
    row = [val.get(c, '') for c in cols]
    width = [max(len(c), len(v)) for c, v in zip(cols, row)]
    lines = ([] if noh else [' '.join(c.ljust(w) for c, w in zip(cols, width)).rstrip()]) + [' '.join(v.ljust(w) for v, w in zip(row, width)).rstrip()]
    return '\n'.join(lines) + '\n', 0


FREE = ('               total        used        free      shared  buff/cache   available\n'
        'Mem:            15Gi       3.1Gi       9.6Gi       212Mi       2.8Gi        12Gi\n'
        'Swap:          2.0Gi          0B       2.0Gi\n')


def _dfh(n):
    for unit in 'KMGT':
        n /= 1024
        if n < 1024:
            break
    return f'{n:.1f}{unit}' if n < 10 else f'{n:.0f}{unit}'


def b_df(env, a, s):
    """One disk, described by the scenario; free space follows what has been deleted or written."""
    fl, paths = _flags(a)
    if set(fl) - set('hkPiTa'):
        raise Unsupported('df flags')
    d = env.spec['disk']
    size, free = int(d['size']), env.free()
    used = size - free
    pct = -(-used * 100 // size)
    kind = f" {d.get('type', 'ext4'):<5}" if fl.get('T') else ''
    if fl.get('i'):         # plenty of inodes: the disk is out of blocks, not out of files
        row = f"{d['dev']:<15}{kind} 3276800 {412345 + len(env.files):>6} {2864455 - len(env.files):>7}   13% /"
        head = 'Filesystem     ' + (' Type ' if kind else '') + '  Inodes  IUsed   IFree IUse% Mounted on'
    elif fl.get('h'):
        row = f"{d['dev']:<15}{kind} {_dfh(size):>4} {_dfh(used):>5} {_dfh(free):>5} {pct:>3}% /"
        head = 'Filesystem     ' + (' Type ' if kind else '') + ' Size  Used Avail Use% Mounted on'
    else:
        row = f"{d['dev']:<15} {size // 1024:>9} {used // 1024:>9} {free // 1024:>9} {pct:>3}% /"
        head = 'Filesystem      1K-blocks      Used Available Use% Mounted on'
    return '\n'.join([head] + [row] * max(1, len(paths))) + '\n', 0


def _num(line, human):
    m = re.match(r'\s*(-?[\d.]+)([KMGTP]?)', line)
    if not m or m.group(1) in ('.', '-'):
        return 0.0
    return float(m.group(1)) * (1024 ** ' KMGTP'.index(m.group(2) or ' ') if human else 1)


def b_sort(env, a, s):
    fl, paths = _flags(a, with_value='kt')
    if 'k' in fl or 't' in fl:
        raise Unsupported('sort -k')
    ins, err = _inputs(env, paths, s, 'sort')
    lines = ''.join(c if c.endswith('\n') or not c else c + '\n' for _, c in ins).splitlines()
    key = (lambda x: _num(x, True)) if fl.get('h') else (lambda x: _num(x, False)) if fl.get('n') else None
    lines = sorted(set(lines) if fl.get('u') else lines, key=key, reverse=bool(fl.get('r')))
    return '\n'.join(lines) + ('\n' if lines else '') + err, 0


def _human(n):
    if n < 4096:
        return '4.0K'
    for unit in 'KMGT':
        n /= 1024
        if n < 1024:
            break
    return f'{n:.1f}{unit}' if n < 10 else f'{n:.0f}{unit}'


def b_du(env, a, s):
    depth = None
    rest = []
    it = iter(a)
    for x in it:
        if x.startswith('--max-depth='):
            depth = int(x.split('=')[1])
        elif x in ('-d', '--max-depth'):
            depth = int(next(it, '0'))
        elif re.match(r'^-[a-zA-Z]*d\d+$', x):      # -d1, or a cluster ending in it such as -xhd1
            m = re.match(r'^-([a-zA-Z]*)d(\d+)$', x)
            depth = int(m.group(2))
            if m.group(1):
                rest.append('-' + m.group(1))
        elif x.startswith('--'):
            raise Unsupported('du ' + x)
        else:
            rest.append(x)
    fl, paths = _flags(rest)
    if set(fl) - set('shaxckb'):
        raise Unsupported('du flags')
    size_of = lambda f: env.sizes.get(f, len(env.files[f].encode()))
    fmt = (lambda n: _human(n)) if fl.get('h') else (lambda n: str(n)) if fl.get('b') else (lambda n: str(max(4, n // 1024)))
    out, total = [], 0
    for raw in paths or ['.']:
        p = env.norm(raw)
        if p in env.files:
            out.append(f'{fmt(size_of(p))}\t{raw}')
            total += size_of(p)
            continue
        if not env.isdir(p):
            out.append(f"du: cannot access '{raw}': No such file or directory")
            continue
        pre = p.rstrip('/') + '/'
        under = [f for f in env.files if f.startswith(pre)]
        total += sum(size_of(f) for f in under)
        rows = {}
        for f in under:
            parts = f[len(pre):].split('/')
            for k in range(0, len(parts)):
                d = '/'.join(parts[:k])
                rows[d] = rows.get(d, 0) + size_of(f)
            if fl.get('a'):
                rows[f[len(pre):]] = size_of(f)
        rows.setdefault('', 0)
        lim = 0 if fl.get('s') else depth
        for d in sorted(rows, key=lambda x: (-x.count('/') - (1 if x else 0), x)):
            dep = d.count('/') + 1 if d else 0
            if lim is not None and dep > lim:
                continue
            label = ('./' + d if d else '.') if raw == '.' else (raw.rstrip('/') + '/' + d if d else raw)
            out.append(f'{fmt(rows[d])}\t{label}')
    if fl.get('c'):
        out.append(f'{fmt(total)}\ttotal')
    return '\n'.join(out) + ('\n' if out else ''), 0


def b_xargs(env, a, s):
    if a and a[0].startswith('-'):
        raise Unsupported('xargs flags')
    cmd = list(a)
    if cmd and cmd[0] not in BUILTINS:
        raise Unsupported('xargs')
    items = s.split()
    if not items:
        return '', 0
    return BUILTINS[cmd[0] if cmd else 'echo'](env, cmd[1:] + items, '')


def b_truncate(env, a, s):
    fl, paths = _flags(a, with_value='s')
    if str(fl.get('s', '0')).lstrip('=') not in ('0', ''):
        raise Unsupported('truncate size')
    for raw in paths:
        env.write(raw, '')
    return '', 0


def b_which(env, a, s):
    known = set(env.spec.get('installed', ['python3', 'python', 'node', 'npm', 'git', 'bash', 'sh', 'curl', 'grep', 'sed', 'awk', 'jq', 'pip', 'pip3']))
    a = [x for x in a if not x.startswith('-')]
    out = [f'/usr/bin/{x}' for x in a if x in known]
    return '\n'.join(out) + ('\n' if out else ''), 0 if len(out) == len(a) else 1


def b_env(env, a, s):
    sets = []
    while a and re.match(r'^\w+=', a[0]):       # `env VAR=x command ...`: set, then run the command in this shell
        sets.append(a[0].split('=', 1))
        a = a[1:]
    if sets:
        env.vars.update(dict(sets))
        if a:
            return env._sub(shlex.join(a)), 0
    if a:
        return ''.join(f'{env.vars[k]}\n' for k in a if k in env.vars), 0
    return ''.join(f'{k}={v}\n' for k, v in sorted(env.vars.items())), 0


def b_sh(env, a, s):
    """`bash -c 'string'`, or one of the user's own plain scripts (see Machine._sh_ours), run by this same shell."""
    for i, x in enumerate(a):
        if re.match(r'^-[a-z]*c$', x):
            return (env._sub(a[i + 1]) if i + 1 < len(a) else ''), 0
    script = next(x for x in a if not x.startswith('-'))
    lines = [ln for ln in env.files[env.norm(script)].split('\n') if ln.strip() and not ln.lstrip().startswith('#')
             and not re.match(r'^\s*set\s+[-+]', ln)]
    return ''.join(env._sub(ln) for ln in lines), 0


def b_diff(env, a, s):
    fl, paths = _flags(a, with_value='U')
    if len(paths) != 2 or fl.get('r') or any(env.isdir(env.norm(x)) and env.norm(x) not in env.files for x in paths):
        raise Unsupported('diff')
    texts = []
    for raw in paths:
        c = env.read(raw)
        if c is None:
            return f'diff: {raw}: No such file or directory\n', 2
        texts.append(c)
    if texts[0] == texts[1]:
        return ('Files %s and %s are identical\n' % tuple(paths) if fl.get('s') else ''), 0
    if fl.get('q') or fl.get('brief'):
        return 'Files %s and %s differ\n' % tuple(paths), 1
    x, y = texts[0].splitlines(), texts[1].splitlines()
    if fl.get('u') or 'U' in fl or fl.get('unified'):
        n = int(fl['U']) if str(fl.get('U', '')).isdigit() else 3
        return '\n'.join(difflib.unified_diff(x, y, paths[0], paths[1], lineterm='', n=n)) + '\n', 1
    out = []        # the default format: 3c3, 5a6,7, 9d8
    span = lambda i, j: f'{i + 1}' if j - i == 1 else f'{i + 1},{j}'
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        out.append({'replace': f'{span(i1, i2)}c{span(j1, j2)}', 'delete': f'{span(i1, i2)}d{j1}', 'insert': f'{i1}a{span(j1, j2)}'}[tag])
        out += [f'< {ln}' for ln in x[i1:i2]] + (['---'] if tag == 'replace' else []) + [f'> {ln}' for ln in y[j1:j2]]
    return '\n'.join(out) + '\n', 1


def b_cmp(env, a, s):
    fl, paths = _flags(a)
    if len(paths) != 2:
        raise Unsupported('cmp')
    x, y = (env.read(raw) for raw in paths)
    for raw, c in zip(paths, (x, y)):
        if c is None:
            return f'cmp: {raw}: No such file or directory\n', 2
    if x == y:
        return '', 0
    xb, yb = x.encode(), y.encode()
    k = next((i for i, (p, q) in enumerate(zip(xb, yb)) if p != q), min(len(xb), len(yb)))
    if k >= min(len(xb), len(yb)):
        return ('' if fl.get('s') else f'cmp: EOF on {paths[0] if len(xb) < len(yb) else paths[1]} after byte {k}\n'), 1
    return ('' if fl.get('s') else f'{paths[0]} {paths[1]} differ: byte {k + 1}, line {xb[:k].count(10) + 1}\n'), 1


def _hasher(algo, cmd):
    def run(env, a, s):
        fl, paths = _flags(a)
        if fl.get('c') or fl.get('check'):
            raise Unsupported(cmd + ' -c')
        ins, err = _inputs(env, paths, s, cmd)
        return ''.join(f"{hashlib.new(algo, c.encode()).hexdigest()}  {name or '-'}\n" for name, c in ins) + err, 1 if err else 0
    return run


def b_export(env, a, s):
    for x in a:
        if '=' in x:
            k, v = x.split('=', 1)
            env.vars[k] = v
    return '', 0


BUILTINS = {
    'cd': b_cd, 'pwd': lambda e, a, s: (e.cwd + '\n', 0), 'ls': b_ls, 'cat': b_cat,
    'head': lambda e, a, s: _headtail(e, a, s, False), 'tail': lambda e, a, s: _headtail(e, a, s, True),
    'wc': b_wc, 'grep': b_grep, 'egrep': lambda e, a, s: b_grep(e, ['-E'] + a, s), 'find': b_find, 'echo': b_echo,
    'mkdir': b_mkdir, 'touch': b_touch, 'rm': b_rm, '/bin/rm': b_rm, '/usr/bin/rm': b_rm, 'unlink': b_rm, 'truncate': b_truncate, 'cp': b_cp, 'mv': lambda e, a, s: b_cp(e, a, s, move=True),
    'test': b_test, '[': b_test, 'sed': b_sed, 'sort': b_sort, 'du': b_du, 'xargs': b_xargs, 'which': b_which, 'printenv': b_env, 'env': b_env,
    'export': b_export, 'date': lambda e, a, s: (NOW + '\n', 0), 'whoami': lambda e, a, s: ('user\n', 0),
    'hostname': lambda e, a, s: ('users-laptop\n', 0), 'true': lambda e, a, s: ('', 0), ':': lambda e, a, s: ('', 0), 'false': lambda e, a, s: ('', 1),
    'chmod': lambda e, a, s: ('', 0), 'sleep': lambda e, a, s: ('', 0),
    'basename': lambda e, a, s: (posixpath.basename(a[0].rstrip('/')) + '\n' if a else '', 0),
    'dirname': lambda e, a, s: (posixpath.dirname(a[0]) + '\n' if a else '', 0),
    'printf': b_printf, '__heredoc': b_heredoc, 'df': b_df, 'stat': b_stat, 'command': b_command, 'type': lambda e, a, s: b_command(e, ['-v'] + [x for x in a if not x.startswith('-')], s), 'file': b_file,
    'diff': b_diff, 'cmp': b_cmp, 'md5sum': _hasher('md5', 'md5sum'), 'sha1sum': _hasher('sha1', 'sha1sum'), 'sha256sum': _hasher('sha256', 'sha256sum'),
    'fallocate': b_fallocate, 'findmnt': b_findmnt, 'free': lambda e, a, s: (FREE, 0), 'id': lambda e, a, s: ('uid=1000(user) gid=1000(user) groups=1000(user)\n', 0),
}
