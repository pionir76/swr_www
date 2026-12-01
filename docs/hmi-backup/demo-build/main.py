"""메인(TEMI) 화면 — 원래 위젯 10개(id·태그·속성)는 그대로 두고 배치와 꾸밈만 바꾼다.
python3 main.py <저장할 화면 id>   (시안은 demo_main_draft, 확정하면 screen_1)"""
import json, os, sys
from kit import *

target = sys.argv[1] if len(sys.argv) > 1 else 'demo_main_draft'
src = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'hmi-before-demo-2026-12-01.json')))
orig = {x['id']: x for s in src['hmi']['screens'] if s['id'] == 'screen_1' for x in s['content']['widgets']}
assert len(orig) == 10

def keep(id_, x, y, ww, hh, **props):
    """원래 위젯을 그대로 가져와 위치·크기만 바꾼다(props는 보기용 속성만 덧붙임)"""
    d = json.loads(json.dumps(orig[id_]))
    d.update({'x': x, 'y': y, 'w': ww, 'h': hh})
    d['props'].update(props)
    return d

ws = banner('메인 챔버', 'main')

# ── 왼쪽: 메인 챔버 현재값 ──
ws += panel(24, 100, 800, 424, '메인 챔버  ·  TEMI2KMF')
ws += [keep('label_2', 560, 112, 244, 36, fontSize=17),                       # 운전 상태(TM2KMF_STATUS)
       keep('numeric_1', 48, 176, 368, 170),                                  # TEMP PV
       keep('numeric_2', 432, 176, 368, 170),                                 # HUMI PV
       rect(48, 370, 752, 1, fill=LINE, stroke=LINE, radius=0, sw=0),
       label(48, 384, 200, 20, '운전 설정', size=13, color=SUB, bold=True),
       keep('inpPtnNo', 48, 414, 236, 80),                                    # PT NO.
       keep('inpTSP', 300, 414, 236, 80),                                     # TSP
       keep('lnkSetup', 564, 414, 236, 80, fontSize=19)]                      # 운전 설정 팝업

# ── 오른쪽: 경보 ──
ws += panel(848, 100, 408, 424, '경보', '온도 경보 1')
ws += [keep('time_1', 872, 176, 360, 130),                                    # TEMP AL1 DLY
       label(872, 318, 360, 20, '경보 1 온도측 대기 시간 (분:초) — 눌러서 변경', size=12, color=SUB),
       rect(872, 354, 360, 1, fill=LINE, stroke=LINE, radius=0, sw=0),
       label(872, 366, 360, 20, '경보 발생 내역', size=13, color=SUB, bold=True),
       keep('lnkAlarm', 872, 414, 360, 80, fontSize=19, color='#b3402f')]     # 경보 보기 팝업

# ── 아래: 고온실 상태, 바로 가기 ──
# 고온실(NOVA): 운전 상태 / 온도 / 운전 SP·PID 번호 / 경보 — 비트 뜻은 NOVA 매뉴얼 6.1 PROCESS의 Bit Map
#   ALM.STS(D0014): 비트 0~3 ALM1~4, 8 HBA(히터 단선), 9 LBA(루프 단선) / ERROR(D0019): 8 +OVER, 9 −OVER, 10 S.OPN(센서 단선)
ws += panel(24, 548, 800, 190, '고온실  ·  NOVA', '운전 상태 · 온도 · 경보')
def cap(x, ww, text): return label(x, 612, ww, 16, text, size=12, color=SUB)
def num(x, ww, tag, id_, **p):
    props = {'font': 'mono', 'bg': '#0b111a', 'border': '#22324a', 'radius': 6, 'color': '#7ce0ff', 'fontSize': 30}
    props.update(p)
    return w('numeric', x, 634, ww, 84, props, id=id_, tag=tag)
def lamp(x, y, ww, text, tag, bits, id_):
    return w('lamp', x, y, ww, 40, {'shape': 'panel', 'text': text, 'fontSize': 12, 'onColor': '#e5534b', 'offColor': '#1c2738', 'textColor': '#93a4bb'},
             id=id_, tag=tag, activeWhen={'tag': tag, 'test': 'bitAny', 'bits': bits})
ws += [cap(48, 150, '운전 상태'),
       keep('label_1', 48, 634, 150, 84, fontSize=22),                        # NOVA_STATE(운전 중 / 정지 / 경보 발생)
       cap(210, 112, '현재값 (PV)'), num(210, 112, 'NOVA_NPV', 'novaPv', color='#ff8a3d'),
       cap(330, 112, '설정값 (SP)'), num(330, 112, 'NOVA_SP', 'novaSp', color='#e6ecf5'),
       cap(454, 62, '운전 SP'), num(454, 62, 'NOVA_SP_NO', 'novaSpNo', showUnit=False, align='center'),
       cap(524, 62, 'PID'), num(524, 62, 'NOVA_PID_NO', 'novaPid', showUnit=False, align='center'),
       rect(598, 612, 1, 106, fill=LINE, stroke=LINE, radius=0, sw=0),
       cap(610, 190, '경보 상태')]
for k in range(4):
    ws.append(lamp(610 + k * 48, 634, 44, f'AL{k + 1}', 'NOVA_ALM_STS', [k], f'novaAlm{k + 1}'))
ws += [lamp(610, 678, 60, '히터단선', 'NOVA_ALM_STS', [8], 'novaHba'),
       lamp(674, 678, 60, '루프단선', 'NOVA_ALM_STS', [9], 'novaLba'),
       lamp(738, 678, 60, '입력이상', 'NOVA_ERROR', [8, 9, 10], 'novaErr')]
ws += panel(848, 548, 408, 190, '바로 가기', '예제 화면')
ws += [keep('lnkTimeSample', 872, 634, 360, 80, fontSize=19)]                 # 시간표시 예제
ws += footer()

# 원래 위젯이 하나도 빠지지 않았는지, 태그·종류가 그대로인지 확인
got = {x['id']: x for x in ws if x['id'] in orig}
assert set(got) == set(orig), set(orig) - set(got)
for k, o in orig.items():
    g = got[k]
    assert (g['type'], g.get('tag'), g.get('writeTag')) == (o['type'], o.get('tag'), o.get('writeTag')), k
    for pk, pv in o['props'].items():
        if pk not in ('fontSize', 'color'): assert g['props'][pk] == pv, (k, pk)

save(screen(target, '메인 챔버' if target == 'screen_1' else '메인 챔버 (시안)', ws))
