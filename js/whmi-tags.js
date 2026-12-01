// HMI 태그 관리(디자인 모드 [태그 관리] 대화상자) — 편집기와 함께 지연 로드된다.
// HMI 태그 = 레지스터 하나를 소스로 연결한 HMI 전용 이름(referencs/api-spec.md §14).
// 단위·최소/최대·스케일·읽기쓰기는 태그에서 덮어쓸 수 있고, 비우면(null) 레지스터 값을 물려받는다.
// 스케일은 원본값 기준 배율이다(레지스터 스케일과 독립 — 원본 데이터 원칙, overview.md §5.1).
//
// 구성: loadAll(데이터 읽기) → open(대화상자: 태그 목록). [점검]을 누르면 데이터를 새로 읽고
//       checkTags/checkScreens(점검 규칙)를 단계별로 실행해 결과(● 표시, 화면 점검 탭)를 보여준다.
//       행을 누르거나 [+ 새 태그]를 누르면 같은 자리에 편집 폼(formHtml)이 열린다.
//       태그 변경은 바로 서버에 반영되고(실행 취소 없음, 삭제만 확인), 저장·삭제 후 자동으로 점검한다.
(function () {
  'use strict';

  if (!window.WHMI) return;   // HMI 페이지를 떠나며 정리된 뒤 늦게 도착한 스크립트(이전 페이지 것)
  const { esc, raw: RAW } = window.WHMI;
  // HMI는 1워드 레지스터만 지원(2워드 이상은 값 null·쓰기 422 — backend-hmi-raw-values-response.md)
  const multiWord = (reg) => !!reg && (reg.length || 1) > 1;

  const LEVELS = [['error', '오류'], ['warn', '경고'], ['info', '정보']];
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const CHECK_STEP_MS = 350;
  // 레지스터 설정 화면과 같은 선택 목록(pages/registers.html rfUnit). 태그는 빈 값이 "레지스터 상속"이라
  // (서버가 ""를 null로 저장) "없음"은 고를 수 없다.
  const UNIT_OPTIONS = [['°F', '°F (화씨)'], ['°C', '°C (섭씨)'], ['%', '%'], ['Pa', 'Pa'], ['kPa', 'kPa'], ['%RH', '%RH'],
    ['mV', 'mV'], ['V', 'V'], ['Ω', 'Ω'], ['mmHg', 'mmHg'], ['kgf', 'kgf']];
  // 레지스터 설정 화면과 같은 스케일 목록(pages/registers.html rfScale)
  const SCALE_OPTIONS = ['100', '10', '1', '0.1', '0.01', '0.001'].map((v) => [v, v]);
  const accessLabel = (a) => (a === 'rw' ? 'WRITE' : 'READ');
  // 사용처의 용도 표시용 위젯 이름(편집기 위젯 목록과 같은 이름)
  const TYPE_NAME = {
    label: '텍스트', rect: '사각형', numeric: '숫자 표시', input: '숫자 입력', lamp: '램프', bar: '바 게이지',
    gauge: '원형 게이지', tank: '탱크', button: '버튼', switch: '스위치', selector: '셀렉터', screenlink: '화면 이동',
    image: '이미지', status: '상태 표시', time: '시간',
  };   // 점검 단계마다 최소 표시 시간(실제 작업은 수 ms — 진행이 보이도록 약간의 연출)
  const WRITE_TYPES = ['button', 'switch', 'input', 'selector'];
  const STATIC_TYPES = ['rect', 'label', 'screenlink', 'image'];
  const SLOT_TYPES = ['time'];   // 태그를 속성 폼의 "연결"에서 여러 개 고르는 위젯(w.tag를 쓰지 않음)
  // 동작 조건(위젯 필드) — 점검·사용처에서 같이 다룬다
  const COND_KEYS = [['visibleWhen', '보이기'], ['enableWhen', '조작 허용'], ['activeWhen', '켜짐 상태']];

  // 위젯이 태그를 쓰는 곳: 값(tag) + 쓰기 태그 + 동작 조건 — [{ id, role: null | '쓰기' | '보이기 조건' … }]
  function widgetTagUses(w) {
    const out = [];
    if (w.tag) out.push({ id: w.tag, role: null });
    if (w.writeTag) out.push({ id: w.writeTag, role: '쓰기' });
    for (const s of window.WHMI.slotTags(w)) out.push({ id: s.id, role: s.label });   // 시간 위젯의 시·분·초 태그
    for (const [k, label] of COND_KEYS) {
      const c = window.WHMI.rules.normalize(w[k]);
      if (c && c.tag) out.push({ id: c.tag, role: `${label} 조건` });
    }
    return out;
  }

  async function getJson(path) {
    const res = await apiFetch(path);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  }

  // ---- 데이터 ---------------------------------------------------------------
  // 태그·장비·레지스터·현재 값·화면 내용을 한 번에 읽는다(대화상자를 열 때마다 새로).
  // 편집 중인 화면은 저장 전 내용(editor.doc)을 쓴다.
  async function loadAll(editor) {
    const [tagData, devData, valData] = await Promise.all([
      getJson('/api/hmi/tags'),
      getJson('/api/devices'),
      getJson('/api/hmi/values').catch(() => ({ values: {} })),
    ]);
    const devices = devData.devices || [];
    const regLists = await Promise.all(devices.map((d) => getJson(`/api/devices/${d.id}/registers`).catch(() => ({ registers: [] }))));
    const regs = new Map();   // registerId → { reg, dev }
    regLists.forEach((rl, i) => (rl.registers || []).forEach((r) => regs.set(r.id, { reg: r, dev: devices[i] })));

    const screenRefs = editor.project.screens || [];
    const contents = await Promise.all(screenRefs.map((s) => (s.id === editor.screenId && editor.doc
      ? Promise.resolve(editor.doc)
      : getJson(`/api/hmi/screens/${encodeURIComponent(s.id)}`).then((d) => d.content).catch(() => null))));
    const screens = screenRefs.map((s, i) => ({ id: s.id, title: s.title || s.id, content: contents[i] })).filter((s) => s.content);

    // 사용처: tagId → { screens: Set(제목), widgets: n }
    const usage = new Map();
    for (const s of screens) {
      for (const w of s.content.widgets || []) {
        for (const id of new Set(widgetTagUses(w).map((x) => x.id))) {   // 한 위젯은 한 번만 센다
          const u = usage.get(id) || { screens: new Set(), widgets: 0 };
          u.screens.add(s.title);
          u.widgets++;
          usage.set(id, u);
        }
      }
    }
    const tags = (tagData.tags || []).sort((a, b) => a.id.localeCompare(b.id));
    const values = RAW.decode(valData.values || {}, Object.fromEntries(tags.map((t) => [t.id, t])));
    // 로직 태그가 참조하는 태그: 태그 id → 그 태그를 식에 쓰는 로직 태그 id 목록
    const refs = new Map();
    for (const t of tags) {
      if (!RAW.isCalc(t) || !t.source || !t.source.expr) continue;
      for (const id of window.WHMI.rules.exprTags(t.source.expr)) { if (!refs.has(id)) refs.set(id, []); refs.get(id).push(t.id); }
    }
    return { tags, regs, values, usage, refs, screens, projectScreens: new Set(screenRefs.map((s) => s.id)) };
  }

  // 태그가 실제로 쓰는 값(태그에서 덮어쓴 값, 없으면 레지스터 값)
  // 최소/최대는 태그 스케일 기준(비면 레지스터 값을 환산 — RAW.limits)
  function effective(t, reg) {
    const lim = reg ? RAW.limits(t, reg) : { min: t.min ?? null, max: t.max ?? null };
    return {
      unit: t.unit ?? (reg ? reg.unit || null : null),
      min: lim.min,
      max: lim.max,
      access: t.access ?? (reg ? (reg.readOnly ? 'r' : 'rw') : null),
    };
  }

  // 계산·설정값 태그(레지스터가 아닌 태그)와 식 글자
  const isCalc = (t) => RAW.isCalc(t);
  const exprText = (t) => (t.source && t.source.expr ? window.WHMI.rules.exprText(t.source.expr) : '');
  // 태그 종류의 화면 이름(용어: 레지스터 / 로직 / 설정 — 문서의 register·expr·param 태그)
  const KIND_NAME = { register: '레지스터', expr: '로직', param: '설정값' };
  // 로직 태그의 입력 태그와 지금 값 — 목록의 소스 칸에 마우스를 올리면 보인다(값이 왜 그렇게 나왔는지)
  function inputsText(t, data) {
    const ids = t.source && t.source.expr ? window.WHMI.rules.exprTags(t.source.expr) : [];
    const one = (id) => {
      const v = data.values[id];
      return `${id} = ${!data.tags.some((x) => x.id === id) ? '(없는 태그)'
        : !v || v.v == null || v.q === 'bad' || v.q === 'disabled' ? '(불량)'
        : v.v === true ? '참' : v.v === false ? '거짓' : typeof v.v === 'number' ? v.v.toFixed(v.decimals ?? 0) : String(v.v)}`;
    };
    return ids.length ? `\n\n지금 값: ${ids.map(one).join(', ')}` : '';
  }

  // ---- 점검 규칙 -------------------------------------------------------------
  // 규칙 하나 = [등급, 판정 함수]. 판정 함수가 문구를 돌려주면 문제, 아니면 null.
  // 새 점검이 필요하면 아래 목록에 한 줄 추가하면 된다.

  // 태그 규칙: (t 태그, src {reg, dev} | undefined, ctx { e 실제 값, v 현재 값, data })
  const TAG_RULES = [
    ['error', (t, src) => (!src && !isCalc(t) ? `소스 레지스터(#${t.source && t.source.registerId})가 없습니다` : null)],
    ['error', (t) => (isCalc(t) && (t.missingRefs || []).length ? `식이 참조하는 태그가 없습니다: ${t.missingRefs.join(', ')} — 값은 늘 불량입니다` : null)],
    ['error', (t, src) => (src && multiWord(src.reg) ? `소스 레지스터가 ${src.reg.length}워드입니다 — HMI는 1워드 레지스터만 지원합니다(값 없음, 쓰기 불가)` : null)],
    ['error', (t, src, { e }) => (e.min != null && e.max != null && e.min >= e.max ? `최소값(${e.min})이 최대값(${e.max})보다 작지 않습니다` : null)],
    ['warn', (t, src) => (src && t.unit && t.unit !== (src.reg.unit || '')
      ? `태그 단위 '${t.unit}'와 레지스터 단위 '${src.reg.unit || '없음'}'가 다릅니다 — 레지스터 연결을 확인하세요` : null)],
    ['warn', (t, src, { e, v }) => (v && typeof v.v === 'number' && ((e.min != null && v.v < e.min) || (e.max != null && v.v > e.max))
      ? `현재 값 ${v.v}이(가) 범위(${e.min ?? '—'} ~ ${e.max ?? '—'}) 밖입니다` : null)],
    ['warn', (t, src, { v }) => ((src || isCalc(t)) && v && v.q === 'bad' && !(t.missingRefs || []).length
      ? (isCalc(t) ? '입력 태그 중 통신 불량이 있어 지금 값을 계산하지 못합니다' : '통신 불량 — 지금 값을 받지 못합니다') : null)],
    ['info', (t, src, { data }) => (!data.usage.has(t.id) && !data.refs.has(t.id) ? '어느 화면에서도, 어느 로직 태그에서도 쓰지 않습니다' : null)],
    ['info', (t, src, { data }) => {
      const same = isCalc(t) ? [] : data.tags.filter((o) => o !== t && !isCalc(o) && o.source && t.source && o.source.registerId === t.source.registerId);
      return same.length ? `같은 레지스터를 쓰는 태그: ${same.map((o) => o.id).join(', ')}` : null;
    }],
    ['info', (t, src) => (src && src.dev.enabled === false ? `소스 장비(${src.dev.displayName || src.dev.name})가 통신 비활성입니다` : null)],
  ];

  // 위젯 규칙: (w 위젯, ctx { tags Map, data })
  const WIDGET_RULES = [
    ['error', (w, { tags }) => (w.tag && !tags.has(w.tag) ? `정의되지 않은 태그 '${w.tag}'를 씁니다` : null)],
    // 동작 조건(보이기·조작 허용·켜짐 상태) — 형식, 태그 지정·정의, 비트 비교인데 비트 없음
    ...COND_KEYS.map(([k, label]) => ['error', (w, { tags }) => {
      if (!w[k]) return null;
      const R = window.WHMI.rules, c = R.normalize(w[k]);
      if (!c) return `${label} 조건 형식이 잘못되었습니다`;
      if (!c.tag) return `${label} 조건에 태그가 지정되지 않았습니다`;
      if (!tags.has(c.tag)) return `${label} 조건에 정의되지 않은 태그 '${c.tag}'를 씁니다`;
      if (c.test.startsWith('bit') && !R.bitList(c.bits).length) return `${label} 조건이 비트 비교인데 비트를 고르지 않아 늘 거짓입니다`;
      return null;
    }]),
    ['error', (w, { tags, data }) => {
      // 실제로 쓰는 태그(쓰기 태그가 있으면 그것)가 읽기 전용이면 동작 안 함
      const t = WRITE_TYPES.includes(w.type) && tags.get(w.writeTag || w.tag);
      if (!t) return null;
      const src = data.regs.get(t.source && t.source.registerId);
      return src && effective(t, src.reg).access !== 'rw'
        ? `쓰기 위젯인데 ${w.writeTag ? '쓰기 태그' : '태그'} '${t.id}'가 읽기 전용이라 동작하지 않습니다` : null;
    }],
    ['error', (w, { tags }) => (w.writeTag && !tags.has(w.writeTag) ? `정의되지 않은 쓰기 태그 '${w.writeTag}'를 씁니다` : null)],
    // 태그를 여러 개 연결하는 위젯(시간): 자리마다 정의 여부, 하나도 연결하지 않음
    ['error', (w, { tags }) => {
      const bad = window.WHMI.slotTags(w).filter((s) => !tags.has(s.id));
      return bad.length ? `정의되지 않은 태그를 씁니다: ${bad.map((s) => `${s.label} '${s.id}'`).join(', ')}` : null;
    }],
    ['warn', (w) => (SLOT_TYPES.includes(w.type) && !window.WHMI.slotTags(w).length ? '태그가 연결되지 않아 값이 표시되지 않습니다' : null)],
    ['error', (w, { data }) => {
      if (w.type !== 'screenlink') return null;
      const sid = w.props && w.props.screen;
      return !sid ? '이동할 화면이 지정되지 않았습니다' : !data.projectScreens.has(sid) ? `이동할 화면 '${sid}'가 없습니다` : null;
    }],
    // 태그 없는 램프는 켜짐 상태 조건만으로 동작하므로 제외
    ['warn', (w) => (!STATIC_TYPES.includes(w.type) && !SLOT_TYPES.includes(w.type) && !w.tag && !(w.type === 'lamp' && w.activeWhen) ? '태그가 지정되지 않아 값이 표시되지 않습니다' : null)],
    ['error', (w) => (w.type === 'button' && ((w.props && w.props.action) || 'set') === 'set' && (w.props == null || w.props.value == null)
      ? '값 쓰기 버튼인데 쓸 값이 지정되지 않아 눌러도 아무것도 쓰지 않습니다' : null)],
  ];

  function checkTags(data) {
    data.tagIssues = new Map();   // tagId → [{ level, text }]
    for (const t of data.tags) {
      const src = data.regs.get(t.source && t.source.registerId);
      const ctx = { e: effective(t, src && src.reg), v: data.values[t.id], data };
      const list = [];
      for (const [level, rule] of TAG_RULES) {
        const text = rule(t, src, ctx);
        if (text) list.push({ level, text });
      }
      if (list.length) data.tagIssues.set(t.id, list);
    }
  }

  function checkScreens(data) {
    const tags = new Map(data.tags.map((t) => [t.id, t]));
    data.screenIssues = [];       // [{ level, screen, widget, type, text }]
    for (const s of data.screens) {
      for (const w of s.content.widgets || []) {
        for (const [level, rule] of WIDGET_RULES) {
          const text = rule(w, { tags, data });
          if (text) data.screenIssues.push({ level, screen: s.title, widget: w.id, type: w.type, text });
        }
      }
    }
  }

  // 등급별 개수(태그 + 화면)
  function countIssues(data) {
    data.counts = { error: 0, warn: 0, info: 0 };
    for (const list of data.tagIssues.values()) for (const i of list) data.counts[i.level]++;
    for (const i of data.screenIssues) data.counts[i.level]++;
  }

  // ---- 표 그리기 -------------------------------------------------------------
  // 머리글 표와 목록 표는 같은 열 너비를 쓴다(스크롤바가 목록 영역에만 생기게 둘을 나눔)
  const colgroup = (widths) => `<colgroup>${widths.map((p) => `<col style="width:${p}%">`).join('')}</colgroup>`;
  // 열: [정렬 키, 제목, 오른쪽 정렬]. 머리글을 누르면 그 열로 오름차순 ↔ 내림차순
  const TABLES = {
    tags: {
      widths: [3, 13, 12, 8, 21, 5, 8, 5, 7, 8, 10],   // 열 폭(%) 기본값 — 사용자가 머리글 경계를 끌어 바꾸면 브라우저에 기억
      check: true,   // 맨 앞 선택 체크 상자(여러 개 삭제)
      head: [['id', 'TAG ID'], ['name', 'TAG NAME'], ['kind', '종류'], ['source', '소스'], ['unit', '단위', 1], ['range', '범위', 1],
        ['scale', '스케일', 1], ['access', '읽기/쓰기', 1], ['value', '현재 값', 1], ['used', '사용처', 1]],
      span: 11,
    },
    screens: {
      widths: [8, 18, 18, 11, 45],
      head: [['level', '등급'], ['screen', '화면'], ['widget', '위젯'], ['type', '종류'], ['text', '내용']],
      span: 5,
    },
  };

  // ---- 정렬 ------------------------------------------------------------------
  // 화면에 보이는 값 기준. 값이 없는 행(null)은 방향과 관계없이 맨 뒤.
  const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });   // CH2 < CH10
  const LEVEL_ORDER = { error: 0, warn: 1, info: 2 };
  const SORT_KEYS = {
    tags: {
      id: (t) => t.id,
      name: (t) => t.name || null,
      kind: (t) => KIND_NAME[t.kind || 'register'] || t.kind,
      source: (t, data) => { const s = data.regs.get(t.source && t.source.registerId); return s ? `${s.dev.displayName || s.dev.name}\u0001${s.reg.tagName}` : null; },
      unit: (t, data) => effective(t, srcReg(t, data)).unit,
      range: (t, data) => effective(t, srcReg(t, data)).min,
      scale: (t, data) => { const r = srcReg(t, data); return t.scale ?? (r ? r.scale : null); },
      access: (t, data) => effective(t, srcReg(t, data)).access,
      value: (t, data) => { const v = data.values[t.id]; return v && v.q !== 'bad' && v.q !== 'disabled' && typeof v.v === 'number' ? v.v : null; },
      used: (t, data) => (data.usage.get(t.id) || { widgets: 0 }).widgets,
    },
    screens: {
      level: (i) => LEVEL_ORDER[i.level],
      screen: (i) => i.screen,
      widget: (i) => i.widget,
      type: (i) => i.type,
      text: (i) => i.text,
    },
  };
  const srcReg = (t, data) => { const s = data.regs.get(t.source && t.source.registerId); return s && s.reg; };

  function sortRows(list, tab, sort, data) {
    const key = SORT_KEYS[tab][sort.key] || SORT_KEYS[tab][TABLES[tab].head[0][0]];
    const tie = tab === 'tags' ? (x) => x.id : (x) => `${x.screen}\u0001${x.widget}`;
    return list.map((x) => ({ x, k: key(x, data) })).sort((a, b) => {
      if (a.k == null || b.k == null) return a.k == null && b.k == null ? 0 : a.k == null ? 1 : -1;
      const c = typeof a.k === 'number' && typeof b.k === 'number' ? a.k - b.k : collator.compare(String(a.k), String(b.k));
      return (c * sort.dir) || collator.compare(tie(a.x), tie(b.x));
    }).map((o) => o.x);
  }

  // 정렬 상태는 브라우저에 기억(편의 기능 — 못 쓰면 기본값)
  const SORT_STORE = 'whmi.tagManagerSort';
  function loadSort() {
    const def = { tags: { key: 'id', dir: 1 }, screens: { key: 'level', dir: 1 } };
    try { return Object.assign(def, JSON.parse(localStorage.getItem(SORT_STORE) || '{}')); } catch (_) { return def; }
  }
  // 열 폭(%) — 머리글 경계를 끌어 바꾼 값을 탭별로 기억. 열 구성이 바뀌면(개수가 다르면) 기본값으로
  const COLS_STORE = 'whmi.tagManagerCols';
  const COL_MIN = 3;
  function loadCols() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(COLS_STORE) || '{}') || {}; } catch (_) { /* 무시 */ }
    const out = {};
    for (const [tab, T] of Object.entries(TABLES)) {
      const w = saved[tab];
      out[tab] = Array.isArray(w) && w.length === T.widths.length && w.every((x) => Number.isFinite(x) && x >= 1) ? w : T.widths.slice();
    }
    return out;
  }
  function saveCols(cols) {
    try { localStorage.setItem(COLS_STORE, JSON.stringify(cols)); } catch (_) { /* 무시 */ }
  }
  function saveSort(sort) {
    try { localStorage.setItem(SORT_STORE, JSON.stringify(sort)); } catch (_) { /* 무시 */ }
  }

  // 태그 값 또는 물려받은 레지스터 값 — 물려받은 값은 흐리게 표시
  const cell = (own, inherited, fmt = (v) => v) =>
    own != null ? esc(fmt(own)) : inherited != null ? `<span class="tm-inh">${esc(fmt(inherited))}</span>` : '<span class="tm-inh">—</span>';

  const levelName = (lv) => (LEVELS.find(([k]) => k === lv) || [, lv])[1];
  const worst = (list) => LEVELS.map(([k]) => k).find((k) => list.some((i) => i.level === k));

  function tagRowHtml(t, data, picked) {
    const src = data.regs.get(t.source && t.source.registerId);
    const reg = src && src.reg;
    // 소스는 한 줄로: 레지스터 태그는 "장비 · 레지스터", 로직 태그는 식. 넘치면 …, 전체 내용은 마우스를 올리면
    //  (로직 태그는 식 + 입력 태그의 지금 값까지)
    const srcText = t.kind === 'param' ? `초기값 ${t.source && t.source.initial === true ? '참' : t.source && t.source.initial === false ? '거짓' : t.source ? t.source.initial : ''}`
      : isCalc(t) ? exprText(t)
      : src ? `${src.dev.displayName || src.dev.name} · ${reg.tagName}` : `레지스터 없음 (#${t.source && t.source.registerId})`;
    const srcTip = isCalc(t) ? `${exprText(t)}${inputsText(t, data)}`
      : src ? `${src.dev.displayName || src.dev.name}${src.dev.enabled === false ? ' (비활성)' : ''} · ${reg.tagName}${reg.displayName ? ` — ${reg.displayName}` : ''}` : srcText;
    const source = `<span class="${!isCalc(t) && !src ? 'tm-err' : ''}">${esc(srcText)}</span>${src && src.dev.enabled === false ? ' <span class="tm-off">비활성</span>' : ''}`;
    const kind = t.kind || 'register';
    const inh = reg ? RAW.limits({ ...t, min: null, max: null }, reg) : {};   // 물려받는 값(태그 스케일로 환산)
    const rMin = inh.min ?? null;
    const rMax = inh.max ?? null;
    const range = t.min == null && t.max == null && rMin == null && rMax == null
      ? '<span class="tm-inh">—</span>' : `${cell(t.min, rMin)} ~ ${cell(t.max, rMax)}`;
    const access = cell(t.access, reg ? (reg.readOnly ? 'r' : 'rw') : null, accessLabel);
    const v = data.values[t.id];
    const value = !v ? '<span class="tm-inh">—</span>'
      : v.q === 'disabled' ? '<span class="tm-inh">비활성</span>'
      : v.v == null || v.q === 'bad' ? '<span class="tm-err">통신 불량</span>'
      : `<span class="tm-val">${esc(typeof v.v === 'number' ? v.v.toFixed(v.decimals ?? 0) : String(v.v))}</span>` + (v.unit ? ` <small>${esc(v.unit)}</small>` : '');
    const u = data.usage.get(t.id);
    const rf = data.refs.get(t.id);   // 이 태그를 식에 쓰는 로직 태그
    // 사용처는 한 줄: 화면·위젯 수, 다른 태그의 식에서 쓰이면 "식 N". 자세한 목록은 마우스를 올리면
    const useTip = [u ? `화면: ${[...u.screens].join(', ')}` : '', rf ? `식에서 참조: ${rf.join(', ')}` : ''].filter(Boolean).join('\n');
    const useText = [u ? `화면 ${u.screens.size} · 위젯 ${u.widgets}` : '', rf ? `식 ${rf.length}` : ''].filter(Boolean).join(' · ');
    const used = useText ? `<span title="${esc(useTip)}">${esc(useText)}</span>` : '<span class="tm-inh">사용 안 함</span>';
    // 점검 결과: id 앞 점(가장 높은 등급 색), 마우스를 올리면 이유
    const issues = (data.tagIssues && data.tagIssues.get(t.id)) || [];
    const mark = issues.length
      ? `<span class="tm-mark ${worst(issues)}" title="${esc(issues.map((i) => `[${levelName(i.level)}] ${i.text}`).join('\n'))}">●</span>` : '';
    return `<tr data-id="${esc(t.id)}">
      <td class="tm-chk"><input type="checkbox" data-sel="${esc(t.id)}"${picked && picked.has(t.id) ? ' checked' : ''}></td>
      <td class="tm-id" title="${esc(t.id)}">${mark}${esc(t.id)}</td>
      <td class="tm-1l" title="${esc(t.name || '')}">${esc(t.name || '')}</td>
      <td><span class="tm-kind ${esc(kind)}">${esc(KIND_NAME[kind] || kind)}</span></td>
      <td class="tm-1l" title="${esc(srcTip)}">${source}</td>
      <td class="tm-r">${cell(t.unit, reg ? reg.unit || null : null)}</td>
      <td class="tm-r">${range}</td>
      <td class="tm-r">${cell(t.scale, reg ? reg.scale : null)}</td>
      <td class="tm-r">${access}</td>
      <td class="tm-r">${value}</td>
      <td class="tm-r">${used}</td>
    </tr>`;
  }

  const screenRowHtml = (i) => `<tr>
      <td><span class="tm-lv ${i.level}">${levelName(i.level)}</span></td>
      <td>${esc(i.screen)}</td>
      <td class="tm-id">${esc(i.widget)}</td>
      <td>${esc(i.type)}</td>
      <td>${esc(i.text)}</td>
    </tr>`;

  function summaryText(data) {
    const linked = new Set(data.tags.map((t) => t.source && t.source.registerId).filter((id) => data.regs.has(id)));
    return `태그 ${data.tags.length}개 · 레지스터 ${data.regs.size}개 중 ${linked.size}개 연결`;
  }

  // ---- 편집 폼 ---------------------------------------------------------------
  // id 제안: "장비 코드_레지스터 이름"(장비끼리 같은 레지스터 이름이 흔해서 — 예: ST540_NPV, ST570_NPV).
  // 규칙에 맞게 바꾸고, 겹치면 _2, _3 … taken: 이미 쓰인 id 외에 더 피해야 할 id(여러 개 만들기)
  function suggestId(reg, dev, data, taken) {
    const name = reg.tagName || `TAG_${reg.id}`;
    const code = dev && dev.deviceCode ? dev.deviceCode : '';
    // 레지스터 이름이 이미 장비 코드로 시작하면(SPORLAN_FW_REV) 다시 붙이지 않음
    const raw = code && !name.toUpperCase().startsWith(`${code.toUpperCase()}_`) ? `${code}_${name}` : name;
    const base = raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 60) || `TAG_${reg.id}`;
    const ids = new Set([...data.tags.map((t) => t.id), ...(taken || [])]);
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
    return id;
  }

  // 여러 개 만들기 — 태그가 없는 레지스터를 장비별로 체크 목록으로
  function bulkHtml(data) {
    const linked = new Set(data.tags.map((t) => t.source && t.source.registerId));
    const byDev = new Map();
    for (const { reg, dev } of data.regs.values()) {
      if (linked.has(reg.id) || multiWord(reg)) continue;
      if (!byDev.has(dev.id)) byDev.set(dev.id, { dev, regs: [] });
      byDev.get(dev.id).regs.push(reg);
    }
    const taken = [];
    const rows = [...byDev.values()].map(({ dev, regs }) => `
      <tr class="tm-grp"><td><input type="checkbox" data-grp="${dev.id}"></td><td colspan="5">${esc(dev.displayName || dev.name)}${dev.enabled === false ? ' <span class="tm-off">비활성</span>' : ''} <small>(${regs.length})</small></td></tr>` +
      regs.map((r) => {
        const id = suggestId(r, dev, data, taken);
        taken.push(id);
        return `<tr data-reg="${r.id}" data-dev="${dev.id}">
          <td><input type="checkbox" data-pick></td>
          <td>${esc(r.tagName)}${r.displayName ? ` <small>· ${esc(r.displayName)}</small>` : ''}</td>
          <td class="tm-r">${esc(r.unit || '—')}</td>
          <td class="tm-r">${r.readOnly ? 'READ' : 'WRITE'}</td>
          <td><input class="tm-bin" data-bid value="${esc(id)}" spellcheck="false"></td>
          <td><input class="tm-bin" data-bname value="${esc(r.displayName || r.tagName || '')}" spellcheck="false"></td>
        </tr>`;
      }).join('')).join('');
    const n = [...byDev.values()].reduce((a, g) => a + g.regs.length, 0);
    return `<div class="tm-form tm-bulk">
      <div class="tm-form-title">여러 개 만들기 <small>태그가 없는 레지스터 ${n}개</small></div>
      ${n ? `<table class="tm-table tm-bulk-table">${colgroup([5, 27, 9, 9, 25, 25])}
        <thead><tr><th><input type="checkbox" data-all></th><th>레지스터</th><th class="tm-r">단위</th><th class="tm-r">읽기/쓰기</th><th>TAG ID</th><th>TAG NAME</th></tr></thead>
        <tbody>${rows}</tbody></table>` : '<div class="tm-empty">모든 레지스터에 태그가 있습니다.</div>'}
      <div class="tm-form-err"></div>
    </div>`;
  }

  // 이 태그를 쓰는 위젯 목록 — 삭제 확인에 보여줌
  function usageList(id, data) {
    const out = [];
    for (const s of data.screens) {
      for (const w of s.content.widgets || []) {
        if (widgetTagUses(w).some((x) => x.id === id)) out.push(`${s.title}: ${w.id}`);
      }
    }
    return out;
  }

  // firstDev: 이 장비의 레지스터를 맨 앞에(속성 창에서 장비를 고른 채 "+ 새 태그…"로 열었을 때)
  // 새 태그 폼 맨 위의 종류 고르기(라디오). 만든 뒤에는 종류를 바꿀 수 없다. 설정(param)은 hmi-todo.md 단계 C
  const KINDS = [['register', '레지스터', '장비 레지스터의 값'], ['expr', '로직', '다른 태그로 계산'], ['param', '설정값', '화면에서 바꾸는 값']];
  const kindRow = (kind) => `<div class="form-field full"><label>종류</label><div class="tm-kinds">${KINDS.map(([k, name, hint]) =>
    `<label><input type="radio" name="tmkind" value="${k}"${k === kind ? ' checked' : ''}><span>${name}</span><small>${hint}</small></label>`).join('')}</div></div>`;
  const VALUE_TYPES = [['bool', '참 / 거짓'], ['number', '숫자'], ['string', '글자']];

  // 로직 태그 폼 — 규칙은 조건 빌더(whmi-expr.js)가 [data-cb]에, 미리보기는 [data-prev]에 그린다
  function exprFormHtml(t) {
    const opts = (list) => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    return `<div class="tm-form tm-form-expr">
      <div class="tm-form-title">${t ? '태그 수정 <small>로직</small>' : '새 태그 정보'}</div>
      <div class="form-grid">
        ${t ? '' : kindRow('expr')}
        <div class="form-field"><label>TAG ID${t ? ' (변경 불가)' : ''}</label>${t ? `<input class="input" value="${esc(t.id)}" disabled>` : '<input class="input" data-ff="id" spellcheck="false" autocomplete="off">'}</div>
        <div class="form-field"><label>TAG NAME</label><input class="input" data-ff="name" spellcheck="false"></div>
        <div class="form-field"><label>값 형식</label><select class="select" data-ff="valueType">${opts(VALUE_TYPES)}</select></div>
        <div class="form-field" data-unit-field hidden><label>단위</label><select class="select" data-ff="unit"><option value="">없음</option>${opts(UNIT_OPTIONS)}</select></div>
        <div class="form-field" data-unit-field hidden><label>소수 자릿수</label><select class="select" data-ff="decimals" title="계산 결과를 이 자릿수로 반올림합니다"><option value="">지정 안 함</option>${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}">${n}자리</option>`).join('')}</select></div>
      </div>
      <div data-cb></div>
      <div class="cb-prev" data-prev></div>
      <div class="tm-form-err"></div>
      <div class="tm-del-confirm" hidden></div>
    </div>`;
  }

  // 설정값 태그 폼 — 화면에서 바꾸는 값(장치에 저장). 1차는 숫자·참/거짓(글자는 입력 위젯이 아직 없어 기존 태그만 보여 준다)
  function paramFormHtml(t) {
    const opts = (list) => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    const types = VALUE_TYPES.filter(([v]) => v !== 'string' || (t && t.source && t.source.valueType === 'string'));
    return `<div class="tm-form tm-form-param">
      <div class="tm-form-title">${t ? '태그 수정 <small>설정값</small>' : '새 태그 정보'}</div>
      <div class="form-grid">
        ${t ? '' : kindRow('param')}
        <div class="form-field"><label>TAG ID${t ? ' (변경 불가)' : ''}</label>${t ? `<input class="input" value="${esc(t.id)}" disabled>` : '<input class="input" data-ff="id" spellcheck="false" autocomplete="off">'}</div>
        <div class="form-field"><label>TAG NAME</label><input class="input" data-ff="name" spellcheck="false"></div>
        <div class="form-field"><label>값 형식</label><select class="select" data-ff="valueType">${opts(types)}</select></div>
        <div class="form-field"><label>초기값</label><span data-initial-wrap></span><small class="tm-hint">처음 만들 때의 값. 나중에 고쳐도 현재 값은 바뀌지 않습니다</small></div>
        <div class="form-field" data-num-field><label>단위</label><select class="select" data-ff="unit"><option value="">없음</option>${opts(UNIT_OPTIONS)}</select></div>
        <div class="form-field" data-num-field><label>소수 자릿수</label><select class="select" data-ff="decimals" title="쓸 때 이 자릿수로 반올림해 저장합니다"><option value="">지정 안 함</option>${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}">${n}자리</option>`).join('')}</select></div>
        <div class="form-field" data-num-field><label>최소값</label><input class="input" data-ff="min" inputmode="decimal" placeholder="제한 없음"></div>
        <div class="form-field" data-num-field><label>최대값</label><input class="input" data-ff="max" inputmode="decimal" placeholder="제한 없음"></div>
        ${t ? `<div class="form-field full"><label>현재 값</label><div class="tm-param-now"><b data-pnow></b><button type="button" data-k="param-reset" title="현재 값을 초기값으로 씁니다">초기값으로 되돌리기</button></div></div>` : ''}
      </div>
      <div class="tm-form-err"></div>
      <div class="tm-del-confirm" hidden></div>
    </div>`;
  }

  function formHtml(t, data, firstDev) {
    // 장비별로 묶은 레지스터 목록. 이미 태그가 있는 레지스터는 그 태그 id를 함께 보여준다.
    const byDev = new Map();
    if (firstDev != null) for (const { dev } of data.regs.values()) if (dev.id === firstDev) { byDev.set(dev.id, { dev, regs: [] }); break; }
    for (const { reg, dev } of data.regs.values()) {
      if (!byDev.has(dev.id)) byDev.set(dev.id, { dev, regs: [] });
      byDev.get(dev.id).regs.push(reg);
    }
    const linked = (regId) => data.tags.filter((o) => o !== t && o.source && o.source.registerId === regId).map((o) => o.id);
    const groups = [...byDev.values()].map(({ dev, regs }) => `<optgroup label="${esc(dev.displayName || dev.name)}${dev.enabled === false ? ' (비활성)' : ''}">` +
      regs.map((r) => {
        const l = linked(r.id);
        const mw = multiWord(r) ? ` (${r.length}워드 — HMI 미지원)` : '';
        return `<option value="${r.id}"${mw ? ' disabled' : ''}>${esc(r.tagName)}${r.displayName ? ` · ${esc(r.displayName)}` : ''}${l.length ? ` (태그: ${esc(l.join(', '))})` : ''}${mw}</option>`;
      }).join('') + '</optgroup>').join('');
    const missing = t && !data.regs.has(t.source && t.source.registerId)
      ? `<option value="${esc(t.source && t.source.registerId)}">레지스터 없음 (#${esc(t.source && t.source.registerId)})</option>` : '';
    const opts = (list) => list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    // 레지스터 설정 화면과 같은 폼 구성(form-grid / form-field / input / select)
    return `<div class="tm-form">
      <div class="tm-form-title">${t ? '태그 수정' : '새 태그 정보'}</div>
      <div class="form-grid">
        ${t ? '' : kindRow('register')}
        <div class="form-field full"><label>소스 레지스터</label><select class="select" data-ff="source">${t ? '' : '<option value="">레지스터를 고르세요</option>'}${missing}${groups}</select></div>
        <div class="form-field"><label>TAG ID${t ? ' (변경 불가)' : ''}</label>${t ? `<input class="input" value="${esc(t.id)}" disabled>` : '<input class="input" data-ff="id" spellcheck="false" autocomplete="off">'}</div>
        <div class="form-field"><label>TAG NAME</label><input class="input" data-ff="name" spellcheck="false"></div>
        <div class="form-field"><label>단위</label><select class="select" data-ff="unit"><option value="">레지스터 상속</option>${opts(UNIT_OPTIONS)}</select></div>
        <div class="form-field"><label>스케일</label><select class="select" data-ff="scale"><option value="">레지스터 상속</option>${opts(SCALE_OPTIONS)}</select><small class="tm-hint" data-hint="scale"></small></div>
        <div class="form-field"><label>최소값</label><input class="input" data-ff="min" inputmode="decimal"></div>
        <div class="form-field"><label>최대값</label><input class="input" data-ff="max" inputmode="decimal"></div>
        <div class="form-field"><label>읽기/쓰기</label><select class="select" data-ff="access"><option value="">레지스터 상속</option><option value="r">READ</option><option value="rw">WRITE</option></select></div>
      </div>
      <div class="tm-form-err"></div>
      <div class="tm-del-confirm" hidden></div>
    </div>`;
  }

  // 편집기가 들고 있는 태그 목록·미리보기를 새로 맞춘다(새 태그가 속성 창 tag 목록에 바로 보이게)
  async function refreshEditor(editor) {
    const td = await getJson('/api/hmi/tags');
    const map = {};
    for (const t of td.tags || []) map[t.id] = t;
    editor.tags = map;
    if (editor.doc) {
      await editor.readValues();
      editor.render();
    }
    editor.inspKey = null;
    editor.renderInspector();
  }

  // ---- 대화상자 ---------------------------------------------------------------
  // opts.editId: 태그 id — 속성 창 태그 선택 옆 ⚙에서 열면 바로 그 태그의 수정 폼, 저장·삭제·취소하면 닫음(목록을 거치지 않음)
  // opts.createFor: 위젯 id — 속성 창 "+ 새 태그…"에서 열면 바로 새 태그 폼, 만들면 그 위젯에 연결하고 닫음
  // opts.deviceId: 속성 창에서 고른 장비 — 새 태그 폼의 소스 레지스터 목록에서 이 장비를 맨 앞에
  function open(editor, opts = {}) {
    const direct = () => !!(opts.createFor || opts.editId);   // 폼으로 바로 연 경우 — 끝나면 목록 대신 닫는다
    const d = window.WHMI.dialog.open(`<div class="ed-dlg tm">
      <div class="tm-head">
        <p>HMI 태그</p>
        <input type="search" class="tm-search" placeholder="id · 이름 · 레지스터 · 화면 검색" spellcheck="false">
        <button type="button" data-k="reload" title="목록 다시 읽기">새로고침</button>
        <button type="button" data-k="new" title="소스 레지스터를 골라 태그 만들기">+ 새 태그</button>
        <button type="button" data-k="bulk" title="태그가 없는 레지스터를 골라 한꺼번에 만들기">여러 개 만들기</button>
        <button type="button" data-k="check" class="tm-check-btn" title="레지스터 연결과 화면 참조를 점검">점검</button>
      </div>
      <div class="tm-bar">
        <span class="tm-summary">불러오는 중…</span>
        <span class="tm-status"></span>
        <span class="tm-badges"></span>
        <span class="tm-tabs" hidden>
          <button type="button" data-tab="tags" class="on">태그 목록</button>
          <button type="button" data-tab="screens">화면 점검</button>
        </span>
      </div>
      <div class="tm-wrap">
        <div class="tm-head-wrap"><table class="tm-table"></table></div>
        <div class="tm-body-wrap"><table class="tm-table"></table></div>
        <div class="tm-form-wrap" hidden></div>
      </div>
      <div class="dlg-hint tm-list-hint">흐린 값은 레지스터에서 물려받은 값입니다. [점검] 후 ● 표시에 마우스를 올리면 점검 내용이 보입니다.</div>
      <div class="dlg-btns tm-btns"></div>
    </div>`);
    const headTable = d.querySelector('.tm-head-wrap table');
    const bodyTable = d.querySelector('.tm-body-wrap table');
    const summary = d.querySelector('.tm-summary');
    const badges = d.querySelector('.tm-badges');
    const status = d.querySelector('.tm-status');
    const tabs = d.querySelector('.tm-tabs');
    const checkBtn = d.querySelector('[data-k="check"]');
    const search = d.querySelector('.tm-search');
    const formWrap = d.querySelector('.tm-form-wrap');
    const btns = d.querySelector('.tm-btns');
    // 아래 버튼줄 — 목록: [닫기] / 새 태그: [목록으로][만들기] / 수정: [삭제] … [목록으로][저장]
    const drawButtons = () => {
      const back = `<button type="button" data-k="back">${direct() ? '취소' : '목록으로'}</button>`;
      btns.innerHTML = !editing
        ? (selected.size && tab === 'tags' ? `<button type="button" data-k="multi-del" class="tm-danger">선택 삭제 (${selected.size})</button><span class="tm-spacer"></span>` : '') +
          '<button type="button" data-k="close" class="primary">닫기</button>'
        : editing.multiDel ? `<button type="button" data-k="back">취소</button><button type="button" data-k="multi-del-ok" class="tm-danger">삭제</button>`
        : editing.bulk ? `${back}<button type="button" data-k="bulk-create" class="primary" disabled>만들기</button>`
        : (editing.tag ? '<button type="button" data-k="delete" class="tm-danger">삭제</button><span class="tm-spacer"></span>' : '') +
          `${back}<button type="button" data-k="save" class="primary">${editing.tag ? '저장' : '만들기'}</button>`;
    };
    let data = null;
    let editing = null;   // 편집 폼이 열려 있으면 { tag | null(새 태그) }
    let checked = false;  // [점검]을 실행해 결과가 있는지
    let tab = 'tags';
    let level = null;     // 등급 배지를 누르면 그 등급 문제만 보기
    const selected = new Set();   // 목록에서 체크한 태그 id(여러 개 삭제)
    let visibleIds = [];          // 지금 목록에 보이는 태그 — 머리글 체크는 이것만 선택
    const sort = loadSort();   // 탭별 { key, dir }
    const colW = loadCols();   // 탭별 열 폭(%)

    const draw = () => {
      const T = TABLES[tab];
      const so = sort[tab];
      // 화살표는 오른쪽 정렬 열이면 제목 앞에 둬서 제목 끝이 값과 같은 선에 오게 한다
      const cols = colgroup(colW[tab]);
      const off = T.check ? 1 : 0;   // 맨 앞 체크 열
      // 머리글 오른쪽 경계의 손잡이(.tm-rs)를 끌면 그 열과 다음 열의 폭을 주고받는다(마지막 열은 손잡이 없음)
      headTable.innerHTML = `${cols}<thead><tr>${T.check ? '<th class="tm-chk"><input type="checkbox" data-selall title="보이는 태그 전체 선택"></th>' : ''}${T.head.map(([k, label, right], i) => {
        const arrow = `<span class="tm-arrow${right ? ' l' : ''}">${so.key === k ? (so.dir > 0 ? '▲' : '▼') : ''}</span>`;
        const grip = i < T.head.length - 1 ? `<i class="tm-rs" data-rs="${i + off}" title="끌어서 열 폭 조절 · 두 번 누르면 기본 폭"></i>` : '';
        return `<th class="tm-sort${right ? ' tm-r' : ''}${so.key === k ? ' on' : ''}" data-sort="${k}" title="${esc(label)} — 눌러서 정렬">` +
          `${right ? arrow : ''}${esc(label)}${right ? '' : arrow}${grip}</th>`;
      }).join('')}</tr></thead>`;
      d.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
      if (!data) { bodyTable.innerHTML = cols; return; }
      tabs.hidden = !checked;
      badges.innerHTML = !checked ? '' : LEVELS.map(([k, name]) => (data.counts[k]
        ? `<button type="button" class="tm-badge ${k}${level === k ? ' on' : ''}" data-level="${k}" title="${name} 항목만 보기">${name} ${data.counts[k]}</button>` : '')).join('') ||
        '<span class="tm-ok">문제 없음</span>';
      const q = search.value.trim().toLowerCase();
      let rows;
      if (tab === 'tags') {
        const list = data.tags.filter((t) => {
          if (level && !(data.tagIssues.get(t.id) || []).some((i) => i.level === level)) return false;
          if (!q) return true;
          const src = data.regs.get(t.source && t.source.registerId);
          return `${t.id} ${t.name || ''} ${src ? `${src.reg.tagName} ${src.reg.displayName || ''} ${src.dev.displayName || src.dev.name}` : ''}`.toLowerCase().includes(q);
        });
        const sorted = sortRows(list, 'tags', sort.tags, data);
        visibleIds = sorted.map((t) => t.id);
        rows = sorted.map((t) => tagRowHtml(t, data, selected));
      } else {
        const list = data.screenIssues.filter((i) => (!level || i.level === level) &&
          (!q || `${i.screen} ${i.widget} ${i.type} ${i.text}`.toLowerCase().includes(q)));
        rows = sortRows(list, 'screens', sort.screens, data).map(screenRowHtml);
      }
      const empty = tab === 'screens' && !data.screenIssues.length ? '화면 점검에서 찾은 문제가 없습니다.'
        : tab === 'tags' && !data.tags.length ? '등록된 태그가 없습니다.' : '조건에 맞는 항목이 없습니다.';
      bodyTable.innerHTML = `${cols}<tbody>${rows.length ? rows.join('') : `<tr><td colspan="${T.span}" class="tm-empty">${empty}</td></tr>`}</tbody>`;
      const n = checked ? data.screenIssues.length : 0;
      d.querySelector('[data-tab="screens"]').textContent = n ? `화면 점검 ${n}` : '화면 점검';
      syncSelection();
    };
    // 선택 수에 맞춰 머리글 체크(전체/일부)와 아래 [선택 삭제 (N)] 버튼을 맞춤
    const syncSelection = () => {
      for (const id of [...selected]) if (!data || !data.tags.some((t) => t.id === id)) selected.delete(id);
      const all = headTable.querySelector('[data-selall]');
      if (all) {
        const c = visibleIds.filter((id) => selected.has(id)).length;
        all.checked = c > 0 && c === visibleIds.length;
        all.indeterminate = c > 0 && c < visibleIds.length;
      }
      if (!editing) drawButtons();
    };
    // 목록만 다시 읽음 — 점검 결과는 지운다(데이터가 바뀌었을 수 있으므로)
    const load = async () => {
      summary.textContent = '불러오는 중…';
      checked = false; tab = 'tags'; level = null; status.textContent = ''; selected.clear();
      try {
        data = await loadAll(editor);
        summary.textContent = summaryText(data);
      } catch (e) {
        data = null;
        summary.textContent = `불러오지 못했습니다: ${e.message}`;
      }
      draw();
    };

    // 점검 — 실제로 데이터를 새로 읽고(현재 값·통신 상태는 이 순간 값이 필요) 규칙을 단계별로 적용.
    // 실제 작업은 금방 끝나므로 단계마다 최소 CHECK_STEP_MS씩 보여 진행이 눈에 보이게 한다.
    const runCheck = async () => {
      if (checkBtn.disabled) return;
      checkBtn.disabled = true;
      const steps = [
        ['태그·레지스터·값 읽는 중', async () => { data = await loadAll(editor); summary.textContent = summaryText(data); }],
        ['레지스터 연결 확인', async () => checkTags(data)],
        [`화면 ${(editor.project.screens || []).length}개 참조 확인`, async () => { checkScreens(data); countIssues(data); }],
      ];
      try {
        for (let i = 0; i < steps.length; i++) {
          status.innerHTML = `<span class="tm-busy"></span>${esc(steps[i][0])}… <small>${i + 1}/${steps.length}</small>` +
            `<span class="tm-progress"><i style="width:${(i / steps.length) * 100}%"></i></span>`;
          await Promise.all([steps[i][1](), new Promise((r) => setTimeout(r, CHECK_STEP_MS))]);
        }
        checked = true; level = null;
        const t = new Date();
        const c = data.counts;
        status.innerHTML = `<span class="tm-done">✓</span> 점검 완료 · ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
        status.title = `오류 ${c.error} · 경고 ${c.warn} · 정보 ${c.info}`;
      } catch (e) {
        checked = false;
        status.textContent = `점검하지 못했습니다: ${e.message}`;
      }
      checkBtn.disabled = false;
      draw();
    };

    // ---- 편집 폼 열기 / 목록으로 / 저장 / 삭제
    const ff = (k) => formWrap.querySelector(`[data-ff="${k}"]`);
    const formError = (text) => { formWrap.querySelector('.tm-form-err').textContent = text || ''; };

    // 스케일 미리보기 — 원본값(현재 값, 없으면 예시 1234)이 어떻게 보일지. 물려받는 최소/최대도
    // 고른 스케일로 환산해 입력란에 흐리게 보여준다(레지스터 최소/최대는 레지스터 스케일 기준).
    const showScaleHint = () => {
      const src = data.regs.get(Number(ff('source').value));
      const reg = src && src.reg;
      const hint = formWrap.querySelector('[data-hint="scale"]');
      const inherit = (v) => (reg ? `레지스터 상속 (${v})` : '레지스터 상속');
      const t = { scale: ff('scale').value === '' ? null : Number(ff('scale').value), min: null, max: null };
      const lim = reg ? RAW.limits(t, reg) : {};
      ff('min').placeholder = inherit(lim.min ?? '제한 없음');
      ff('max').placeholder = inherit(lim.max ?? '제한 없음');
      if (!reg) { hint.textContent = ''; return; }
      if (RAW.isBool(reg)) { hint.textContent = '0/1 값 — 스케일을 쓰지 않습니다'; return; }
      const cur = editing.tag && editing.tag.source && editing.tag.source.registerId === reg.id && data.values[editing.tag.id];
      const raw = cur && cur.raw != null ? cur.raw : null;
      const r = raw ?? 1234;
      hint.textContent = `${raw != null ? '현재 원본' : '예: 원본'} ${r} → ${RAW.toValue(r, t, reg).toFixed(lim.decimals)}`;
    };

    // 소스 레지스터가 바뀌면 물려받을 값을 입력란에 흐리게, 새 태그면 id·이름도 제안
    const onSourceChange = () => {
      const src = data.regs.get(Number(ff('source').value));
      const reg = src && src.reg;
      // 첫 항목 "레지스터 상속"에 물려받을 값을 함께 보여준다
      const inherit = (v) => (reg ? `레지스터 상속 (${v})` : '레지스터 상속');
      ff('unit').options[0].textContent = inherit(reg && reg.unit ? reg.unit : '없음');
      ff('scale').options[0].textContent = inherit(reg ? reg.scale : '');
      showScaleHint();
      const acc = ff('access');
      acc.options[0].textContent = inherit(reg ? accessLabel(reg.readOnly ? 'r' : 'rw') : '');
      // 레지스터가 읽기 전용이면 읽기·쓰기는 고를 수 없음(골라도 쓰기는 실패)
      acc.options[2].disabled = !!(reg && reg.readOnly);
      if (acc.value === 'rw' && reg && reg.readOnly) acc.value = '';
      // 새 태그에서 "레지스터를 고르세요"로 되돌리면 입력한 내용을 모두 비운다(제안값도 다시 받도록)
      if (!editing.tag && !reg) {
        for (const k of ['id', 'name', 'min', 'max']) { ff(k).value = ''; delete ff(k).dataset.touched; }
        for (const k of ['unit', 'scale', 'access']) ff(k).value = '';
        showScaleHint();
        formError('');
      }
      if (!editing.tag && reg) {
        if (!ff('id').dataset.touched) ff('id').value = suggestId(reg, src.dev, data);
        if (!ff('name').dataset.touched) ff('name').value = reg.displayName || reg.tagName || '';
      }
    };

    // ---- 로직 태그 폼: 조건 빌더 + 미리보기(백엔드 평가 API) + 저장 --------------------
    let prevTimer = null;      // 미리보기 지연 호출
    let prevSeq = 0;           // 늦게 온 응답 버리기
    const Q_LABEL = { good: '품질 정상', normal: '응답 지연', bad: '불량', disabled: '장비 비활성' };
    const showVal = (v) => (v === true ? '참' : v === false ? '거짓' : v == null ? '—' : typeof v === 'string' ? `"${v}"` : String(v));

    // 숫자 형식에만 뜻이 있는 칸(단위·소수 자릿수)
    const showNumFields = (vt) => { for (const el of formWrap.querySelectorAll('[data-unit-field]')) el.hidden = vt !== 'number'; };
    const decimalsOf = () => (ff('valueType').value === 'number' && ff('decimals').value !== '' ? Number(ff('decimals').value) : null);
    const initExprForm = (tag) => {
      const vt = (tag && tag.source && tag.source.valueType) || 'bool';
      ff('valueType').value = vt;
      if (tag) { ff('name').value = tag.name || ''; if (tag.unit) { if (![...ff('unit').options].some((o) => o.value === tag.unit)) ff('unit').add(new Option(tag.unit, tag.unit)); ff('unit').value = tag.unit; } }
      if (tag && tag.decimals != null) ff('decimals').value = String(tag.decimals);
      showNumFields(vt);
      editing.test = false;            // 시험 값으로 보기
      editing.testInputs = {};         // 태그 id → 입력한 글자
      editing.inputIds = '';           // 미리보기 입력 칩을 다시 그릴지 판단
      editing.builder = window.WHMI.ExprBuilder.mount(formWrap.querySelector('[data-cb]'), {
        tags: data.tags, selfId: tag ? tag.id : null, valueType: vt, expr: tag && tag.source ? tag.source.expr : null,
        onChange: () => schedulePreview(),
      });
      ff('valueType').addEventListener('change', () => {
        editing.builder.setValueType(ff('valueType').value);
        showNumFields(ff('valueType').value);
        schedulePreview(0);
      });
      ff('decimals').addEventListener('change', () => schedulePreview(0));
      for (const k of ['id', 'name']) ff(k)?.addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
      schedulePreview(0);
      (tag ? ff('name') : ff('id')).focus();
    };

    const schedulePreview = (ms = 500) => { clearTimeout(prevTimer); prevTimer = setTimeout(runPreview, ms); };

    // 시험 값 → 평가 API의 inputs. register 태그는 표시 값을 원본으로 바꿔 보낸다(변환 함수까지 함께 시험)
    const testInputsBody = () => {
      const out = {};
      for (const [id, s] of Object.entries(editing.testInputs)) {
        if (s === '' || s == null) continue;
        const t = data.tags.find((x) => x.id === id);
        if (!t) continue;
        if (isCalc(t)) out[id] = { value: s === 'true' || s === '참' ? true : s === 'false' || s === '거짓' ? false : Number.isFinite(Number(s)) ? Number(s) : s };
        else { if (!Number.isFinite(Number(s))) throw new Error(`${id}: 숫자를 입력하세요`); out[id] = { raw: RAW.toRaw(Number(s), t) }; }
      }
      return out;
    };

    const runPreview = async () => {
      if (!editing || editing.kind !== 'expr') return;
      const box = formWrap.querySelector('[data-prev]');
      if (!box) return;
      const seq = ++prevSeq;
      const b = editing.builder;
      const expr = b.getExpr();
      const text = window.WHMI.rules.exprText(expr);
      const fail = (msg) => { box.innerHTML = `<div class="cb-phead"><b>미리보기</b></div><code class="cb-expr">${esc(text)}</code><div class="cb-result"><span class="cb-err">${esc(msg)}</span></div>`; editing.inputIds = ''; };
      const bad = b.validate();
      if (bad) return fail(bad);
      let r;
      try {
        const body = { valueType: ff('valueType').value, expr };
        if (decimalsOf() != null) body.decimals = decimalsOf();
        if (editing.test) body.inputs = testInputsBody();
        const res = await apiFetch('/api/hmi/eval', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (seq !== prevSeq || !editing || editing.kind !== 'expr') return;
        r = await res.json().catch(() => ({}));
        if (!res.ok) return fail(res.status === 404 ? '장치가 아직 로직 태그를 지원하지 않습니다.' : r.error || `HTTP ${res.status}`);
      } catch (e) {
        if (seq !== prevSeq) return;
        return fail(e.message);
      }
      const missing = r.missingRefs || [];
      const cls = r.q === 'bad' ? 'bad' : r.value === true ? 't' : r.value === false ? 'f' : 'v';
      const result = `<b class="${cls}">${r.q === 'bad' ? '불량' : esc(showVal(r.value))}</b>
        <span class="cb-q ${esc(r.q || '')}">${missing.length ? `없는 태그: ${esc(missing.join(', '))}` : esc(Q_LABEL[r.q] || r.q || '')}</span>`;
      const inputs = r.inputs || {};
      const ids = Object.keys(inputs).sort();
      const key = `${editing.test}|${ids.join(',')}`;
      // 입력 표는 태그 구성이나 보기 방식이 바뀔 때만 다시 그린다(시험 값 입력 중 포커스를 지키려고)
      if (key !== editing.inputIds || !box.querySelector('.cb-inputs')) {
        editing.inputIds = key;
        const cell = (id) => {
          const x = inputs[id], t = data.tags.find((y) => y.id === id);
          const reg = t && t.source && t.source.registerId != null ? (data.regs.get(t.source.registerId) || {}).reg : null;
          const unit = (t && t.unit) || (reg && reg.unit) || '';
          const isBad = x.q === 'bad' || x.q === 'disabled';
          let v;
          if (editing.test) {
            if (!(id in editing.testInputs)) editing.testInputs[id] = isBad || x.value == null ? '' : String(x.value);
            v = `<input data-ptin="${esc(id)}" value="${esc(editing.testInputs[id])}" spellcheck="false">`;
          } else v = `<b class="${isBad ? 'bad' : ''}">${isBad ? '불량' : esc(showVal(x.value).replace(/^"|"$/g, ''))}</b>`;
          return `<div class="cb-in"><span class="cb-in-id" title="${esc(t && t.name ? t.name : '')}">${esc(id)}</span>${v}<small>${esc(unit)}</small></div>`;
        };
        box.innerHTML = `<div class="cb-phead"><b>미리보기</b>
            <label class="cb-test"><input type="checkbox" data-ptest${editing.test ? ' checked' : ''}> 시험 값으로 보기</label></div>
          <code class="cb-expr"></code>
          <div class="cb-result"><span class="cb-rl" data-plabel></span><span data-pres></span></div>
          <div class="cb-inputs-head">${editing.test ? '입력 값 (바꿔 볼 수 있음 — 장비에는 쓰지 않음)' : '입력 태그의 지금 값'}</div>
          <div class="cb-inputs">${ids.map(cell).join('')}</div>`;
      }
      box.querySelector('code').textContent = text;
      box.querySelector('[data-plabel]').textContent = editing.test ? '시험 결과' : '지금 결과';
      box.querySelector('[data-pres]').innerHTML = result;
    };

    // 새 태그의 종류 라디오 — 입력한 id·이름은 유지하고 폼을 바꾼다
    formWrap.addEventListener('change', (e) => {
      if (e.target.name !== 'tmkind' || !editing || editing.tag || e.target.value === editing.kind) return;
      showForm(null, e.target.value, { id: ff('id') && ff('id').value, name: ff('name') && ff('name').value });
    });
    formWrap.addEventListener('change', (e) => {
      if (!editing || editing.kind !== 'expr' || e.target.dataset.ptest === undefined) return;
      editing.test = e.target.checked;
      if (!editing.test) editing.testInputs = {};
      schedulePreview(0);
    });
    formWrap.addEventListener('input', (e) => {
      if (!editing || editing.kind !== 'expr' || e.target.dataset.ptin === undefined) return;
      editing.testInputs[e.target.dataset.ptin] = e.target.value.trim();
      schedulePreview();
    });

    const saveExpr = async () => {
      const tag = editing.tag;
      const id = tag ? tag.id : ff('id').value.trim();
      const name = ff('name').value.trim();
      const valueType = ff('valueType').value;
      if (!tag && !ID_RE.test(id)) return formError('id는 영문·숫자·_·- 1~64자입니다.');
      if (!tag && data.tags.some((t) => t.id === id)) return formError(`"${id}"은(는) 이미 있는 태그입니다.`);
      if (!name) return formError('이름을 입력하세요.');
      const bad = editing.builder.validate();
      if (bad) return formError(bad);
      formError('');
      const body = { name, kind: 'expr', source: { valueType, expr: editing.builder.getExpr() }, unit: valueType === 'number' ? ff('unit').value || null : null,
        decimals: decimalsOf() };   // PUT은 전체 교체 — 항상 보낸다(빼면 지워짐)
      const btn = btns.querySelector('[data-k="save"]');
      btn.disabled = true;
      try {
        const res = await apiFetch(tag ? `/api/hmi/tags/${encodeURIComponent(id)}` : '/api/hmi/tags', {
          method: tag ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(tag ? body : { id, ...body }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          btn.disabled = false;
          return formError(res.status === 409 ? `"${id}"은(는) 이미 있는 태그입니다.`
            : res.status === 401 || res.status === 403 ? '권한이 없습니다(Manager 이상).'
            : res.status === 422 ? `식을 저장할 수 없습니다: ${err.error || ''}` : (err.error || `HTTP ${res.status}`));
        }
      } catch (e) {
        btn.disabled = false;
        return formError(e.message);
      }
      await afterChange(tag ? null : id);
    };

    // ---- 설정값 태그 폼 -------------------------------------------------------
    const showParamVal = (v) => (v === true ? '참' : v === false ? '거짓' : v == null ? '—' : String(v));
    const drawInitial = (vt, v) => {
      const wrap = formWrap.querySelector('[data-initial-wrap]');
      wrap.innerHTML = vt === 'bool' ? '<select class="select" data-ff="initial"><option value="false">거짓</option><option value="true">참</option></select>'
        : `<input class="input" data-ff="initial" ${vt === 'number' ? 'inputmode="decimal"' : 'maxlength="64"'} spellcheck="false">`;
      if (v !== undefined && v !== null) ff('initial').value = String(v);
      for (const el of formWrap.querySelectorAll('[data-num-field]')) el.hidden = vt !== 'number';
    };
    const initParamForm = (tag) => {
      const vt = (tag && tag.source && tag.source.valueType) || 'number';
      ff('valueType').value = vt;
      drawInitial(vt, tag && tag.source ? tag.source.initial : vt === 'number' ? 0 : undefined);
      if (tag) {
        ff('name').value = tag.name || '';
        if (tag.unit) { if (![...ff('unit').options].some((o) => o.value === tag.unit)) ff('unit').add(new Option(tag.unit, tag.unit)); ff('unit').value = tag.unit; }
        ff('min').value = tag.min ?? ''; ff('max').value = tag.max ?? '';
        if (tag.decimals != null) ff('decimals').value = String(tag.decimals);
        const v = data.values[tag.id];
        formWrap.querySelector('[data-pnow]').textContent = showParamVal(v && v.v != null ? v.v : tag.value);
      }
      ff('valueType').addEventListener('change', () => drawInitial(ff('valueType').value, ff('valueType').value === 'number' ? 0 : undefined));
      for (const k of ['id', 'name']) ff(k)?.addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
      (tag ? ff('name') : ff('id')).focus();
    };
    const paramBody = () => {
      const vt = ff('valueType').value, isNum = vt === 'number', s = ff('initial').value;
      const numOf = (k) => (ff(k).value.trim() === '' ? null : Number(ff(k).value));
      const initial = vt === 'bool' ? s === 'true' : isNum ? (s.trim() === '' ? NaN : Number(s)) : s;
      const min = isNum ? numOf('min') : null, max = isNum ? numOf('max') : null;
      if (isNum && !Number.isFinite(initial)) throw new Error('초기값을 숫자로 입력하세요.');
      if ((min != null && !Number.isFinite(min)) || (max != null && !Number.isFinite(max))) throw new Error('최소값·최대값은 숫자로 입력하세요.');
      if (min != null && max != null && min > max) throw new Error('최소값이 최대값보다 큽니다.');
      if (isNum && ((min != null && initial < min) || (max != null && initial > max))) throw new Error(`초기값이 범위(${min ?? '…'} ~ ${max ?? '…'}) 밖입니다.`);
      return { kind: 'param', source: { valueType: vt, initial }, unit: isNum ? ff('unit').value || null : null, min, max,
        decimals: isNum && ff('decimals').value !== '' ? Number(ff('decimals').value) : null };   // PUT은 전체 교체 — 항상 보낸다
    };
    const saveParam = async () => {
      const tag = editing.tag;
      const id = tag ? tag.id : ff('id').value.trim();
      const name = ff('name').value.trim();
      if (!tag && !ID_RE.test(id)) return formError('id는 영문·숫자·_·- 1~64자입니다.');
      if (!tag && data.tags.some((t) => t.id === id)) return formError(`"${id}"은(는) 이미 있는 태그입니다.`);
      if (!name) return formError('이름을 입력하세요.');
      let body;
      try { body = { name, ...paramBody() }; } catch (e) { return formError(e.message); }
      formError('');
      const btn = btns.querySelector('[data-k="save"]');
      btn.disabled = true;
      try {
        const res = await apiFetch(tag ? `/api/hmi/tags/${encodeURIComponent(id)}` : '/api/hmi/tags', {
          method: tag ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(tag ? body : { id, ...body }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          btn.disabled = false;
          return formError(res.status === 409 ? `"${id}"은(는) 이미 있는 태그입니다.`
            : res.status === 401 || res.status === 403 ? '권한이 없습니다(Manager 이상).' : (err.error || `HTTP ${res.status}`));
        }
      } catch (e) {
        btn.disabled = false;
        return formError(e.message);
      }
      await afterChange(tag ? null : id);
    };
    // 현재 값을 초기값으로 — 저장된 초기값을 쓴다(폼에서 고치는 중인 값이 아니라)
    const resetParam = async () => {
      const tag = editing && editing.tag;
      if (!tag || tag.kind !== 'param') return;
      // 확인: 같은 단추를 한 번 더 눌러야 실행(창 안에 다른 대화상자를 띄울 수 없어서)
      const btn = formWrap.querySelector('[data-k="param-reset"]');
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1'; btn.textContent = `한 번 더 누르면 ${showParamVal(tag.source.initial)}(으)로 되돌립니다`;
        setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = '초기값으로 되돌리기'; } }, 4000);
        return;
      }
      btn.dataset.armed = ''; btn.textContent = '초기값으로 되돌리기';
      try {
        const res = await apiFetch('/api/hmi/write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag: tag.id, value: tag.source.initial }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) return formError(r.error || `HTTP ${res.status}`);
        formError('');
        formWrap.querySelector('[data-pnow]').textContent = showParamVal(r.value);
      } catch (e) { formError(e.message); }
    };

    // kind: 새 태그에서 종류를 바꿀 때('register' | 'expr' | 'param'). keep: 종류를 바꿔도 남길 입력({ id, name })
    const showForm = (tag, kind, keep) => {
      clearTimeout(prevTimer);
      editing = { tag, kind: tag ? (tag.kind === 'param' ? 'param' : isCalc(tag) ? 'expr' : 'register') : kind || 'register' };
      formWrap.innerHTML = editing.kind === 'expr' ? exprFormHtml(tag) : editing.kind === 'param' ? paramFormHtml(tag) : formHtml(tag, data, tag ? null : opts.deviceId);
      d.querySelector('.tm').classList.add('editing');
      formWrap.hidden = false;
      drawButtons();
      if (keep) for (const k of ['id', 'name']) if (keep[k] && ff(k)) { ff(k).value = keep[k]; ff(k).dataset.touched = '1'; }
      if (editing.kind === 'expr') return initExprForm(tag);
      if (editing.kind === 'param') return initParamForm(tag);
      if (tag) {
        ff('source').value = String(tag.source && tag.source.registerId);
        ff('name').value = tag.name || '';
        // 목록에 없는 값(직접 넣은 단위·자릿수)이면 선택 항목으로 추가해 그대로 보이게
        for (const [k, v] of [['unit', tag.unit], ['scale', tag.scale]]) {
          if (v != null && ![...ff(k).options].some((o) => o.value === String(v))) ff(k).add(new Option(String(v), String(v)));
          ff(k).value = v == null ? '' : String(v);
        }
        ff('min').value = tag.min ?? '';
        ff('max').value = tag.max ?? '';
        ff('access').value = tag.access || '';
      }
      onSourceChange();
      ff('source').addEventListener('change', onSourceChange);
      ff('scale').addEventListener('change', showScaleHint);
      for (const k of ['id', 'name']) ff(k)?.addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
      (tag ? ff('name') : ff('source')).focus();
    };

    const showList = () => {
      editing = null;
      formWrap.hidden = true;
      formWrap.innerHTML = '';
      d.querySelector('.tm').classList.remove('editing');
      drawButtons();
      draw();
    };

    // 저장·삭제 후: 편집기 태그 목록 갱신 → 목록으로 → 자동 점검.
    // 속성 창 "+ 새 태그…"로 열었으면 만든 태그를 그 위젯에 연결하고 닫는다(연결은 실행 취소 가능).
    const afterChange = async (createdId) => {
      try { await refreshEditor(editor); } catch (_) { /* 편집기 갱신 실패는 점검에서 드러남 */ }
      if (opts.createFor && createdId) {
        const w = editor.doc && editor.doc.widgets.find((x) => x.id === opts.createFor);
        close();
        if (w) await editor.setTag(w, createdId);
        return;
      }
      if (opts.editId) { close(); return; }
      showList();
      await runCheck();
    };

    const num = (k) => (ff(k).value.trim() === '' ? null : Number(ff(k).value));
    const save = async () => {
      if (editing.kind === 'expr') return saveExpr();
      if (editing.kind === 'param') return saveParam();
      const tag = editing.tag;
      const registerId = Number(ff('source').value);
      const id = tag ? tag.id : ff('id').value.trim();
      const name = ff('name').value.trim();
      const body = {
        name,
        source: { registerId },
        unit: ff('unit').value || null,
        min: num('min'),
        max: num('max'),
        scale: num('scale'),
        access: ff('access').value || null,
      };
      if (!registerId) return formError('소스 레지스터를 고르세요.');
      if (!tag && !ID_RE.test(id)) return formError('id는 영문·숫자·_·- 1~64자입니다.');
      if (!tag && data.tags.some((t) => t.id === id)) return formError(`"${id}"은(는) 이미 있는 태그입니다.`);
      if (!name) return formError('이름을 입력하세요.');
      if ([body.min, body.max].some((v) => v != null && !Number.isFinite(v))) return formError('최소값·최대값은 숫자로 입력하세요.');
      if (body.min != null && body.max != null && body.min >= body.max) return formError('최소값은 최대값보다 작아야 합니다.');
      formError('');
      const btn = btns.querySelector('[data-k="save"]');
      btn.disabled = true;
      try {
        const res = await apiFetch(tag ? `/api/hmi/tags/${encodeURIComponent(id)}` : '/api/hmi/tags', {
          method: tag ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(tag ? body : { id, ...body }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          btn.disabled = false;
          return formError(res.status === 409 ? `"${id}"은(는) 이미 있는 태그입니다.`
            : res.status === 401 || res.status === 403 ? '권한이 없습니다(Manager 이상).'
            : (err.error || `HTTP ${res.status}`));
        }
      } catch (e) {
        btn.disabled = false;
        return formError(e.message);
      }
      await afterChange(tag ? null : id);
    };

    // ---- 여러 개 만들기
    const showBulk = () => {
      editing = { bulk: true };
      formWrap.innerHTML = bulkHtml(data);
      d.querySelector('.tm').classList.add('editing');
      formWrap.hidden = false;
      drawButtons();
      updateBulk();
    };
    const picked = () => [...formWrap.querySelectorAll('tr[data-reg]')].filter((tr) => tr.querySelector('[data-pick]').checked);
    // 체크 수에 맞춰 버튼 문구, 장비별·전체 체크 상태 맞춤
    const updateBulk = () => {
      const rows = [...formWrap.querySelectorAll('tr[data-reg]')];
      const n = picked().length;
      const btn = btns.querySelector('[data-k="bulk-create"]');
      if (btn) { btn.disabled = !n; btn.textContent = n ? `${n}개 만들기` : '만들기'; }
      const state = (list, box) => {
        if (!box) return;
        const c = list.filter((tr) => tr.querySelector('[data-pick]').checked).length;
        box.checked = c > 0 && c === list.length;
        box.indeterminate = c > 0 && c < list.length;
      };
      formWrap.querySelectorAll('[data-grp]').forEach((g) => state(rows.filter((tr) => tr.dataset.dev === g.dataset.grp), g));
      state(rows, formWrap.querySelector('[data-all]'));
    };
    const bulkCreate = async () => {
      const rows = picked();
      const items = rows.map((tr) => ({ tr, registerId: Number(tr.dataset.reg), id: tr.querySelector('[data-bid]').value.trim(), name: tr.querySelector('[data-bname]').value.trim() }));
      // 검사: id 규칙·중복(기존 + 이번 목록 안), 이름
      formWrap.querySelectorAll('.tm-bin').forEach((i) => i.classList.remove('bad'));
      const existing = new Set(data.tags.map((t) => t.id));
      const seen = new Set();
      let bad = 0;
      for (const it of items) {
        const idBad = !ID_RE.test(it.id) || existing.has(it.id) || seen.has(it.id);
        seen.add(it.id);
        if (idBad) it.tr.querySelector('[data-bid]').classList.add('bad');
        if (!it.name) it.tr.querySelector('[data-bname]').classList.add('bad');
        if (idBad || !it.name) bad++;
      }
      if (bad) return formError(`${bad}개 행의 TAG ID·TAG NAME을 확인하세요(규칙: 영문·숫자·_·- 64자, 중복 불가, 이름 필수).`);
      formError('');
      btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const failed = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        status.innerHTML = `<span class="tm-busy"></span>태그 만드는 중… <small>${i + 1}/${items.length}</small>` +
          `<span class="tm-progress"><i style="width:${(i / items.length) * 100}%"></i></span>`;
        try {
          const res = await apiFetch('/api/hmi/tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: it.id, name: it.name, source: { registerId: it.registerId } }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            failed.push(`${it.id}: ${res.status === 409 ? '이미 있는 id' : res.status === 403 ? '권한 없음' : (err.error || `HTTP ${res.status}`)}`);
          }
        } catch (e) {
          failed.push(`${it.id}: ${e.message}`);
        }
      }
      status.textContent = '';
      if (failed.length) {
        // 일부 실패 — 만든 것은 목록에서 빠지도록 다시 읽고, 실패 이유를 보여준다
        try { data = await loadAll(editor); summary.textContent = summaryText(data); } catch (_) {}
        showBulk();
        formError(`${items.length - failed.length}개 만들었고 ${failed.length}개는 실패했습니다 — ${failed.join(' / ')}`);
        refreshEditor(editor).catch(() => {});
        return;
      }
      await afterChange();
    };

    // ---- 여러 개 삭제: 확인 화면 → 하나씩 삭제 → 자동 점검
    // 기본은 선택한 태그 전부 삭제. 확인 화면은 "남길 것"을 쉽게 판단하도록 화면에서 쓰는 태그를
    // 따로 보여주고(사용처 포함), 행마다 체크를 풀어 삭제에서 뺄 수 있게 한다.
    const multiTargets = () => [...formWrap.querySelectorAll('[data-md]')].filter((c) => c.checked).map((c) => c.dataset.md);
    const showMultiDelete = () => {
      editing = { multiDel: true };
      const ids = sortRows(data.tags.filter((t) => selected.has(t.id)), 'tags', { key: 'id', dir: 1 }, data).map((t) => t.id);
      const unused = ids.filter((id) => !data.usage.has(id));
      const used = ids.filter((id) => data.usage.has(id));
      const tagOf = (id) => data.tags.find((t) => t.id === id);
      const sourceOf = (t) => {
        const src = data.regs.get(t.source && t.source.registerId);
        return src ? `${esc(src.dev.displayName || src.dev.name)} <small>· ${esc(src.reg.tagName)}</small>` : '<span class="tm-err">레지스터 없음</span>';
      };
      // 사용처: 화면별로 묶은 위젯 목록
      const usageOf = (id) => {
        const by = new Map();
        for (const sc of data.screens) for (const w of sc.content.widgets || []) {
          const uses = widgetTagUses(w).filter((x) => x.id === id);
          if (uses.length) {
            if (!by.has(sc.title)) by.set(sc.title, []);
            // 용도: 위젯 종류(값 표시/조작), 쓰기 태그·동작 조건으로 쓰면 그 이름(예: "버튼 · 쓰기", "버튼 · 켜짐 상태 조건")
            const roles = uses.filter((x) => x.role).map((x) => x.role);
            by.get(sc.title).push(`${esc(w.id)} <span class="tm-use-type">${esc(TYPE_NAME[w.type] || w.type)}${roles.length ? ` · ${esc(roles.join(' · '))}` : ''}</span>`);
          }
        }
        return [...by].map(([title, ws]) => `<div><b>${esc(title)}</b><div class="tm-use-list">${ws.map((x) => `<span>${x}</span>`).join('')}</div></div>`).join('');
      };
      const section = (key, title, note, list, withUsage) => !list.length ? '' : `
        <div class="tm-md-sec${withUsage ? ' warn' : ''}">
          <div class="tm-md-head"><b>${title} ${list.length}개</b>${note ? `<span class="tm-md-note">${note}</span>` : ''}
            <span class="tm-spacer"></span>
            <button type="button" data-k="md-all" data-sec="${key}">전체 선택</button><button type="button" data-k="md-none" data-sec="${key}">전체 해제</button>
          </div>
          <table class="tm-table">${colgroup(withUsage ? [5, 20, 17, 22, 36] : [5, 28, 27, 40])}
            <thead><tr><th class="tm-chk"><input type="checkbox" data-md-sec="${key}" checked></th><th>TAG ID</th><th>TAG NAME</th><th>소스(장비 · 레지스터)</th>${withUsage ? '<th>사용처(화면 · 위젯)</th>' : ''}</tr></thead>
            <tbody>${list.map((id) => {
              const t = tagOf(id);
              return `<tr data-sec="${key}"><td class="tm-chk"><input type="checkbox" data-md="${esc(id)}" checked></td>
                <td class="tm-id" title="${esc(id)}">${esc(id)}</td><td>${esc(t.name || '')}</td><td>${sourceOf(t)}</td>${withUsage ? `<td class="tm-md-use">${usageOf(id)}</td>` : ''}</tr>`;
            }).join('')}</tbody>
          </table>
        </div>`;
      formWrap.innerHTML = `<div class="tm-form tm-md">
        <div class="tm-form-title">선택한 태그 ${ids.length}개 삭제 <small>체크를 풀면 삭제에서 빠집니다</small></div>
        ${section('used', '화면에서 쓰는 태그', '지우면 오른쪽 위젯이 값을 표시하지 못합니다 — 남길 태그는 체크를 푸세요', used, true)}
        ${section('unused', '화면에서 쓰지 않는 태그', '', unused, false)}
        <div class="tm-form-err"></div>
      </div>`;
      d.querySelector('.tm').classList.add('editing');
      formWrap.hidden = false;
      drawButtons();
      updateMultiDelete();
    };
    // 체크 수 → [N개 삭제] 버튼, 구역 머리글 체크(전체/일부), 빠진 행은 흐리게
    const updateMultiDelete = () => {
      const n = multiTargets().length;
      const btn = btns.querySelector('[data-k="multi-del-ok"]');
      if (btn) { btn.disabled = !n; btn.textContent = n ? `${n}개 삭제` : '삭제할 태그 없음'; }
      formWrap.querySelectorAll('[data-md-sec]').forEach((box) => {
        const list = [...formWrap.querySelectorAll(`tr[data-sec="${box.dataset.mdSec}"] [data-md]`)];
        const c = list.filter((x) => x.checked).length;
        box.checked = c > 0 && c === list.length;
        box.indeterminate = c > 0 && c < list.length;
      });
      formWrap.querySelectorAll('tr[data-sec]').forEach((tr) => tr.classList.toggle('tm-keep', !tr.querySelector('[data-md]').checked));
    };
    const setSection = (sec, on) => {
      formWrap.querySelectorAll(`tr[data-sec="${sec}"] [data-md]`).forEach((c) => { c.checked = on; });
      updateMultiDelete();
    };
    const multiDelete = async () => {
      const ids = multiTargets();
      if (!ids.length) return;
      btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const failed = [];
      for (let i = 0; i < ids.length; i++) {
        status.innerHTML = `<span class="tm-busy"></span>태그 삭제 중… <small>${i + 1}/${ids.length}</small>` +
          `<span class="tm-progress"><i style="width:${(i / ids.length) * 100}%"></i></span>`;
        try {
          const res = await apiFetch(`/api/hmi/tags/${encodeURIComponent(ids[i])}`, { method: 'DELETE' });
          if (!res.ok && res.status !== 404) {
            const err = res.status === 409 ? await res.json().catch(() => ({})) : {};
            failed.push(`${ids[i]}: ${res.status === 403 ? '권한 없음' : res.status === 409 ? `로직 태그 ${(err.referencedBy || []).join(', ')}이(가) 참조 중` : `HTTP ${res.status}`}`);
          }
        } catch (e) {
          failed.push(`${ids[i]}: ${e.message}`);
        }
      }
      status.textContent = '';
      selected.clear();
      await afterChange();
      if (failed.length) status.textContent = `${failed.length}개 삭제 실패 — ${failed.join(' / ')}`;
    };

    // 삭제 — 쓰는 위젯이 있으면 목록을 보여주고 한 번 더 확인(써도 지울 수는 있음)
    const askDelete = () => {
      const box = formWrap.querySelector('.tm-del-confirm');
      const used = usageList(editing.tag.id, data);
      const rf = data.refs.get(editing.tag.id);
      // 로직 태그가 참조 중이면 서버가 거부한다(409) — 미리 알려 주고 삭제 버튼을 두지 않는다
      if (rf) {
        box.innerHTML = `<b>'${esc(editing.tag.id)}' 태그는 지금 삭제할 수 없습니다.</b>
          <div>로직 태그 ${rf.length}개가 식에서 이 태그를 참조합니다. 그 태그의 식을 먼저 고치거나 지우세요:</div><ul>${rf.map((id) => `<li>${esc(id)}</li>`).join('')}</ul>
          <div class="tm-del-btns"><button type="button" data-k="del-cancel">닫기</button></div>`;
        box.hidden = false;
        return;
      }
      box.innerHTML = `<b>'${esc(editing.tag.id)}' 태그를 삭제할까요?</b>` +
        (used.length ? `<div>이 태그를 쓰는 위젯 ${used.length}개는 값이 표시되지 않게 됩니다(점검에서 오류로 표시):</div><ul>${used.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>`
          : '<div>이 태그를 쓰는 위젯은 없습니다.</div>') +
        '<div class="tm-del-btns"><button type="button" data-k="del-cancel">취소</button><button type="button" data-k="del-ok" class="tm-danger">삭제</button></div>';
      box.hidden = false;
    };
    const doDelete = async () => {
      try {
        const res = await apiFetch(`/api/hmi/tags/${encodeURIComponent(editing.tag.id)}`, { method: 'DELETE' });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return formError(res.status === 401 || res.status === 403 ? '권한이 없습니다(Manager 이상).'
            : res.status === 409 && err.referencedBy ? `로직 태그 ${err.referencedBy.join(', ')}이(가) 이 태그를 참조하고 있어 지울 수 없습니다. 그 태그의 식부터 고치세요.`
            : (err.error || `HTTP ${res.status}`));
        }
      } catch (e) {
        return formError(e.message);
      }
      await afterChange();
    };

    const close = () => { document.removeEventListener('keydown', onKey, true); window.WHMI.dialog.close(); };
    // Esc: 편집 폼이면 목록으로, 목록이면 닫기
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); if (editing && !direct()) showList(); else close(); } };
    // 목록 선택 체크 상자 — 머리글은 지금 보이는 행만 전체 선택/해제
    d.querySelector('.tm-wrap').addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.sel) { if (t.checked) selected.add(t.dataset.sel); else selected.delete(t.dataset.sel); syncSelection(); }
      else if (t.dataset.selall !== undefined) {
        for (const id of visibleIds) { if (t.checked) selected.add(id); else selected.delete(id); }
        bodyTable.querySelectorAll('[data-sel]').forEach((c) => { c.checked = selected.has(c.dataset.sel); });
        syncSelection();
      } else if (t.dataset.md) updateMultiDelete();
      else if (t.dataset.mdSec) setSection(t.dataset.mdSec, t.checked);
    });
    // 여러 개 만들기 체크 상자
    formWrap.addEventListener('change', (e) => {
      if (!editing || !editing.bulk) return;
      const t = e.target;
      const rows = [...formWrap.querySelectorAll('tr[data-reg]')];
      if (t.dataset.all !== undefined) rows.forEach((tr) => { tr.querySelector('[data-pick]').checked = t.checked; });
      else if (t.dataset.grp) rows.filter((tr) => tr.dataset.dev === t.dataset.grp).forEach((tr) => { tr.querySelector('[data-pick]').checked = t.checked; });
      updateBulk();
    });
    // 열 폭 조절: 경계를 끄는 동안 머리글·목록 두 표의 <col> 폭만 바꾸고(다시 그리지 않음), 놓으면 기억한다.
    // 열 폭의 합은 그대로라 표 전체 폭은 변하지 않는다(가로 스크롤 없음).
    headTable.addEventListener('pointerdown', (e) => {
      const grip = e.target.closest('.tm-rs');
      if (!grip) return;
      e.preventDefault();
      const i = Number(grip.dataset.rs), w = colW[tab], start = w.slice(), x0 = e.clientX;
      const total = headTable.getBoundingClientRect().width || 1;
      const apply = () => [headTable, bodyTable].forEach((t) => t.querySelectorAll('col').forEach((c, k) => { c.style.width = `${w[k]}%`; }));
      // 넓힐 때는 오른쪽 열들에서 차례로(각 열 최소 폭까지) 가져오고, 줄일 때는 바로 오른쪽 열에 준다
      const move = (ev) => {
        let dlt = ((ev.clientX - x0) / total) * 100;
        const next = start.slice();
        if (dlt < 0) {
          dlt = Math.max(dlt, COL_MIN - start[i]);
          next[i] += dlt; next[i + 1] -= dlt;
        } else {
          let need = dlt;
          for (let k = i + 1; k < next.length && need > 0; k++) {
            const take = Math.min(need, Math.max(0, start[k] - COL_MIN));
            next[k] -= take; need -= take;
          }
          next[i] += dlt - need;
        }
        next.forEach((v, k) => { w[k] = Number(v.toFixed(2)); });
        apply();
      };
      const up = () => {
        document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
        d.querySelector('.tm').classList.remove('tm-resizing');
        saveCols(colW);
      };
      d.querySelector('.tm').classList.add('tm-resizing');
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
    });
    headTable.addEventListener('dblclick', (e) => {
      if (!e.target.closest('.tm-rs')) return;
      colW[tab] = TABLES[tab].widths.slice();
      saveCols(colW);
      draw();
    });
    document.addEventListener('keydown', onKey, true);
    search.addEventListener('input', draw);
    d.addEventListener('click', (e) => {
      const row = !editing && tab === 'tags' && !e.target.closest('.tm-chk') && e.target.closest('.tm-body-wrap tr[data-id]');
      if (row && data) { const t = data.tags.find((x) => x.id === row.dataset.id); if (t) showForm(t); return; }
      if (e.target.closest('.tm-rs')) return;   // 열 폭 손잡이를 누른 것은 정렬이 아님
      const b = e.target.closest('[data-k],[data-tab],[data-level],[data-sort]');
      if (!b) return;
      if (b.dataset.sort) {
        const so = sort[tab];
        if (so.key === b.dataset.sort) so.dir = -so.dir; else { so.key = b.dataset.sort; so.dir = 1; }
        saveSort(sort);
        draw();
        return;
      }
      if (b.dataset.k === 'close') close();
      else if (b.dataset.k === 'reload') load();
      else if (b.dataset.k === 'param-reset') resetParam();
      else if (b.dataset.k === 'check') runCheck();
      else if (b.dataset.k === 'new') { if (data) showForm(null); }
      else if (b.dataset.k === 'bulk') { if (data) showBulk(); }
      else if (b.dataset.k === 'bulk-create') bulkCreate();
      else if (b.dataset.k === 'multi-del') { if (data && selected.size) showMultiDelete(); }
      else if (b.dataset.k === 'multi-del-ok') multiDelete();
      else if (b.dataset.k === 'md-all') setSection(b.dataset.sec, true);
      else if (b.dataset.k === 'md-none') setSection(b.dataset.sec, false);
      else if (b.dataset.k === 'back') { if (direct()) close(); else showList(); }
      else if (b.dataset.k === 'save') save();
      else if (b.dataset.k === 'kind') { if (editing && !editing.tag && b.dataset.kind !== editing.kind) showForm(null, b.dataset.kind, { id: ff('id') && ff('id').value, name: ff('name') && ff('name').value }); }
      else if (b.dataset.k === 'delete') askDelete();
      else if (b.dataset.k === 'del-cancel') formWrap.querySelector('.tm-del-confirm').hidden = true;
      else if (b.dataset.k === 'del-ok') doDelete();
      else if (b.dataset.tab) { tab = b.dataset.tab; draw(); drawButtons(); }
      else if (b.dataset.level) { level = level === b.dataset.level ? null : b.dataset.level; draw(); }
    });
    drawButtons();
    draw();
    search.focus();
    load().then(() => {
      if (opts.createFor && data) showForm(null);
      else if (opts.editId) {
        const t = data && data.tags.find((x) => x.id === opts.editId);
        if (t) showForm(t); else opts.editId = null;   // 없는 태그면 평소처럼 목록
      }
    });
  }

  window.WHMI.TagManager = { open };
})();
