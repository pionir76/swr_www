"""데모용 레지스터·태그 준비(여러 번 돌려도 됨 — 있는 것은 건너뜀).
1) TEMI2KMF 경보 1~4 레지스터(801~848번, Modbus 800~847) 등록
2) 화면에서 쓸 레지스터 태그 만들기(TEMI·NOVA)
3) 경보별 '보기 방식' 로직 태그(ALMn_VIEW)"""
import json, time
from kit import *

tok = login()
devs = {d['deviceCode']: d for d in call('GET', '/api/devices', None, tok)[1]['devices']}
TEMI, NOVA = devs['TEMI2KMF']['id'], devs['NOVA']['id']
def regs(dev): return call('GET', f'/api/devices/{dev}/registers', None, tok)[1]['registers']

BIG = 1.7976931348623157e308
# (블록 안 순서, 태그명, 표시명, 단위, 배율, 부호, 최소, 최대)
FIELDS = [
    (0,  'TGT',  '대상(0 온도/1 습도)',  '',   1,    False, 0, 1),
    (1,  'TYPE', '종류',                  '',   1,    False, 0, 20),
    (2,  'TPOINT',  '온도 경보값',        '°C', 0.01, True,  None, None),
    (3,  'THPOINT', '온도 상한 편차',     '°C', 0.01, True,  None, None),
    (4,  'TLPOINT', '온도 하한 편차',     '°C', 0.01, True,  None, None),
    (5,  'THYS',    '온도 히스테리시스',  '°C', 0.01, False, 0, None),
    (6,  'TDLY',    '온도 딜레이',        's',  1,    False, 0, 5999),
    (7,  'HPOINT',  '습도 경보값',        '%',  0.1,  False, 0, 100),
    (8,  'HHPOINT', '습도 상한 편차',     '%',  0.1,  True,  -100, 100),
    (9,  'HLPOINT', '습도 하한 편차',     '%',  0.1,  True,  -100, 100),
    (10, 'HHYS',    '습도 히스테리시스',  '%',  0.1,  False, 0, 100),
    (11, 'HDLY',    '습도 딜레이',        's',  1,    False, 0, 5999),
]
have = {r['localAddress']: r for r in regs(TEMI)}
todo = []
for n in range(1, 5):
    for off, key, name, unit, scale, signed, lo, hi in FIELDS:
        addr = 800 + 12 * (n - 1) + off
        if addr in have: continue
        todo.append({'tagName': f'TEMI_ALM{n}_{key}', 'displayName': f'경보{n} {name}', 'localAddress': addr, 'type': 'holding_register',
                     'readOnly': False, 'length': 1, 'unit': unit, 'scale': scale, 'isSigned': signed, 'bitLabels': '',
                     'minValue': -BIG if lo is None else lo, 'maxValue': BIG if hi is None else hi, 'byteOrder': 'default'})
print('registers to add:', len(todo))
if todo:
    print('polling stop', call('POST', '/api/polling/stop', {}, tok)[0])
    try:
        for b in todo:
            r = call('POST', f'/api/devices/{TEMI}/registers', b, tok)
            if r[0] != 201: print('  FAIL', b['tagName'], r)
    finally:
        print('polling start', call('POST', '/api/polling/start', {}, tok)[0])

# ── 레지스터 태그 ──
tags = {t['id'] for t in (lambda x: x.get('tags', x))(call('GET', '/api/hmi/tags', None, tok)[1])}
def ensure_reg_tags(code, dev, names=None):
    made = 0
    for r in regs(dev):
        if names is not None and r['tagName'] not in names and not r['tagName'].startswith('TEMI_ALM'): continue
        tid = f"{code}_{r['tagName']}"
        if tid in tags: continue
        res = call('POST', '/api/hmi/tags', {'id': tid, 'name': r['displayName'] or r['tagName'], 'kind': 'register', 'source': {'registerId': r['id']}}, tok)
        if res[0] == 201: made += 1; tags.add(tid)
        else: print('  FAIL tag', tid, res)
    print(code, 'tags made:', made)
ensure_reg_tags('TEMI2KMF', TEMI, {'TEMI_WET_NPV', 'TEMI_C_PID', 'TEMI_DO_STS1', 'TEMI_CTR_STS', 'TEMI_ONOFF_STS', 'TEMI_DOCTR_STS', 'TEMI_NOW_TEMP_TSP', 'TEMI_NOW_HUMI_TSP',
                                    'TEMI_FIX_HUMI_SP', 'TEMI_COMM_ERR', 'TEMI_TEMP_DP'})
ensure_reg_tags('NOVA', NOVA, None)

# ── 경보별 보기 방식(로직 태그): 0 꺼짐 / 1 온도·절대값 / 2 온도·편차 / 3 습도·절대값 / 4 습도·편차 ──
def T(id_): return {'tag': id_}
def V(v): return {'value': v}
def op(o, *a): return {'op': o, 'args': list(a)}
for n in range(1, 5):
    tid = f'TEMI2KMF_ALM{n}_VIEW'
    if tid in tags: continue
    ty, tg = T(f'TEMI2KMF_TEMI_ALM{n}_TYPE'), T(f'TEMI2KMF_TEMI_ALM{n}_TGT')
    isA = op('or', op('range', ty, V(1), V(2)), op('range', ty, V(9), V(12)), op('range', ty, V(19), V(20)))
    isT = op('eq', tg, V(0))
    expr = op('select', op('eq', ty, V(0)), V(0), op('and', isT, isA), V(1), isT, V(2), isA, V(3), V(4))
    res = call('POST', '/api/hmi/tags', {'id': tid, 'name': f'경보{n} 보기 방식', 'kind': 'expr', 'source': {'valueType': 'number', 'expr': expr}, 'unit': ''}, tok)
    print(tid, res[0], '' if res[0] == 201 else res[1])

time.sleep(4)
ids = ','.join([f'TEMI2KMF_TEMI_ALM{n}_{k}' for n in (1, 2) for k in ('TGT', 'TYPE', 'TPOINT', 'THYS', 'TDLY')] + [f'TEMI2KMF_ALM{n}_VIEW' for n in range(1, 5)])
v = call('GET', '/api/hmi/values?tags=' + ids, None, tok)[1]['values']
for k in sorted(v): print(' ', k, {x: v[k].get(x) for x in ('raw', 'value', 'q', 'access') if x in v[k]})
