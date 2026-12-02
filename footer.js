// ── 하단 바(footer) ────────────────────────────────────────────────────────────
// 모든 화면 아래에 고정된 한 줄: 경보 띠(왼쪽) + 시스템 상태 칩(오른쪽) + 버전·저작권.
// 경보 띠는 최근 경고·오류 로그를 흘리고, [펼치기]를 누르면 목록 패널이 위로 올라온다
// (hrms-view-main 대시보드의 이벤트 띠와 같은 방식).
//
// 장치 부하를 줄이는 규칙:
//   - 경보는 처음 한 번만 최근 목록을 받고, 그 뒤로는 afterId로 "지금까지 받은 것보다 새 로그"만 묻는다(없으면 빈 응답).
//   - 시스템 상태(리소스·기록 상태)는 30초마다. 리소스는 백엔드가 캐시해 둔 값이다.
//   - 브라우저 탭이 가려져 있으면 쉬고, 다시 보이면 바로 한 번 갱신한다.
// main.js가 로그인 확인 뒤 AppFooter.start()를 부른다.
const AppFooter = (() => {
  const TICK_MS      = 10000;   // 경보 확인 주기
  const STATUS_EVERY = 3;       // 상태는 3번에 한 번(30초)
  const KEEP         = 100;     // 들고 있는 경보 수(펼친 목록)
  const TICKER_ITEMS = 10;      // 띠에 흐르는 경보 수
  const LEVELS       = ['ERROR', 'WARN'];
  const LEVEL_LABEL  = { ERROR: '오류', WARN: '경고' };

  const st = { alerts: [], maxId: null, newCount: 0, open: false, filter: '', tick: 0, busy: false };
  let els = null;

  const badge = (level) => `<span class="ft-badge ${level === 'ERROR' ? 'error' : 'warn'}">${LEVEL_LABEL[level] ?? escHtml(level)}</span>`;
  const tsText = (ts) => String(ts ?? '').replace('T', ' ').slice(0, 19);
  // 띠에는 시각만, 오늘이 아니면 날짜(월-일)도
  function shortTime(ts) {
    const s = tsText(ts);
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return s.slice(0, 10) === today ? s.slice(11) : s.slice(5);
  }

  // ── 경보(경고·오류 로그) ──
  // 처음에는 최근 50건, 그 뒤로는 afterId(지금까지 받은 가장 큰 id)로 새 로그만 받는다 —
  // 요청은 한 번이고, 서버가 새 것만 주므로 중복을 거를 필요가 없다.
  async function loadAlerts() {
    const first = st.maxId === null;
    // 쉼표는 글자 그대로 보낸다 — URLSearchParams는 쉼표를 %2C로 바꾸는데, 서버가 그 값을 풀지 않아 400이 된다
    const q = `level=${LEVELS.join(',')}&` + (first ? 'limit=50' : `afterId=${st.maxId}`);
    const res = await apiFetch(`/api/logs?${q}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const fresh = (await res.json()).logs ?? [];   // 새것부터
    if (first) st.maxId = 0;
    if (!fresh.length) { if (first) renderTicker(); return; }
    st.maxId = Math.max(st.maxId, ...fresh.map((a) => a.id));
    if (!first) fresh.forEach((a) => { a._new = true; });
    st.alerts = [...fresh, ...st.alerts].slice(0, KEEP);
    if (!first && !st.open) st.newCount += fresh.length;
    renderTicker();
    renderPanel();
  }

  // 최근 경보를 한 줄로 흘린다 — 끊김 없이 돌도록 같은 내용을 두 번 잇고, 길이에 맞춰 속도를 정한다
  function renderTicker() {
    const recent = st.alerts.slice(0, TICKER_ITEMS);
    if (!recent.length) {
      els.items.classList.remove('moving');
      els.items.innerHTML = '<span class="ft-item muted">최근 경보가 없습니다.</span>';
    } else {
      const items = recent.map((a) =>
        `<span class="ft-item${a._new ? ' new' : ''}">${badge(a.level)}<span>${escHtml(a.message)}</span><time>${escHtml(shortTime(a.timestamp))}</time></span>`).join('');
      els.items.innerHTML = `<span class="ft-run">${items}</span><span class="ft-run" aria-hidden="true">${items}</span>`;
      const width = els.items.firstElementChild.scrollWidth;
      els.items.style.setProperty('--ft-duration', `${Math.max(20, Math.round(width / 70))}s`);
      els.items.classList.add('moving');
    }
    els.newBadge.hidden = st.newCount === 0;
    els.newCount.textContent = st.newCount;
  }

  function renderPanel() {
    if (!st.open) return;
    const counts = { '': st.alerts.length };
    LEVELS.forEach((l) => { counts[l] = st.alerts.filter((a) => a.level === l).length; });
    els.filters.innerHTML = ['', ...LEVELS].map((l) =>
      `<button type="button" class="ft-chip-btn${l === st.filter ? ' active' : ''}" data-level="${l}">${l ? LEVEL_LABEL[l] : '전체'}<em>${counts[l]}</em></button>`).join('');
    const rows = st.filter ? st.alerts.filter((a) => a.level === st.filter) : st.alerts;
    els.body.innerHTML = rows.length
      ? rows.map((a) => `<tr><td class="t">${escHtml(tsText(a.timestamp))}</td><td>${badge(a.level)}</td><td>${escHtml(a.message)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">경보가 없습니다.</td></tr>';
  }

  function toggle(force) {
    st.open = force ?? !st.open;
    els.panel.hidden = !st.open;
    els.footer.classList.toggle('open', st.open);
    els.toggle.setAttribute('aria-expanded', String(st.open));
    els.toggleText.textContent = st.open ? '접기' : '펼치기';
    if (st.open) {
      renderPanel();
    } else {
      // 펼쳐서 본 뒤 접으면 새 경보 표시를 지운다
      st.newCount = 0;
      st.alerts.forEach((a) => { a._new = false; });
      renderTicker();
    }
  }

  // ── 시스템 상태 칩 ──
  function setChip(el, text, level) {
    el.textContent = text;
    el.classList.toggle('warn', level === 'warn');
    el.classList.toggle('bad', level === 'bad');
  }
  const pctLevel = (v) => (v >= 90 ? 'bad' : v >= 80 ? 'warn' : '');

  async function loadStatus() {
    const [resR, recR] = await Promise.all([apiFetch('/api/system/resources'), apiFetch('/api/tfile/status')]);
    if (resR.ok) {
      const r = await resR.json();
      const cpu = r.cpu?.usagePercent, mem = r.memory?.usagePercent;
      const disk = (r.disk ?? []).find((d) => d.mount === '/') ?? (r.disk ?? [])[0];
      if (cpu != null)  setChip(els.cpu,  `CPU ${Math.round(cpu)}%`, pctLevel(cpu));
      if (mem != null)  setChip(els.mem,  `메모리 ${Math.round(mem)}%`, pctLevel(mem));
      if (disk)         setChip(els.disk, `디스크 ${Math.round(disk.usagePercent)}%`, pctLevel(disk.usagePercent));
    }
    if (recR.ok) {
      const rec = !!(await recR.json()).recording;
      els.rec.textContent = rec ? '기록 중' : '기록 꺼짐';
      els.rec.classList.toggle('on', rec);
    }
  }

  // ── 주기 ──
  async function tick(force = false) {
    if (st.busy || (document.hidden && !force)) return;   // 화면을 안 보고 있으면 쉰다
    st.busy = true;
    try {
      await loadAlerts();
      if (force || st.tick % STATUS_EVERY === 0) await loadStatus();
    } catch { /* 연결 끊김 — 상단 바가 알린다. 다음 주기에 다시 */ }
    st.tick++;
    st.busy = false;
  }

  function start() {
    els = {
      footer: $('#appFooter'), items: $('#ftItems'), toggle: $('#ftToggle'), toggleText: $('#ftToggleText'),
      newBadge: $('#ftNew'), newCount: $('#ftNewCount'), panel: $('#ftPanel'), filters: $('#ftFilters'), body: $('#ftBody'),
      rec: $('#ftRec'), cpu: $('#ftCpu'), mem: $('#ftMem'), disk: $('#ftDisk'),
    };
    if (!els.footer) return;
    els.toggle.addEventListener('click', () => toggle());
    els.filters.addEventListener('click', (e) => {
      const chip = e.target.closest('.ft-chip-btn');
      if (!chip) return;
      st.filter = chip.dataset.level;
      renderPanel();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.open) toggle(false); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(true); });
    tick(true);
    setInterval(tick, TICK_MS);
  }

  return { start };
})();
