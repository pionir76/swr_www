"""CLIMA-LINK 데모 화면을 만드는 공용 도구(위젯 생성 함수, 배너, 저장)."""
import json, sys, urllib.parse
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from api import call

W, H = 1280, 800
# 색
BG      = '#0d131c'   # 화면 바탕
BANNER  = '#111b2a'
PANEL   = '#162030'
PANEL_B = '#25344a'
LINE    = '#2a3b54'
TXT     = '#e6ecf5'
SUB     = '#8ea2bd'
ACCENT  = '#3d8bff'
ACCENT2 = '#2dd4bf'

_n = [0]
def _id(prefix):
    _n[0] += 1
    return f'{prefix}{_n[0]}'

def w(type_, x, y, ww, hh, props=None, id=None, tag=None, **extra):
    d = {'id': id or _id(type_[:3]), 'type': type_, 'x': x, 'y': y, 'w': ww, 'h': hh, 'props': props or {}}
    if tag: d['tag'] = tag
    d.update(extra)
    # 동작 조건·쓰기 태그는 props가 아니라 위젯 필드다 — 도우미 함수가 props로 넘겨도 제자리로 옮긴다
    for k in ('visibleWhen', 'enableWhen', 'activeWhen', 'writeTag'):
        if k in d['props']: d[k] = d['props'].pop(k)
    return d

def rect(x, y, ww, hh, fill=PANEL, stroke=PANEL_B, radius=12, sw=1, id=None):
    return w('rect', x, y, ww, hh, {'fill': fill, 'stroke': stroke, 'strokeWidth': sw, 'radius': radius}, id=id)

def label(x, y, ww, hh, text, size=15, color=TXT, bold=False, align='left', id=None, tag=None, **p):
    props = {'text': text, 'fontSize': size, 'color': color, 'bold': bold, 'align': align}
    props.update(p)
    return w('label', x, y, ww, hh, props, id=id, tag=tag)

def panel(x, y, ww, hh, title, sub=None):
    """제목 줄이 있는 패널: 바탕 + 왼쪽 강조선 + 제목 + 구분선"""
    out = [rect(x, y, ww, hh),
           rect(x + 20, y + 20, 4, 20, fill=ACCENT, stroke=ACCENT, radius=2, sw=0),
           label(x + 34, y + 16, ww - 60, 28, title, size=17, bold=True)]
    if sub:
        out.append(label(x + 34, y + 16, ww - 54, 28, sub, size=12, color=SUB, align='right'))
    out.append(rect(x + 20, y + 54, ww - 40, 1, fill=LINE, stroke=LINE, radius=0, sw=0))
    return out

LOGO = ("data:image/svg+xml," + urllib.parse.quote(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>"
    "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#3d8bff'/><stop offset='1' stop-color='#2dd4bf'/></linearGradient></defs>"
    "<rect width='64' height='64' rx='14' fill='url(#g)'/>"
    "<path d='M20 44V26a12 12 0 0 1 24 0v18' fill='none' stroke='#fff' stroke-width='5' stroke-linecap='round'/>"
    "<path d='M14 44h36' stroke='#fff' stroke-width='5' stroke-linecap='round'/>"
    "<circle cx='32' cy='30' r='4' fill='#fff'/></svg>"))

NAV = [('main', '메인', 'screen_1'), ('run', '운전 현황', 'demo_run'), ('alarm', '경보 설정', 'demo_alarm'), ('nova', '온도제어', 'demo_nova')]

def banner(title, active, nav=True, status_widget=None):
    """모든 화면 위쪽에 같은 배너. active = 지금 화면의 nav 키"""
    out = [rect(0, 0, W, 76, fill=BANNER, stroke=BANNER, radius=0, sw=0),
           rect(0, 76, W, 2, fill=ACCENT, stroke=ACCENT, radius=0, sw=0),
           w('image', 24, 16, 44, 44, {'src': LOGO, 'fit': 'ratio', 'radius': 0}),
           label(80, 14, 220, 30, 'CLIMA-LINK', size=24, bold=True),
           label(81, 44, 220, 18, '챔버 통합 관제 시스템', size=12, color=SUB),
           rect(300, 22, 1, 32, fill=LINE, stroke=LINE, radius=0, sw=0),
           label(318, 22, 260, 32, title, size=19, bold=True, color='#cfe0ff')]
    if nav:
        x = W - 24 - len(NAV) * 132 + 12
        for key, text, screen in NAV:
            on = key == active
            out.append(w('screenlink', x, 18, 120, 40, {'screen': screen, 'text': text, 'mode': 'replace', 'fontSize': 15,
                                                         'color': ACCENT if on else '#1d2b40', 'textColor': '#ffffff' if on else '#b9c8dd'}, id=f'nav_{key}'))
            x += 132
    return out

def footer():
    return [label(24, H - 30, 600, 20, 'CLIMA-LINK  ·  Powered by SmartRoute', size=11, color='#5b6d86')]

def screen(id_, title, widgets, size=(W, H), background=BG):
    return {'id': id_, 'title': title,
            'content': {'format': 'whmi.screen', 'version': '0.1', 'id': id_, 'title': title, 'background': background,
                        'size': {'w': size[0], 'h': size[1]}, 'widgets': widgets}}

def login():
    return call('POST', '/api/login', {'username': 'admin', 'password': '1234'})[1]['token']

def save(sc, tok=None):
    """없으면 만들고, 있으면 지금 revision으로 덮어쓴다"""
    tok = tok or login()
    ids = [x['id'] for x in sc['content']['widgets']]
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    st, cur = call('GET', '/api/hmi/screens/' + sc['id'], None, tok)
    if st == 200:
        r = call('PUT', '/api/hmi/screens/' + sc['id'], {'title': sc['title'], 'content': sc['content'], 'revision': cur['revision']}, tok)
    else:
        r = call('POST', '/api/hmi/screens', sc, tok)
    print(sc['id'], r)
    return r
