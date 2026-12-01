"""경보 설정 / 운전 현황 / 온도제어 화면을 만들어 장치에 저장한다.
python3 screens.py [alarm] [run] [nova]   (없으면 전부)"""
import sys
from kit import *

tok = login()
which = sys.argv[1:] or ['alarm', 'run', 'nova']
T2 = 'TEMI2KMF_'

def box(type_, x, y, ww, hh, tag, id=None, **props):
    """숫자 표시·입력 공통 모양(어두운 바탕, 화면과 어울리는 색)"""
    base = {'font': 'mono', 'bg': '#0b111a', 'radius': 6}
    if type_ == 'numeric': base.update({'color': '#7ce0ff', 'border': '#22324a'})
    if type_ == 'input':   base.update({'color': '#ffffff', 'border': ACCENT})
    if type_ == 'time':    base.update({'color': '#ffffff', 'border': '#22324a', 'inputBorder': ACCENT})
    base.update(props)
    return w(type_, x, y, ww, hh, base, id=id, tag=tag)

def when(tag, test, **kw):
    d = {'tag': tag, 'test': test}; d.update(kw); return d

def lamp(x, y, ww, hh, text, tag, bit, on='#2ecc71', id=None, **p):
    props = {'shape': 'panel', 'text': text, 'fontSize': 13, 'onColor': on, 'offColor': '#1c2738', 'textColor': '#93a4bb'}
    props.update(p)
    return w('lamp', x, y, ww, hh, props, id=id, tag=tag, activeWhen=when(tag, 'bitAny', bits=[bit] if isinstance(bit, int) else bit))

# ───────────────────────────── 경보 설정 ─────────────────────────────
TYPE_NAMES = ['OFF', 'AH.F', 'AL.F', 'DH.F', 'DL.F', 'DH.R', 'DL.R', 'DO.F', 'DI.F', 'AH.R', 'AL.R',
              'AH.FS', 'AL.FS', 'DH.FS', 'DL.FS', 'DH.RS', 'DL.RS', 'DO.FS', 'DI.FS', 'AH.RS', 'AL.RS']

def ensure_view_tags():
    """경보별 보기 방식(로직 태그): 0 꺼짐 / 1 온도·절대값 / 2 습도·절대값 / 5 온도·편차 / 6 습도·편차
    — 비트 0 = 온도, 비트 1 = 습도, 4보다 크면 편차라 '조건 하나'로 칸을 고를 수 있다."""
    def T(i): return {'tag': i}
    def V(v): return {'value': v}
    def op(o, *a): return {'op': o, 'args': list(a)}
    for n in range(1, 5):
        ty, tg = T(f'{T2}TEMI_ALM{n}_TYPE'), T(f'{T2}TEMI_ALM{n}_TGT')
        isA = op('or', op('range', ty, V(1), V(2)), op('range', ty, V(9), V(12)), op('range', ty, V(19), V(20)))
        isT = op('eq', tg, V(0))
        expr = op('select', op('eq', ty, V(0)), V(0), op('and', isT, isA), V(1), isA, V(2), isT, V(5), V(6))
        body = {'name': f'경보{n} 보기 방식', 'kind': 'expr', 'source': {'valueType': 'number', 'expr': expr}, 'unit': ''}
        r = call('PUT', f'/api/hmi/tags/{T2}ALM{n}_VIEW', body, tok)
        if r[0] != 200: print('VIEW tag', n, r)

def alarm_screen():
    ensure_view_tags()
    ws = banner('경보 설정', 'alarm')
    colw = 298
    for i in range(4):
        n = i + 1; x = 24 + i * 310; y = 96
        A = lambda k: f'{T2}TEMI_ALM{n}_{k}'
        VIEW = f'{T2}ALM{n}_VIEW'
        ws += panel(x, y, colw, 490, f'경보 {n}')
        ws.append(lamp(x + colw - 106, y + 14, 86, 30, '발생', f'{T2}TEMI_ALM_STS', i, on='#e5534b', id=f'almLamp{n}', blink=True))
        lx, fx, fw = x + 20, x + 128, 150            # 이름 칸 / 값 칸
        row = lambda k: y + 72 + k * 66
        def name(k, text, vis=None, id=None):
            d = label(lx, row(k), 104, 52, text, size=14, color=SUB, id=id)
            if vis: d['visibleWhen'] = vis
            return d
        # 대상
        ws += [name(0, '대상'),
               w('switch', fx, row(0) + 4, fw, 44, {'onValue': 1, 'offValue': 0, 'onText': '습도', 'offText': '온도', 'onColor': '#1f8a9c', 'offColor': '#b0662a',
                                                    'confirm': f'경보 {n}의 대상을 습도로 바꿉니다. 계속할까요?', 'confirmOff': f'경보 {n}의 대상을 온도로 바꿉니다. 계속할까요?'},
                 id=f'swTgt{n}', tag=A('TGT'))]
        # 종류(번호 입력 + 이름 표시)
        ws += [name(1, '종류'),
               box('input', fx, row(1), 62, 52, A('TYPE'), id=f'inpType{n}', showUnit=False, align='center',
                   confirm=f'경보 {n}의 종류를 바꾸면 이 경보의 설정값(경보값·편차·히스테리시스·대기 시간)이 기본값으로 돌아갑니다. 계속할까요?'),
               w('status', fx + 68, row(1), fw - 68, 52, {'mode': 'value', 'fontSize': 16, 'radius': 6, 'border': '#22324a',
                 'states': [{'value': v, 'text': t, 'color': '#93a4bb' if v == 0 else '#ffffff', 'bg': '#1c2738' if v == 0 else '#2456a8'} for v, t in enumerate(TYPE_NAMES)]},
                 id=f'stType{n}', tag=A('TYPE'))]
        ws.append(rect(x + 20, row(2) - 6, colw - 40, 1, fill=LINE, stroke=LINE, radius=0, sw=0))
        ws.append(label(lx, row(2), colw - 40, 52, '사용하지 않는 경보입니다 (종류 OFF)', size=13, color='#6f8098', align='center',
                        id=f'lblOff{n}', visibleWhen=when(VIEW, 'eq', value=0)))
        # 절대값(A 계열): 경보값 → 히스테리시스 → 대기 시간 / 편차(D 계열): 상한 → 하한 → 히스테리시스 → 대기 시간
        # 보기 방식 값: 1 온도·절대값, 2 습도·절대값, 5 온도·편차, 6 습도·편차 — 같은 자리에 겹쳐 두고 하나만 보인다
        isA, isD = when(VIEW, 'range', min=1, max=2), when(VIEW, 'gt', value=4)
        ws += [name(2, '경보값', isA, id=f'nmPoint{n}'), name(3, '히스테리시스', isA, id=f'nmHysA{n}'), name(4, '대기 시간', isA, id=f'nmDlyA{n}'),
               name(2, '상한 편차', isD, id=f'nmHigh{n}'), name(3, '하한 편차', isD, id=f'nmLow{n}'),
               name(4, '히스테리시스', isD, id=f'nmHysD{n}'), name(5, '대기 시간', isD, id=f'nmDlyD{n}')]
        for side, vA, vD in (('T', 1, 5), ('H', 2, 6)):
            a, d = when(VIEW, 'eq', value=vA), when(VIEW, 'eq', value=vD)
            def tm(k, vis, sfx):
                return box('time', fx, row(k), fw, 52, None, id=f'tm{side}DLY{sfx}{n}', link='total', unit='s', tagTotal=A(f'{side}DLY'), timePattern='ms', visibleWhen=vis)
            ws += [box('input', fx, row(2), fw, 52, A(f'{side}POINT'), id=f'inp{side}POINT{n}', visibleWhen=a),
                   box('input', fx, row(3), fw, 52, A(f'{side}HYS'), id=f'inp{side}HYSA{n}', visibleWhen=a),
                   tm(4, a, 'A'),
                   box('input', fx, row(2), fw, 52, A(f'{side}HPOINT'), id=f'inp{side}HPOINT{n}', visibleWhen=d),
                   box('input', fx, row(3), fw, 52, A(f'{side}LPOINT'), id=f'inp{side}LPOINT{n}', visibleWhen=d),
                   box('input', fx, row(4), fw, 52, A(f'{side}HYS'), id=f'inp{side}HYSD{n}', visibleWhen=d),
                   tm(5, d, 'D')]
    # 종류 설명
    ws += panel(24, 600, 1232, 166, '종류 번호', 'A 절대값 / D 편차  ·  H 상한 / L 하한 / O 범위 밖 / I 범위 안  ·  F 정동작 / R 역동작  ·  끝의 S 대기 동작')
    for v, t in enumerate(TYPE_NAMES):
        cx, cy = 44 + (v % 11) * 108, 668 + (v // 11) * 44
        ws += [rect(cx, cy, 100, 36, fill='#111a27', stroke='#22324a', radius=6),
               label(cx + 8, cy, 28, 36, str(v), size=15, bold=True, color='#7ce0ff', align='center'),
               label(cx + 38, cy, 58, 36, t, size=14, color='#d6e1f0')]
    save(screen('demo_alarm', '경보 설정', ws), tok)

# ───────────────────────────── 운전 현황 ─────────────────────────────
def run_screen():
    ws = banner('운전 현황', 'run')
    # 운전 상태
    ws += panel(24, 96, 392, 316, '운전 상태', 'TEMI2KMF')
    ws.append(w('status', 44, 164, 352, 64, {'mode': 'bit', 'fontSize': 26, 'radius': 8, 'noneText': '확인 중', 'states': [
        {'bit': 3, 'text': '일시 정지 (HOLD)', 'color': '#1b1300', 'bg': '#ffb020'},
        {'bit': 4, 'text': '대기 (WAIT)', 'color': '#1b1300', 'bg': '#ffd166'},
        {'bit': 2, 'text': '프로그램 운전', 'color': '#ffffff', 'bg': '#1f8f4e'},
        {'bit': 1, 'text': '정치 운전', 'color': '#ffffff', 'bg': '#1f8f4e'},
        {'bit': 0, 'text': '정지', 'color': '#c4ccd8', 'bg': '#2a3445'}]}, id='stRun', tag=f'{T2}NOWSTS'))
    for k, (text, bit) in enumerate((('온도 AT', 5), ('습도 AT', 6))):
        ws.append(lamp(44 + k * 180, 240, 172, 34, text, f'{T2}NOWSTS', bit, on='#3d8bff', id=f'lmpAt{k}'))
    for k, (cap, tag) in enumerate((('패턴', 'TEMI_RUN_PTNO'), ('세그먼트', 'TEMI_RUN_SEGNO'), ('PID', 'TEMI_C_PID'))):
        x = 44 + k * 120
        ws += [label(x, 290, 112, 20, cap, size=13, color=SUB, align='center'),
               box('numeric', x, 314, 112, 70, T2 + tag, id=f'numRun{k}', showUnit=False, align='center', fontSize=34)]
    # 온도 / 습도
    for k, (title, pv, sp, mv, lo, hi, col) in enumerate((('온도', 'TEMI_TEMP_NPV', 'TEMI_TEMP_NSP', 'TEMI_TEMP_MV', -40, 160, '#ff8a3d'),
                                                        ('습도', 'TEMI_HUMI_NPV', 'TEMI_HUMI_NSP', 'TEMI_HUMI_MV', 0, 100, '#2dd4bf'))):
        x = 432 + k * 416
        ws += panel(x, 96, 400, 316, title, '현재값 · 설정값 · 제어 출력')
        ws.append(w('gauge', x + 16, 160, 200, 180, {'min': lo, 'max': hi, 'arcColor': col, 'trackColor': '#22324a', 'lineCap': 'round'}, id=f'gau{k}', tag=T2 + pv))
        ws += [label(x + 228, 164, 152, 18, '현재값 (PV)', size=12, color=SUB),
               box('numeric', x + 228, 184, 152, 60, T2 + pv, id=f'numPv{k}', color=col),
               label(x + 228, 254, 152, 18, '설정값 (SP)', size=12, color=SUB),
               box('numeric', x + 228, 274, 152, 60, T2 + sp, id=f'numSp{k}', color='#e6ecf5'),
               label(x + 20, 352, 110, 40, '제어 출력 (MV)', size=13, color=SUB),
               w('bar', x + 136, 352, 244, 40, {'orientation': 'h', 'min': 0, 'max': 100, 'fillColor': col, 'bgColor': '#0b111a', 'border': '#22324a', 'showValue': True, 'valueAlign': 'end', 'radius': 5},
                 id=f'barMv{k}', tag=T2 + mv)]
    # 시간
    ws += panel(24, 428, 520, 308, '시간', '운전 · 세그먼트')
    for k, (cap, props) in enumerate((
            ('운전 시간', {'link': 'parts', 'tagH': f'{T2}TEMI_RUN_TIME_H', 'tagM': f'{T2}TEMI_RUN_TIME_M', 'tagS': f'{T2}TEMI_RUN_TIME_S', 'timePattern': 'hms', 'timeSep': 'letter', 'timeDigits': 3}),
            ('세그먼트 진행 시간', {'link': 'total', 'unit': 's', 'tagTotal': f'{T2}NOW_SEGTIME', 'timePattern': 'hms', 'timeDigits': 3}),
            ('세그먼트 설정 시간', {'link': 'total', 'unit': 's', 'tagTotal': f'{T2}TOTAL_SEGTIME', 'timePattern': 'hms', 'timeDigits': 3}))):
        y = 498 + k * 78
        props.update({'allowInput': False, 'color': '#7ce0ff', 'fontSize': 34})
        ws += [label(44, y, 180, 62, cap, size=15, color=SUB),
               box('time', 232, y, 292, 62, None, id=f'tmRun{k}', **props)]
    # 출력 상태
    ws += panel(560, 428, 696, 308, '출력 · 경보 상태', '운전 출력 / 경보 시그널')
    OUT = [('온도 운전', 0), ('습도 운전', 1), ('온도 상승', 4), ('온도 유지', 5), ('온도 하강', 6), ('습도 상승', 7),
           ('습도 유지', 8), ('습도 하강', 9), ('냉동기 1', 13), ('냉동기 2', 14), ('배수', 12), ('패턴 종료', 11)]
    for k, (text, bit) in enumerate(OUT):
        ws.append(lamp(580 + (k % 6) * 110, 498 + (k // 6) * 48, 102, 40, text, f'{T2}TEMI_DOCTR_STS', bit, id=f'lmpOut{k}'))
    ws.append(rect(580, 606, 656, 1, fill=LINE, stroke=LINE, radius=0, sw=0))
    ws.append(label(580, 616, 300, 20, '경보 시그널', size=13, color=SUB, bold=True))
    for k in range(8):
        ws.append(lamp(580 + k * 82.5, 646, 75, 40, f'ALM{k + 1}', f'{T2}TEMI_ALM_STS', k, on='#e5534b', id=f'lmpAlm{k}'))
    ws.append(w('screenlink', 580, 696, 656, 30, {'screen': 'pop_alarm', 'mode': 'modal', 'text': '경보 상세 보기', 'fontSize': 13, 'color': '#1d2b40', 'textColor': '#b9c8dd'}, id='lnkAlmPop'))
    ws += footer()
    save(screen('demo_run', '운전 현황', ws), tok)

# ───────────────────────────── 온도제어 (NOVA) ─────────────────────────────
def nova_screen():
    ws = banner('고온실 온도제어', 'nova')
    MAN = when('NOVA_AUTO_MAN', 'eq', value=1)
    # 현재값
    ws += panel(24, 96, 400, 330, '현재값', 'NOVA')
    ws.append(w('gauge', 36, 160, 210, 190, {'min': 0, 'max': 100, 'arcColor': '#ff8a3d', 'trackColor': '#22324a', 'lineCap': 'round', 'title': '온도',
                                            'ranges': [{'to': 40, 'color': '#3d8bff'}, {'from': 40, 'to': 80, 'color': '#ff8a3d'}, {'from': 80, 'color': '#e5534b'}]}, id='gauPv', tag='NOVA_NPV'))
    ws += [label(256, 164, 148, 18, '현재값 (PV)', size=12, color=SUB),
           w('numeric', 256, 184, 148, 70, {'preset': 'led', 'radius': 6}, id='numPv', tag='NOVA_NPV'),
           label(256, 266, 148, 18, '설정값 (SP)', size=12, color=SUB),
           w('numeric', 256, 286, 148, 70, {'preset': 'vfd', 'radius': 6}, id='numSp', tag='NOVA_SP'),
           label(44, 372, 110, 36, '사용 중인 SP', size=13, color=SUB),
           box('numeric', 150, 370, 70, 40, 'NOVA_SP_NO', id='numSpNo', showUnit=False, align='center'),
           label(236, 372, 60, 36, 'PID', size=13, color=SUB, align='right'),
           box('numeric', 304, 370, 100, 40, 'NOVA_PID_NO', id='numPid', showUnit=False, align='center')]
    # 제어 출력
    ws += panel(440, 96, 400, 330, '제어 출력', '출력량 · 가열 출력')
    ws += [w('tank', 464, 178, 130, 228, {'min': 0, 'max': 100, 'fillColor': '#ff8a3d', 'bgColor': '#0b111a', 'shellColor': '#3a4a62', 'showValue': True, 'showScale': True, 'ticks': 5}, id='tnkMv', tag='NOVA_MV'),
           label(454, 158, 150, 16, '제어 출력 (MV)', size=11, color=SUB, align='center'),
           w('bar', 626, 178, 70, 228, {'preset': 'led', 'orientation': 'v', 'min': 0, 'max': 100}, id='barHout', tag='NOVA_H_OUT'),
           label(606, 158, 110, 16, '가열 출력', size=11, color=SUB, align='center'),
           label(724, 166, 100, 18, '출력량', size=12, color=SUB),
           box('numeric', 724, 186, 100, 52, 'NOVA_MV', id='numMv', color='#ff8a3d'),
           label(724, 250, 100, 18, '가열', size=12, color=SUB),
           box('numeric', 724, 270, 100, 52, 'NOVA_H_OUT', id='numHout'),
           lamp(724, 336, 100, 32, '경보 1', 'NOVA_ALM_STS', 0, on='#e5534b', id='lmpA1'),
           lamp(724, 374, 100, 32, '경보 2', 'NOVA_ALM_STS', 1, on='#e5534b', id='lmpA2')]
    # 운전 조작
    ws += panel(856, 96, 400, 330, '운전 조작', '실제 장비에 적용됩니다')
    ws += [w('status', 876, 164, 176, 52, {'mode': 'bit', 'fontSize': 20, 'radius': 8, 'noneText': '운전 중', 'noneColor': '#ffffff', 'noneBg': '#1f8f4e',
                                          'states': [{'bit': 0, 'text': '정지', 'color': '#c4ccd8', 'bg': '#2a3445'}]}, id='stNova', tag='NOVA_NOW_STS'),
           w('switch', 1068, 164, 168, 52, {'onValue': 0, 'offValue': 1, 'onText': '운전', 'offText': '정지', 'onColor': '#1f8f4e', 'offColor': '#3a4250',
                                           'confirm': '고온실 운전을 시작합니다. 계속할까요?', 'confirmOff': '고온실 운전을 정지합니다. 계속할까요?'},
             id='swRun', tag='NOVA_RS', activeWhen=when('NOVA_NOW_STS', 'bitNone', bits=[0])),
           w('selector', 876, 226, 360, 190, {'fontSize': 17, 'titleSize': 14, 'title': '제어 동작', 'options': [{'value': 0, 'text': '자동'}, {'value': 1, 'text': '수동'}],
                                             'activeColor': '#3d8bff', 'confirm': '제어 동작을 바꿉니다. 계속할까요?'}, id='selAm', tag='NOVA_AUTO_MAN')]
    # 설정값
    ws += panel(24, 442, 400, 294, '설정값', 'SP1 ~ SP4')
    ws.append(w('selector', 44, 504, 360, 132, {'fontSize': 15, 'options': [{'value': v, 'text': f'SP{v}'} for v in (1, 2, 3, 4)], 'startAngle': -60, 'endAngle': 60,
                                               'activeColor': '#2dd4bf', 'confirm': '사용할 설정값을 바꿉니다. 계속할까요?'}, id='selSp', tag='NOVA_SP_SEL'))
    for k in range(4):
        x = 44 + k * 92
        ws += [label(x, 644, 84, 16, f'SP{k + 1}', size=12, color=SUB, align='center'),
               box('input', x, 662, 84, 54, f'NOVA_SP{k + 1}', id=f'inpSp{k + 1}', fontSize=20, showUnit=False, align='center')]
    # 수동 출력
    ws += panel(440, 442, 400, 294, '수동 출력', '제어 동작이 수동일 때')
    ws += [label(460, 512, 360, 18, '수동 제어 출력량', size=12, color=SUB),
           dict(box('input', 460, 534, 360, 62, 'NOVA_MAN_MV', id='inpManMv'), enableWhen=MAN),
           label(460, 612, 360, 18, '빠른 설정', size=12, color=SUB)]
    for k, v in enumerate((0, 50, 100)):
        ws.append(w('button', 460 + k * 124, 634, 112, 56, {'text': f'{v} %', 'action': 'set', 'value': v, 'fontSize': 18, 'color': '#2456a8',
                                                           'confirm': f'수동 출력을 {v} %로 바꿉니다. 계속할까요?'}, id=f'btnMv{v}', tag='NOVA_MAN_MV', enableWhen=MAN))
    ws.append(label(460, 700, 360, 18, '자동일 때는 입력과 단추가 잠깁니다', size=11, color='#5b6d86'))
    # PID · 경보
    ws += panel(856, 442, 400, 294, 'PID 1 · 경보 설정', '제어 상수')
    for k, (cap, tag) in enumerate((('비례 (P)', 'NOVA_PID1_P'), ('적분 (I)', 'NOVA_PID1_I'), ('미분 (D)', 'NOVA_PID1_D'))):
        x = 876 + k * 122
        ws += [label(x, 512, 114, 18, cap, size=12, color=SUB), box('input', x, 534, 114, 62, tag, id=f'inpPid{k}', fontSize=22)]
    for k, (cap, tag) in enumerate((('경보 1 설정값', 'NOVA_AL1'), ('경보 2 설정값', 'NOVA_AL2'))):
        x = 876 + k * 183
        ws += [label(x, 612, 175, 18, cap, size=12, color=SUB), box('input', x, 634, 175, 62, tag, id=f'inpAl{k}')]
    ws += footer()
    save(screen('demo_nova', '고온실 온도제어', ws), tok)

if 'alarm' in which: alarm_screen()
if 'run' in which: run_screen()
if 'nova' in which: nova_screen()
