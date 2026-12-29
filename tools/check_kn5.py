#!/usr/bin/env python3
"""Independent KN5 checker. Standard library only, shares no code with tools/kn5.mjs.

  python3 tools/check_kn5.py CAR.kn5 [--data DIR] [--ext FILE] [--geometry FILE] [--profile main|lod|collider]
  python3 tools/check_kn5.py CAR.kn5 --json      names and counts only, no checks

data/ and extension/ext_config.ini are looked for next to the KN5.
Exit code: 0 all checks pass, 1 a check failed, 2 the file cannot be read.
"""
import argparse, array, configparser, fnmatch, json, math, os, re, struct, sys

# ------------------------------------------------------------------ parser

class Reader:
    def __init__(self, data):
        self.d, self.o = data, 0

    def raw(self, n):
        if n < 0 or self.o + n > len(self.d):
            raise ValueError('truncated at byte %d' % self.o)
        v = self.d[self.o:self.o + n]
        self.o += n
        return v

    def get(self, fmt):
        v = struct.unpack('<' + fmt, self.raw(struct.calcsize('<' + fmt)))
        return v[0] if len(v) == 1 else v

    def string(self):
        return bytes(self.raw(self.get('I'))).decode('utf-8')


def parse(data):
    r = Reader(memoryview(data))
    if bytes(r.raw(6)) != b'sc6969':
        raise ValueError('not a KN5 file')
    k = {'version': r.get('i')}
    if k['version'] not in (5, 6):
        raise ValueError('unsupported version %d' % k['version'])
    if k['version'] > 5:
        r.get('i')
    k['textures'] = []
    for _ in range(r.get('i')):
        r.get('i')
        name = r.string()
        k['textures'].append({'name': name, 'data': r.raw(r.get('I'))})
    k['materials'] = []
    for _ in range(r.get('i')):
        m = {'name': r.string(), 'shader': r.string()}
        m['blend'], m['alphaTest'] = r.get('BB')
        m['depthMode'] = r.get('i')
        m['props'] = []
        for _ in range(r.get('I')):
            key = r.string()
            m['props'].append((key, r.get('10f')))
        m['maps'] = []
        for _ in range(r.get('I')):
            sampler = r.string()
            slot = r.get('i')
            m['maps'].append((sampler, slot, r.string()))
        k['materials'].append(m)

    def node():
        n = {'type': r.get('i'), 'name': r.string()}
        count = r.get('i')
        n['active'] = r.get('B')
        if n['type'] == 1:
            n['matrix'] = r.get('16f')
        elif n['type'] == 2:
            n['castShadows'], n['visible'], n['transparent'] = r.get('BBB')
            nv = r.get('I')
            n['verts'] = array.array('f', bytes(r.raw(nv * 44)))
            n['indices'] = array.array('H', bytes(r.raw(r.get('I') * 2)))
            if sys.byteorder == 'big':
                n['verts'].byteswap()
                n['indices'].byteswap()
            n['material'], n['layer'] = r.get('II')
            r.get('ff')
            n['sphere'] = r.get('4f')
            n['renderable'] = r.get('B')
        else:
            raise ValueError('unsupported node type %d (%s)' % (n['type'], n['name']))
        n['children'] = [node() for _ in range(count)]
        return n

    k['root'] = node()
    if r.o != len(r.d):
        raise ValueError('%d bytes after the node tree' % (len(r.d) - r.o))
    return k


def walk(node, parent=None, matrix=None):
    """Yield (node, parent, world matrix). Matrices are row vector, 16 floats."""
    identity = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
    matrix = matrix or identity
    if node['type'] == 1:
        a, b = node['matrix'], matrix
        matrix = tuple(sum(a[i * 4 + k] * b[k * 4 + j] for k in range(4)) for i in range(4) for j in range(4))
    yield node, parent, matrix
    for child in node['children']:
        yield from walk(child, node, matrix)


def summary(k):
    nodes = [n for n, _, _ in walk(k['root'])]
    meshes = [n for n in nodes if n['type'] == 2]
    return {
        'version': k['version'],
        'textures': [{'name': t['name'], 'size': len(t['data'])} for t in k['textures']],
        'materials': [{'name': m['name'], 'shader': m['shader'], 'props': [p[0] for p in m['props']],
                       'maps': [[s, i, t] for s, i, t in m['maps']]} for m in k['materials']],
        'nodes': [n['name'] for n in nodes],
        'meshes': [{'name': n['name'], 'vertices': len(n['verts']) // 11, 'triangles': len(n['indices']) // 3,
                    'material': n['material']} for n in meshes],
        'vertices': sum(len(n['verts']) // 11 for n in meshes),
        'triangles': sum(len(n['indices']) // 3 for n in meshes),
    }

# ------------------------------------------------------------------ rules of this project

BASE = ['ksAmbient', 'ksDiffuse', 'ksSpecular', 'ksSpecularEXP', 'ksEmissive', 'ksAlphaRef']
FRESNEL = ['fresnelC', 'fresnelEXP', 'fresnelMaxLevel', 'isAdditive']
SHADERS = {  # name: (properties, samplers with their slots)
    'ksPerPixel': (BASE, {'txDiffuse': 0}),
    'ksPerPixelAT': (BASE, {'txDiffuse': 0}),
    'ksWindscreen': (BASE, {'txDiffuse': 0}),
    'ksPerPixelReflection': (BASE + FRESNEL, {'txDiffuse': 0}),
    'ksPerPixelMultiMap': (BASE + FRESNEL + ['nmObjectSpace', 'useDetail', 'detailUVMultiplier', 'shadowBiasMult',
                                             'damageZones', 'dirt', 'sunSpecular', 'sunSpecularEXP'],
                           {'txDiffuse': 0, 'txNormal': 1, 'txMaps': 2, 'txDetail': 3}),
    'ksTyres': (BASE + FRESNEL + ['blurLevel', 'dirtyLevel'],
                {'txDiffuse': 0, 'txNormal': 1, 'txDirty': 2, 'txBlur': 3, 'txNormalBlur': 4}),
    'ksBrakeDisc': (BASE + FRESNEL + ['blurLevel', 'glowLevel'],
                    {'txDiffuse': 0, 'txNormal': 1, 'txGlow': 2, 'txBlur': 3, 'txNormalBlur': 4}),
    'GL': ([], {}),
}
WHEELS = ('LF', 'RF', 'LR', 'RR')
HUBS = {'LF': (0.748, 0.3005, 1.246), 'RF': (-0.748, 0.3005, 1.246),
        'LR': (0.742, 0.303, -1.246), 'RR': (-0.742, 0.303, -1.246)}
PIVOTS = {'STEER_HR': (0.346, 0.865, 0.235), 'STEER_LR': (0.346, 0.865, 0.235), 'ARROW_RPM': (0.338, 0.905, 0.401), 'ARROW_SPEED': (0.0, 0.850, 0.401)}
# Local Z points forward, away from the driver: the game turns these nodes clockwise about it for the driver.
AXES = {'STEER_HR': (0.0, -0.45, 0.893), 'STEER_LR': (0.0, -0.45, 0.893),
        'ARROW_RPM': (-0.01, -0.36, 0.933), 'ARROW_SPEED': (0.0, -0.277, 0.961)}
ROOT = 'asus_mini_jcw_r56'
PARENTS = {
    'BODY': ROOT, 'SHELL': 'BODY', 'MOTORHOOD': 'BODY', 'TRIM': 'BODY', 'REAR_WING': 'BODY', 'LAMPS': 'BODY',
    'WIPER_1': 'BODY', 'WIPER_2': 'BODY', 'GLASS_OUT': 'BODY',
    'COCKPIT_HR': ROOT, 'STEER_HR': 'COCKPIT_HR', 'ARROW_RPM': 'COCKPIT_HR', 'ARROW_SPEED': 'COCKPIT_HR',
    'SHIFT_HR': 'COCKPIT_HR', 'CABIN': 'COCKPIT_HR', 'CINTURE_ON': 'COCKPIT_HR', 'GLASS_IN': 'COCKPIT_HR',
    'COCKPIT_LR': ROOT, 'STEER_LR': 'COCKPIT_LR', 'MIRROR_L': ROOT, 'MIRROR_C': ROOT, 'MIRROR_R': ROOT,
}
for w in WHEELS:
    PARENTS.update({'WHEEL_' + w: ROOT, 'SUSP_' + w: ROOT, 'RIM_' + w: 'WHEEL_' + w,
                    'TYRE_' + w: 'WHEEL_' + w, 'DISC_' + w: 'WHEEL_' + w})

TOTAL_TRIANGLES = 700000
BUDGETS = [  # group, triangles we aim for, piece name (mesh name without its parent node prefix)
    ('bonnet, scoop, vents, front badge', 28000, r'(bonnet|scoop|vent_[lr]|washer_jet|badge_front)'),
    ('front bumper, lip, grilles, intakes', 41000, r'(bumper_front|lip_front|grille_|intake_|plate_front|tow_strap)'),
    ('rear bumper, diffuser, exhaust', 22000, r'(bumper_rear|bumper_trim|diffuser|exhaust|slot_rear|plate_rear|park_sensor)'),
    ('wings, scuttles, doors, handles, fuel cap', 36000, r'(wing_[lr]|scuttle|door_[lr](_|$)|handle|fuel_cap)'),
    ('quarters, sills, arches', 61000, r'(quarter_[lr](_|$)|sill_|arch_)'),
    ('glass and pillars', 45000, r'(windscreen|door_glass|quarter_glass|rear_window|sunroof|pillar_)'),
    ('door mirrors', 5100, r'(mirror_[lr](_|$))'),
    ('roof, wing, boot lid', 39000, r'(roof(_rail)?(_(?!front|console|joints|lamps|switches)|$)|rear_wing|boot_lid|badge_jcw|badge_rear|antenna)'),
    ('lamps', 87000, r'(lamp_|fog_|LOW_BEAM|HIGH_BEAM|BRAKE_|TAIL_|REVERSE|FOG_REAR|INDICATOR)'),
    ('liners, seals, cowl, wipers', 15000, r'(liner_|belt_seal|gap_liner|cowl|wiper)'),
    ('4 rims', 56000, r'(wheel_)'),
    ('4 tyres', 16000, r'(tyre_)'),
    ('4 brakes', 29500, r'(brake_)'),
    ('nuts, caps, hubs, struts', 30000, r'(nuts_|cap_|hub_|strut_)'),
    ('dash and steering wheel', 86000, r'(dash_|needle_|steering_wheel)'),
    ('door cards, console, pedals, shifter', 62000, r'(door_(?!glass)|console|pedal|floor_mat|shifter|mirror_inside|roof_(front|console|joints|lamps|switches)|visor_)'),
    ('seats, harnesses, cage', 77000, r'(seat_|harness_|cage)'),
    ('headliner and rear floor', 28000, r'(rear_floor|interior_trim)'),
]

# ------------------------------------------------------------------ checks

class Report:
    def __init__(self):
        self.errors, self.warnings, self.done = [], [], []

    def fail(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)


def check_mesh(n, rep):
    name, v, idx = n['name'], n['verts'], n['indices']
    nv, ni = len(v) // 11, len(idx)
    if not 3 <= nv < 65535:
        rep.fail('%s: %d vertices (must be 3 to 65534)' % (name, nv))
    if not ni or ni % 3:
        rep.fail('%s: %d indices' % (name, ni))
        return
    if not all(map(math.isfinite, v)) or not all(map(math.isfinite, n['sphere'])):
        rep.fail('%s: broken numbers (NaN or infinity)' % name)
        return
    if max(idx) >= nv:
        rep.fail('%s: index out of range' % name)
        return
    bad_n = bad_t = outside = 0
    cx, cy, cz, radius = n['sphere']
    for i in range(0, nv * 11, 11):
        if abs(math.hypot(v[i + 3], v[i + 4], v[i + 5]) - 1) > 0.01:
            bad_n += 1
        if abs(math.hypot(v[i + 8], v[i + 9], v[i + 10]) - 1) > 0.01:
            bad_t += 1
        if math.hypot(v[i] - cx, v[i + 1] - cy, v[i + 2] - cz) > radius + 1e-4:
            outside += 1
    if bad_n:
        rep.fail('%s: %d normals are not of length 1' % (name, bad_n))
    if bad_t:
        rep.fail('%s: %d tangents are not of length 1' % (name, bad_t))
    if outside:
        rep.fail('%s: %d vertices outside the bounding sphere' % (name, outside))
    empty = wrong = 0
    for t in range(0, ni, 3):
        a, b, c = idx[t] * 11, idx[t + 1] * 11, idx[t + 2] * 11
        ex, ey, ez = v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]
        fx, fy, fz = v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]
        x, y, z = ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx
        if math.hypot(x, y, z) <= 1e-12:
            empty += 1
        elif x * (v[a + 3] + v[b + 3] + v[c + 3]) + y * (v[a + 4] + v[b + 4] + v[c + 4]) \
                + z * (v[a + 5] + v[b + 5] + v[c + 5]) <= 0:
            wrong += 1
    if empty:
        rep.fail('%s: %d empty triangles' % (name, empty))
    if wrong > 0.001 * (ni // 3):
        rep.fail('%s: %d of %d triangles wound against their normals' % (name, wrong, ni // 3))


def texture_size(data):
    head = bytes(data[:32])
    if head[:4] == b'DDS ' and len(head) >= 32:
        h, w = struct.unpack_from('<II', head, 12)
        return w, h
    if head[:8] == b'\x89PNG\r\n\x1a\n' and len(head) >= 24:
        return struct.unpack_from('>II', head, 16)
    return None


def check_materials(k, rep, own_textures, textures):
    names = set()
    used = {n['material'] for n, _, _ in walk(k['root']) if n['type'] == 2}
    for index, m in enumerate(k['materials']):
        name = m['name']
        if name in names:
            rep.fail('material %s is there twice' % name)
        names.add(name)
        if index not in used:
            rep.warn('material %s is not used by any mesh' % name)
        if m['shader'] not in SHADERS:
            rep.fail('material %s: unknown shader %s' % (name, m['shader']))
            continue
        props, samplers = SHADERS[m['shader']]
        have = [p[0] for p in m['props']]
        missing = [p for p in props if p not in have]
        if missing:
            rep.fail('material %s (%s): missing properties %s' % (name, m['shader'], ', '.join(missing)))
        if len(set(have)) != len(have):
            rep.fail('material %s: a property is there twice' % name)
        if set(have) - set(props):
            rep.warn('material %s: properties not expected for %s: %s' % (name, m['shader'], ', '.join(sorted(set(have) - set(props)))))
        if not all(math.isfinite(x) for p in m['props'] for x in p[1]):
            rep.fail('material %s: broken property value' % name)
        if m['blend'] not in (0, 1, 2) or m['depthMode'] not in (0, 1, 2):
            rep.fail('material %s: blend %d, depth mode %d' % (name, m['blend'], m['depthMode']))
        maps = {s: (slot, tex) for s, slot, tex in m['maps']}
        use_detail = dict((p[0], p[1][0]) for p in m['props']).get('useDetail', 0)
        for sampler, slot in samplers.items():
            if sampler not in maps:
                if sampler != 'txDetail' or use_detail:
                    rep.fail('material %s: no %s texture' % (name, sampler))
            elif maps[sampler][0] != slot:
                rep.fail('material %s: %s in slot %d, expected %d' % (name, sampler, maps[sampler][0], slot))
        for sampler, (_, tex) in maps.items():
            if tex not in textures:
                rep.fail('material %s: texture %s does not exist' % (name, tex))
        if m['shader'] == 'GL' and (m['props'] or m['maps']):
            rep.fail('material %s: GL must have no properties or textures' % name)
    total = 0
    seen = set()
    for t in k['textures']:
        total += len(t['data'])
        if t['name'] in seen:
            rep.fail('texture %s is there twice' % t['name'])
        seen.add(t['name'])
        size = texture_size(t['data'])
        if not size:
            rep.fail('texture %s is neither DDS nor PNG' % t['name'])
        elif any(s < 1 or s > 4096 or s & (s - 1) for s in size):
            rep.fail('texture %s is %dx%d (power of two, at most 4096)' % (t['name'], size[0], size[1]))
    if own_textures and total >= 60 * 1024 * 1024:
        rep.fail('textures take %.1f MB, limit 60 MB' % (total / 1048576))


def find(table, keys):
    """Case tolerant lookup of the first present key."""
    if isinstance(table, dict):
        lower = {str(a).lower(): b for a, b in table.items()}
        for key in keys:
            if key.lower() in lower:
                return lower[key.lower()]
    return None


def vector(value):
    if isinstance(value, dict):
        value = find(value, ['hub', 'origin'])
    if isinstance(value, list) and len(value) == 3 and all(isinstance(x, (int, float)) for x in value):
        return tuple(value)
    return None


def targets(geometry, rep):
    """Expected node positions: from geometry.json where it has them, else the values written above."""
    pos = {}
    geometry_wheels = find(geometry, ['wheels'])
    for w in WHEELS:
        v = vector(find(geometry_wheels, [w]))
        if v is None:
            if geometry is not None:
                rep.warn('geometry.json: no hub found for %s, using the value in this file' % w)
            v = HUBS[w]
        pos['WHEEL_' + w] = pos['SUSP_' + w] = v
    wheel, dials = find(geometry, ['steeringWheel']), find(geometry, ['dials'])
    pivots = {'STEER_HR': wheel, 'STEER_LR': wheel, 'ARROW_RPM': find(dials, ['rpm']), 'ARROW_SPEED': find(dials, ['speed'])}
    for name, fallback in PIVOTS.items():
        v = vector(pivots[name])
        if v is None:
            if geometry is not None:
                rep.warn('geometry.json: no pivot found for %s, using the value in this file' % name)
            v = fallback
        pos[name] = v
    return pos


def check_tree(k, rep, geometry, profile):
    nodes = {}
    for n, parent, world in walk(k['root']):
        nodes.setdefault(n['name'], []).append((n, parent, world))
    for name, found in nodes.items():
        if len(found) > 1:
            rep.fail('name %s is used %d times' % (name, len(found)))
        if not name or not all(32 < ord(c) < 127 for c in name):
            rep.fail('name %r is not plain ASCII' % name)
    if profile == 'collider':
        return nodes
    if profile == 'lod':
        required = ['WHEEL_' + w for w in WHEELS]
    else:
        required = list(PARENTS)
        if k['root']['name'] != ROOT:
            rep.fail('root is called %s, expected %s' % (k['root']['name'], ROOT))
    for name in required:
        found = nodes.get(name)
        if not found:
            rep.fail('required node %s is missing' % name)
            continue
        n, parent, _ = found[0]
        want = PARENTS[name]
        got = parent['name'] if parent else None
        if want == ROOT:
            want = k['root']['name']
        if got != want:
            rep.fail('%s is under %s, expected %s' % (name, got, want))
        if name.startswith('MIRROR_'):
            if n['type'] != 2:
                rep.fail('%s must be a mesh' % name)
        elif n['type'] != 1:
            rep.fail('%s must be a dummy node' % name)
    pos = targets(geometry, rep)
    for name, want in pos.items():
        found = nodes.get(name)
        if not found or found[0][0]['type'] != 1:
            continue
        world = found[0][2]
        got = world[12:15]
        hub = name.startswith(('WHEEL_', 'SUSP_'))
        limit = 0.0001 if hub else 0.001
        if math.dist(got, want) > limit:
            rep.fail('%s is at (%.4f, %.4f, %.4f), expected (%.4f, %.4f, %.4f)' % ((name,) + got + want))
        axes = [world[0:3], world[4:7], world[8:11]]
        if any(abs(math.hypot(*a) - 1) > 1e-4 for a in axes):
            rep.fail('%s has a scaled matrix' % name)
        if hub and any(abs(axes[i][j] - (i == j)) > 1e-4 for i in range(3) for j in range(3)):
            rep.fail('%s must not be rotated' % name)
        if name in AXES:
            z, a = axes[2], AXES[name]
            cos = sum(p * q for p, q in zip(z, a)) / (math.hypot(*a) * math.hypot(*z))
            if cos < math.cos(math.radians(2)):
                rep.fail('%s: local Z is (%.3f, %.3f, %.3f), expected about (%.3f, %.3f, %.3f)' % ((name,) + tuple(z) + a))
    if profile == 'main':
        lr = nodes.get('COCKPIT_LR')
        if lr and lr[0][0]['active']:
            rep.fail('COCKPIT_LR must be inactive')
    return nodes


def check_budgets(k, rep, profile):
    meshes = [(n, p) for n, p, _ in walk(k['root']) if n['type'] == 2]
    total = sum(len(n['indices']) // 3 for n, _ in meshes)
    if profile != 'main':
        return total
    if total > TOTAL_TRIANGLES:
        rep.fail('%d triangles in all, the cap is %d' % (total, TOTAL_TRIANGLES))
    if len(meshes) >= 250:
        rep.warn('%d meshes, the target is under 250' % len(meshes))
    used = {g[0]: 0 for g in BUDGETS}
    other = {}
    # The simple cockpit is an extra copy: it counts in the total, not in the group caps.
    spare = {n['name'] for top, _, _ in walk(k['root']) if top['name'] == 'COCKPIT_LR' for n, _, _ in walk(top)}
    for n, parent in meshes:
        name, pname = n['name'], parent['name'] if parent else ''
        if name in spare:
            continue
        if name.startswith('MIRROR_'):
            used['door mirrors'] += len(n['indices']) // 3
            continue
        piece = name[len(pname) + 1:] if name.startswith(pname + '_') else name
        if pname.startswith('TYRE_'):
            group = '4 tyres'
        elif pname.startswith('DISC_'):
            group = '4 brakes'
        elif pname == 'LAMPS':
            group = 'lamps'
        elif pname.startswith('ARROW_'):
            group = 'dash and steering wheel'
        else:
            group = next((g for g, _, rx in BUDGETS if re.match(rx, piece)), None)
        if group:
            used[group] += len(n['indices']) // 3
        else:
            other[name] = len(n['indices']) // 3
    for group, cap, _ in BUDGETS:
        if used[group] > cap:
            rep.warn('budget "%s": %d triangles, aim %d' % (group, used[group], cap))
    if other:
        rep.warn('%d meshes (%d triangles) fit no budget group: %s' %
                 (len(other), sum(other.values()), ', '.join(list(other)[:10])))
    return total


def read_ini(path):
    ini = configparser.ConfigParser(interpolation=None, strict=False, delimiters=('=',),
                                    comment_prefixes=(';', '//', '#'), inline_comment_prefixes=(';', '//'),
                                    empty_lines_in_values=False, default_section='\x00')
    ini.optionxform = str
    with open(path, encoding='utf-8-sig') as f:
        ini.read_file(f)
    return ini


def check_ini_names(k, rep, data_dir, ext, lamps_only=False):
    """Every mesh, node and material named by the ini files must exist in the KN5.
    lamps_only: the distance model needs the outside lamps, not the mirrors and needles."""
    nodes = [n['name'] for n, _, _ in walk(k['root'])]
    materials = [m['name'] for m in k['materials']]
    names = ('lights.ini',) if lamps_only else ('lights.ini', 'mirrors.ini', 'analog_instruments.ini')
    files = [os.path.join(data_dir or '', f) for f in names]
    files.append(ext or '')
    for path in files:
        label = os.path.basename(path) or 'ext_config.ini'
        if not os.path.isfile(path):
            rep.warn('%s not found: its names were NOT checked' % label)
            continue
        try:
            ini = read_ini(path)
        except (configparser.Error, UnicodeDecodeError) as e:
            rep.fail('%s cannot be read: %s' % (label, str(e).splitlines()[0]))
            continue
        count = 0
        for section in ini.sections():
            if lamps_only and label != 'lights.ini' and not section.startswith('EMISSIVE_'):
                continue
            for key, value in ini.items(section):
                upper = key.upper()
                if upper in ('NAME', 'OBJECT_NAME', 'BOUND_TO', 'MESHES', 'SURFACE', 'INSIDE'):
                    pool, what = nodes, 'node or mesh'
                elif label == 'ext_config.ini' and (key.endswith(('Material', 'Materials')) or upper == 'MATERIALS'):
                    pool, what = materials, 'material'
                else:
                    continue
                for item in (s.strip() for s in value.split(',')):
                    if not item:
                        continue
                    count += 1
                    pattern = item.replace('?', '*')
                    if not any(fnmatch.fnmatchcase(x, pattern) for x in pool):
                        rep.fail('%s [%s] %s: no %s called %s' % (label, section, key, what, item))
        rep.done.append('%s: %d names checked' % (label, count))


def check_collider(k, rep):
    meshes = [n for n, _, _ in walk(k['root']) if n['type'] == 2]
    if k['textures']:
        rep.fail('collider must have no textures')
    if len(meshes) != 1:
        rep.fail('collider must have one mesh, has %d' % len(meshes))
    for m in k['materials']:
        if m['shader'] != 'GL':
            rep.fail('collider material %s uses %s, expected GL' % (m['name'], m['shader']))
    for n in meshes:
        ys = n['verts'][1::11]
        if ys and min(ys) <= 0.02:
            rep.fail('collider reaches down to y = %.3f, keep it clear of the ground' % min(ys))
        if len(n['indices']) // 3 > 200:
            rep.warn('collider has %d triangles, keep it simple' % (len(n['indices']) // 3))


def run(args):
    with open(args.kn5, 'rb') as f:
        k = parse(f.read())
    if args.json:
        print(json.dumps(summary(k)))
        return 0
    base = os.path.basename(args.kn5).lower()
    profile = args.profile or ('collider' if base == 'collider.kn5' else 'lod' if re.search(r'_lod_[b-z]\.kn5$', base) else 'main')
    folder = os.path.dirname(os.path.abspath(args.kn5))
    rep = Report()
    if k['version'] != 5:
        rep.fail('version %d, we ship version 5' % k['version'])

    geometry_path = args.geometry or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'geometry.json')
    geometry = None
    if os.path.isfile(geometry_path):
        with open(geometry_path, encoding='utf-8') as f:
            geometry = json.load(f)
    elif args.geometry:
        rep.fail('geometry file not found')
    elif profile != 'collider':
        rep.warn('geometry.json not found: positions compared with the values in this file')

    textures = {t['name'] for t in k['textures']}
    if profile == 'lod' and not textures:
        # LOD files carry no textures: the game takes them from the main model by name.
        main = re.sub(r'_lod_[b-z]\.kn5$', '.kn5', args.kn5, flags=re.I)
        if os.path.isfile(main):
            with open(main, 'rb') as f:
                textures = {t['name'] for t in parse(f.read())['textures']}
        else:
            rep.fail('main model not found next to the LOD: textures cannot be checked')

    nodes = check_tree(k, rep, geometry, profile)
    meshes = [n for n, _, _ in walk(k['root']) if n['type'] == 2]
    for n in meshes:
        check_mesh(n, rep)
        if n['material'] >= len(k['materials']):
            rep.fail('%s: material %d does not exist' % (n['name'], n['material']))
            continue
        m = k['materials'][n['material']]
        if bool(n['transparent']) != (m['blend'] == 1):
            rep.fail('%s: transparent flag %d but material %s has blend %d' % (n['name'], n['transparent'], m['name'], m['blend']))
        if n['transparent'] and n['castShadows']:
            rep.fail('%s: transparent meshes must not cast shadows' % n['name'])
    check_materials(k, rep, profile == 'main', textures)
    total = check_budgets(k, rep, profile)
    if profile == 'collider':
        check_collider(k, rep)
    else:
        # a distance model is checked against the data next to it, which belongs to the main model
        check_ini_names(k, rep, args.data or os.path.join(folder, 'data'),
                        args.ext or os.path.join(folder, 'extension', 'ext_config.ini'), lamps_only=profile == 'lod')

    for line in rep.done:
        print('  ' + line)
    for line in rep.warnings:
        print('WARN  ' + line)
    for line in rep.errors[:200]:
        print('FAIL  ' + line)
    print('%s: %s, %d nodes, %d meshes, %d triangles, %d materials, %d textures: %d failed, %d warnings' %
          (base, profile, len(nodes), len(meshes), total, len(k['materials']), len(k['textures']), len(rep.errors), len(rep.warnings)))
    return 1 if rep.errors else 0


def main():
    p = argparse.ArgumentParser(description='Check a KN5 model.')
    p.add_argument('kn5')
    p.add_argument('--data')
    p.add_argument('--ext')
    p.add_argument('--geometry')
    p.add_argument('--profile', choices=['main', 'lod', 'collider'])
    p.add_argument('--json', action='store_true')
    args = p.parse_args()
    try:
        return run(args)
    except (OSError, ValueError, struct.error, RecursionError) as e:
        print('cannot read: %s' % (getattr(e, 'strerror', None) or e))
        return 2


if __name__ == '__main__':
    sys.exit(main())