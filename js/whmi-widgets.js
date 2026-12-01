// WHMI 기본 위젯 (v0.1)
// 각 위젯은 (0,0)~(w,h) 로컬 좌표에서 그린다. 위치 이동은 런타임이 <g transform>으로 처리.
(function () {
  'use strict';

  if (!window.WHMI) return;   // HMI 페이지를 떠나며 정리된 뒤 늦게 도착한 스크립트(이전 페이지 것)
  const { svg, register } = window.WHMI;

  // ---- 공통 헬퍼 ------------------------------------------------------------
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function ratio(info) {
    const span = info.max - info.min;
    if (!info.ok || typeof info.value !== 'number' || !(span > 0)) return 0;
    return clamp((info.value - info.min) / span, 0, 1);
  }

  function fmt(info) {
    if (!info.ok || info.value == null) return '----';
    return Number(info.value).toFixed(info.decimals);
  }

  // ---- 값 변화 애니메이션 ----------------------------------------------------
  // 막대 길이/게이지 호처럼 CSS transition이 안 먹는(또는 브라우저마다 다른) 도형을
  // requestAnimationFrame으로 보간한다. 진행 중에 새 값이 오면 "지금 그려진 값"에서
  // 이어서 움직여 튀지 않는다. 첫 값·품질 불량 직후·ms<=0·OS 동작 줄이기 설정이면 즉시 표시.
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  function animator(ms) {
    let cur = null;
    let raf = 0;
    return {
      to(target, draw) {
        cancelAnimationFrame(raf);
        if (cur == null || !(ms > 0) || reduceMotion || cur === target) {
          cur = target;
          draw(target);
          return;
        }
        const from = cur;
        const t0 = performance.now();
        const step = (now) => {
          const k = Math.min(1, (now - t0) / ms);
          cur = from + (target - from) * easeOut(k);
          draw(cur);
          if (k < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      // 값이 없거나 품질 불량 — 진행 중인 애니메이션을 멈추고 다음 값은 즉시 표시되게 함
      reset() {
        cancelAnimationFrame(raf);
        cur = null;
      },
    };
  }

  // ranges: [{ from?, to?, color }] — 첫 번째로 일치하는 구간의 색. from/to 생략 시 무한대.
  // "값 → 결과" 판정은 판정 엔진(whmi-rules.js) 하나로 — 위젯은 규칙을 조건으로 바꿔 넘기기만 한다.
  // 위젯의 info(값·품질) → 엔진 입력({ v, q })
  const sampleOf = (info) => ({ v: info.value, q: info.ok ? 'good' : 'bad' });
  // 자기 값이 켜짐 값과 같은가(버튼·스위치 켜짐) — 판정 불가면 꺼짐
  const isOnValue = (info, onValue) => WHMI.rules.test({ test: 'eq', value: onValue }, sampleOf(info)) === true;

  // ranges: [{ from?, to?, color }] — 위에서부터 처음 맞는 구간(양 끝 포함, 비우면 끝없음)
  function matchRange(ranges, v) {
    if (!ranges || typeof v !== 'number') return null;
    const hit = WHMI.rules.pick(ranges, { v, q: 'good' }, (r) => ({ test: 'range', min: r.from, max: r.to }));
    return hit && hit.row;
  }

  function rangeColor(ranges, v, fallback) {
    const r = matchRange(ranges, v);
    return r ? r.color : fallback;
  }

  function cylinderGradient(defs) {
    if (defs.querySelector('#whmi-cyl')) return;
    const lg = svg('linearGradient', { id: 'whmi-cyl', x1: 0, x2: 1, y1: 0, y2: 0 }, defs);
    svg('stop', { offset: '0', 'stop-color': '#000', 'stop-opacity': 0.35 }, lg);
    svg('stop', { offset: '0.35', 'stop-color': '#fff', 'stop-opacity': 0.18 }, lg);
    svg('stop', { offset: '0.6', 'stop-color': '#fff', 'stop-opacity': 0.02 }, lg);
    svg('stop', { offset: '1', 'stop-color': '#000', 'stop-opacity': 0.35 }, lg);
  }

  // 막대 음영: 세로 막대는 탱크와 같은 좌우 음영(whmi-cyl), 가로 막대는 위아래 음영.
  function shadeGradient(defs, horizontal) {
    if (!horizontal) { cylinderGradient(defs); return 'whmi-cyl'; }
    const id = 'whmi-shade-h';
    if (!defs.querySelector(`#${id}`)) {
      const lg = svg('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
      svg('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': 0.22 }, lg);
      svg('stop', { offset: '0.45', 'stop-color': '#fff', 'stop-opacity': 0.04 }, lg);
      svg('stop', { offset: '1', 'stop-color': '#000', 'stop-opacity': 0.35 }, lg);
    }
    return id;
  }

  // ---- 숫자 표시 상자 (numeric, input 공용) ---------------------------------
  // 7세그먼트 폰트 DSEG7(SIL OFL, assets/fonts) — 디바이스 웹서버에서 받으므로 OS 설치 불필요.
  // 소수점은 폭 0, '!'는 모든 세그먼트가 꺼진 한 자리(숫자와 같은 폭)라서, 잔상 "888.8"과
  // 실제 값을 '!'로 자릿수만 맞추면 어떤 정렬에서도 세그먼트 위치가 정확히 겹친다.
  if (document.fonts && document.fonts.load) {
    document.fonts.load('16px DSEG7').catch(() => {});
    document.fonts.load('italic 16px DSEG7').catch(() => {});
  }

  const FONT_FAMILY = { seg7: "'DSEG7', monospace", sans: "Pretendard, 'Malgun Gothic', sans-serif" };

  // preset: 색/효과 묶음 — 위젯 props가 프리셋보다 우선한다
  const BOX_PRESETS = {
    led: { font: 'seg7', bg: '#050505', border: '#1f1f1f', color: '#ff3b30', ghost: true, glow: true, captionColor: '#7a4a48', unitColor: '#a0605c' },
    lcd: { font: 'seg7', bg: '#a9bf8f', border: '#5d6f4c', color: '#1d2a14', ghost: true, ghostOpacity: 0.1, bevel: true, captionColor: '#3d4f2f', unitColor: '#2f3f22' },
    vfd: { font: 'seg7', bg: '#04161c', border: '#0f3440', color: '#46f0e0', ghost: true, glow: true, captionColor: '#2c7f78', unitColor: '#2fa59a' },
  };

  //  font         "mono"(기본, 고정폭) | "seg7"(7세그먼트) | "sans"
  //  italic       기울인 글꼴(seg7은 전용 BoldItalic 글꼴, 그 외는 브라우저 기울임)
  //  align        "end"(기본) | "start" | "center"
  //  ghost        꺼진 세그먼트 잔상(seg7 전용), ghostOpacity
  //  glow         숫자 발광
  //  caption      상자 왼쪽 위 이름표, captionColor
  //  unitAlign    단위 세로 맞춤 "bottom"(기본) | "middle" | "top", unitColor
  //  radius/borderWidth, bevel(안쪽으로 파인 입체감), glass(위쪽 유리 반사)
  //  padding      안쪽 여백 — 정렬한 쪽 가장자리와 숫자 사이(이름표·추세 표시는 2px 더 바깥)
  const BOX_DEFAULTS = {
    preset: null, font: 'mono', italic: false, align: 'end', fontSize: null, showUnit: true, unitAlign: 'bottom', unitColor: null,
    ghost: false, ghostOpacity: 0.14, glow: false, caption: '', captionColor: '#8a93a3',
    radius: 4, borderWidth: 1, bevel: false, glass: false, padding: 8,
  };

  const withPreset = (defaults, props, presets = BOX_PRESETS) => Object.assign({}, defaults, props && presets[props.preset], props);

  function glowFilter(defs, id, fs) {
    const fid = `glow-${id}`;
    const sd = Math.max(1.5, fs * 0.08);
    const old = defs.querySelector(`#${fid}`);
    if (old) { old.firstChild.setAttribute('stdDeviation', sd); return fid; }   // 글자 크기가 바뀌었을 수 있음
    const f = svg('filter', { id: fid, x: '-30%', y: '-60%', width: '160%', height: '220%' }, defs);
    svg('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: sd, result: 'b' }, f);
    const m = svg('feMerge', {}, f);
    svg('feMergeNode', { in: 'b' }, m);
    svg('feMergeNode', { in: 'SourceGraphic' }, m);
    return fid;
  }

  // 글자 그림자(밝은 배경 위에서도 읽히게) — 글자 크기에 비례
  function shadowFilter(defs, id, fs) {
    const fid = `shadow-${id}`;
    const attrs = { dx: 0, dy: Math.max(1, fs * 0.06), stdDeviation: Math.max(1, fs * 0.07), 'flood-color': '#000', 'flood-opacity': 0.85 };
    const old = defs.querySelector(`#${fid}`);
    if (old) { for (const [k, v] of Object.entries(attrs)) old.firstChild.setAttribute(k, v); return fid; }
    const f = svg('filter', { id: fid, x: '-20%', y: '-40%', width: '140%', height: '180%' }, defs);
    svg('feDropShadow', attrs, f);
    return fid;
  }

  function boxShade(defs, kind) {
    const id = `whmi-box-${kind}`;
    if (!defs.querySelector(`#${id}`)) {
      const lg = svg('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
      const stops = kind === 'bevel'
        ? [[0, '#000', 0.45], [0.25, '#000', 0], [0.85, '#fff', 0], [1, '#fff', 0.08]]
        : [[0, '#fff', 0.2], [1, '#fff', 0.02]];
      for (const [o, c, a] of stops) svg('stop', { offset: o, 'stop-color': c, 'stop-opacity': a }, lg);
    }
    return id;
  }

  // 잔상 문자열: 값 범위(min/max)를 담을 수 있는 자릿수만큼 8 — 음수 범위면 부호 자리 하나 더
  function ghostOf(info) {
    const span = Math.max(Math.abs(info.min), Math.abs(info.max));
    const intDigits = String(Math.trunc(span)).length;
    return (info.min < 0 ? '8' : '') + '8'.repeat(intDigits) + (info.decimals > 0 ? `.${'8'.repeat(info.decimals)}` : '');
  }

  // 글자 획의 실제 높이(기준선 위 ascent / 아래 descent) — 캔버스로 재므로 화면이 숨겨져 있어도 된다.
  // SVG의 dominant-baseline은 글꼴 칸 기준이라, 숫자·단위를 획 기준으로 맞추려면 직접 재야 한다.
  let measureCtx = null;
  function inkMetrics(el, size, text) {
    const cs = getComputedStyle(el);
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    const m = measureCtx.measureText(text);
    return { asc: m.actualBoundingBoxAscent, desc: m.actualBoundingBoxDescent };
  }

  // 글자 폭(px) — 숨겨진 화면에서도 잴 수 있게 캔버스로(getComputedTextLength는 숨김이면 0)
  function textWidth(el, size, text) {
    const cs = getComputedStyle(el);
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    return measureCtx.measureText(text).width;
  }

  // 눈금 숫자 미리 재기용 범위 — 그릴 때(create)는 아직 값이 없으므로 위젯 덮어쓰기 → 태그(배율 환산) 순.
  // 태그가 없으면 소수 자릿수를 1자리로 넉넉히 잡는다.
  function scaleRange(w, p, ctx) {
    const t = ctx.tag && w.tag && ctx.tag(w.tag);
    const lim = window.WHMI.raw.limits(t || {});
    const pick = (...xs) => xs.find((x) => x != null);
    return { min: pick(p.min, lim.min, 0), max: pick(p.max, lim.max, 100), decimals: t ? lim.decimals : 1 };
  }

  // 숫자와 단위를 한 <text> 안의 두 조각(<tspan>)으로 그린다 — 브라우저가 숫자 바로 뒤에 단위를
  // 붙여 배치하므로 정렬(start/center/end)을 바꾸면 둘이 함께 움직이고, 폭을 잴 필요가 없다.
  //  unitAlign  단위 세로 맞춤: "bottom"(기본, 숫자와 바닥선 같음) | "middle" | "top" — 숫자 획 기준
  //  단위 글꼴은 숫자와 같다. 단 7세그먼트(DSEG7)는 숫자 전용이라 단위는 고정폭 글꼴로 쓴다.
  const MONO_FAMILY = '"Consolas", "D2Coding", ui-monospace, monospace';
  const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();

  function valueBox(g, w, p, ctx) {
    const fs = p.fontSize || Math.round(w.h * 0.55);
    const ufs = Math.round(fs * 0.45);
    const seg = p.font === 'seg7';
    const bg = svg('rect', { width: w.w, height: w.h, rx: p.radius, fill: p.bg, stroke: p.border, 'stroke-width': p.borderWidth, class: 'num-bg' }, g);
    if (p.bevel) svg('rect', { width: w.w, height: w.h, rx: p.radius, fill: `url(#${boxShade(ctx.defs, 'bevel')})`, 'pointer-events': 'none' }, g);
    if (p.caption) {
      svg('text', { x: Math.max(0, p.padding - 2), y: 4, 'dominant-baseline': 'hanging', 'font-size': Math.max(9, Math.round(fs * 0.28)), fill: p.captionColor }, g)
        .textContent = p.caption;
    }
    const [x, anchor] = p.align === 'start' ? [p.padding, 'start'] : p.align === 'center' ? [w.w / 2, 'middle'] : [w.w - p.padding, 'end'];
    // ghost: 잔상 숫자 + 보이지 않는 같은 단위(폭을 같게 맞춰 어떤 정렬에서도 숫자 위치가 겹치게)
    const line = (ghost) => {
      const t = svg('text', { x, 'text-anchor': anchor, 'font-size': fs, class: 'digits' }, g);
      if (FONT_FAMILY[p.font]) t.style.fontFamily = FONT_FAMILY[p.font];  // CSS(.digits)보다 우선하도록 style로
      if (seg) t.style.fontWeight = 'normal';
      if (p.italic) t.style.fontStyle = 'italic';
      const num = svg('tspan', {}, t);
      const unit = svg('tspan', { 'font-size': ufs, class: 'unit' }, t);
      if (seg) { unit.style.fontFamily = MONO_FAMILY; unit.style.fontWeight = '700'; }
      if (p.unitColor) unit.style.fill = p.unitColor;
      if (ghost) unit.style.visibility = 'hidden';
      return { t, num, unit };
    };
    const ghost = seg && p.ghost ? line(true) : null;
    const val = line(false);
    if (ghost) ghost.t.setAttribute('fill-opacity', p.ghostOpacity);
    if (p.glow) val.t.setAttribute('filter', `url(#${glowFilter(ctx.defs, w.id, fs)})`);
    if (p.glass) svg('rect', { width: w.w, height: w.h / 2, rx: p.radius, fill: `url(#${boxShade(ctx.defs, 'glass')})`, 'pointer-events': 'none' }, g);

    const unitAlign = p.unitAlign || 'bottom';
    // 세로 배치: 숫자 획 가운데를 상자 가운데에, 단위는 unitAlign에 맞춰 dy로 올린다
    const layout = () => {
      const d = inkMetrics(val.t, fs, seg ? '8' : '0');
      const baseline = w.h / 2 + (d.asc - d.desc) / 2;
      const u = val.unit.textContent;
      let dy = 0;
      if (u) {
        const m = inkMetrics(val.unit, ufs, u);
        if (unitAlign === 'top') dy = m.asc - d.asc;
        else if (unitAlign === 'middle') dy = (m.asc - m.desc) / 2 - (d.asc - d.desc) / 2;
      }
      for (const l of [ghost, val]) {
        if (!l) continue;
        l.t.setAttribute('y', baseline);
        l.unit.setAttribute('dx', u ? Math.round(ufs * 0.3) : 0);
        l.unit.setAttribute('dy', dy);
      }
    };
    layout();
    if (seg) fontsReady.then(layout);   // 7세그먼트 글꼴이 늦게 로드되면 높이를 다시 잼

    return {
      bg,
      text: val.t,
      // str: 표시할 숫자 문자열(또는 '----'), c: { text, bg, border } 색
      // gstr: 잔상 글자를 직접 줄 때(시간 위젯 "88:88") — 없으면 값 범위에서 만든다
      set(str, info, c, gstr) {
        const u = p.showUnit === false || p.unitPosition === 'none' ? '' : (info.unit || '');
        if (u !== val.unit.textContent) {
          val.unit.textContent = u;
          if (ghost) ghost.unit.textContent = u;
          layout();
        }
        let s = str;
        if (ghost) {
          const gs = gstr !== undefined ? gstr : ghostOf(info);
          if (ghost.num.textContent !== gs) ghost.num.textContent = gs;
          ghost.t.style.fill = c.text;
          const pad = gstr !== undefined ? 0 : gs.replace('.', '').length - s.replace('.', '').length;
          if (pad > 0) s = '!'.repeat(pad) + s;
        }
        val.num.textContent = s;
        val.t.style.fill = c.text;  // CSS(.w .digits의 fill)보다 우선하도록 style로
        bg.setAttribute('fill', c.bg);
        bg.setAttribute('stroke', c.border);
      },
    };
  }

  // ---- 정적 요소 ------------------------------------------------------------
  register('rect', {
    defaults: { fill: '#1b212b', stroke: '#2e3846', strokeWidth: 1, radius: 8 },
    create(g, w, p) {
      svg('rect', { width: w.w, height: w.h, rx: p.radius, fill: p.fill, stroke: p.stroke, 'stroke-width': p.strokeWidth }, g);
    },
  });

  // 이미지 — 회사 로고 등. 그림은 화면 데이터 안에 data URL로 들어 있다(편집기가 골라 넣을 때 크기를 줄임).
  //  src      data URL(없으면 빈 상자에 "이미지")
  //  fit      "ratio"(기본, 비율 고정 — 편집기가 상자를 그림 비율로 유지) | "stretch"(상자에 맞춰 늘임)
  //  ratio    그림 원래 비율(너비/높이) — 편집기가 넣을 때 기록, 비율 고정 크기 조절에 씀
  //  opacity  투명도(0~1), radius 모서리 둥글기
  register('image', {
    defaults: { src: null, fit: 'ratio', ratio: null, opacity: 1, radius: 0 },
    create(g, w, p, ctx) {
      if (!p.src) {
        svg('rect', { x: 0.5, y: 0.5, width: Math.max(0, w.w - 1), height: Math.max(0, w.h - 1), rx: p.radius, class: 'img-empty' }, g);
        svg('text', { x: w.w / 2, y: w.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'img-empty-text' }, g).textContent = '이미지';
        return;
      }
      const img = svg('image', {
        width: w.w, height: w.h, opacity: p.opacity,
        preserveAspectRatio: p.fit === 'stretch' ? 'none' : 'xMidYMid meet',
      }, g);
      img.setAttribute('href', p.src);
      if (p.radius > 0) {
        const clipId = `clip-${w.id}`;
        svg('rect', { width: w.w, height: w.h, rx: p.radius }, svg('clipPath', { id: clipId }, ctx.defs));
        img.setAttribute('clip-path', `url(#${clipId})`);
      }
    },
  });

  //  preset       스타일 묶음(LABEL_PRESETS) — 고른 스타일 값이 기본값이 되고 props가 덮어씀
  //  bg/border    위젯 상자 전체를 칠하는 배경·테두리(null = 없음), radius 모서리 둥글기
  //  padding      정렬한 쪽 가장자리와 글자 사이 여백
  //  glow         글자 발광(글자색), shadow 글자 그림자
  const LABEL_DEFAULTS = {
    preset: null, text: '', fontSize: 15, color: '#e6e9ef', align: 'left', bold: false, italic: false,
    padding: 0, bg: null, border: null, radius: 4, glow: false, shadow: false,
  };
  const LABEL_PRESETS = {
    title:    { fontSize: 22, bold: true },
    subtitle: { fontSize: 14, bold: true, color: '#8ab4ff' },
    caption:  { fontSize: 12, color: '#8a93a3' },
    info:     { fontSize: 13, color: '#9cc9ff', bg: '#173252', align: 'center', padding: 8 },
    caution:  { fontSize: 13, bold: true, color: '#ffb020', bg: '#3a2c0b', border: '#8a6414', align: 'center', padding: 8 },
    danger:   { fontSize: 13, bold: true, color: '#ff6b6b', bg: '#3a1416', border: '#8c2a2e', align: 'center', padding: 8 },
    neon:     { fontSize: 18, bold: true, color: '#46f0e0', glow: true },
  };

  register('label', {
    defaults: LABEL_DEFAULTS,
    presets: LABEL_PRESETS,
    create(g, w, _p, ctx) {
      const p = withPreset(LABEL_DEFAULTS, w.props, LABEL_PRESETS);
      if (p.bg || p.border) {
        const bw = p.border ? 1 : 0;
        svg('rect', {
          x: bw / 2, y: bw / 2, width: Math.max(0, w.w - bw), height: Math.max(0, w.h - bw), rx: p.radius,
          fill: p.bg || 'none', stroke: p.border || 'none', 'stroke-width': bw,
        }, g);
      }
      const x = { left: p.padding, center: w.w / 2, right: w.w - p.padding }[p.align];
      const anchor = { left: 'start', center: 'middle', right: 'end' }[p.align];
      // 그림자는 감싸는 g에, 발광은 글자에 — 둘 다 켜도 겹쳐 적용된다
      const holder = p.shadow ? svg('g', { filter: `url(#${shadowFilter(ctx.defs, w.id, p.fontSize)})` }, g) : g;
      const t = svg('text', {
        x, y: w.h / 2, 'text-anchor': anchor, 'dominant-baseline': 'central',
        'font-size': p.fontSize, 'font-weight': p.bold ? 700 : 400, fill: p.color,
      }, holder);
      if (p.italic) t.style.fontStyle = 'italic';
      if (p.glow) t.setAttribute('filter', `url(#${glowFilter(ctx.defs, w.id, p.fontSize)})`);
      t.textContent = p.text;
      // 태그를 연결하면 "글자" 대신 태그 값을 그대로 보여 준다(글자 태그는 그 글자, 숫자는 자릿수 맞춤, 참/거짓).
      // 단위는 붙이지 않는다(단위가 필요한 숫자는 숫자 표시 위젯). 편집기 미리보기에서 값이 없으면 "글자"를 둔다.
      return {
        update(info) {
          if (info.preview) { t.textContent = p.text; return; }
          const v = info.value;
          t.textContent = !info.ok || v == null ? '----'
            : v === true ? '참' : v === false ? '거짓'
            : typeof v === 'number' ? v.toFixed(info.decimals || 0) : String(v);
        },
      };
    },
  });

  // ---- 표시 위젯 ------------------------------------------------------------
  //  ranges/rangeTarget  구간색을 "text"(기본) | "bg" | "border" 중 어디에 적용할지. 구간에 blink:true면 깜빡임
  //  animMs        숫자 카운트 애니메이션(기본 0=끔 — 계기 숫자는 실제로 없던 중간값이 보이지 않는 게 기본)
  //  flashOnChange 값이 바뀌는 순간 상자가 잠깐 밝아짐
  //  showTrend     직전 값보다 오르면 ▲, 내리면 ▼(오른쪽 위)
  const NUMERIC_DEFAULTS = Object.assign({}, BOX_DEFAULTS, {
    color: '#7cfc9a', bg: '#0b0f14', border: '#2e3846', ranges: null, rangeTarget: 'text',
    animMs: 0, flashOnChange: false, showTrend: false,
  });

  register('numeric', {
    defaults: NUMERIC_DEFAULTS,
    presets: BOX_PRESETS,   // 편집기가 프리셋 값을 기본값처럼 보여주는 데 씀
    create(g, w, _p, ctx) {
      const p = withPreset(NUMERIC_DEFAULTS, w.props);
      const box = valueBox(g, w, p, ctx);
      const fs = p.fontSize || Math.round(w.h * 0.55);
      const trendT = p.showTrend
        ? svg('text', { x: w.w - Math.max(0, p.padding - 2), y: 4, 'dominant-baseline': 'hanging', 'text-anchor': 'end', 'font-size': Math.max(9, Math.round(fs * 0.3)) }, g)
        : null;
      const anim = animator(p.animMs);
      let prev = null;

      const flash = () => {
        box.bg.classList.remove('flash');
        void box.bg.getBoundingClientRect();  // 리플로우로 애니메이션 재시작
        box.bg.classList.add('flash');
      };

      return {
        update(info) {
          const ok = info.ok && typeof info.value === 'number';
          const target = ok ? info.value : null;
          const rg = matchRange(p.ranges, target);  // 구간 판정은 보간값이 아니라 실제 값 기준
          const rc = rg ? rg.color : null;
          const c = {
            text: p.rangeTarget === 'text' && rc ? rc : p.color,
            bg: p.rangeTarget === 'bg' && rc ? rc : p.bg,
            border: p.rangeTarget === 'border' && rc ? rc : p.border,
          };
          const blinkEl = p.rangeTarget === 'text' ? box.text : box.bg;
          box.text.classList.remove('blink-on');
          box.bg.classList.remove('blink-on');
          if (rg && rg.blink) blinkEl.classList.add('blink-on');

          const changed = ok && prev != null && target !== prev;
          if (changed && trendT) {
            trendT.textContent = target > prev ? '▲' : '▼';
            trendT.setAttribute('fill', c.text);
          }
          if (changed && p.flashOnChange) flash();
          if (ok) prev = target;

          const draw = (v) => box.set(v == null ? '----' : Number(v).toFixed(info.decimals), info, c);
          if (ok) anim.to(target, draw);
          else { anim.reset(); draw(null); }
        },
      };
    },
  });

  // 밝은 색 위엔 검정, 어두운 색 위엔 흰색 — 램프 기호·알림창 글자
  function inkOn(color) {
    const m = /^#([0-9a-f]{6})/i.exec(color || '');
    if (!m) return '#ffffff';
    const n = parseInt(m[1], 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#111111' : '#ffffff';
  }

  // 상태 표시 — 값(또는 비트)에 따라 글자·색이 바뀌는 상자(운전 모드, 상태 워드 등)
  //  mode     "value"(기본, 값이 같은 줄) | "bit"(그 비트가 1인 줄)
  //  states   [{ value?, bit?, text, color?, bg?, blink? }] — 위에서부터 처음 맞는 줄을 표시(줄 순서 = 우선순위)
  //  noneText/noneColor/noneBg  맞는 줄이 없을 때, border/radius/padding/fontSize/bold/align 상자·글자
  const STATUS_DEFAULTS = {
    mode: 'value',
    states: [
      { value: 0, text: '정지', color: '#c4ccd8', bg: '#2a313c' },
      { value: 1, text: '운전', color: '#ffffff', bg: '#1f8f4e' },
    ],
    noneText: '—', noneColor: '#8a93a3', noneBg: '#1b212b', border: '#2e3846',
    fontSize: 15, bold: true, align: 'center', radius: 6, padding: 8,
  };
  register('status', {
    defaults: STATUS_DEFAULTS,
    create(g, w, p) {
      const box = svg('g', {}, g);   // 깜빡임은 상자째
      const bg = svg('rect', { x: 0.5, y: 0.5, width: Math.max(0, w.w - 1), height: Math.max(0, w.h - 1), rx: p.radius, stroke: p.border }, box);
      const x = { left: p.padding, center: w.w / 2, right: w.w - p.padding }[p.align];
      const anchor = { left: 'start', center: 'middle', right: 'end' }[p.align];
      const t = svg('text', { x, y: w.h / 2, 'text-anchor': anchor, 'dominant-baseline': 'central', 'font-size': p.fontSize, 'font-weight': p.bold ? 700 : 400 }, box);
      return {
        update(info) {
          // 위에서부터 처음 맞는 줄 — 비트 판정이면 그 비트가 1, 값 판정이면 같음(숫자·참거짓·글자, 엔진 규칙)
          const picked = WHMI.rules.pick(p.states, sampleOf(info), (s) => (p.mode === 'bit'
            ? { test: 'bitAny', bits: s.bit == null ? [] : [s.bit] }
            : { test: 'eq', value: s.value === undefined ? null : s.value }));
          const hit = picked && picked.row;
          t.textContent = !info.ok ? '----' : hit ? (hit.text ?? '') : p.noneText;
          t.setAttribute('fill', hit ? hit.color || '#e6e9ef' : p.noneColor);
          bg.setAttribute('fill', hit ? hit.bg || p.noneBg : p.noneBg);
          box.classList.toggle('blink', !!(hit && hit.blink));
        },
      };
    },
  });

  //  shape   circle(기본) | square | warning(▲ + !) | error(● + ×) | info(● + i) | ok(● + ✓)
  //          | panel(알림창 — 위젯 상자 전체가 표시등, 글자는 안쪽 가운데)
  //          기호는 SVG로 그린다(글꼴에 없는 기호가 □로 보이지 않게). 기호·알림창 글자 색은 바탕 밝기로 자동.
  //  preset  스타일 묶음(LAMP_PRESETS) — 모양·색을 한 번에
  //  bit     지정하면 값을 그대로 쓰지 않고 (value >> bit) & 1로 해당 비트만 뽑아 판정한다.
  //          목록([1, 2])이면 그중 하나라도 1이면 켜짐(예: 상태 워드에서 "정치 또는 프로그램 운전").
  //          레지스터 하나가 여러 상태를 비트로 묶어 담고 있을 때 쓴다(scale:1인 정수 태그 전제).
  const LAMP_DEFAULTS = {
    preset: null, shape: 'circle', onColor: '#2ecc71', offColor: '#3a4250', onValue: null, bit: null, blink: false,
    text: '', fontSize: 15, textColor: '#e6e9ef',
  };
  const LAMP_PRESETS = {
    warning: { shape: 'warning', onColor: '#ffb020' },
    error:   { shape: 'error', onColor: '#e5534b', blink: true },
    info:    { shape: 'info', onColor: '#3fa7ff' },
    ok:      { shape: 'ok', onColor: '#2ecc71' },
    alarm:   { shape: 'panel', onColor: '#e5534b', blink: true },
  };

  register('lamp', {
    defaults: LAMP_DEFAULTS,
    presets: LAMP_PRESETS,
    create(g, w, _p) {
      const p = withPreset(LAMP_DEFAULTS, w.props, LAMP_PRESETS);
      const panel = p.shape === 'panel';
      const lampG = svg('g', {}, g);   // 모양 + 기호 — 발광·깜빡임은 묶음째
      let body, mark = null, label = null, glowR;
      if (panel) {
        body = svg('rect', { x: 1, y: 1, width: Math.max(0, w.w - 2), height: Math.max(0, w.h - 2), rx: 6, stroke: '#0b0f14', 'stroke-width': 2 }, lampG);
        glowR = Math.min(w.w, w.h) * 0.25;
        if (p.text) {
          label = svg('text', { x: w.w / 2, y: w.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': p.fontSize, 'font-weight': 700 }, lampG);
          label.textContent = p.text;
        }
      } else {
        const d = p.text ? w.h : Math.min(w.w, w.h);
        const r = d / 2 - 2;
        const cx = d / 2, cy = w.h / 2;
        glowR = r * 0.5;
        const sw = Math.max(1.5, r * 0.2);   // 기호 선 두께
        const line = (x1, y1, x2, y2) => svg('line', { x1: cx + x1 * r, y1: cy + y1 * r, x2: cx + x2 * r, y2: cy + y2 * r, 'stroke-width': sw, 'stroke-linecap': 'round' }, mark);
        if (p.shape === 'square') {
          body = svg('rect', { x: cx - r, y: cy - r, width: r * 2, height: r * 2, rx: r * 0.25, stroke: '#0b0f14', 'stroke-width': 2 }, lampG);
        } else if (p.shape === 'warning') {
          const pts = [[0, -0.95], [1, 0.8], [-1, 0.8]].map(([x, y]) => `${cx + x * r},${cy + y * r}`).join(' ');
          body = svg('polygon', { points: pts, stroke: '#0b0f14', 'stroke-width': 2, 'stroke-linejoin': 'round' }, lampG);
        } else {
          body = svg('circle', { cx, cy, r, stroke: '#0b0f14', 'stroke-width': 2 }, lampG);
        }
        if (['warning', 'error', 'info', 'ok'].includes(p.shape)) {
          mark = svg('g', { fill: 'none' }, lampG);
          if (p.shape === 'warning') { line(0, -0.38, 0, 0.18); svg('circle', { cx, cy: cy + 0.47 * r, r: sw * 0.6, stroke: 'none', class: 'mark-dot' }, mark); }
          if (p.shape === 'error') { line(-0.38, -0.38, 0.38, 0.38); line(0.38, -0.38, -0.38, 0.38); }
          if (p.shape === 'info') { line(0, -0.08, 0, 0.45); svg('circle', { cx, cy: cy - 0.42 * r, r: sw * 0.6, stroke: 'none', class: 'mark-dot' }, mark); }
          if (p.shape === 'ok') {
            svg('path', { d: `M${cx - 0.42 * r} ${cy + 0.02 * r}L${cx - 0.12 * r} ${cy + 0.32 * r}L${cx + 0.45 * r} ${cy - 0.35 * r}`, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
          }
        } else if (p.shape !== 'square') {
          // 원형: 위쪽 반사광
          svg('circle', { cx: cx - r * 0.3, cy: cy - r * 0.3, r: r * 0.35, fill: '#fff', 'fill-opacity': 0.25 }, lampG);
        }
        if (p.text) {
          svg('text', { x: d + 10, y: w.h / 2, 'dominant-baseline': 'central', 'font-size': p.fontSize, fill: p.textColor }, g)
            .textContent = p.text;
        }
      }
      return {
        update(info) {
          // 자기 값으로 켜짐 판정: 비트를 고르면 "그중 하나라도 1"(켜짐 값 0이면 반대), 아니면 켜짐 값과 같음,
          // 켜짐 값도 없으면 값이 참이면. 켜짐 상태 조건(activeWhen)이 있으면 그것이 우선.
          const R = WHMI.rules, S = sampleOf(info), bits = R.bitList(p.bit);
          let own;
          if (bits.length) {
            const any = R.test({ test: 'bitAny', bits }, S) === true;
            own = p.onValue != null ? R.same(any ? 1 : 0, p.onValue) : any;
          } else {
            own = p.onValue != null ? R.test({ test: 'eq', value: p.onValue }, S) === true : !!info.value;
          }
          const on = info.active !== undefined ? info.active : info.ok && own;
          const color = on ? p.onColor : p.offColor;
          const ink = inkOn(color);
          body.setAttribute('fill', color);
          if (mark) {
            mark.setAttribute('stroke', ink);
            mark.querySelectorAll('.mark-dot').forEach((c) => c.setAttribute('fill', ink));
            mark.style.opacity = on ? 1 : 0.45;
          }
          if (label) {
            label.setAttribute('fill', on ? ink : p.textColor);
            label.style.opacity = on ? 1 : 0.6;
          }
          lampG.style.filter = on ? `drop-shadow(0 0 ${glowR}px ${color})` : '';
          lampG.classList.toggle('blink', on && p.blink);
        },
      };
    },
  });

  register('tank', {
    defaults: { fillColor: '#3fa7ff', bgColor: '#0b0f14', shellColor: '#4a5566', ranges: null, showValue: true, showScale: true, ticks: 5 },
    create(g, w, p, ctx) {
      cylinderGradient(ctx.defs);
      // 눈금이 있으면: 오른쪽 눈금 칸 폭은 가장 긴 눈금 숫자에 맞추고, 맨 위·아래 숫자가 상자 밖으로
      // 나가지 않게 몸통을 위아래로 반 글자씩 줄인다(눈금과 수위가 같은 높이를 쓰도록 몸통도 함께)
      let scaleW = 0, pad = 0;
      if (p.showScale) {
        const sr = scaleRange(w, p, ctx);
        const longest = Math.max(...[sr.min, sr.max].map((v) => textWidth(g, 11, Number(v).toFixed(sr.decimals))));
        scaleW = Math.max(44, Math.ceil(14 + longest + 2));
        pad = 7;
      }
      const bw = Math.max(1, w.w - scaleW);
      const h = Math.max(1, w.h - pad * 2);
      const body = svg('g', { transform: `translate(0,${pad})` }, g);
      const rx = Math.min(bw * 0.18, 20);
      const clipId = `clip-${w.id}`;
      svg('rect', { width: bw, height: h, rx }, svg('clipPath', { id: clipId }, ctx.defs));

      svg('rect', { width: bw, height: h, rx, fill: p.bgColor }, body);
      const level = svg('rect', { width: bw, height: h, class: 'level' }, svg('g', { 'clip-path': `url(#${clipId})` }, body));
      svg('rect', { width: bw, height: h, rx, fill: 'url(#whmi-cyl)' }, body);
      svg('rect', { width: bw, height: h, rx, fill: 'none', stroke: p.shellColor, 'stroke-width': 2 }, body);

      const tickLabels = [];
      if (p.showScale) {
        for (let i = 0; i < p.ticks; i++) {
          const y = h - (h * i) / (p.ticks - 1);
          svg('line', { x1: bw + 4, x2: bw + 10, y1: y, y2: y, stroke: '#4a5566' }, body);
          // 오른쪽 끝에 맞춰 — 실행 중 숫자가 예상보다 길어도 상자 밖으로 나가지 않는다
          tickLabels.push(svg('text', { x: bw + scaleW, y, 'text-anchor': 'end', 'dominant-baseline': 'central', class: 'scale' }, body));
        }
      }
      const val = p.showValue
        ? svg('text', { x: bw / 2, y: h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': Math.round(bw * 0.17), class: 'outlined' }, body)
        : null;

      let scaleKey = '';
      return {
        update(info) {
          const r = ratio(info);
          level.style.transform = `translateY(${h * (1 - r)}px)`;
          level.setAttribute('fill', rangeColor(p.ranges, info.value, p.fillColor));
          if (val) val.textContent = `${fmt(info)} ${info.unit}`;
          const key = `${info.min}|${info.max}|${info.decimals}`;
          if (key !== scaleKey) {
            scaleKey = key;
            tickLabels.forEach((t, i) => {
              t.textContent = (info.min + ((info.max - info.min) * i) / (p.ticks - 1)).toFixed(info.decimals);
            });
          }
        },
      };
    },
  });

  // 막대 게이지. 좌표는 "주축(값 방향)"과 "교차축(두께 방향)"으로 계산한 뒤 pt()/box()로
  // 가로·세로를 바꿔 끼운다. 새 옵션은 전부 기본값이 꺼져 있어, 옵션 없이 쓰면 예전처럼
  // 박스 전체를 min부터 채우는 막대가 된다.
  //  thickness  트랙 두께(px). 생략 시 눈금/라벨/구간띠가 있으면 박스의 절반, 없으면 박스 전체
  //  showScale/ticks/minorTicks/tickLabels  눈금(주 눈금 개수, 사이 보조 눈금 수, 주 눈금 숫자)
  //  showMinMax  양 끝 min/max 숫자 — 눈금 숫자가 켜져 있으면 겹치므로 생략
  //  scalePosition  "after"(가로=아래, 세로=오른쪽) | "before"
  //  gradient   [{ at: 값, color }] 값 축 그라데이션 — 지정하면 ranges 색보다 우선
  //  shade      막대 음영(입체감)
  //  showValue  트랙 안에 현재 값 표시
  //  origin     채우기 기준값(예: 0이면 음수는 반대쪽으로). 생략 시 min부터
  //  showRanges ranges 구간을 트랙 옆 색 띠로 표시
  //  markers    [{ value, color? }] 고정값 기준선
  //  segments   2 이상이면 LED처럼 칸으로 나눠 그림(칸 수), segmentGap 칸 사이 간격
  //  colorRamp  "traffic"(초록→노랑→빨강) | "blue" | "heat" — 범위 전체에 깔리는 색 띠(gradient가 있으면 그쪽 우선)
  //  glow       채움 발광
  const BAR_RAMPS = {
    traffic: ['#2ecc71', '#f1c40f', '#e5534b'],
    blue: ['#9adcff', '#3fa7ff', '#1d5fc4'],
    heat: ['#ffd166', '#ff8c42', '#e5384b'],
  };
  //  preset     스타일 묶음(BAR_PRESETS) — 고른 스타일 값이 기본값, props가 덮어씀
  const BAR_DEFAULTS = {
    preset: null, orientation: 'v', fillColor: '#3fa7ff', bgColor: '#0b0f14', border: '#2e3846', ranges: null,
    thickness: null, radius: 3, segments: 0, segmentGap: 2, colorRamp: null, glow: false,
    showScale: false, ticks: 5, minorTicks: 0, tickLabels: true, showMinMax: false, scalePosition: 'after',
    gradient: null, shade: false, showValue: false, origin: null, showRanges: false, markers: null,
    tickColor: '#4a5566', labelColor: '#8a93a3', fontSize: 11, animMs: 400, valueAlign: 'end',
  };
  const NO_LINE = '#00000000';   // 테두리 없음(투명)
  const BAR_PRESETS = {
    meter:   { showScale: true, minorTicks: 4, showValue: true, shade: true, radius: 2 },
    traffic: { colorRamp: 'traffic', shade: true, showValue: true, valueAlign: 'center', radius: 4 },
    led:     { segments: 20, segmentGap: 2, colorRamp: 'traffic', bgColor: '#1c222b', border: NO_LINE, radius: 1 },
    neon:    { thickness: 12, radius: 6, fillColor: '#46f0e0', bgColor: '#0f2a30', border: '#1b5a62', glow: true },
    slim:    { thickness: 6, radius: 3, bgColor: '#2a313c', border: NO_LINE },
    blue:    { colorRamp: 'blue', showScale: true, showValue: true, valueAlign: 'follow', radius: 3 },
    heat:    { segments: 12, segmentGap: 3, colorRamp: 'heat', bgColor: '#21180f', border: NO_LINE, radius: 2, glow: true },
  };
  register('bar', {
    defaults: BAR_DEFAULTS,
    presets: BAR_PRESETS,
    create(g0, w, _p, ctx) {
      const p = withPreset(BAR_DEFAULTS, w.props, BAR_PRESETS);
      const H = p.orientation === 'h';
      // 세로 막대는 맨 위·아래 숫자가 가운데 맞춤이라 반 글자씩 튀어나온다 — 그만큼 주축을 줄이고
      // 전체를 내려 그린다(가로는 양 끝 숫자를 안쪽으로 맞춰 그리므로 필요 없음)
      const endLabels = (p.showScale && p.tickLabels) || p.showMinMax || p.origin != null;
      const pad = !H && endLabels ? Math.ceil(p.fontSize * 0.6) : 0;
      const g = pad ? svg('g', { transform: `translate(0,${pad})` }, g0) : g0;
      const L = (H ? w.w : w.h) - pad * 2;           // 주축 길이
      const C = H ? w.h : w.w;                       // 교차축 길이
      // origin을 지정하면 기준값 라벨을 그리므로 라벨 자리도 확보한다
      const hasSide = p.showScale || p.showMinMax || p.showRanges || p.origin != null;
      const th = Math.min(C, p.thickness ?? (hasSide ? Math.round(C * 0.5) : C));
      const after = p.scalePosition !== 'before';
      // 트랙 시작(교차축). 옆에 붙는 것(눈금 등)이 없으면 가운데 — 두께를 지정한 얇은 막대가 가운데 오게
      const t0 = hasSide ? (after ? 0 : C - th) : (C - th) / 2;
      const dir = after ? 1 : -1;                    // 트랙에서 눈금 쪽으로 나가는 방향
      const edge = after ? t0 + th : t0;             // 눈금 쪽 트랙 가장자리
      const bandAt = edge + dir * 2;                 // 구간 띠(두께 4)
      const tickAt = edge + dir * (p.showRanges ? 8 : 2);
      const labelAt = tickAt + dir * (p.showScale ? 9 : 1);  // 눈금이 없으면 라벨을 트랙에 붙임

      const pt = (m, c) => (H ? { x: m, y: c } : { x: c, y: m });
      const box = (m0, ml, c0, cl) => {
        const c = Math.min(c0, c0 + cl);
        const ca = Math.abs(cl);
        return H ? { x: m0, y: c, width: ml, height: ca } : { x: c, y: m0, width: ca, height: ml };
      };
      // 값 → 주축 좌표(가로는 왼쪽이 min, 세로는 아래가 min)
      const mainOf = (v, mn, mx) => {
        const f = clamp((v - mn) / ((mx - mn) || 1), 0, 1);
        return H ? f * L : (1 - f) * L;
      };

      const clipId = `clip-${w.id}`;
      const track = box(0, L, t0, th);
      // 세그먼트: 트랙을 칸으로 나눠 배경도 칸, 채움도 칸 모양으로 잘라 보인다
      const nSeg = p.segments >= 2 ? Math.floor(p.segments) : 0;
      const clip = svg('clipPath', { id: clipId }, ctx.defs);
      if (nSeg) {
        const gap = Math.max(0, p.segmentGap);
        const sl = Math.max(1, (L - gap * (nSeg - 1)) / nSeg);
        const rx = Math.min(p.radius, sl / 2, th / 2);
        for (let i = 0; i < nSeg; i++) {
          const cell = box(i * (sl + gap), sl, t0, th);
          svg('rect', { ...cell, rx }, clip);
          svg('rect', { ...cell, rx, fill: p.bgColor, stroke: p.border }, g);
        }
      } else {
        svg('rect', { ...track, rx: p.radius }, clip);
        svg('rect', { ...track, rx: p.radius, fill: p.bgColor, stroke: p.border }, g);
      }
      const glowG = svg('g', {}, g);   // 발광은 잘리지 않게 잘림 묶음 바깥에
      const level = svg('rect', box(0, 0, t0, th), svg('g', { 'clip-path': `url(#${clipId})` }, glowG));
      if (p.shade) {
        svg('rect', { ...track, rx: p.radius, fill: `url(#${shadeGradient(ctx.defs, H)})`, 'pointer-events': 'none', 'clip-path': `url(#${clipId})` }, g);
      }
      // 그라데이션은 트랙 전체 길이에 고정 — 채워진 만큼만 색이 드러난다(userSpaceOnUse)
      const gradId = `grad-${w.id}`;
      const ramp = !p.gradient && BAR_RAMPS[p.colorRamp];
      const grad = p.gradient || ramp
        ? svg('linearGradient', { id: gradId, gradientUnits: 'userSpaceOnUse',
            ...(H ? { x1: 0, y1: 0, x2: L, y2: 0 } : { x1: 0, y1: L, x2: 0, y2: 0 }) }, ctx.defs)
        : null;
      if (ramp) ramp.forEach((c, i) => svg('stop', { offset: i / (ramp.length - 1), 'stop-color': c }, grad));
      const scaleG = svg('g', {}, g);  // 눈금/라벨/구간 띠/마커 — min/max가 바뀌면 다시 그림
      const fs = Math.max(10, Math.min(16, Math.round(th * 0.55)));
      // valueAlign: "start"(가로=왼쪽, 세로=아래) | "center" | "end"(가로=오른쪽, 세로=위, 기본)
      //             | "follow"(채워진 막대 끝을 따라감 — 막대 안에 자리가 없으면 바깥 빈 트랙에)
      const cMid = t0 + th / 2;
      const fixedPos = {
        start: H ? { m: 6, anchor: 'start' } : { m: L - 10, anchor: 'middle' },
        center: { m: L / 2, anchor: 'middle' },
        end: H ? { m: L - 6, anchor: 'end' } : { m: 10, anchor: 'middle' },
      };
      const placeVal = (m, anchor) => {
        const q = pt(m, cMid);
        valText.setAttribute('x', q.x);
        valText.setAttribute('y', q.y);
        valText.setAttribute('text-anchor', anchor);
      };
      const valText = p.showValue
        ? svg('text', { 'dominant-baseline': 'central', 'font-size': fs, class: 'outlined' }, g)
        : null;
      if (valText) {
        const f = fixedPos[p.valueAlign] || fixedPos.end;
        placeVal(f.m, f.anchor);
      }

      // 라벨 숫자는 태그 소수 자릿수 그대로(정수로 떨어져도 100 → 100.0) — 값 표시와 자릿수를 맞춘다
      function label(v, m, dec) {
        const anchor = H ? (m <= 0.5 ? 'start' : m >= L - 0.5 ? 'end' : 'middle') : (after ? 'start' : 'end');
        const baseline = H ? (after ? 'hanging' : 'alphabetic') : 'central';
        svg('text', { ...pt(m, labelAt), 'text-anchor': anchor, 'dominant-baseline': baseline,
          'font-size': p.fontSize, fill: p.labelColor }, scaleG).textContent = Number(v).toFixed(dec);
      }

      function drawScale(mn, mx, dec) {
        scaleG.innerHTML = '';
        const labeled = [];  // 이미 라벨을 그린 값 — origin 라벨이 눈금/min/max와 겹치면 생략
        const lbl = (v) => { label(v, mainOf(v, mn, mx), dec); labeled.push(v); };
        if (grad && p.gradient) {
          grad.innerHTML = '';
          [...p.gradient].sort((a, b) => a.at - b.at).forEach((s) => {
            svg('stop', { offset: clamp((s.at - mn) / ((mx - mn) || 1), 0, 1), 'stop-color': s.color }, grad);
          });
        }
        if (p.showRanges) {
          for (const r of p.ranges || []) {
            const a = mainOf(r.from ?? mn, mn, mx);
            const b = mainOf(r.to ?? mx, mn, mx);
            svg('rect', { ...box(Math.min(a, b), Math.abs(a - b), bandAt, dir * 4), fill: r.color }, scaleG);
          }
        }
        if (p.showScale) {
          const minor = Math.max(0, p.minorTicks | 0);
          const steps = (Math.max(2, p.ticks) - 1) * (minor + 1);
          for (let i = 0; i <= steps; i++) {
            const major = i % (minor + 1) === 0;
            const v = mn + ((mx - mn) * i) / steps;
            const m = mainOf(v, mn, mx);
            const a = pt(m, tickAt);
            const b = pt(m, tickAt + dir * (major ? 6 : 3));
            svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: p.tickColor }, scaleG);
            if (major && p.tickLabels) lbl(v);
          }
        }
        if (p.showMinMax && !(p.showScale && p.tickLabels)) {
          lbl(mn);
          lbl(mx);
        }
        if (p.origin != null && p.origin >= mn && p.origin <= mx
            && !labeled.some((v) => Math.abs(v - p.origin) < 1e-9)) {
          lbl(p.origin);
        }
        for (const mk of p.markers || []) {
          const m = mainOf(mk.value, mn, mx);
          const a = pt(m, Math.max(0, t0 - 3));        // 트랙보다 조금 길게, 단 상자 안에서
          const b = pt(m, Math.min(C, t0 + th + 3));
          svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: mk.color || '#e6e9ef', 'stroke-width': 2 }, scaleG);
        }
      }

      const anim = animator(p.animMs);
      let scaleKey = '';
      return {
        update(info) {
          const key = `${info.min}|${info.max}|${info.decimals}`;
          if (key !== scaleKey) { scaleKey = key; drawScale(info.min, info.max, info.decimals); }
          // v: 지금 그릴 값(애니메이션 중엔 보간값) — null이면 빈 막대 + "----"
          const draw = (v) => {
            const a = mainOf(p.origin ?? info.min, info.min, info.max);  // 채우기 시작점
            const b = v == null ? a : mainOf(v, info.min, info.max);     // 채워진 막대 끝
            const m0 = Math.min(a, b);
            const ml = Math.abs(a - b);
            const r = box(m0, ml, t0, th);
            for (const k in r) level.setAttribute(k, r[k]);
            const solid = rangeColor(p.ranges, v, p.fillColor);
            level.setAttribute('fill', grad ? `url(#${gradId})` : solid);
            if (p.glow) {
              const gc = ramp ? ramp[Math.min(ramp.length - 1, Math.floor((ml / (L || 1)) * ramp.length))] : solid;
              glowG.style.filter = v == null || ml < 0.5 ? '' : `drop-shadow(0 0 ${Math.min(8, Math.max(3, th * 0.3))}px ${gc})`;
            }
            if (valText) {
              const s = v == null ? '----' : Number(v).toFixed(info.decimals);
              valText.textContent = info.unit ? `${s} ${info.unit}` : s;
              if (p.valueAlign === 'follow') {
                // sd: 막대가 자라는 방향(주축 좌표 기준). 막대 안에 글자가 들어가면 끝 안쪽,
                // 아니면 끝 바깥쪽 빈 트랙에 둔다. 세로는 글자 높이, 가로는 글자 폭으로 판단.
                const sd = Math.sign(b - a) || (H ? 1 : -1);
                const need = H ? valText.getComputedTextLength() + 8 : fs + 6;
                const inside = ml >= need;
                const pad = H ? 4 : fs * 0.7;
                const m = inside ? b - sd * pad : b + sd * pad;
                const anchor = !H ? 'middle' : (sd > 0) === inside ? 'end' : 'start';
                placeVal(m, anchor);
              }
            }
          };
          if (info.ok && typeof info.value === 'number') {
            anim.to(info.value, draw);
          } else {
            anim.reset();
            draw(null);
          }
        },
      };
    },
  });

  register('gauge', {
    // 각도: 0° = 12시 방향, 시계방향 증가
    // lineCap: "butt"(각진 끝, 기본) | "round"(둥근 끝)
    defaults: { startAngle: -135, endAngle: 135, arcColor: '#3fa7ff', trackColor: '#2a313c', ranges: null, title: '', thickness: null, animMs: 400, lineCap: 'butt' },
    create(g, w, p, ctx) {
      const titleH = p.title ? 26 : 0;
      const areaH = w.h - titleH;
      const a0 = p.startAngle;
      const a1 = p.endAngle;
      const hasBands = !!(p.ranges && p.ranges.length);

      // 크기: 각도와 상관없이 원 전체가 상자에 들어가게 잡는다(부분 호도 같은 원 크기).
      // 원 바깥쪽에 그리는 것 — 선 두께 절반, 구간 띠, 호 끝 아래 min/max 숫자 — 자리만큼 반지름을 줄인다.
      const sr = scaleRange(w, p, ctx);
      const lblW = Math.max(...[sr.min, sr.max].map((v) => textWidth(g, 11, Number(v).toFixed(sr.decimals))));
      const R = Math.min(w.w, areaH) / 2;
      const th = p.thickness || R * 0.14;
      const r = Math.max(4, R - th / 2 - (hasBands ? 7 : 0) - Math.max(lblW / 2, th / 2 + 13) - 2);
      const cx = w.w / 2;
      const cy = areaH / 2;

      const pt = (a, rad) => {
        const t = (a * Math.PI) / 180;
        return [cx + rad * Math.sin(t), cy - rad * Math.cos(t)];
      };
      const arc = (from, to, rad) => {
        if (to - from < 0.05) return '';
        const [x0, y0] = pt(from, rad);
        const [x1, y1] = pt(to, rad);
        return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${rad} ${rad} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
      };

      // 둥근 끝은 선 두께의 절반만큼 호 밖으로 튀어나오므로, 그만큼(capDeg) 호를 안쪽으로
      // 줄여 그려야 눈에 보이는 시작·끝이 startAngle/endAngle과 정확히 맞는다.
      const round = p.lineCap === 'round';
      const capDeg = round ? ((th / 2) / r) * (180 / Math.PI) : 0;
      // 값 호: 둥근 끝이면 값이 0에 가까워도 시작점에 둥근 점 하나는 보이게(길이 0 경로)
      const valuePath = (to) => {
        const from = a0 + capDeg;
        const end = Math.max(from, to - capDeg);
        if (round && end - from < 0.05) {
          const [x, y] = pt(from, r);
          return `M${x.toFixed(2)} ${y.toFixed(2)}L${x.toFixed(2)} ${y.toFixed(2)}`;
        }
        return arc(from, end, r);
      };

      svg('path', { d: arc(a0 + capDeg, a1 - capDeg, r), fill: 'none', stroke: p.trackColor, 'stroke-width': th, 'stroke-linecap': p.lineCap }, g);
      const bands = svg('g', {}, g);
      const valueArc = svg('path', { fill: 'none', 'stroke-width': th, 'stroke-linecap': p.lineCap }, g);
      const valText = svg('text', { x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': Math.round(r * 0.4), class: 'digits' }, g);
      const unitText = svg('text', { x: cx, y: cy + r * 0.38, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': Math.round(r * 0.17), class: 'unit' }, g);
      const [mx0, my0] = pt(a0, r);
      const [mx1, my1] = pt(a1, r);
      const minText = svg('text', { x: mx0, y: my0 + th + 6, 'text-anchor': 'middle', class: 'scale' }, g);
      const maxText = svg('text', { x: mx1, y: my1 + th + 6, 'text-anchor': 'middle', class: 'scale' }, g);
      if (p.title) {
        svg('text', { x: cx, y: w.h - titleH / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 15, fill: '#e6e9ef' }, g)
          .textContent = p.title;
      }

      const angleOf = (v, info) => a0 + (a1 - a0) * clamp((v - info.min) / (info.max - info.min || 1), 0, 1);
      const anim = animator(p.animMs);
      let scaleKey = '';
      return {
        update(info) {
          const key = `${info.min}|${info.max}|${info.decimals}`;
          if (key !== scaleKey) {
            scaleKey = key;
            minText.textContent = Number(info.min).toFixed(info.decimals);
            maxText.textContent = Number(info.max).toFixed(info.decimals);
            bands.innerHTML = '';
            for (const rg of p.ranges || []) {
              const from = angleOf(rg.from == null ? info.min : rg.from, info);
              const to = angleOf(rg.to == null ? info.max : rg.to, info);
              svg('path', { d: arc(from, to, r + th / 2 + 5), fill: 'none', stroke: rg.color, 'stroke-width': 4 }, bands);
            }
          }
          unitText.textContent = info.unit;
          const draw = (v) => {
            valueArc.setAttribute('d', v == null ? '' : valuePath(angleOf(v, info)));
            valueArc.setAttribute('stroke', rangeColor(p.ranges, v, p.arcColor));
            valText.textContent = v == null ? '----' : Number(v).toFixed(info.decimals);
          };
          if (info.ok && typeof info.value === 'number') {
            anim.to(info.value, draw);
          } else {
            anim.reset();
            draw(null);
          }
        },
      };
    },
  });

  // ---- 조작 위젯 (쓰기) -------------------------------------------------------
  register('button', {
    // action: "set" → value 기록, "toggle" → 켜짐 상태면 offValue, 아니면 onValue를 씀.
    // 켜짐 상태는 켜짐 상태 조건(activeWhen, 예: 명령은 OPMODE에 쓰고 상태는 NOW_STS 비트로)이 있으면
    // 그 판정, 없으면 현재 값 == onValue(switch 위젯과 동일한 값 비교 방식 — 불리언 전제의 !cur 반전이 아님.
    // 숫자형이면서 on/off 의미가 반전된 태그(예: 0=운전,1=정지)도 올바르게 토글된다).
    // onText/offText: 지정하면 현재 상태(onValue 일치 여부)에 따라 버튼 라벨도 바뀐다
    // (예: "운전"/"정지"). 생략 시 text 고정 — 기존 화면은 그대로 동작.
    // value: 쓸 값 — 기본값 없음(비어 있으면 쓰지 않고 상태줄에 알림). 예전엔 true(1)가 기본이라
    // 값을 안 넣은 "정지" 버튼이 1(운전)을 쓰는 실수가 있었다.
    defaults: { text: '버튼', action: 'set', value: null, onValue: true, offValue: false, onText: null, offText: null, color: '#2d6cdf', activeColor: null, textColor: '#fff', fontSize: 16, confirm: null, confirmOff: null },
    create(g, w, p, ctx) {
      const bg = svg('rect', { width: w.w, height: w.h, rx: 6, fill: p.color }, g);
      const label = svg('text', { x: w.w / 2, y: w.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': p.fontSize, 'font-weight': 600, fill: p.textColor }, g);
      label.textContent = p.text;
      let isOn = false;   // 켜짐 상태(조건이 있으면 그 판정, 없으면 자기 값 == 켜짐 값)
      g.addEventListener('click', () => {
        if (g.classList.contains('readonly')) return;
        const toOff = p.action === 'toggle' && isOn;
        const next = p.action === 'toggle' ? (toOff ? p.offValue : p.onValue) : p.value;
        // 전환 버튼: 끌 때 문구(confirmOff)가 있으면 그것, 없으면 확인 문구 하나를 양쪽에
        ctx.write(w, next, toOff ? p.confirmOff ?? p.confirm : p.confirm);
      });
      return {
        update(info) {
          g.classList.toggle('readonly', !info.writable);
          isOn = info.active !== undefined ? info.active : isOnValue(info, p.onValue);
          if (p.onText != null || p.offText != null) {
            label.textContent = isOn ? (p.onText ?? p.text) : (p.offText ?? p.text);
          }
          if (p.activeColor) bg.setAttribute('fill', isOn ? p.activeColor : p.color);
        },
      };
    },
  });

  register('switch', {
    // confirm: 켤 때(꺼짐 문구가 없으면 끌 때도) 확인 문구, confirmOff: 끌 때 확인 문구
    defaults: { onColor: '#2b7a4b', offColor: '#3a4250', onText: 'ON', offText: 'OFF', onValue: true, offValue: false, confirm: null, confirmOff: null },
    create(g, w, p, ctx) {
      const h = w.h;
      const track = svg('rect', { width: w.w, height: h, rx: h / 2 }, g);
      const label = svg('text', { y: h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': Math.round(h * 0.4), 'font-weight': 600, fill: '#e6e9ef' }, g);
      const knob = svg('circle', { cx: h / 2, cy: h / 2, r: h / 2 - 4, fill: '#e6e9ef', class: 'knob' }, g);
      let on = false;
      g.addEventListener('click', () => {
        if (g.classList.contains('readonly')) return;
        ctx.write(w, on ? p.offValue : p.onValue, on ? p.confirmOff ?? p.confirm : p.confirm);
      });
      return {
        update(info) {
          on = info.active !== undefined ? info.active : isOnValue(info, p.onValue);
          track.setAttribute('fill', on ? p.onColor : p.offColor);
          knob.style.transform = on ? `translateX(${w.w - h}px)` : '';
          label.setAttribute('x', on ? (w.w - h) / 2 + 4 : (w.w + h) / 2 - 4);
          label.textContent = on ? p.onText : p.offText;
          g.classList.toggle('readonly', !info.writable);
        },
      };
    },
  });

  // 숫자 상자의 폰트/테두리/프리셋 옵션은 numeric과 공유(애니메이션·깜빡임·추세는 입력창엔 없음)
  const INPUT_DEFAULTS = Object.assign({}, BOX_DEFAULTS, { color: '#e6e9ef', bg: '#0b0f14', border: '#3fa7ff', borderWidth: 1.5 });

  register('input', {
    defaults: INPUT_DEFAULTS,
    presets: BOX_PRESETS,
    create(g, w, _p, ctx) {
      const p = withPreset(INPUT_DEFAULTS, w.props);
      const box = valueBox(g, w, p, ctx);
      const draw = (info) => box.set(fmt(info), info, { text: p.color, bg: p.bg, border: p.border });
      let last;
      g.addEventListener('click', async () => {
        if (!last || !last.writable) return;
        const v = await ctx.inputDialog({
          title: last.tag.name || w.tag,
          value: last.ok ? last.value : null,
          min: last.min, max: last.max, decimals: last.decimals, unit: last.unit,
        });
        if (v != null) ctx.write(w, v, p.confirm);
      });
      return {
        update(info) {
          last = info;
          draw(info);
          g.classList.toggle('readonly', !info.writable);
        },
      };
    },
  });

  // 시간 — 태그 값(초·분·시, 또는 시/분/초로 나뉜 태그)을 "01:35:00" 모양으로 보이고, 연결한 태그가
  // 모두 쓰기 가능하면 누를 때 같은 모양으로 입력받아 나눠 쓴다(표시·입력 겸용, hmi-widgets.md).
  //  link        연결 방식 "total"(한 태그에 합계) | "parts"(항목마다 태그) | "pair"(시 + 분초)
  //  tagTotal/unit   total: 태그와 값의 단위 "s" | "m" | "h"
  //  tagH/tagM/tagS  parts: 시·분·초 태그(비우면 그 항목은 0)
  //  tagH/tagMS      pair: 시 태그, 분초 태그(분×60+초, 음수면 특수 값 — 예: 세그먼트 미사용 −1)
  //  timePattern/timeSep/timeDigits/negText  모양(WHMI.time), allowInput 입력 허용, confirm 쓰기 전 확인 문구
  //  inputBorder     입력할 수 있는 상태일 때의 테두리색
  const TIME = window.WHMI.time;
  const TIME_UNIT = { s: 1, m: 60, h: 3600 };
  const TIME_SLOTS = {
    total: [['tagTotal', '합계', null]],
    parts: [['tagH', '시', 3600], ['tagM', '분', 60], ['tagS', '초', 1]],
    pair: [['tagH', '시', 3600], ['tagMS', '분초', 1]],
  };
  const TIME_DEFAULTS = Object.assign({}, BOX_DEFAULTS, {
    color: '#7cfc9a', bg: '#0b0f14', border: '#2e3846', inputBorder: '#3fa7ff', showUnit: false,
    link: 'total', unit: 's', tagTotal: null, tagH: null, tagM: null, tagS: null, tagMS: null,
    timePattern: 'hms', timeSep: 'colon', timeDigits: 2, negText: '', allowInput: true, confirm: null,
  });
  const timeSlots = (p) => TIME_SLOTS[p.link] || TIME_SLOTS.total;

  register('time', {
    defaults: TIME_DEFAULTS,
    presets: BOX_PRESETS,
    tagSlots: (p) => timeSlots(p).map(([key, label]) => [key, label]),
    create(g, w, _p, ctx) {
      const p = withPreset(TIME_DEFAULTS, w.props);
      const box = valueBox(g, w, p, ctx);
      const K = TIME_UNIT[p.unit] || 1;
      // 이 위젯에 연결된 자리: [속성 이름, 표시 이름, 1단위가 몇 초인지]
      const used = timeSlots(p).filter(([key]) => p[key]).map(([key, label, k]) => [key, label, k == null ? K : k]);
      let last = null;

      // 자리 값 → 초. 값이 숫자가 아닌 자리가 있으면 null
      const toSec = (info) => {
        const v = {};
        for (const [key] of used) {
          const x = info.slots[key] && info.slots[key].value;
          if (typeof x !== 'number' || !Number.isFinite(x)) return null;
          v[key] = Math.round(x);
        }
        if (p.link === 'pair' && v.tagMS < 0) return v.tagMS;         // 분초가 음수면 특수 값 그대로
        if (p.link === 'total' && v.tagTotal < 0) return v.tagTotal;  // 합계가 음수여도 단위를 곱하지 않고 그대로
        return used.reduce((sum, [key, , k]) => sum + v[key] * k, 0);
      };
      // 초 → 자리별 값 { 속성 이름: 값 }. 나눌 수 없으면 오류 문구(글자)
      const split = (sec) => {
        const out = {};
        if (sec < 0) {
          if (p.link === 'total') return { tagTotal: sec };
          if (p.link === 'pair' && p.tagMS) { for (const [key] of used) out[key] = key === 'tagMS' ? sec : 0; return out; }
          return '음수는 쓸 수 없습니다.';
        }
        let rem = sec;
        for (const [key, , k] of used) { out[key] = Math.floor(rem / k); rem -= out[key] * k; }
        return rem === 0 ? out : p.link === 'total' ? `${{ m: '분', h: '시' }[p.unit]} 단위 값입니다. 아래 자리는 0으로 입력하세요.`
          : `${used[used.length - 1][1]}보다 작은 자리를 받을 태그가 없습니다. 0으로 입력하세요.`;
      };
      // 자리별 값이 각 태그의 범위 안인지 — 벗어나면 오류 문구
      const rangeError = (vals) => {
        for (const [key, label] of used) {
          const s = last.slots[key], lim = window.WHMI.raw.limits(s.tag || {});
          const v = vals[key];
          if ((lim.min != null && v < lim.min) || (lim.max != null && v > lim.max)) {
            return `${used.length > 1 ? `${label}: ` : ''}${lim.min ?? '…'} ~ ${lim.max ?? '…'} 범위를 벗어났습니다. (${v})`;
          }
        }
        return null;
      };
      const validate = (sec) => { const vals = split(sec); return typeof vals === 'string' ? vals : rangeError(vals); };

      const canInput = () => !!(last && last.slots && last.writable && p.allowInput);
      g.addEventListener('click', async () => {
        if (!canInput()) return;
        const first = last.slots[used[0][0]];
        // 합계 방식은 태그 범위를 시간 모양으로 안내(나뉜 방식은 자리마다 검사 — validate)
        const lim = p.link === 'total' ? window.WHMI.raw.limits(first.tag || {}) : {};
        const edge = (x) => (x != null && x >= 0 ? x * K : null);
        const sec = await ctx.inputDialog({
          title: p.caption || (first.tag && first.tag.name) || w.id, value: toSec(last),
          min: edge(lim.min), max: edge(lim.max), time: p, validate,
        });
        if (sec == null || !canInput()) return;
        const vals = split(sec);
        if (typeof vals === 'string') return;
        // 바뀐 자리만, 큰 자리부터 차례로
        const pairs = used.filter(([key]) => last.slots[key].value !== vals[key]).map(([key]) => [p[key], vals[key]]);
        ctx.writeMany(w, pairs, p.confirm);
      });

      return {
        update(info) {
          // 편집기 미리보기(자리 값 없이 그릴 때)는 예시 값
          const sec = info.slots ? (info.ok && used.length ? toSec(info) : null) : 5700;
          last = info.slots ? info : null;
          const s = sec == null ? TIME.blank(p) : TIME.format(sec, p);
          const on = canInput();
          box.set(s, { unit: '' }, { text: p.color, bg: p.bg, border: on ? p.inputBorder : p.border },
            /^[-\dHMS:]+$/.test(s) ? s.replace(/[\d-]/g, '8') : '');
          g.classList.toggle('can-input', on);
        },
      };
    },
  });

  // 로터리 셀렉터(산업용 판넬의 돌리는 노브). options의 각 위치를 startAngle~endAngle에
  // 고르게 배치한다(각도: 0° = 12시, 시계방향 +). 라벨을 누르면 그 위치로, 노브를 누르면
  // 다음 위치로 간다. 현재 값이 어느 option과도 같지 않으면 노브는 12시, 라벨 강조 없음.
  register('selector', {
    defaults: {
      options: [{ value: false, text: 'OFF' }, { value: true, text: 'ON' }],
      startAngle: -45, endAngle: 45,
      ringColor: '#1b212b', knobColor: '#3a4250', handleColor: '#5a6678',
      labelColor: '#8a93a3', activeColor: '#2ecc71', fontSize: 14, confirm: null, animMs: 300,
      title: '', titlePos: 'top', titleGap: 6, titleSize: 14, titleBold: true, titleColor: '#c4ccd8',
    },
    // title: 용도 이름(비우면 없음). 상자에서 제목 자리(titlePos 쪽, 글자 + titleGap)를 먼저 떼어 내고
    // 남은 영역에 노브를 그린다 — 제목도 상자 안이라 바운딩 박스 규칙 그대로
    create(g0, w0, p, ctx) {
      let g = g0, w = w0;
      if (p.title) {
        const top = p.titlePos === 'top', bottom = p.titlePos === 'bottom', left = p.titlePos === 'left';
        const side = !top && !bottom;
        const tw = side ? Math.ceil(textWidth(g0, p.titleSize, p.title) * (p.titleBold ? 1.06 : 1)) : 0;
        const th = Math.ceil(p.titleSize * 1.25);   // 글꼴 상자 높이(글자 크기보다 큼 — 위아래가 상자 밖으로 나가지 않게)
        const band = (side ? tw : th) + p.titleGap;
        const t = svg('text', {
          x: side ? (left ? 0 : w0.w) : w0.w / 2,
          y: top ? th / 2 : bottom ? w0.h - th / 2 : w0.h / 2,
          'text-anchor': side ? (left ? 'start' : 'end') : 'middle',
          'dominant-baseline': 'central',
          'font-size': p.titleSize, 'font-weight': p.titleBold ? 700 : 400, fill: p.titleColor,
        }, g0);
        t.textContent = p.title;
        const ox = left ? band : 0, oy = top ? band : 0;
        g = svg('g', { transform: `translate(${ox},${oy})` }, g0);
        w = { ...w0, w: Math.max(1, w0.w - (side ? band : 0)), h: Math.max(1, w0.h - (side ? 0 : band)) };
      }
      const opts = p.options || [];
      const n = opts.length;
      const angleAt = (i) => (n <= 1 ? 0 : p.startAngle + ((p.endAngle - p.startAngle) * i) / (n - 1));
      const labelGap = p.fontSize + 6;
      const R = Math.max(10, Math.min(w.w / 2 - 40, w.h - labelGap * 2) * 0.55);
      const cx = w.w / 2;
      const cy = w.h - R - 6;
      const pos = (a, rad) => {
        const t = (a * Math.PI) / 180;
        return { x: cx + rad * Math.sin(t), y: cy - rad * Math.cos(t) };
      };

      svg('circle', { cx, cy, r: R, fill: p.ringColor, stroke: '#2e3846', 'stroke-width': 2 }, g);
      const labels = opts.map((o, i) => {
        const a = angleAt(i);
        const d = pos(a, R - 4);
        svg('circle', { cx: d.x, cy: d.y, r: 2.5, fill: p.labelColor }, g);  // 위치 눈금 점
        const q = pos(a, R + labelGap);
        const t = svg('text', {
          x: q.x, y: q.y, 'dominant-baseline': 'central', 'font-size': p.fontSize, 'font-weight': 600,
          'text-anchor': a < -5 ? 'end' : a > 5 ? 'start' : 'middle', fill: p.labelColor, 'data-i': i,
        }, g);
        t.textContent = o.text;
        return t;
      });
      const knob = svg('g', {}, g);
      const kr = R * 0.74;
      svg('circle', { cx, cy, r: kr, fill: p.knobColor, stroke: '#0b0f14', 'stroke-width': 2 }, knob);
      const hw = Math.max(8, kr * 0.42);
      svg('rect', { x: cx - hw / 2, y: cy - kr + 2, width: hw, height: kr * 2 - 4, rx: hw / 2, fill: p.handleColor }, knob);
      svg('line', { x1: cx, y1: cy, x2: cx, y2: cy - kr + 6, stroke: '#e6e9ef', 'stroke-width': 3, 'stroke-linecap': 'round' }, knob);

      const rotate = (a) => knob.setAttribute('transform', `rotate(${a} ${cx} ${cy})`);
      rotate(0);
      const anim = animator(p.animMs);
      let cur;
      let curIdx = -1;

      const choose = (i) => {
        if (g0.classList.contains('readonly') || i < 0 || i >= n || i === curIdx) return;
        ctx.write(w0, opts[i].value, p.confirm);
      };
      g0.addEventListener('click', (e) => {
        const i = e.target.getAttribute && e.target.getAttribute('data-i');
        if (i != null) choose(Number(i));
        else if (n) choose((curIdx + 1) % n);  // 노브/링 클릭 — 다음 위치(현재 미정이면 첫 위치)
      });

      return {
        update(info) {
          cur = info.value;
          g0.classList.toggle('readonly', !info.writable);
          curIdx = info.ok ? opts.findIndex((o) => o.value == cur) : -1;
          labels.forEach((t, i) => {
            t.setAttribute('fill', i === curIdx ? p.activeColor : p.labelColor);
          });
          if (curIdx >= 0) anim.to(angleAt(curIdx), rotate);
          else { anim.reset(); rotate(0); }
        },
      };
    },
  });

  // ---- 화면 전환 위젯 -------------------------------------------------------
  register('screenlink', {
    // mode: "replace"(현재 화면을 통째로 교체) / "modal"(본 화면 위에 팝업으로 — 런타임 nav.popup).
    // 태그 바인딩이 없는 위젯이라 값 폴링과 무관하게 항상 클릭 가능하다.
    defaults: { text: '화면 이동', screen: null, mode: 'replace', color: '#3a4250', textColor: '#e6e9ef', fontSize: 16 },
    create(g, w, p, ctx) {
      svg('rect', { width: w.w, height: w.h, rx: 6, fill: p.color }, g);
      svg('text', { x: w.w / 2, y: w.h / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': p.fontSize, 'font-weight': 600, fill: p.textColor }, g)
        .textContent = p.text;
      g.addEventListener('click', () => {
        if (!p.screen) return;
        if (p.mode === 'modal' && ctx.popup) ctx.popup(p.screen); else if (ctx.goto) ctx.goto(p.screen);
      });
      return {};
    },
  });
})();
