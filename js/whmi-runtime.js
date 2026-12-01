// WHMI 런타임: project → tags/screen JSON 로드 → SVG 렌더 → 값 폴링 → 위젯 갱신
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svg(name, attrs, parent) {
    const el = document.createElementNS(SVG_NS, name);
    for (const k in attrs) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }

  // 위젯 레지스트리. 위젯 구현: { defaults, create(g, w, p, ctx) -> { update(info)? } }
  const registry = {};
  const WHMI = (window.WHMI = {
    svg,
    register(type, impl) { registry[type] = impl; },
    // 편집기(whmi-editor.js)용 — 등록된 위젯 타입 목록과 구현 조회
    types() { return Object.keys(registry); },
    impl(type) { return registry[type]; },
  });

  // 위젯 하나를 parent 아래에 그린다 — 실행 런타임과 편집기 미리보기가 같은 코드로 그린다.
  // 반환: { g, p, inst }. 알 수 없는 타입이면 점선 상자로 대체(inst는 빈 객체).
  function drawWidget(parent, w, ctx, before) {
    const impl = registry[w.type];
    const g = svg('g', { transform: `translate(${w.x},${w.y})`, class: `w w-${w.type}`, 'data-id': w.id });
    parent.insertBefore(g, before || null);
    if (!impl) {
      console.warn(`[whmi] 알 수 없는 위젯 타입: ${w.type} (${w.id})`);
      svg('rect', { width: w.w, height: w.h, class: 'unknown' }, g);
      svg('text', { x: 4, y: 16, class: 'unknown-text' }, g).textContent = `? ${w.type}`;
      return { g, p: {}, inst: {} };
    }
    const p = Object.assign({}, impl.defaults, w.props);
    const inst = impl.create(g, w, p, ctx) || {};
    return { g, p, inst };
  }
  WHMI.drawWidget = drawWidget;

  // 위젯이 실제로 보이게 그린 범위(위젯 좌표, {x, y, w, h}) — 편집기가 바운딩 박스를 내용에
  // 맞춰 넓힐 때 쓴다. getBBox()는 clip-path로 잘린 부분까지 세므로, 잘림 영역과 교집합을 낸다.
  // 회전·이동(transform)도 반영. 선 두께와 필터(발광·그림자) 번짐은 세지 않는다.
  function contentBox(g) {
    const inv = g.getCTM().inverse();
    const toLocal = (el, bb) => {
      const m = inv.multiply(el.getCTM());
      const xs = [], ys = [];
      for (const [x, y] of [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height]]) {
        xs.push(m.a * x + m.c * y + m.e);
        ys.push(m.b * x + m.d * y + m.f);
      }
      return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    };
    const cut = (a, b) => (b ? { x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) } : a);
    let box = null;
    const walk = (el, clip) => {
      if (el.nodeType !== 1 || /^(defs|clipPath|mask|title|style)$/.test(el.tagName)) return;
      if (getComputedStyle(el).display === 'none') return;
      const ref = /url\(#([^)]+)\)/.exec(el.getAttribute('clip-path') || '');
      const cp = ref && document.getElementById(ref[1]);
      if (cp && cp.firstElementChild) clip = cut(toLocal(el, cp.firstElementChild.getBBox()), clip);
      if (el.tagName === 'g' || el.tagName === 'svg' || el.tagName === 'a') {
        for (const c of el.children) walk(c, clip);
        return;
      }
      const bb = el.getBBox();
      if (!bb.width && !bb.height) return;
      const r = cut(toLocal(el, bb), clip);
      if (r.x2 <= r.x1 || r.y2 <= r.y1) return;   // 완전히 잘려 안 보임
      box = box ? { x1: Math.min(box.x1, r.x1), y1: Math.min(box.y1, r.y1), x2: Math.max(box.x2, r.x2), y2: Math.max(box.y2, r.y2) } : r;
    };
    for (const c of g.children) walk(c, null);
    return box && { x: box.x1, y: box.y1, w: box.x2 - box.x1, h: box.y2 - box.y1 };
  }
  WHMI.contentBox = contentBox;

  async function loadJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  // ---- 데이터 소스 -------------------------------------------------------
  // 읽기:  GET  {readUrl}?tags=A,B  → { "ts": 1700000000000, "values": { "A": { "v": 1.2, "q": "good" } } }
  // 쓰기:  POST {writeUrl} { "tag": "A", "v": 1 } → 2xx
  class HttpSource {
    constructor(cfg) {
      this.readUrl = cfg.readUrl || '/api/values';
      this.writeUrl = cfg.writeUrl || '/api/write';
      this.pollMs = cfg.pollMs || 1000;
    }
    async read(ids) {
      // 각 id만 개별 인코딩하고 콤마는 그대로 둔다 — 전체를 encodeURIComponent로 감싸면
      // 콤마가 %2C로 인코딩돼 "하나의 태그명"처럼 보여, 디코딩 없이 그대로 split하는
      // 서버에서는 아무 태그도 못 찾는다(실제 HMI 태그 API에서 이 버그로 값이 전부
      // 비어 보이는 문제가 있었음 — SwrHmiSource도 동일하게 수정).
      const res = await fetch(`${this.readUrl}?tags=${ids.map(encodeURIComponent).join(',')}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).values || {};
    }
    async write(id, v) {
      const res = await fetch(this.writeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag: id, v }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    }
  }

  // ---- 원본(raw) ↔ 값 — 원본 데이터 원칙(docs/architecture/overview.md §5.1) ---------------
  // 서버는 원본 워드(uint16)만 주고받고 배율은 여기서 적용한다. 원본 1234에 레지스터 배율 0.1이면
  // 123.4, 태그 배율 0.01이면 12.34 — 둘은 독립이고 태그 배율이 비면 레지스터 배율을 물려받는다.
  // 표시 자릿수는 배율에서 정한다(0.01 → 2자리).
  // src: 태그 source 또는 레지스터 객체 { registerType|type, scale, isSigned, minValue, maxValue }
  const BOOL_REGS = ['coil', 'discrete_input'];
  const RAW = {
    // 레지스터 min/max는 "제한 없음"을 아주 큰 수(double 최댓값)로 내려준다
    hasLimit: (v) => v != null && Number.isFinite(v) && Math.abs(v) < 1e15,
    digits: (scale) => (scale > 0 ? Math.max(0, -Math.round(Math.log10(scale))) : 0),
    isBool: (src) => !!src && BOOL_REGS.includes(src.registerType || src.type),
    // 로직 태그(expr)·설정값 태그(param) — 값이 원본이 아니라 서버가 준 value(hmi.md §5.2, §5.4)
    isCalc: (t) => !!t && !!t.kind && t.kind !== 'register',
    scaleOf: (t, src = t && t.source) => (t && t.scale) ?? (src && src.scale) ?? 1,
    // 원본 → 값. 값 없음(null — 통신 불량·2워드 이상 레지스터)은 null
    toValue(raw, t, src = t && t.source) {
      if (raw == null) return null;
      if (RAW.isBool(src)) return raw ? 1 : 0;
      const s = RAW.scaleOf(t, src);
      const n = src && src.isSigned && raw > 32767 ? raw - 65536 : raw;
      return Number((n * s).toFixed(RAW.digits(s)));   // 2472 * 0.1 = 247.20000000000002 방지
    },
    // 값 → 원본 워드(uint16, 음수는 2의 보수). 워드로 담을 수 없는 값이면 오류
    toRaw(v, t, src = t && t.source) {
      if (RAW.isBool(src)) return v === true || Number(v) ? 1 : 0;
      const s = RAW.scaleOf(t, src);
      const n = Math.round(Number(v) / s);
      const [lo, hi] = src && src.isSigned ? [-32768, 32767] : [0, 65535];
      if (!Number.isFinite(n) || n < lo || n > hi) {
        const f = (x) => (x * s).toFixed(RAW.digits(s));
        throw new Error(`${v}은(는) 쓸 수 있는 범위(${f(lo)} ~ ${f(hi)}) 밖입니다`);
      }
      return n < 0 ? n + 65536 : n;
    },
    // 설정값 태그에 쓸 값 — 값 형식에 맞는 타입으로(숫자 / 참·거짓 / 글자). 맞출 수 없으면 오류
    paramValue(v, t) {
      const vt = t.source && t.source.valueType;
      if (vt === 'bool') return !(v === false || v === 0 || v === '' || v === '0' || v === 'false' || v == null);
      if (vt === 'number') { const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v); if (v === '' || v == null || !Number.isFinite(n)) throw new Error(`${v}은(는) 숫자가 아닙니다`); return n; }
      return String(v);
    },
    // 태그가 실제로 쓰는 최소/최대·자릿수. 최소/최대가 비면 레지스터 값(레지스터 배율 기준)을 태그 배율로 환산.
    // source가 없는 태그(데모 데이터소스의 tags.json)는 태그 값 그대로.
    limits(t = {}, src = t.source) {
      if (!src || RAW.isCalc(t)) return { min: t.min ?? null, max: t.max ?? null, decimals: t.decimals ?? 0 };
      const s = RAW.scaleOf(t, src);
      const d = RAW.isBool(src) ? 0 : RAW.digits(s);
      const inh = (x) => (RAW.hasLimit(x) ? Number(((x / (src.scale || 1)) * s).toFixed(d)) : null);
      return { min: t.min ?? inh(src.minValue), max: t.max ?? inh(src.maxValue), decimals: d };
    },
    // 값 응답 → 위젯이 쓰는 모양: 원본(raw)에서 v·decimals를 계산해 넣는다.
    // tags: { id: 태그 }. raw가 없는 응답(데모 데이터소스)은 그대로 둔다.
    decode(values, tags) {
      const out = {};
      for (const id in values) {
        const x = values[id];
        const t = tags[id];
        // 계산·설정값 태그는 value를 그대로 — 자릿수는 태그의 decimals(서버가 그 자릿수로 반올림해 준다),
        // 지정하지 않았으면 소수가 있을 때 2자리까지. register 태그는 원본을 변환
        out[id] = x && 'value' in x
          ? { ...x, v: x.value, decimals: t && t.decimals != null ? t.decimals : typeof x.value === 'number' && !Number.isInteger(x.value) ? 2 : 0 }
          : x && t && t.source && 'raw' in x
            ? { ...x, v: RAW.toValue(x.raw, t), decimals: RAW.limits(t).decimals } : x;
      }
      return out;
    },
  };
  WHMI.raw = RAW;

  // ---- 시간 글자 ↔ 초 — 시간 위젯(hmi-widgets.md "time") ---------------------------------
  // 모양 timePattern "ms"(분:초) | "hm"(시:분) | "hms"(시:분:초), 구분 timeSep "colon"(01:35) | "letter"(01M35S).
  // 첫 칸은 timeDigits 자리까지 0을 채우고 넘치면 그대로 늘어난다(6000초 → 100:00).
  const TIME = {
    fields: (p) => (p.timePattern === 'hms' ? 3 : 2),
    hint: (p) => ({ ms: '분:초', hm: '시:분', hms: '시:분:초' }[p.timePattern] || '시:분:초'),
    // 값이 없을 때(불량·연결 없음) 보일 글자 — 모양과 같은 칸 수
    blank: (p) => (p.timePattern === 'hms' ? '--:--:--' : '--:--'),
    // 초 → 글자. 음수는 negText(있으면) 또는 "-00:00:01"
    format(sec, p) {
      if (sec == null || !Number.isFinite(Number(sec))) return TIME.blank(p);
      const n = Math.round(Number(sec));
      if (n < 0) return p.negText ? String(p.negText) : `-${TIME.format(-n, p)}`;
      const z = (x, d = 2) => String(x).padStart(d, '0');
      const d = Math.max(1, Math.min(6, Number(p.timeDigits) || 2));
      const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60);
      const parts = p.timePattern === 'ms' ? [[z(Math.floor(n / 60), d), 'M'], [z(n % 60), 'S']]
        : p.timePattern === 'hm' ? [[z(h, d), 'H'], [z(m), 'M']]
        : [[z(h, d), 'H'], [z(m), 'M'], [z(n % 60), 'S']];
      return p.timeSep === 'letter' ? parts.map(([v, u]) => v + u).join('') : parts.map(([v]) => v).join(':');
    },
    // 글자 → 초. "1:35"처럼 콜론으로, 콜론이 없으면 모양의 마지막 칸으로 읽는다.
    // 음의 정수("-1")는 특수 값으로 그대로 통과. 읽을 수 없으면 null
    parse(str, p) {
      const s = String(str).trim();
      if (/^-\d+$/.test(s)) return Number(s);
      const parts = s.split(':').map((x) => x.trim());
      if (!parts.length || parts.length > TIME.fields(p) || !parts.every((x) => /^\d+$/.test(x))) return null;
      const n = parts.map(Number);
      if (n.slice(1).some((x) => x > 59)) return null;          // 첫 칸이 아닌 칸은 0~59
      while (n.length < TIME.fields(p)) n.unshift(0);
      return p.timePattern === 'ms' ? n[0] * 60 + n[1] : p.timePattern === 'hm' ? n[0] * 3600 + n[1] * 60 : n[0] * 3600 + n[1] * 60 + n[2];
    },
  };
  WHMI.time = TIME;

  // 태그를 여러 개 연결하는 위젯(구현의 tagSlots(p) → [[속성 이름, 표시 이름]])의 지금 연결 —
  // 실행 화면의 값 갱신, 태그 관리의 사용처·점검이 함께 쓴다. → [{ key, label, id }] (연결된 자리만)
  WHMI.slotTags = (w) => {
    const impl = registry[w.type];
    if (!impl || !impl.tagSlots) return [];
    const p = Object.assign({}, impl.defaults, w.props);
    return impl.tagSlots(p).map(([key, label]) => ({ key, label, id: p[key] })).filter((x) => x.id);
  };
  WHMI.SCALE_TYPES = new Set(['gauge', 'tank', 'bar']);   // 눈금 범위(min/max)를 위젯에서 덮어쓸 수 있는 타입

  // swr_web 백엔드의 HMI 태그 API(referencs/api-spec.md §14) 전용 데이터소스.
  // HttpSource와 달리 인증이 필요해 apiFetch(config.js, 토큰 자동 첨부)를 쓰고,
  // 엔드포인트 경로도 고정(/api/hmi/*)이라 cfg.readUrl/writeUrl은 쓰지 않는다.
  // 값은 원본(raw)으로 주고받고 배율은 RAW가 적용한다.
  class SwrHmiSource {
    constructor(cfg, tags) {
      this.pollMs = cfg.pollMs || 1000;
      this.tags = tags;
    }
    async read(ids) {
      const res = await apiFetch(`/api/hmi/values?tags=${ids.map(encodeURIComponent).join(',')}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return RAW.decode((await res.json()).values || {}, this.tags);
    }
    async write(id, v) {
      const t = this.tags[id];
      // 설정값 태그(param)는 원본이 아니라 값으로 쓴다 — 서버가 타입을 엄격히 보므로 값 형식에 맞춰 보낸다
      const body = t && t.kind === 'param' ? { tag: id, value: RAW.paramValue(v, t) } : { tag: id, raw: RAW.toRaw(v, t) };
      const res = await apiFetch('/api/hmi/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // 서버의 쓰기 범위 검사(422: min·max·value는 표시 값 기준, 제한 없는 쪽은 null), 읽기 전용·로직 태그(405)
        const e = await res.json().catch(() => ({}));
        throw new Error(res.status === 422 && ('min' in e || 'max' in e)
          ? `${e.value}은(는) 쓸 수 있는 범위(${e.min ?? '…'} ~ ${e.max ?? '…'}) 밖입니다`
          : res.status === 405 ? '쓸 수 없는 태그입니다(읽기 전용 또는 로직 태그)' : errText(e.error) ?? `HTTP ${res.status}`);
      }
    }
  }

  // ---- 대화상자 (확인 / 값 입력) -------------------------------------------
  const dlg = {
    root: null,
    open(html) {
      if (!this.root) {
        this.root = document.createElement('div');
        this.root.className = 'dlg-backdrop';
      }
      // 전체 화면 중엔 전체 화면 요소 밖(body)에 붙이면 보이지 않으므로 그 안에 띄운다
      const host = document.fullscreenElement || document.webkitFullscreenElement || document.body;
      if (this.root.parentNode !== host) host.appendChild(this.root);
      this.root.innerHTML = `<div class="dlg">${html}</div>`;
      this.root.hidden = false;
      return this.root.querySelector('.dlg');
    },
    close() { this.root.hidden = true; this.root.innerHTML = ''; },
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function confirmDialog(message) {
    return new Promise((resolve) => {
      const d = dlg.open(`<p>${esc(message)}</p>
        <div class="dlg-btns"><button data-r="0">취소</button><button data-r="1" class="primary">확인</button></div>`);
      d.addEventListener('click', (e) => {
        const r = e.target.dataset && e.target.dataset.r;
        if (r == null) return;
        dlg.close();
        resolve(r === '1');
      });
    });
  }

  // time: 시간 위젯의 모양 속성 — 있으면 "01:35" 모양으로 입력받고 값(value·min·max·결과)은 초다.
  // min/max가 null이면 그쪽 제한 없음. validate(v) → 오류 문구 | null (위젯이 더하는 검사)
  function inputDialog({ title, value, min, max, decimals, unit, time, validate }) {
    return new Promise((resolve) => {
      // 부동소수점 오차(예: 121 * 0.1 = 12.100000000000001) 그대로 넣지 않도록 decimals로 반올림.
      // numeric/gauge 등 표시 위젯은 fmt()에서 이미 이렇게 하고 있는데, 입력창 초기값만 빠져 있었다.
      const show = (x) => (time ? (x < 0 ? String(x) : TIME.format(x, { ...time, timeSep: 'colon', negText: '' })) : String(x));
      const initial = value == null ? '' : time ? show(Number(value)) : Number(value).toFixed(decimals);
      const range = min != null && max != null ? `범위 ${show(min)} ~ ${show(max)}` : min != null ? `${show(min)} 이상` : max != null ? `${show(max)} 이하` : '';
      const d = dlg.open(`<p>${esc(title)}</p>
        ${time ? `<input type="text" inputmode="numeric" spellcheck="false" autocomplete="off" value="${esc(initial)}">`
    : `<input type="number" step="any" value="${initial}">`}
        <div class="dlg-hint">${range} ${time ? `(${TIME.hint(time)})` : esc(unit || '')}</div>
        <div class="dlg-err"></div>
        <div class="dlg-btns"><button data-r="0">취소</button><button data-r="1" class="primary">확인</button></div>`);
      const input = d.querySelector('input');
      const err = d.querySelector('.dlg-err');
      input.focus();
      input.select();
      const submit = () => {
        const v = time ? TIME.parse(input.value, time) : Number(input.value);
        if (input.value.trim() === '' || v == null || !Number.isFinite(v)) {
          err.textContent = time ? `${TIME.hint(time)} 모양으로 입력하세요. 예: ${show(95)}` : '숫자를 입력하세요.';
          return;
        }
        if ((min != null && v < min) || (max != null && v > max)) { err.textContent = `${range.replace(/^범위 /, '')} 범위를 벗어났습니다.`; return; }
        const msg = validate && validate(v);
        if (msg) { err.textContent = msg; return; }
        dlg.close();
        resolve(time ? v : Number(v.toFixed(decimals)));
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') { dlg.close(); resolve(null); }
      });
      d.addEventListener('click', (e) => {
        const r = e.target.dataset && e.target.dataset.r;
        if (r === '1') submit();
        if (r === '0') { dlg.close(); resolve(null); }
      });
    });
  }

  WHMI.dialog = { open: (html) => dlg.open(html), close: () => dlg.close(), confirm: confirmDialog };
  WHMI.esc = esc;

  // ---- 화면 런타임 ---------------------------------------------------------
  class ScreenRuntime {
    constructor(container, screen, tags, source, status, nav, idPrefix) {
      // idPrefix: 팝업용 — 위젯이 만드는 clip·gradient id가 위젯 id 기준이라, 본 화면과 같은 위젯 id가 있으면 겹친다
      this.screen = idPrefix ? { ...screen, widgets: screen.widgets.map((w) => ({ ...w, id: idPrefix + w.id })) } : screen;
      this.tags = tags;
      this.source = source;
      this.status = status;
      this.nav = nav || {}; // { goto(screenId) } — screenlink 위젯이 쓰는 화면 전환 진입점
      this.bindings = new Map(); // tagId -> [{ w, p, inst, g }]
      this.items = [];           // 모든 위젯(태그 없는 위젯 포함) — 상태 칸(보이기 등)은 위젯마다 판정
      this.values = {};          // tagId -> { v, q, min?, max? }
      this.extraPollTags = new Set(); // 상태 칸 조건(visibleWhen/enableWhen/activeWhen)이 보는 태그
      this.timer = null;
      this.render(container);
    }

    // 화면 전환/페이지 이탈 시 호출 — 폴링 타이머를 반드시 정리해야 숨겨진 화면이
    // 백그라운드에서 계속 돌지 않는다.
    destroy() {
      clearTimeout(this.timer);
      this.timer = null;
      if (this.onDestroy) this.onDestroy();   // 본 화면이면 떠 있는 팝업도 함께 닫는다
    }

    render(container) {
      const { w: W, h: H } = this.screen.size;
      container.innerHTML = '';
      const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet', class: 'whmi-screen' }, container);
      const defs = svg('defs', {}, root);
      svg('rect', { width: W, height: H, fill: this.screen.background || '#14181f' }, root);

      const ctx = {
        defs,
        tag: (id) => this.tags[id],
        write: (w, v, confirmMsg) => this.write(w, v, confirmMsg),
        writeMany: (w, pairs, confirmMsg) => this.writeMany(w, pairs, confirmMsg),
        inputDialog,
        goto: (screenId) => this.nav.goto && this.nav.goto(screenId),
        popup: (screenId) => (this.nav.popup ? this.nav.popup(screenId) : this.nav.goto && this.nav.goto(screenId)),
      };

      // 배열 순서 = 그리기 순서(z-order)
      for (const w of this.screen.widgets) {
        if (!registry[w.type]) { drawWidget(root, w, ctx); continue; }
        if (w.tag && !this.tags[w.tag]) console.warn(`[whmi] 정의되지 않은 태그: ${w.tag} (${w.id})`);
        // 상태 칸 조건이 보는 태그는 그 태그에 연결된 위젯이 없어도 값을 받아야 하므로 폴링 대상에 넣는다
        for (const t of WHMI.rules.tagsOf(w.visibleWhen, w.enableWhen, w.activeWhen)) this.extraPollTags.add(t);
        // 쓰기 태그(표시와 다른 곳에 쓰는 위젯, 예: NSP 표시 / TSP 쓰기) — 쓰기 권한·통신 상태를 알아야 하므로 폴링
        if (w.writeTag) this.extraPollTags.add(w.writeTag);
        // 태그를 여러 개 연결하는 위젯(시간)의 자리 태그
        for (const s of WHMI.slotTags(w)) {
          if (!this.tags[s.id]) console.warn(`[whmi] 정의되지 않은 태그: ${s.id} (${w.id} ${s.label})`);
          this.extraPollTags.add(s.id);
        }
        const { g, p, inst } = drawWidget(root, w, ctx);
        const item = { w, p, inst, g };
        this.items.push(item);
        if (w.tag && inst.update) {
          if (!this.bindings.has(w.tag)) this.bindings.set(w.tag, []);
          this.bindings.get(w.tag).push(item);
        }
        this.refresh(item, true);   // 값이 오기 전 첫 모습(판정 불가 상태)
      }
    }

    // 상태 칸 3개 판정 — 판정 엔진(WHMI.rules) 결과를 칸별 규칙으로(docs/architecture/hmi.md §5.5)
    //  visible  조건 거짓이면 숨김, 판정 불가(통신 불량 등)면 보임 — 정보를 감추지 않는 쪽
    //  enabled  조건이 참일 때만 조작 허용(거짓·판정 불가면 막음)
    //  active   조건 참이면 켜짐, 거짓·판정 불가면 꺼짐. 조건이 없으면 undefined(위젯이 자기 값으로 판단)
    states(w) {
      const R = WHMI.rules;
      const at = (c) => { const n = R.normalize(c); return n ? R.test(n, this.values[n.tag]) : undefined; };
      const vis = at(w.visibleWhen), en = at(w.enableWhen), act = at(w.activeWhen);
      return {
        visible: vis !== false,
        enabled: en === undefined ? true : en === true,
        active: act === undefined ? undefined : act === true,
      };
    }

    // 위젯 하나를 지금 값으로 다시 반영. initial: 첫 폴링 전(품질 표시는 값이 온 뒤부터)
    refresh(item, initial) {
      const { w, p, inst, g } = item;
      const st = this.states(w);
      g.classList.toggle('w-hidden', !st.visible);
      // 자기 태그가 없어도 켜짐 상태 조건이 있으면(예: 태그 없는 램프가 다른 태그로 켜짐) 갱신 —
      // 이때 값·품질은 조건 태그의 것을 쓴다(조건 태그가 통신 불량이면 흐리게)
      const multi = registry[w.type] && registry[w.type].tagSlots;
      const src = w.tag || (st.active !== undefined && WHMI.rules.normalize(w.activeWhen).tag);
      if (!inst.update || (!src && !multi)) return;
      const info = multi ? this.slotInfo(w, p, st) : this.info(w, p, this.values[src], st);
      if (!initial) {
        // bad: 흐리게+값 자리 대체(기존). normal: 값은 그대로 두고 연한 경고 표시만(§2.2).
        g.classList.toggle('q-bad', info.quality === 'bad');
        g.classList.toggle('q-normal', info.quality === 'normal');
      }
      inst.update(info);
    }

    // 위젯이 보는 값 정보.
    // min/max: 위젯 props > 태그(비면 레지스터 값을 태그 배율로 환산, RAW.limits) > 기본값
    // decimals: 배율에서 정한 자릿수(RAW) — 위젯에서 덮어쓰지 않는다
    // unit/access: 위젯 props(unit만, 명시한 경우) > 실시간 값 응답(서버가 상속 적용) > 태그 정의
    // (docs/reference/hmi-widgets.md §2.1)
    // st: 상태 칸 판정 결과(states) — 조작 허용이 거짓이면 쓰기 불가, 켜짐 상태는 info.active로 위젯에
    info(w, p, raw, st = this.states(w)) {
      const t = this.tags[w.tag] || {};
      const pick = (...xs) => xs.find((x) => x != null);
      // quality는 3단계(good/normal/bad) — 값이 아예 없으면(통신 실패 등) bad로 간주.
      // 'disabled'(소스 장비가 통신 비활성, v는 null)도 bad와 똑같이 그리고 쓰기를 막는다.
      const disabled = !!raw && raw.q === 'disabled';
      const quality = disabled ? 'bad' : raw ? (raw.q || 'good') : 'bad';
      // 쓰기 가능 여부는 실제로 쓰는 태그(쓰기 태그가 있으면 그것) 기준
      const wraw = w.writeTag ? this.values[w.writeTag] : raw;
      const wt = w.writeTag ? this.tags[w.writeTag] || {} : t;
      const writable = !(wraw && wraw.q === 'disabled') && pick(wraw && wraw.access, wt.access) === 'rw' && st.enabled;
      const lim = RAW.limits(t);
      // 위젯이 덮어쓸 수 있는 것은 눈금 범위(게이지·탱크·막대)뿐 — 단위·입력 범위는 태그가 정한다(hmi.md §4)
      const sc = WHMI.SCALE_TYPES.has(w.type) ? p : {};
      return {
        value: raw ? raw.v : undefined,
        ok: quality !== 'bad',
        quality,
        min: pick(sc.min, lim.min, 0),
        max: pick(sc.max, lim.max, 100),
        unit: pick(raw && raw.unit, t.unit, ''),
        decimals: pick(raw && raw.decimals, lim.decimals, 0),
        writable,
        active: st.active,
        tag: t,
      };
    }

    // 태그를 여러 개 연결하는 위젯이 보는 값 정보 — 자리마다 info()와 같은 모양(slots[속성 이름]).
    // 품질은 가장 나쁜 자리 기준(하나라도 불량이면 불량), 쓰기는 연결한 태그가 모두 쓰기 가능할 때만.
    // 연결한 태그가 없으면 불량으로 본다
    slotInfo(w, p, st) {
      const slots = {};
      const list = WHMI.slotTags(w);
      for (const s of list) slots[s.key] = Object.assign(this.info({ ...w, tag: s.id, writeTag: undefined }, p, this.values[s.id], st), { label: s.label, id: s.id });
      const all = Object.values(slots);
      const quality = !all.length || all.some((x) => x.quality === 'bad') ? 'bad' : all.some((x) => x.quality === 'normal') ? 'normal' : 'good';
      return { slots, ok: quality !== 'bad', quality, writable: all.length > 0 && all.every((x) => x.writable), active: st.active };
    }

    apply(values) {
      // 1단계: this.values부터 전부 최신화 — enableWhen이 다른 위젯의 태그를 참조할 때
      // Map 순회 순서에 따라 한 틱 묵은 값을 보는 일이 없도록, update() 호출 전에
      // 모든 태그 값을 먼저 반영해둔다. 통신 실패 시(values={})엔 undefined가 되어
      // 마지막 값을 유지하지 않는다.
      for (const id of this.bindings.keys()) this.values[id] = values[id];
      for (const id of this.extraPollTags) this.values[id] = values[id];

      // 2단계: 값이 다 반영된 상태에서 모든 위젯 갱신(태그 없는 위젯도 상태 칸 판정)
      for (const item of this.items) this.refresh(item);
    }

    async poll() {
      clearTimeout(this.timer);
      const ids = [...new Set([...this.bindings.keys(), ...this.extraPollTags])];
      try {
        const values = ids.length ? await this.source.read(ids) : {};
        this.apply(values);
        this.status('ok', `갱신 ${new Date().toLocaleTimeString()}`);
      } catch (e) {
        this.apply({}); // 통신 실패 → 전체 품질 불량 표시 (마지막 값 유지하지 않음)
        this.status('err', `통신 오류: ${e.message}`);
      }
      this.timer = setTimeout(() => this.poll(), this.source.pollMs);
    }

    // 여러 태그에 차례로 쓰기(시간 위젯의 시·분·초) — pairs: [[태그 id, 값]]. 확인은 한 번, 하나라도
    // 쓸 수 없으면 아무것도 쓰지 않는다. 쓰는 도중 실패하면 거기서 멈춘다(앞의 것은 이미 쓰였다)
    async writeMany(w, pairs, confirmMsg) {
      if (!pairs.length) return;
      const bad = pairs.find(([id]) => !this.tags[id] || (this.values[id]?.access ?? this.tags[id].access) !== 'rw');
      if (bad || !this.states(w).enabled) { this.status('err', `쓰기 불가 태그: ${bad ? bad[0] : w.id}`); return; }
      if (confirmMsg && !(await confirmDialog(confirmMsg))) return;
      let cur = null;
      try {
        for (const [id, v] of pairs) { cur = id; await this.source.write(id, v); }
      } catch (e) {
        this.status('err', `쓰기 실패 (${cur}): ${e.message}`);
      }
      this.poll(); // 쓰기 결과를 바로 반영(일부만 쓰였을 때도)
    }

    async write(w, v, confirmMsg) {
      if (v == null) { this.status('err', `쓸 값이 지정되지 않은 위젯: ${w.id}`); return; }
      const target = w.writeTag || w.tag;   // 쓰기 태그가 있으면 그곳에(표시는 tag)
      const t = this.tags[target];
      // access는 실시간 값 응답으로 갱신될 수 있으므로(§2.1) 최신 폴링 결과를 우선 확인 —
      // 최종 판단은 어차피 서버가 하지만(405), 클라이언트에서도 최신 상태로 먼저 막아준다.
      const access = this.values[target]?.access ?? t?.access;
      if (!t || access !== 'rw' || !this.states(w).enabled) {
        this.status('err', `쓰기 불가 태그: ${target}`);
        return;
      }
      if (confirmMsg && !(await confirmDialog(confirmMsg))) return;
      try {
        await this.source.write(target, v);
        this.poll(); // 쓰기 결과를 바로 반영
      } catch (e) {
        this.status('err', `쓰기 실패 (${target}): ${e.message}`);
      }
    }
  }

  // ---- 부트스트랩 ----------------------------------------------------------
  // opts.screen: 처음 띄울 화면 id(디자인 모드에서 돌아올 때 편집하던 화면으로)
  WHMI.boot = async function (container, statusFn, opts = {}) {
    const params = new URLSearchParams(location.search);
    // swr_web SPA는 해시 라우팅이라 ?project= 쿼리스트링을 쓰기 어려우므로, 호스트 페이지가
    // window.WHMI_DEFAULT_PROJECT로 기본 경로를 지정할 수 있게 한다(없으면 원래 기본값 유지).
    const projectUrl = params.get('project') || window.WHMI_DEFAULT_PROJECT || 'project/project.json';
    const base = projectUrl.replace(/[^/]*$/, '');

    const project = await loadJson(projectUrl);
    const isSwrHmi = project.dataSource && project.dataSource.type === 'swr-hmi';

    // swr-hmi 모드는 태그 정의도 로컬 tags.json이 아니라 백엔드 HMI 태그 API에서 가져온다
    // (레지스터와 별도인 HMI 태그 네임스페이스 — referencs/api-spec.md §14).
    const tags = {};
    if (isSwrHmi) {
      const res = await apiFetch('/api/hmi/tags');
      if (!res.ok) throw new Error(`/api/hmi/tags: HTTP ${res.status}`);
      const tagDoc = await res.json();
      for (const t of tagDoc.tags) tags[t.id] = t;
    } else {
      const tagDoc = await loadJson(base + project.tags);
      for (const t of tagDoc.tags) tags[t.id] = t;
    }

    const source = isSwrHmi ? new SwrHmiSource(project.dataSource, tags) : new HttpSource(project.dataSource || {});

    // screensSource: "api"면 화면 목록/시작 화면/화면 내용을 디바이스에 저장된 것에서 읽는다
    // (GET /api/hmi/project, /api/hmi/screens/{id}). 생략 시 project.json의 screens[].file
    // 정적 파일(WHMI 원본 데모 방식).
    const fromApi = project.screensSource === 'api';
    if (fromApi) {
      const res = await apiFetch('/api/hmi/project');
      if (!res.ok) throw new Error(`/api/hmi/project: HTTP ${res.status}`);
      const p = await res.json();
      project.name = p.name;
      project.startScreen = p.startScreen;
      project.screens = p.screens;
      project.revision = p.revision;
      // 값 갱신 주기: HMI 설정(설정 → HMI 탭)에 저장된 값 우선, 없으면 project.json 기본값
      if (p.pollMs && source.pollMs != null) source.pollMs = p.pollMs;
    }

    // 화면 JSON은 한 번 불러오면 캐시 — 같은 화면으로 돌아올 때 재요청하지 않는다.
    const screenCache = {};
    async function loadScreen(screenId) {
      if (!screenCache[screenId]) {
        if (fromApi) {
          const res = await apiFetch(`/api/hmi/screens/${encodeURIComponent(screenId)}`);
          if (!res.ok) throw new Error(`화면 "${screenId}"을(를) 불러올 수 없습니다 (HTTP ${res.status})`);
          screenCache[screenId] = (await res.json()).content;
        } else {
          const ref = project.screens.find((s) => s.id === screenId) || project.screens[0];
          if (!ref) throw new Error(`알 수 없는 화면: ${screenId}`);
          screenCache[screenId] = await loadJson(base + ref.file);
        }
      }
      return screenCache[screenId];
    }

    // rt는 "현재 활성 화면"의 ScreenRuntime — goto()가 호출될 때마다 이전 걸 destroy()
    // 하고 새로 만든다. nav 객체를 통해 screenlink 위젯이 이 함수에 접근한다.
    let rt = null;
    const nav = {
      goto: async (screenId) => {
        let screen;
        try {
          screen = await loadScreen(screenId);
        } catch (e) {
          if (!rt) throw e;               // 첫 화면이면 페이지 오류로 처리
          statusFn('err', e.message);     // 화면 전환 중이면 현재 화면은 그대로 두고 알림만
          return rt;
        }
        if (rt) rt.destroy();
        document.title = screen.title || project.name;
        rt = new ScreenRuntime(container, screen, tags, source, statusFn, nav);
        rt.onDestroy = closePopup;
        rt.poll();
        return rt;
      },
    };

    // ---- 팝업(screenlink mode: "modal") --------------------------------------
    // 보통 화면을 본 화면 위에 창으로 띄운다. 팝업은 자기 ScreenRuntime으로 따로 그리고 따로 폴링한다(본 화면도 계속 갱신).
    // 한 번에 하나만 — 팝업 안에서 팝업을 열면 내용이 바뀌고, 화면 교체를 누르면 팝업을 닫고 본 화면을 바꾼다.
    // 닫기: 제목 줄의 ×, Esc(입력 대화상자가 떠 있으면 그쪽이 먼저). 바깥을 눌러서는 닫히지 않는다(터치 실수 방지).
    let pop = null;
    function closePopup() {
      if (!pop) return;
      const p = pop; pop = null;
      p.rt.destroy();
      p.ro.disconnect();
      document.removeEventListener('keydown', p.onKey, true);
      p.el.remove();
    }
    const popNav = {
      goto: (screenId) => { closePopup(); return nav.goto(screenId); },
      popup: (screenId) => { closePopup(); return nav.popup(screenId); },
    };
    nav.popup = async (screenId) => {
      if (!rt) return;
      let screen;
      try { screen = await loadScreen(screenId); } catch (e) { statusFn('err', e.message); return; }
      closePopup();
      const ref = (project.screens || []).find((s) => s.id === screenId);
      const el = document.createElement('div');
      el.className = 'whmi-pop-backdrop';
      el.innerHTML = `<div class="whmi-pop"><div class="whmi-pop-head"><span>${esc((ref && ref.title) || screen.title || screenId)}</span>`
        + '<button type="button" class="whmi-pop-x" title="닫기">×</button></div><div class="whmi-pop-body"></div></div>';
      if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
      container.appendChild(el);
      const body = el.querySelector('.whmi-pop-body');
      // 크기: 본 화면과 같은 배율로(작화한 크기 비율 그대로), 화면 영역을 넘으면 줄인다
      const fit = () => {
        const cw = container.clientWidth, ch = container.clientHeight;
        if (!cw || !ch || !rt) return;
        const head = el.querySelector('.whmi-pop-head').offsetHeight;
        const { w: W, h: H } = screen.size, m = rt.screen.size;
        const k = Math.min(cw / m.w, ch / m.h, (cw * 0.94) / W, (ch * 0.94 - head) / H);
        body.style.width = `${Math.floor(W * k)}px`;
        body.style.height = `${Math.floor(H * k)}px`;
      };
      const ro = new ResizeObserver(fit);
      ro.observe(container);
      const onKey = (e) => {
        if (e.key !== 'Escape' || document.querySelector('.dlg-backdrop:not([hidden])')) return;   // 대화상자는 닫혀도 요소가 남는다
        e.preventDefault(); e.stopPropagation(); closePopup();
      };
      document.addEventListener('keydown', onKey, true);
      el.querySelector('.whmi-pop-x').addEventListener('click', closePopup);
      fit();
      const prt = new ScreenRuntime(body, screen, tags, source, statusFn, popNav, 'pop-');
      pop = { el, rt: prt, ro, onKey };
      prt.poll();
    };

    const empty = !project.screens || project.screens.length === 0;
    if (empty) {
      // 등록된 화면이 없음 — 편집기에서 화면을 만들기 전 상태
      container.innerHTML = '<div class="whmi-empty">등록된 화면이 없습니다.</div>';
      statusFn('ok', '화면 없음');
    } else {
      const wanted = opts.screen && project.screens.some((s) => s.id === opts.screen) ? opts.screen : null;
      const screenId = wanted || params.get('screen') || project.startScreen || project.screens[0].id;
      await nav.goto(screenId);
    }

    return {
      project,
      tags,
      empty,
      get screen() { return rt && rt.screen; },
      get runtime() { return rt; },
      goto: nav.goto,
    };
  };
})();
