(() => {
  const validTabs = ['settings', 'settings-maintenance', 'settings-trend', 'settings-hmi'];

  let currentTab = window.location.hash.replace('#', '');
  if (!validTabs.includes(currentTab)) currentTab = 'settings';

  let cachedConfig    = null;
  let _trendRegMap    = {};    // regId(통합주소) → register object (장비별 레지스터 설정 목록에서 구성)
  let _trendCfgChMap  = {};    // regId → TrendChannelConfig (from /api/trend/config)

  // 트렌드 채널 페이지네이션 — 전체 레지스터는 한 번에 불러오되(서버 페이징 없음)
  // 테이블은 클라이언트에서 페이지 단위로 잘라 보여준다. 체크/태그 상태는 페이지
  // 전환에도 유지되도록 DOM이 아닌 아래 상태를 단일 소스로 사용한다.
  const TREND_PAGE_SIZE   = 16;
  let _trendRegistersAll  = [];        // 정렬된 전체 레지스터 목록
  let _trendDevMap        = {};        // deviceId → device
  let _trendCheckedSet    = new Set(); // 현재 선택된 regId
  let _trendTagMap        = new Map(); // regId → 입력된 태그명
  let _trendPage          = 1;

  const tabSubtitles = {
    'settings':             '네트워크 상태를 확인하고 RS485, Modbus TCP Server 설정을 관리합니다.',
    'settings-maintenance': '시스템 정보 확인, 시간 설정, 백업·복원, 공장 초기화를 관리합니다.',
    'settings-trend':       '트렌드 기록 채널과 샘플 간격을 설정합니다.',
    'settings-hmi':         'HMI 설정을 관리하고 HMI 작화 데이터를 파일로 저장하거나 불러옵니다.',
  };

  // ── 탭 전환 ───────────────────────────────────────────────────────
  function switchTab(tabName) {
    currentTab = tabName;
    $$('.tab-content').forEach((el) => { el.hidden = true; });

    const panel = $(`.tab-content[data-tab="${tabName}"]`);
    if (panel) panel.hidden = false;
    
    $$('.settings-tab').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('href') === `#${tabName}`);
    });
    const subtitle = $('.page-title-row p');
    if (subtitle) subtitle.textContent = tabSubtitles[tabName] ?? '';
    if (tabName === 'settings-hmi') loadHmiTab();   // 탭을 열 때마다 최신 상태로
  }

  function onHashChangeTab() {
    const hash = window.location.hash.replace('#', '');
    if (hash.startsWith('settings')) switchTab(hash);
  }
  window.addEventListener('hashchange', onHashChangeTab);

  // ── GET /api/config → 전체 폼 채우기 ─────────────────────────────
  async function loadConfig() {
    try {
      const res = await apiFetch('/api/config');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cachedConfig = await res.json();
      fillAllForms(cachedConfig);
    } catch (err) {
      showMsg(`설정 불러오기 실패: ${err.message}`, 'error');
    }
  }

  function fillAllForms(cfg) {
    fillSerial(cfg.serial);
    fillModbus(cfg.modbusServer);
  }

  // ── 네트워크 포트: GET /api/system/network ─────────────
  // ports[0] = 필드 포트(위쪽), ports[1] = 서비스 포트(아래쪽). 주소는 관리자가 [주소 설정]으로 바꾼다(아래 "포트 주소 설정").
  // 리눅스 이름(eth0/eth1)은 위아래와 반대라 화면에는 역할 이름만 쓴다.
  let _ports = [];   // 마지막 응답 — 트래픽 블록 이름(리눅스 이름 → 역할)에도 씀
  let _requestPort = null;   // 지금 접속 중인 포트의 역할(서버가 알려 줌. 없으면 브라우저 주소와 포트 IP를 비교)
  const esc = escHtml;   // config.js 공용

  // 응답이 없으면(이 PC가 연결된 포트의 케이블이 빠짐, 장치 꺼짐 등) 마지막 상태를 그대로 두지
  // 않고 "응답 없음"으로 표시한다 — 요청은 3초 제한, 앞 요청이 끝나기 전엔 다음을 보내지 않음
  const PORTS_TIMEOUT_MS = 3000;
  let _portsBusy  = false;
  let _portsStale = false;

  async function loadPorts() {
    if (_portsBusy) return;
    _portsBusy = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PORTS_TIMEOUT_MS);
    try {
      const res = await apiFetch('/api/system/network', { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      _ports = data.ports ?? [];
      _requestPort = data.requestPort ?? _ports.find((pt) => pt.ipAddress && pt.ipAddress === location.hostname)?.role ?? null;
      _portsStale = false;
      renderPorts();
    } catch (err) {
      _portsStale = true;
      const wrap = $('#netPorts');
      if (!_ports.length) {
        if (wrap) wrap.innerHTML = '<div class="network-card net-loading">포트 상태를 불러오지 못했습니다</div>';
        const note = $('#netStale');
        if (note) note.hidden = false;
      } else {
        renderPorts();
      }
    } finally {
      clearTimeout(timer);
      _portsBusy = false;
    }
  }

  function renderPorts() {
    const wrap = $('#netPorts');
    if (!wrap) return;
    const dash = (v) => (v == null || v === '' ? '—' : esc(String(v)));
    wrap.innerHTML = _ports.map((pt) => {
      const role = PORT_ROLE[pt.role];
      const link = _portsStale
        ? '<span class="status-chip off">응답 없음</span>'
        : !pt.present
        ? '<span class="status-chip off">포트 없음</span>'
        : pt.linkUp
          ? `<span class="status-chip ok">● 연결됨${pt.speedMbps ? ` · ${pt.speedMbps}Mbps${pt.duplex ? ` ${pt.duplex === 'full' ? 'Full' : 'Half'}` : ''}` : ''}</span>`
          : '<span class="status-chip off">○ 연결 안 됨</span>';
      const ip = pt.ipAddress
        ? `${esc(pt.ipAddress)}${pt.prefixLength != null ? ` / ${pt.prefixLength}` : ''}${pt.netmask ? ` <small>(${esc(pt.netmask)})</small>` : ''}`
        : '—';
      const dns = Array.isArray(pt.dns) ? pt.dns.join(', ') : pt.dns;
      return `
        <div class="network-card${_portsStale ? ' net-stale' : ''}">
          <div class="network-card-head">
            <div>
              <h3>${esc(role?.name ?? pt.role ?? '—')}</h3>
              <p>${esc(role?.desc ?? '')}</p>
            </div>
            ${link}
          </div>
          <dl class="net-info">
            <dt>IP 주소</dt><dd>${ip}</dd>
            <dt>게이트웨이</dt><dd>${dash(pt.gateway)}</dd>
            <dt>DNS</dt><dd>${dash(dns)}</dd>
            <dt>MAC</dt><dd class="mono">${dash(pt.macAddress)}</dd>
            <dt>누적 수신 / 송신</dt><dd>${fmtBytes(pt.rxBytes)} / ${fmtBytes(pt.txBytes)}</dd>
          </dl>
          ${Session.can('admin') && pt.present && !_portsStale ? `<div class="net-card-actions"><button class="btn ghost" type="button" data-net-edit="${esc(pt.role)}">주소 설정</button></div>` : ''}
        </div>`;
    }).join('') || '<div class="network-card net-loading">포트 정보가 없습니다</div>';
    const note = $('#netStale');
    if (note) note.hidden = !_portsStale;
  }

  function fillSerial(serial) {
    if (!serial) return;
    const set = (key, val) => {
      const el = $(`[data-serial='${key}']`);
      if (el) el.value = String(val ?? '');
    };
    set('device',   serial.device);
    set('baudRate', serial.baudRate);
    set('parity',   serial.parity);
    set('stopBits', serial.stopBits);
    set('dataBits', serial.dataBits);
  }

  function fillModbus(mbs) {
    if (!mbs) return;
    const enabledCb = $("[data-modbus='enabled']");
    if (enabledCb) enabledCb.checked = !!mbs.enabled;
    const port = $("[data-modbus='port']");
    if (port) port.value = mbs.port ?? '';
    const slaveId = $("[data-modbus='slaveId']");
    if (slaveId) slaveId.value = mbs.slaveId ?? '';
    const chip = $('#modbusChip');
    if (chip) {
      chip.textContent = mbs.enabled ? '외부 접근 사용' : '사용 안 함';
      chip.classList.toggle('active', !!mbs.enabled);
    }
  }

  // ── 저장: RS485·Modbus (네트워크는 OS 이미지 고정 — 보기 전용) ───────
  async function save() {
    const btn = $('#netSaveBtn');
    if (btn) btn.disabled = true;
    try {
      // Modbus 서버 설정은 Admin 전용 — Manager는 RS485만 저장한다.
      // 하나씩 차례로 저장해, 어디까지 저장됐는지 알 수 있게 한다.
      const admin = Session.can('admin');
      if (admin) {
        const bad = modbusInputError();
        if (bad) { showMsg(bad, 'error'); return; }
      }
      let step = 'RS485 설정';
      try {
        await saveSerial();
        if (admin) { step = 'Modbus 서버 설정'; await saveModbus(); }
      } catch (err) {
        const done = step === 'Modbus 서버 설정' ? 'RS485 설정은 저장됐지만 ' : '';
        showMsg(`${done}${step} 저장 실패: ${err.message}`, 'error');
        return;
      }
      showMsg('저장되었습니다. 변경사항 적용을 위해 재시작이 필요할 수 있습니다.');
    } catch (err) {
      showMsg(`저장 실패: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // PUT /api/config/serial
  async function saveSerial() {
    const body = {
      baudRate: Number($("[data-serial='baudRate']")?.value),
      dataBits: Number($("[data-serial='dataBits']")?.value),
      parity:   $("[data-serial='parity']")?.value ?? 'none',
      stopBits: Number($("[data-serial='stopBits']")?.value),
    };
    const res = await apiFetch('/api/config/serial', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(errText(e.error) ?? `serial: HTTP ${res.status}`);
    }
  }

  // Modbus 서버 입력 검사 — 비거나 숫자가 아니면 0이 저장되던 것을 막는다
  function modbusInputError() {
    const num = (sel) => { const v = ($(sel)?.value ?? '').trim(); return /^\d+$/.test(v) ? Number(v) : NaN; };
    const port = num("[data-modbus='port']"), slaveId = num("[data-modbus='slaveId']");
    if (!(port >= 1 && port <= 65535))   return 'Modbus 서버 Port는 1~65535 사이의 숫자여야 합니다.';
    if (!(slaveId >= 0 && slaveId <= 255)) return 'Modbus 서버 Slave ID는 0~255 사이의 숫자여야 합니다.';
    return null;
  }

  // PUT /api/config/modbus-server
  async function saveModbus() {
    const body = {
      enabled: $("[data-modbus='enabled']")?.checked ?? false,
      port:    Number($("[data-modbus='port']")?.value),
      slaveId: Number($("[data-modbus='slaveId']")?.value),
    };
    const res = await apiFetch('/api/config/modbus-server', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(errText(e.error) ?? `modbus: HTTP ${res.status}`);
    }
  }

  // ── POST /api/config/reset → 팩토리 기본값 수신 후 폼 갱신 ──────
  async function reset() {
    if (!window.confirm('설정을 공장 초기값으로 되돌립니다.\n트렌드 기록 중이면 기록이 멈춥니다. 계속하시겠습니까?')) return;
    const btn = $('#netResetBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/config/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(errText(e.error) ?? `HTTP ${res.status}`);
      }
      const defaults = await res.json();
      // 캐시를 기본값으로 교체 후 폼 갱신
      cachedConfig = defaults;
      fillAllForms(defaults);
      const msg = defaults.restartRequired
        ? '초기화되었습니다. 재시작 후 적용됩니다.'
        : '초기화되었습니다.';
      showMsg(msg);
    } catch (err) {
      showMsg(`초기화 실패: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── POST /api/system/restart ──────────────────────────────────────
  async function restart() {
    if (!window.confirm('SWR100 프로그램을 재시작합니다(장치 전원은 꺼지지 않습니다).\n몇 초 동안 데이터 수집과 화면 접속이 끊깁니다. 계속하시겠습니까?')) return;
    const btn = $('#netRestartBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/system/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // 재시작 후 앱이 종료되므로 버튼은 disabled 유지
      waitForRestart('재시작하는 중입니다… 다시 연결되면 로그인 화면으로 이동합니다.');
    } catch (err) {
      showMsg(`재시작 실패: ${err.message}`, 'error');
      if (btn) btn.disabled = false;
    }
  }

  // ── 메시지 배너 (4초 후 자동 숨김) ──────────────────────────────
  function showMsg(text, type = 'ok') {
    // 트렌드 탭: 적용 버튼 옆 인라인 메시지 사용
    const trendMsg = $('#trendMsg');
    if (trendMsg && !trendMsg.closest('.tab-content')?.hidden) {
      trendMsg.textContent = text;
      trendMsg.className = `trend-msg${type === 'error' ? ' error' : ''}`;
      trendMsg.hidden = false;
      clearTimeout(trendMsg._timer);
      trendMsg._timer = setTimeout(() => { trendMsg.hidden = true; }, 4000);
      return;
    }

    let el = $('#settingsMsg');
    if (!el) {
      el = document.createElement('div');
      el.id = 'settingsMsg';
    }
    // 지금 보이는 탭 기준 — 첫 번째 action-bar는 숨겨진 다른 탭에 있을 수 있다
    const tab = $('.tab-content:not([hidden])');
    const anchor = tab?.querySelector('.settings-action-bar') ?? tab;
    anchor?.insertAdjacentElement('beforebegin', el);

    el.className = `banner${type === 'error' ? ' warn' : ''}`;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.hidden = true; }, 4000);
  }

  // ── 복원 (validate → apply) ──────────────────────────────────────
  let restoreId = null;

  const restoreFileInput = $('#restoreFileInput');
  const restoreDropZone  = $('#restoreIdle');

  function setRestoreState(state) {
    const map = {
      IDLE:           '#restoreIdle',
      VALIDATING:     '#restoreValidating',
      READY_TO_APPLY: '#restorePreview',
      APPLYING:       '#restoreApplying',
      DONE:           '#restoreDone',
    };
    Object.values(map).forEach((sel) => {
      const el = $(sel); if (el) el.hidden = true;
    });
    const active = $(map[state]);
    if (active) active.hidden = false;
  }

  restoreFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) doValidate(file);
  });

  restoreDropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    restoreDropZone.classList.add('drag-over');
  });
  restoreDropZone?.addEventListener('dragleave', () => {
    restoreDropZone.classList.remove('drag-over');
  });
  restoreDropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    restoreDropZone.classList.remove('drag-over');
    const file = e.dataTransfer?.files[0];
    if (file) doValidate(file);
  });

  async function doValidate(file) {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      showMsg('ZIP 파일만 업로드할 수 있습니다.', 'error');
      return;
    }
    setRestoreState('VALIDATING');
    try {
      const buf = await file.arrayBuffer();
      const minDelay = new Promise((r) => setTimeout(r, 800));
      const [res] = await Promise.all([
        apiFetch('/api/maintenance/restore/validate', {
          method:  'POST',
          headers: { 'Content-Type': 'application/zip' },
          body:    buf,
        }),
        minDelay,
      ]);
      const data = await res.json();
      if (!res.ok) throw new Error(errText(data.error) ?? `HTTP ${res.status}`);
      restoreId = data.restoreId;
      renderPreview(data, file);
      setRestoreState('READY_TO_APPLY');
    } catch (err) {
      showMsg(`파일 검증 실패: ${err.message}`, 'error');
      setRestoreState('IDLE');
      if (restoreFileInput) restoreFileInput.value = '';
    }
  }

  function renderPreview(data, file) {
    const info = data.backupInfo ?? {};
    $('#restoreFileName').textContent = file?.name ?? '';
    $('#restoreFileName').title = file?.name ?? '';
    $('#restoreMetaInfo').textContent = [
      info.createdAt ? info.createdAt.replace('T', ' ').slice(0, 16) : '',
      info.hostname ?? '',
      info.version ? `Ver.${info.version} Rev.${info.revision ?? '—'}` : '',
    ].filter(Boolean).join(' · ');

    // 'HMI만 복원 + 레지스터 미복원' 경고는 백엔드가 항상 내려준다 — 그 조합일 때만 #restoreHmiWarn으로 표시
    const warns = (data.warnings ?? []).filter((w) => !/without registers/i.test(w));
    const warningsEl = $('#restoreWarnings');
    warningsEl.innerHTML = warns.map((w) => `<div>⚠ ${esc(w)}</div>`).join('');
    warningsEl.hidden = !warns.length;

    // 장비와 레지스터는 함께만 복원할 수 있다(서버가 둘이 다르면 400) — 체크박스 하나로 묶는다.
    const cnt = (key, unit) => (data[key]?.count ? `${data[key].count.toLocaleString()}${unit}` : '');
    const ITEMS = [
      { key: 'config', label: '시스템 설정' },
      { key: 'devreg', label: '장비·레지스터', needs: ['devices', 'registers'],
        info: [cnt('devices', '대'), cnt('registers', '개')].filter(Boolean).join(' · ') },
      { key: 'users',  label: '사용자 계정',   info: cnt('users', '명') },
      { key: 'hmi',    label: 'HMI 화면·태그', info: data.hmi?.count ? `화면 ${data.hmi.count.toLocaleString()}` : '' },
    ];
    const optEl = $('#restoreOptions');
    optEl.innerHTML = ITEMS.filter(({ key, needs }) => (needs ?? [key]).every((k) => data[k]?.available))
      .map(({ key, label, info }) =>
        `<label class="xfer-check"><input type="checkbox" data-opt="${key}" checked>
        <span>${label}</span>${info ? `<em>${info}</em>` : ''}</label>`).join('');
    const updateHmiWarn = () => {
      const checked = (k) => !!$(`[data-opt="${k}"]`, optEl)?.checked;
      $('#restoreHmiWarn').hidden = !(checked('hmi') && !checked('devreg'));
    };
    optEl.onchange = updateHmiWarn;
    updateHmiWarn();
  }

  $('#restoreCancelBtn')?.addEventListener('click', () => {
    restoreId = null;
    if (restoreFileInput) restoreFileInput.value = '';
    setRestoreState('IDLE');
  });

  $('#restoreApplyBtn')?.addEventListener('click', async () => {
    if (!restoreId) return;
    if (!window.confirm('현재 설정이 백업 파일의 내용으로 교체됩니다.\n복원이 끝나면 장치가 자동으로 재시작되고, 다시 로그인해야 합니다. 계속하시겠습니까?')) return;
    const options = { config: false, devices: false, registers: false, users: false, hmi: false };
    $$('[data-opt]', $('#restoreOptions')).forEach((cb) => {
      if (cb.dataset.opt === 'devreg') options.devices = options.registers = cb.checked;
      else if (Object.prototype.hasOwnProperty.call(options, cb.dataset.opt))
        options[cb.dataset.opt] = cb.checked;
    });
    // 가운데 진행 창에서 복원 → 재시작 → 다시 연결까지 보여 준다(끝나면 로그인 화면으로 이동).
    // 실패하면 창에 사유가 남고, 닫으면 미리보기 상태 그대로라 다시 시도할 수 있다.
    await runRestore(restoreId, options);
  });

  function updateApplyPollWarning(running) {
    const note = $('#restorePollNote');
    const applyBtn = $('#restoreApplyBtn');
    if (note) note.hidden = !running;
    if (applyBtn) applyBtn.disabled = !!running;
  }

  const unsubApplyPollWarning = PollingState.subscribe(updateApplyPollWarning);

  // ── GET /api/maintenance/backup → ZIP 다운로드 ───────────────────
  async function downloadBackup() {

     if (!window.confirm('백업 파일을 다운로드합니다.\n계속하시겠습니까?')) return;

    const btn = $('#backupDownloadBtn');
    if (btn) { btn.disabled = true; btn.textContent = '생성 중…'; }
    try {
      const res = await apiFetch('/api/maintenance/backup');
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(errText(e.error) ?? `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const cd   = res.headers.get('Content-Disposition') ?? '';
      const match = cd.match(/filename="?([^"]+)"?/);
      const filename = match ? match[1]
        : `swr_backup_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15)}.zip`;

      const url = URL.createObjectURL(blob);
      const a   = document.createElement('a');
      a.href     = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showMsg(`백업 다운로드 실패: ${err.message}`, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '내려받기'; }
    }
  }

  // ── HMI 탭 — HMI 설정 + HMI 전용 내보내기·불러오기 ────────────────────
  // 불러오기는 무조건 전체 교체, 재시작 없음. 권한은 Manager 이상(화면 저장과 같음).
  // API: GET /api/hmi/export, POST /api/hmi/import/validate|apply (docs/backend-hmi-export-import-response.md).
  // 서버는 검증 결과를 보관하지 않는다 — 고른 파일을 들고 있다가 적용 때 같은 파일을 다시 보낸다.
  let _hmiProject    = null;
  let _hmiImportFile = null;
  const canEditHmi = () => Session.can('manager');
  const hmiTime = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '—');
  const notSupported = (res) => res.status === 404 || res.status === 405 || res.status === 501;

  async function loadHmiTab() {
    try {
      const [pRes, tRes] = await Promise.all([apiFetch('/api/hmi/project'), apiFetch('/api/hmi/tags')]);
      if (!pRes.ok) throw new Error(`HTTP ${pRes.status}`);
      _hmiProject = await pRes.json();
      const tags  = tRes.ok ? (await tRes.json()).tags ?? [] : [];
      const p = _hmiProject;
      const screens = p.screens ?? [];
      // 마지막 수정: 화면 중 가장 최근 저장
      const last = screens.reduce((a, s) => (!a || (s.updatedAt ?? '') > (a.updatedAt ?? '') ? s : a), null);
      const broken = tags.filter((t) => t.source && t.source.registerTagName == null).length;
      $('#hmiStName').textContent    = p.name || '이름 없음';
      $('#hmiStScreens').textContent = `${screens.length}개`;
      $('#hmiStTags').textContent    = `${tags.length}개${broken ? ` (레지스터 없음 ${broken}개)` : ''}`;
      $('#hmiStUpdated').textContent = last ? `${hmiTime(last.updatedAt)} · ${last.updatedBy ?? '—'} (${last.title || last.id})` : '—';

      $('#hmiNameInput').value = p.name ?? '';
      // 시작 화면은 편집기(화면 설정·화면 관리)에서만 정한다
      // 값 갱신 주기는 서버가 pollMs를 줄 때만 보인다(백엔드 반영 전에는 숨김)
      const hasPoll = p.pollMs != null;
      $('#hmiPollField').hidden = !hasPoll;
      if (hasPoll) $('#hmiPollSelect').value = String(p.pollMs);
      updateHmiPerm();
    } catch (err) {
      showMsg(`HMI 정보 불러오기 실패: ${err.message}`, 'error');
    }
  }

  function updateHmiPerm() {
    const ok = canEditHmi();
    $('#hmiPermNote').hidden = ok;
    for (const id of ['#hmiNameInput', '#hmiPollSelect', '#hmiSaveBtn', '#hmiExportBtn', '#hmiImpFile'])
      { const el = $(id); if (el) el.disabled = !ok; }
    $('#hmiImpIdle')?.classList.toggle('disabled', !ok);
  }

  async function saveHmiSettings() {
    if (!_hmiProject) return;
    const body = { revision: _hmiProject.revision, name: $('#hmiNameInput').value.trim() };
    if (!$('#hmiPollField').hidden) body.pollMs = Number($('#hmiPollSelect').value);
    const btn = $('#hmiSaveBtn');
    btn.disabled = true;
    try {
      const res = await apiFetch('/api/hmi/project', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.status === 409) { showMsg('다른 곳에서 HMI 설정이 바뀌었습니다. 최신 내용을 다시 불러왔으니 확인 후 저장하세요.', 'error'); await loadHmiTab(); return; }
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(errText(e.error) ?? `HTTP ${res.status}`); }
      showMsg('HMI 설정을 저장했습니다.');
      await loadHmiTab();
    } catch (err) {
      showMsg(`HMI 설정 저장 실패: ${err.message}`, 'error');
    } finally {
      btn.disabled = !canEditHmi();
    }
  }

  async function exportHmi() {
    const btn = $('#hmiExportBtn');
    btn.disabled = true; btn.textContent = '생성 중…';
    try {
      const res = await apiFetch('/api/hmi/export');
      if (notSupported(res)) throw new Error('장치가 아직 HMI 내보내기를 지원하지 않습니다(백엔드 반영 전)');
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(errText(e.error) ?? `HTTP ${res.status}`); }
      const blob = await res.blob();
      const m = (res.headers.get('Content-Disposition') ?? '').match(/filename="?([^"]+)"?/);
      const filename = m ? m[1] : `swr_hmi_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15)}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showMsg(`HMI 내보내기 실패: ${err.message}`, 'error');
    } finally {
      btn.textContent = '내려받기'; btn.disabled = !canEditHmi();
    }
  }

  function setHmiImpState(state) {
    const map = { IDLE: '#hmiImpIdle', VALIDATING: '#hmiImpValidating', PREVIEW: '#hmiImpPreview', APPLYING: '#hmiImpApplying', DONE: '#hmiImpDone' };
    for (const [k, sel] of Object.entries(map)) { const el = $(sel); if (el) el.hidden = k !== state; }
    if (state === 'IDLE') { _hmiImportFile = null; const f = $('#hmiImpFile'); if (f) f.value = ''; }
  }

  // 검증·적용 공통 오류 문구(400 메시지는 서버가 문제 위치를 담아 준다)
  async function hmiImportError(res) {
    const e = await res.json().catch(() => ({}));
    return new Error(res.status === 413 ? `화면 내용이 너무 큽니다(화면 하나당 256KB). ${errText(e.error) ?? ''}`.trim()
      : res.status === 409 ? `화면 수가 장치 한도(${e.maxScreens ?? '—'}개)를 넘습니다.`
      : errText(e.error) ?? `HTTP ${res.status}`);
  }

  async function validateHmiFile(file) {
    if (!file || !canEditHmi()) return;
    if (!/\.json$/i.test(file.name)) { showMsg('.json 파일만 불러올 수 있습니다.', 'error'); return; }
    setHmiImpState('VALIDATING');
    try {
      const res = await apiFetch('/api/hmi/import/validate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: file,
      });
      if (notSupported(res)) throw new Error('장치가 아직 HMI 불러오기를 지원하지 않습니다(백엔드 반영 전)');
      if (!res.ok) throw await hmiImportError(res);
      const v = await res.json();
      _hmiImportFile = file;
      // fileInfo가 null이면 머리 없는 시스템 백업 hmi.json
      const fi = v.fileInfo;
      $('#hmiImpFileName').textContent = file.name;
      $('#hmiImpFileName').title = file.name;
      $('#hmiImpMeta').textContent = fi
        ? [hmiTime(fi.createdAt), fi.hostname, fi.createdBy].filter(Boolean).join(' · ')
        : '시스템 백업의 hmi.json';
      $('#hmiImpProject').textContent = v.project?.name || '이름 없음';
      const t = v.tags ?? {};
      const miss = t.missing ?? [];
      const total = t.total ?? 0;
      $('#hmiImpSummary').innerHTML =
        `<div class="xfer-stat"><span>화면</span><b>${v.screens ?? 0}</b></div>`
        + `<div class="xfer-stat"><span>태그</span><b>${miss.length ? `${total - miss.length} <small>/ ${total}</small>` : total}</b></div>`;   // linked는 register 태그만 세므로 전체에서 빠지는 수를 뺀다
      // 빠지는 태그: id만 꼬리표로, 통합 주소는 마우스를 올리면
      const warns = (v.warnings ?? []).map((w) => `<div>⚠ ${esc(w)}</div>`);
      if (miss.length) warns.unshift(`<div>⚠ 이 장치에 없는 레지스터 — 태그 ${miss.length}개 제외</div>
        <div class="xfer-chips">${miss.map((m) => `<i title="통합 주소 ${m.unifiedAddress == null ? '없음' : esc(m.unifiedAddress)}">${esc(m.id)}</i>`).join('')}</div>`);
      // 참조가 끊기는 로직 태그(들어가지만 값은 불량)
      const broken = t.brokenExpr ?? [];
      if (broken.length) warns.push(`<div>⚠ 참조가 끊겨 값이 불량이 되는 로직 태그 ${broken.length}개</div>
        <div class="xfer-chips">${broken.map((x) => `<i title="없는 태그: ${esc((x.missingRefs ?? []).join(', '))}">${esc(x.id)}</i>`).join('')}</div>`);
      const warnEl = $('#hmiImpMissing');
      warnEl.innerHTML = warns.join('');
      warnEl.hidden = !warns.length;
      setHmiImpState('PREVIEW');
    } catch (err) {
      setHmiImpState('IDLE');
      showMsg(`HMI 파일 검증 실패: ${err.message}`, 'error');
    }
  }

  async function applyHmiImport() {
    if (!_hmiImportFile) return;
    if (!window.confirm('지금 HMI 화면·태그를 모두 지우고 파일 내용으로 교체합니다. 계속할까요?\n(편집 중인 사람이 있으면 그 내용은 저장되지 않습니다)')) return;
    setHmiImpState('APPLYING');
    try {
      const res = await apiFetch('/api/hmi/import/apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: _hmiImportFile,   // 검증한 파일 그대로
      });
      if (!res.ok) throw await hmiImportError(res);
      const r = await res.json();
      const skipped = r.skippedTags ?? [];
      $('#hmiImpDoneText').textContent = `화면 ${r.screens ?? 0} · 태그 ${r.tags ?? 0}${skipped.length ? ` · 제외 ${skipped.length}` : ''}`;
      setHmiImpState('DONE');
      _hmiImportFile = null;
      await loadHmiTab();
    } catch (err) {
      setHmiImpState('IDLE');
      showMsg(`HMI 불러오기 실패: ${err.message}`, 'error');
    }
  }

  $('#hmiSaveBtn')?.addEventListener('click', saveHmiSettings);
  $('#hmiExportBtn')?.addEventListener('click', exportHmi);
  $('#hmiImpFile')?.addEventListener('change', (e) => validateHmiFile(e.target.files?.[0]));
  $('#hmiImpCancelBtn')?.addEventListener('click', () => setHmiImpState('IDLE'));
  $('#hmiImpApplyBtn')?.addEventListener('click', applyHmiImport);
  $('#hmiImpAgainBtn')?.addEventListener('click', () => setHmiImpState('IDLE'));
  const hmiDrop = $('#hmiImpIdle');
  hmiDrop?.addEventListener('dragover', (e) => { e.preventDefault(); if (canEditHmi()) hmiDrop.classList.add('drag-over'); });
  hmiDrop?.addEventListener('dragleave', () => hmiDrop.classList.remove('drag-over'));
  hmiDrop?.addEventListener('drop', (e) => { e.preventDefault(); hmiDrop.classList.remove('drag-over'); validateHmiFile(e.dataTransfer?.files?.[0]); });

  // ── 버튼 이벤트 ──────────────────────────────────────────────────
  $('#netSaveBtn')?.addEventListener('click', save);
  $('#netResetBtn')?.addEventListener('click', reset);
  $('#netRestartBtn')?.addEventListener('click', restart);
  $('#backupDownloadBtn')?.addEventListener('click', downloadBackup);

  // ── NTP 적용 ─────────────────────────────────────────────────────
  $('#ntpApplyBtn')?.addEventListener('click', async () => {
    const input = $('#ntpServerInput');
    const server = input?.value.trim();
    if (!server) { showMsg('NTP 서버 주소를 입력하세요.', 'error'); return; }

    if (!window.confirm(
      `NTP 서버를 "${server}"으로 변경합니다.\n변경사항은 재시작 후 적용됩니다. 계속하시겠습니까?`
    )) return;

    try {
      const res = await apiFetch('/api/config/system', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ntpServer: server }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showMsg(`저장 실패: ${errText(d.error) ?? `HTTP ${res.status}`}`, 'error');
        return;
      }
      showMsg('NTP 서버가 저장되었습니다. 재시작 후 적용됩니다.');
    } catch (err) {
      showMsg(`저장 실패: ${err.message}`, 'error');
    }
  });

  // ── 시간대 / NTP on-off / 수동 시간 설정 ────────────────────────────
  // 백엔드 시간 관련 오류(영문) → 사용자 안내 문구. 모르는 오류는 원문 그대로.
  const TIME_ERRORS = [
    ['OS build date', '설정할 수 있는 가장 이른 날짜보다 앞선 시간입니다. 더 늦은 날짜와 시간을 입력하세요.'],
    ['NTP is active', 'NTP 자동 동기화가 켜져 있습니다. NTP를 끈 뒤 시간을 설정하세요.'],
    ['set-ntp timed out', 'NTP 설정이 제시간에 끝나지 않았습니다. 잠시 후 상태를 확인하고 다시 시도하세요.'],
  ];
  const timeErrText = (d, res) => {
    const raw = errText(d.error) ?? `HTTP ${res.status}`;
    return TIME_ERRORS.find(([key]) => raw.includes(key))?.[1] ?? raw;
  };

  let _ntpEnabled      = true;  // 조회 전까지는 보수적으로 true(수동 입력 비활성) 가정
  let _recordingActive = false; // 트렌드 기록 중이면 시간대/시간 변경 자체를 막음

  function updateSystimeGuards() {
    const tzSel       = $('#timezoneSelect');
    const manualInput = $('#manualDatetimeInput');
    const applyBtn    = $('#systimeApplyBtn');
    const hint        = $('#systimeHint');

    // NTP가 꺼져 있으면(수동 시간 관리 모드) 시간대 변경은 막는다 — 시간대만 바꾸고
    // 수동 시간을 다시 안 맞추면 표시 시각이 꼬이는 걸 방지. NTP/수동시간/시간대는
    // 서로 배타적으로 하나만 활성화된다. 적용 버튼은 하나를 공유하며, NTP 상태에 따라
    // 시간대 적용/수동시간 적용으로 동작이 바뀐다(기록 중일 때만 버튼 자체를 잠금).
    const tzBlocked = _recordingActive || !_ntpEnabled;
    if (tzSel) tzSel.disabled = tzBlocked;

    const manualBlocked = _recordingActive || _ntpEnabled;
    if (manualInput) manualInput.disabled = manualBlocked;

    if (applyBtn) applyBtn.disabled = _recordingActive;

    if (hint) {
      if (_recordingActive) {
        hint.textContent = '기록 중에는 시간대·시간을 변경할 수 없습니다. 먼저 기록을 정지하세요.';
        hint.hidden = false;
      } else if (!_ntpEnabled) {
        hint.textContent = 'NTP가 꺼진 상태에서는 시간대를 변경할 수 없습니다. 시간대를 바꾸려면 NTP를 다시 켜세요.';
        hint.hidden = false;
      } else {
        hint.hidden = true;
      }
    }
  }

  async function loadSystemTime() {
    try {
      const res = await apiFetch('/api/system/time');
      if (!res.ok) return;
      const d = await res.json();

      _ntpEnabled = !!d.ntpEnabled;
      const toggle = $('#ntpEnabledToggle');
      if (toggle) toggle.checked = _ntpEnabled;

      const tzSel = $('#timezoneSelect');
      if (tzSel && d.timezone) tzSel.value = d.timezone;

      const manualInput = $('#manualDatetimeInput');
      if (manualInput && d.localTime) manualInput.value = d.localTime.slice(0, 19);

      updateSystimeGuards();
    } catch (_) {
      const hint = $('#systimeHint');
      if (hint) { hint.textContent = '시간 설정을 불러오지 못했습니다.'; hint.hidden = false; }
    }
  }

  async function loadRecordingGuardState() {
    try {
      const res = await apiFetch('/api/tfile/status');
      if (!res.ok) return;
      const d = await res.json();
      _recordingActive = !!d.recording;
      updateSystimeGuards();
      updateTrendGuards();
    } catch (_) { /* tfile API 미구현 시 무시 */ }
  }

  // 기록 중에는 트렌드 채널/샘플 간격 설정과 전체 삭제를 잠근다 — 이미 시작된
  // 파일의 헤더는 시작 시점 설정으로 고정되므로, 기록 중 변경은 혼란만 준다.
  function updateTrendGuards() {
    $$('input[name="trendInterval"]').forEach((r) => { r.disabled = _recordingActive; });

    const selectAllCb = $('#trendSelectAll');
    if (selectAllCb) selectAllCb.disabled = _recordingActive;

    $('#trendChannelList')?.querySelectorAll('tr').forEach((tr) => {
      const cb  = tr.querySelector('input[type="checkbox"]');
      const tag = tr.querySelector('.trend-tag-input');
      if (!cb) return;
      cb.disabled = _recordingActive;
      if (tag) tag.disabled = _recordingActive || !cb.checked;
    });

    const applyBtn = $('#trendApplyBtn');
    if (applyBtn) applyBtn.disabled = _recordingActive;

    const deleteAllBtn = $('#trendDeleteAllBtn');
    if (deleteAllBtn) deleteAllBtn.disabled = _recordingActive;

    const guardHint = $('#trendGuardHint');
    if (guardHint) guardHint.hidden = !_recordingActive;

    const deleteNote = $('#trendDeleteAllNote');
    if (deleteNote) {
      deleteNote.textContent = _recordingActive ? '⚠ 기록 중입니다. 정지한 후 삭제할 수 있습니다.' : '';
      deleteNote.className   = `factory-reset-note${_recordingActive ? ' polling-warn' : ''}`;
    }
  }

  $('#ntpEnabledToggle')?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    const msg = enabled
      ? 'NTP 자동 동기화를 켭니다. 계속하시겠습니까?'
      : 'NTP 자동 동기화를 끕니다. 이후 수동으로 시간을 설정할 수 있습니다. 계속하시겠습니까?';
    if (!window.confirm(msg)) { e.target.checked = !enabled; return; }

    e.target.disabled = true;
    showBusy(); // NTP on/off는 실제 적용(timedatectl)까지 살짝 지연이 있어 진행 중임을 표시
    const minDelay = new Promise((r) => setTimeout(r, 800));
    try {
      const [res] = await Promise.all([
        apiFetch('/api/system/ntp', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        }),
        minDelay,
      ]);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showMsg(`NTP 설정 실패: ${timeErrText(d, res)}`, 'error');
        e.target.checked = !enabled;
        return;
      }
      const d = await res.json();
      _ntpEnabled = !!d.ntpEnabled;
      updateSystimeGuards();
      showMsg(enabled ? 'NTP 동기화가 켜졌습니다.' : 'NTP 동기화가 꺼졌습니다. 수동으로 시간을 설정하세요.');
    } catch (err) {
      showMsg(`NTP 설정 실패: ${err.message}`, 'error');
      e.target.checked = !enabled;
    } finally {
      hideBusy();
      e.target.disabled = false;
    }
  });

  async function applyTimezone() {
    const tz = $('#timezoneSelect')?.value;
    if (!tz) return;
    if (!window.confirm(`시간대를 "${tz}"(으)로 변경합니다. 계속하시겠습니까?`)) return;

    const btn = $('#systimeApplyBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/system/timezone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timezone: tz }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showMsg(`시간대 변경 실패: ${errText(d.error) ?? `HTTP ${res.status}`}`, 'error');
        return;
      }
      showMsg('시간대가 변경되었습니다.');
      await loadSystemTime();
    } catch (err) {
      showMsg(`시간대 변경 실패: ${err.message}`, 'error');
    } finally {
      updateSystimeGuards(); // 단일 소스(NTP/기록 상태)로 다시 계산 — 임의로 덮어쓰지 않음
    }
  }

  async function applyManualTime() {
    const raw = $('#manualDatetimeInput')?.value;
    if (!raw) { showMsg('날짜/시간을 입력하세요.', 'error'); return; }
    if (!window.confirm(`시스템 시간을 "${raw}"(으)로 변경합니다. 계속하시겠습니까?`)) return;

    const btn = $('#systimeApplyBtn');
    if (btn) btn.disabled = true;
    try {
      // datetime-local 값은 초가 생략될 수 있음(YYYY-MM-DDTHH:mm)
      const datetime = raw.length === 16 ? `${raw}:00` : raw;
      const res = await apiFetch('/api/system/time', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ datetime }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showMsg(`시간 설정 실패: ${timeErrText(d, res)}`, 'error');
        return;
      }
      showMsg('시스템 시간이 변경되었습니다.');
      await loadSystemTime();
    } catch (err) {
      showMsg(`시간 설정 실패: ${err.message}`, 'error');
    } finally {
      updateSystimeGuards(); // 단일 소스(NTP/기록 상태)로 다시 계산 — 임의로 덮어쓰지 않음
    }
  }

  // 적용 버튼 하나를 공유 — NTP 켜짐이면 시간대 적용, 꺼짐이면 수동시간 적용
  // (두 필드가 서로 배타적으로만 활성화되므로 버튼도 그에 맞춰 동작이 바뀐다)
  $('#systimeApplyBtn')?.addEventListener('click', () => {
    if (_ntpEnabled) applyTimezone();
    else applyManualTime();
  });

  // ── 언어 설정 (디바이스 공통, ManagerOrAbove만 변경 가능) ────────────
  function loadLanguageSetting() {
    const sel = $('#languageSelect');
    if (sel) sel.value = I18n.lang;
    updateLanguageControl();
  }

  function updateLanguageControl() {
    const sel  = $('#languageSelect');
    const btn  = $('#languageApplyBtn');
    const hint = $('#languageHint');
    if (!sel || !btn || !hint) return;

    const allowed = Session.can('manager');
    sel.disabled = !allowed;
    btn.disabled = !allowed;
    if (allowed) {
      hint.hidden = true;
    } else {
      hint.textContent = '⚠ 관리자 또는 매니저 계정으로만 언어를 변경할 수 있습니다.';
      hint.hidden = false;
    }
  }

  $('#languageApplyBtn')?.addEventListener('click', async () => {
    const sel = $('#languageSelect');
    const lang = sel?.value;
    if (!lang || lang === I18n.lang) return;

    const btn = $('#languageApplyBtn');
    if (btn) btn.disabled = true;
    try {
      const result = await I18n.setLanguage(lang);
      if (!result.ok) {
        showMsg(`언어 변경 실패: ${errText(result.error) ?? `HTTP ${result.status}`}`, 'error');
        return;
      }
      loadPage(getCurrentPage()); // 현재 페이지를 새 언어로 다시 렌더링
    } catch (err) {
      showMsg(`언어 변경 실패: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = !Session.can('manager');
    }
  });

  // ── GET /api/system/info ──────────────────────────────────────────
  async function loadSystemInfo() {
    try {
      const res = await apiFetch('/api/system/info');
      if (!res.ok) return;
      const d = await res.json();

      if (d.info) {
        const set = (id, val) => { const el = $(`#${id}`); if (el && val != null) el.textContent = val; };
        set('sysVersion',    d.info.ver   != null ? `Ver.${String(d.info.ver).padStart(2, '0')}`     : null);
        set('sysRevision',   d.info.rev   != null ? `Rev.${String(d.info.rev).padStart(3, '0')}`     : null);
        set('sysZcode',      d.info.zcode != null ? `Zcode.${String(d.info.zcode).padStart(2, '0')}` : null);
        set('sysBuild',      buildLabel(d.info));
      }

      if (d.summary) {
        const bs = $('#backupSummary');
        if (bs) bs.textContent = `장비 ${(d.summary.deviceCount ?? 0).toLocaleString()}대 · 레지스터 ${(d.summary.registerCount ?? 0).toLocaleString()}개`;
      }

      if (d.ntp) {
        const serverInput = $('#ntpServerInput');
        if (serverInput && d.ntp.server) serverInput.value = d.ntp.server;

        const syncedEl = $('#ntpSyncedEl');
        const errorEl  = $('#ntpErrorEl');
        if (syncedEl) {
          const ok = !!d.ntp.synced;
          syncedEl.textContent = ok ? '● 동기화됨' : '● 미동기화';
          syncedEl.className   = ok ? 'ntp-synced-on' : 'ntp-synced-off';
        }
        if (errorEl) {
          errorEl.textContent = d.ntp.synced && d.ntp.maxErrorMs != null
            ? `${d.ntp.maxErrorMs.toFixed(1)} ms`
            : '—';
        }
      }
    } catch (_) { /* API 미구현 시 무시 */ }
  }

  // ── GET /api/system/resources (5초 주기 폴링) ─────────────────────
  const SYSRES_CIRC = 2 * Math.PI * 40; // r=40, ≈ 251.3

  function setDonut(fillId, pctId, pct) {
    const fill = $(`#${fillId}`);
    const lbl  = $(`#${pctId}`);
    if (fill) fill.style.strokeDashoffset = SYSRES_CIRC * (1 - Math.min(pct, 100) / 100);
    if (lbl)  lbl.textContent = `${Math.round(pct)}%`;
  }

  function fmtKb(kb) {
    if (kb == null || kb < 0) return '—';
    if (kb >= 1048576) return (kb / 1048576).toFixed(1) + ' GB';
    if (kb >= 1024)    return (kb / 1024).toFixed(0) + ' MB';
    return kb + ' KB';
  }

  function fmtMb(mb) {
    if (mb == null || mb < 0) return '—';
    if (mb >= 1024) return (mb / 1024).toFixed(1) + ' GB';
    return mb + ' MB';
  }

  function fmtBytes(bytes) {
    if (bytes == null || bytes < 0) return '—';
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + ' GB';
    if (bytes >= 1048576)    return (bytes / 1048576).toFixed(1) + ' MB';
    if (bytes >= 1024)       return (bytes / 1024).toFixed(0) + ' KB';
    return bytes + ' B';
  }

  function fmtUptime(sec) {
    if (sec == null || sec < 0) return '—';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}일 ${h}시간`;
    if (h > 0) return `${h}시간 ${m}분`;
    return `${m}분`;
  }

  function renderSysres(d) {
    const el = (id, v) => { const e = $(`#${id}`); if (e) e.textContent = v; };

    // CPU
    const cpu = d.cpu ?? {};
    setDonut('cpuDonutFill', 'cpuDonutPct', cpu.usagePercent ?? 0);
    el('cpuUsageVal', `${(cpu.usagePercent ?? 0).toFixed(1)} %`);
    el('cpuTemp',  cpu.tempCelsius != null ? `${cpu.tempCelsius.toFixed(1)} °C` : '—');
    el('cpuLoad1', cpu.loadAvg1    != null ? cpu.loadAvg1.toFixed(2) : '—');
    el('cpuLoad5', cpu.loadAvg5    != null ? cpu.loadAvg5.toFixed(2) : '—');

    // Memory
    const mem  = d.memory ?? {};
    const swap = d.swap   ?? {};
    setDonut('memDonutFill', 'memDonutPct', mem.usagePercent ?? 0);
    el('memUsageVal', `${(mem.usagePercent ?? 0).toFixed(1)} %`);
    el('memUsedVal',  fmtKb(mem.usedKb));
    el('memTotalVal', fmtKb(mem.totalKb));
    el('swapUsedVal', (swap.usedKb ?? 0) > 0 ? fmtKb(swap.usedKb) : '미사용');

    // Disk
    const disks = d.disk ?? [];
    const dRoot = disks.find((dk) => dk.mount === '/');

    if (dRoot) {
      setDonut('diskRootFill', 'diskRootPct', dRoot.usagePercent ?? 0);
      el('diskRootUsageVal', `${(dRoot.usagePercent ?? 0).toFixed(1)} %`);
      el('diskRootUsed',  fmtMb(dRoot.usedMb));
      el('diskRootTotal', fmtMb(dRoot.totalMb));
      el('diskRootFree',  fmtMb((dRoot.totalMb ?? 0) - (dRoot.usedMb ?? 0)));
    }

    // Strip
    el('sysUptime', fmtUptime(d.uptimeSeconds));
    // 트래픽 블록 2개: 다른 화면과 같은 순서(필드 → 서비스). 트래픽 값은 리눅스 이름 키라
    // 포트 응답(또는 설정)의 순서·이름으로 짝을 맞춘다 — 리눅스 이름은 위아래와 반대
    const ifaces = cachedConfig?.network?.interfaces ?? [];
    [0, 1].forEach((k) => {
      const port = _ports[k] ?? (ifaces[k] && { role: ifaces[k].role, iface: ifaces[k].name });
      const name = port?.iface ?? ['eth1', 'eth0'][k];
      const tr   = d.network?.[name];
      const lbl  = $(`[data-port-block="${k}"]`);
      if (lbl) lbl.textContent = port ? portName(port) : name;
      el(`ethRx${k}`, tr ? fmtBytes(tr.rxBytes) : '—');
      el(`ethTx${k}`, tr ? fmtBytes(tr.txBytes) : '—');
    });
    const cat = (d.cachedAt ?? '').replace('T', ' ');
    el('sysCachedAt', cat ? cat.slice(11, 16) : '—');
  }

  async function loadSystemResources() {
    try {
      const res = await apiFetch('/api/system/resources');
      if (!res.ok) return;
      renderSysres(await res.json());
    } catch (_) {}
  }

  // ── 공장 초기화 ──────────────────────────────────────────────────
  let frPollingRunning = false;

  function loadCurrentUserRole() {
    updateFactoryResetBtn();
    updateLanguageControl();
    updateHmiPerm();
  }

  function updateFactoryResetBtn() {
    const btn  = $('#factoryResetBtn');
    const note = $('#factoryResetNote');
    if (!btn || !note) return;
    if (frPollingRunning) {
      note.textContent = '⚠ 폴링이 실행 중입니다. 폴링을 정지한 후 공장 초기화를 수행할 수 있습니다.';
      note.className   = 'factory-reset-note polling-warn';
      btn.disabled     = true;
    } else if (!Session.can('admin')) {
      note.textContent = '⚠ 관리자 계정으로만 공장 초기화를 수행할 수 있습니다.';
      note.className   = 'factory-reset-note role-warn';
      btn.disabled     = true;
    } else {
      note.textContent = '';
      note.className   = 'factory-reset-note';
      btn.disabled     = false;
    }
  }

  const unsubFactoryResetPoll = PollingState.subscribe((running) => {
    frPollingRunning = running;
    updateFactoryResetBtn();
  });

  function closeFactoryResetModal() {
    const modal = $('#factoryResetModal');
    if (modal) modal.hidden = true;
  }

  $('#factoryResetBtn')?.addEventListener('click', () => {
    if (!window.confirm(
      '공장 초기화를 수행합니다.\n\n' +
      '장비·레지스터·사용자·설정·로그·트렌드 기록 파일이 모두 삭제되고, 끝나면 장치가 재부팅됩니다(약 1분).\n' +
      '이 작업은 되돌릴 수 없습니다. 계속하시겠습니까?'
    )) return;
    const modal   = $('#factoryResetModal');
    const pwInput = $('#factoryResetPwInput');
    const errEl   = $('#factoryResetPwError');
    if (modal) modal.hidden = false;
    if (pwInput) { pwInput.value = ''; pwInput.focus(); }
    if (errEl) errEl.hidden = true;
  });

  $('#factoryResetModalClose')?.addEventListener('click', closeFactoryResetModal);
  $('#factoryResetModalCancel')?.addEventListener('click', closeFactoryResetModal);

  $('#factoryResetModal')?.addEventListener('click', (e) => {
    if (e.target === $('#factoryResetModal')) closeFactoryResetModal();
  });

  $('#factoryResetPwInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#factoryResetModalConfirm')?.click();
  });

  $('#factoryResetModalConfirm')?.addEventListener('click', async () => {
    const pwInput    = $('#factoryResetPwInput');
    const errEl      = $('#factoryResetPwError');
    const confirmBtn = $('#factoryResetModalConfirm');
    const password   = pwInput?.value ?? '';

    if (!password) {
      if (errEl) { errEl.textContent = '비밀번호를 입력하세요.'; errEl.hidden = false; }
      return;
    }

    if (confirmBtn) confirmBtn.disabled = true;
    try {
      // 비밀번호 검증 — POST /api/login 재사용
      const verifyRes = await fetch('/api/login', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ username: getUsername(), password }),
      });
      if (!verifyRes.ok) {
        const msg = verifyRes.status === 401
          ? '비밀번호가 올바르지 않습니다.'
          : '계정 확인에 실패하였습니다. 다시 시도하세요.';
        if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
        return;
      }

      // 확인에만 쓴 세션은 바로 끝낸다(쓰지 않는 세션이 타임아웃까지 남지 않게)
      verifyRes.json().then((d) => {
        if (d?.token && d.token !== getToken())
          fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${d.token}` }, body: '{}' });
      }).catch(() => {});

      closeFactoryResetModal();
      runFactoryReset();
    } catch {
      if (errEl) { errEl.textContent = '서버에 연결할 수 없습니다. 다시 시도하세요.'; errEl.hidden = false; }
    } finally {
      if (confirmBtn) confirmBtn.disabled = false;
    }
  });

  // ── 진행 창(공장 초기화·복원 공용) ───────────────────────────────
  // 작업(서버) → 재시작/재부팅 → 다시 연결의 세 단계를 가운데 창에 단계 표시와 진행률로 보여 주고,
  // 끝나면 5초를 세고 로그인 화면으로 보낸다(재시작하면 로그인 세션이 모두 끝난다).
  //   진행률: 작업 0→35%(순식간에 끝나도 3초에 걸쳐 올린다), 재시작 35→90%(rebootMs 기준, 넘으면 90%에서 기다림),
  //           다시 연결 90→100%(2초 동안 보여 줌).
  //   cfg.action()   작업 요청을 보내고 Response를 돌려준다
  //   cfg.restart    true면 작업 뒤 POST /api/system/restart를 부른다(공장 초기화는 장치가 스스로 재부팅하므로 false)
  const TASK_MIN_MS   = 3000;   // 작업 단계를 보여 주는 최소 시간
  const TASK_READY_MS = 2000;   // '다시 연결' 단계를 보여 주는 시간
  const TASK_LEAVE_SEC = 5;     // 로그인 화면으로 가기 전 기다리는 시간(초)

  async function runDeviceTask(cfg) {
    const modal = $('#frProgressModal');
    if (!modal) return false;
    const card  = $('.fr-progress-card', modal);
    const steps = (name) => $(`#frSteps [data-step="${name}"]`);
    const setStep = (name, state, note = '') => {
      const li = steps(name); if (!li) return;
      li.className = state; li.querySelector('em').textContent = note;
    };
    const fill = $('#frBarFill'), pctEl = $('#frProgressPct'), msgEl = $('#frProgressMsg');
    const setPct = (v) => { const p = Math.max(0, Math.min(100, Math.round(v))); fill.style.width = `${p}%`; pctEl.textContent = `${p}%`; };
    const SUB_BUSY = '진행하는 동안 이 창을 닫거나 전원을 끄지 마세요.';

    // 처음 상태
    card.dataset.kind = cfg.kind;
    $('#frProgressIcon').textContent = cfg.icon;
    $('#frProgressTitle').textContent = cfg.title;
    steps('reset').querySelector('span').textContent  = cfg.stepTask;
    steps('reboot').querySelector('span').textContent = cfg.stepRestart;
    ['reset', 'reboot', 'ready'].forEach((n) => setStep(n, ''));
    $('.fr-bar', modal).classList.remove('fail');
    $('#frProgressActions').hidden = true;
    const noteEl = $('#frProgressNote');
    noteEl.innerHTML = cfg.noteHtml ?? '';
    noteEl.hidden = !cfg.noteHtml;
    $('#frProgressSub').textContent = SUB_BUSY;
    setPct(0);
    modal.hidden = false;
    holdSessionRedirect(true);   // 끝날 때까지 401이 와도 로그인 화면으로 넘어가지 않는다(끝나면 여기서 보낸다)

    // 진행률을 시간에 맞춰 조금씩 올린다(phase가 바뀌면 그 구간으로 넘어간다)
    let phase = 'reset', phaseStart = Date.now();
    const timer = setInterval(() => {
      const t = Date.now() - phaseStart;
      if (phase === 'reset')       setPct(Math.min(35, (t / TASK_MIN_MS) * 35));
      else if (phase === 'reboot') setPct(35 + Math.min(55, (t / cfg.rebootMs) * 55));   // 기준 시간 뒤로는 90%에서 기다린다
      else if (phase === 'ready')  setPct(90 + Math.min(10, (t / TASK_READY_MS) * 10));
    }, 200);
    const fail = (stepName, text) => {
      clearInterval(timer);
      holdSessionRedirect(false);
      setStep(stepName, 'fail');
      $('.fr-bar', modal).classList.add('fail');
      msgEl.textContent = text;
      $('#frProgressSub').textContent = cfg.failSub;
      noteEl.hidden = true;
      $('#frProgressActions').hidden = false;
      return false;
    };

    // 1) 작업
    setStep('reset', 'active');
    msgEl.textContent = cfg.msgTask;
    let res;
    try {
      [res] = await Promise.all([cfg.action(), new Promise((r) => setTimeout(r, TASK_MIN_MS))]);
    } catch {
      return fail('reset', '서버에 연결할 수 없습니다. 설정은 바뀌지 않았을 수 있습니다.');
    }
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      return fail('reset', `${cfg.failPrefix}: ${errText(e.error) ?? `HTTP ${res.status}`}`);
    }
    // 서버가 바뀐 것이 없다고 답하면(rebooting: false) 재부팅을 기다리지 않고 창을 닫는다
    if (cfg.unchangedText) {
      const body = await res.clone().json().catch(() => ({}));
      if (body.rebooting === false) {
        clearInterval(timer);
        holdSessionRedirect(false);
        modal.hidden = true;
        window.alert(cfg.unchangedText);
        return false;
      }
    }
    setStep('reset', 'done', '완료');

    // 2) 재시작(프로그램 재시작 요청) 또는 재부팅(장치가 스스로)
    phase = 'reboot'; phaseStart = Date.now();
    setStep('reboot', 'active');
    msgEl.textContent = cfg.msgWait;
    if (cfg.restart) {
      try {
        const r = await apiFetch('/api/system/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!r.ok) {
          const e = await r.json().catch(() => ({}));
          return fail('reboot', `재시작 실패: ${errText(e.error) ?? `HTTP ${r.status}`} — 위쪽 [재시작] 단추로 다시 시도하세요.`);
        }
      } catch { /* 응답 전에 내려갔을 수 있다 — 아래에서 다시 연결되는지 본다 */ }
    }
    const result = await waitForDevice({ ...cfg.wait, onDown: () => { msgEl.textContent = cfg.msgDown; } });
    if (result !== 'up') return fail('reboot', cfg.msgTimeout ?? '장치가 응답하지 않습니다. 전원과 네트워크를 확인한 뒤 화면을 새로 고치세요.');

    // 3) 다시 연결 — 단계가 넘어가는 것이 보이도록 잠깐 '확인 중'을 보여 준 뒤 완료로 바꾼다
    setStep('reboot', 'done', '완료');
    phase = 'ready'; phaseStart = Date.now();
    setStep('ready', 'active', '확인 중');
    msgEl.textContent = '장치가 다시 켜졌습니다. 연결을 확인하는 중입니다…';
    await new Promise((r) => setTimeout(r, TASK_READY_MS));
    clearInterval(timer);
    setStep('ready', 'done', '연결됨');
    setPct(100);
    $('#frProgressSub').textContent = cfg.doneSub;

    // 화면이 갑자기 바뀌지 않게 5초를 세고 로그인 화면으로 간다
    for (let left = TASK_LEAVE_SEC; left > 0; left--) {
      msgEl.textContent = `곧 로그인 화면으로 이동합니다… ${left}초`;
      await new Promise((r) => setTimeout(r, 1000));
    }
    window.location.replace(cfg.leaveUrl ?? './login.html');
    return true;
  }

  // 공장 초기화: 초기화(서버) → 장치가 스스로 재부팅(응답 뒤 15초 안에 시작) → 다시 연결
  function runFactoryReset() {
    return runDeviceTask({
      kind: 'reset', icon: '✕', title: '공장 초기화',
      stepTask: '설정·데이터 초기화', stepRestart: '장치 재부팅',
      noteHtml: '초기화 뒤 관리자 계정은 <b>admin / admin</b> 입니다.',
      msgTask: '설정과 데이터를 공장 출고 상태로 되돌리는 중입니다…',
      msgWait: '초기화가 끝났습니다. 장치가 재부팅을 시작하기를 기다리는 중입니다…',
      msgDown: '장치를 재부팅하는 중입니다…',
      failPrefix: '초기화 실패', failSub: '공장 초기화를 끝내지 못했습니다.', doneSub: '공장 초기화가 끝났습니다.',
      action: () => apiFetch('/api/maintenance/factory-reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
      restart: false, rebootMs: 40000, wait: { maxSec: 180, assumeDoneSec: 60 },
    });
  }

  // 복원: 백업 내용 적용(서버) → 프로그램 재시작(복원한 내용은 재시작 뒤에 반영된다) → 다시 연결
  function runRestore(restoreId, options) {
    return runDeviceTask({
      kind: 'restore', icon: '↥', title: '전체 파라미터 복원',
      stepTask: '백업 내용 복원', stepRestart: '장치 재시작',
      noteHtml: '복원한 내용은 재시작한 뒤에 적용됩니다. 끝나면 다시 로그인하세요.',
      msgTask: '백업 파일의 내용으로 설정을 되돌리는 중입니다…',
      msgWait: '복원이 끝났습니다. 장치를 재시작하는 중입니다…',
      msgDown: '장치를 재시작하는 중입니다…',
      failPrefix: '복원 실패', failSub: '복원을 끝내지 못했습니다.', doneSub: '복원이 끝났습니다.',
      action: () => apiFetch('/api/maintenance/restore/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restoreId, options }) }),
      restart: true, rebootMs: 10000, wait: { maxSec: 120, assumeDoneSec: 15 },
    });
  }

  $('#frProgressClose')?.addEventListener('click', () => { $('#frProgressModal').hidden = true; });

  // ── 시스템 업데이트(관리자) ──────────────────────────────────────
  // .hex 파일 업로드(POST /api/system/firmware) → 파일 목록 확인 → 적용(POST …/apply) → 장치 재부팅 → 다시 로그인.
  // 업데이트는 부팅 중에 적용되고, 결과는 다시 로그인한 뒤 이 카드의 "마지막 업데이트"에 나온다.
  // 올리기만 하면 아무것도 바뀌지 않는다(취소하거나 다시 올리면 지워진다).
  const FW_APPLIED_KEY = 'swr_fw_applied';   // 적용 뒤 첫 로그인 때 결과를 한 번 알려 주기 위한 표시(main.js가 읽는다)

  function fwShow(state) {   // 'idle' | 'uploading' | 'staged'
    $('#fwIdle').hidden      = state !== 'idle';
    $('#fwUploading').hidden = state !== 'uploading';
    $('#fwStaged').hidden    = state !== 'staged';
  }
  function fwMsg(text = null) {
    const el = $('#fwMsg');
    el.hidden = !text;
    el.textContent = text ?? '';
  }
  function fwRenderStaged(staged) {
    const files = staged?.files ?? [];
    $('#fwStagedMeta').textContent = `${files.length}개 · ${fmtBytes(staged?.totalBytes ?? files.reduce((n, f) => n + (f.size ?? 0), 0))}`;
    $('#fwFiles').innerHTML = files.map((f) => `<li><span>${esc(f.name)}</span><em>${fmtBytes(f.size)}</em></li>`).join('');
    fwShow('staged');
  }

  async function loadFirmware() {
    if (!Session.can('admin') || !$('#fwCard')) return;
    try {
      const res = await apiFetch('/api/system/firmware');
      if (!res.ok) return;   // 이 기능이 없는 예전 백엔드 — 카드는 빈 값 그대로
      const d = await res.json();
      const b = d.build ?? {};
      $('#fwVersion').innerHTML = `${esc(versionLabel(b) || b.version || '—')}${b.buildCommit ? ` <small>${esc(buildLabel(b))}</small>` : ''}`;
      const last = d.lastResult, lastEl = $('#fwLast');
      lastEl.innerHTML = last ? `${esc(fwResultText(last))}${last.detail ? ` <small>${esc(last.detail)}</small>` : ''} <small>${esc(last.time ?? '')}</small>` : '없음';
      lastEl.classList.toggle('bad', !!last && !FW_RESULT[last.result]?.ok);
      $('#fwLogBox').hidden = !d.log;
      $('#fwLog').textContent = d.log ?? '';
      const supported = d.updateSupported !== false;
      $('#fwUnsupported').hidden = supported;
      $('#fwBox').classList.toggle('disabled', !supported);
      if ($('#fwUploading').hidden) { if (d.staged) fwRenderStaged(d.staged); else fwShow('idle'); }
    } catch { /* 연결 끊김 — 상단 바가 알린다 */ }
  }

  // 파일이 수십 MB일 수 있어 진행률이 보이도록 XMLHttpRequest로 올린다(fetch는 올리는 진행률을 알려 주지 않는다)
  function uploadFirmware(file) {
    fwMsg();
    if (!/\.hex$/i.test(file.name)) { fwMsg('.hex 파일만 올릴 수 있습니다.'); return; }
    $('#fwUpName').textContent = `${file.name} (${fmtBytes(file.size)})`;
    const setPct = (p) => { $('#fwUpPct').textContent = `${p}%`; $('#fwUpFill').style.width = `${p}%`; };
    setPct(0);
    fwShow('uploading');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/system/firmware`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) setPct(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* 웹 서버가 JSON이 아닌 오류를 준 경우(413 등) */ }
      if (xhr.status === 401) { onSessionExpired(); return; }
      if (xhr.status >= 200 && xhr.status < 300) { fwRenderStaged(body); return; }
      fwShow('idle');
      fwMsg(`올리지 못했습니다: ${errText(body.error) ?? (xhr.status === 413 ? '업데이트 파일이 너무 큽니다(최대 64 MB).' : `HTTP ${xhr.status}`)}`);
    };
    xhr.onerror = () => { fwShow('idle'); fwMsg('올리는 중 연결이 끊겼습니다. 다시 시도하세요.'); };
    xhr.send(file);
  }

  // 적용: 적용 표시(서버) → 장치가 스스로 재부팅하며 업데이트 → 다시 연결
  function runFirmwareApply() {
    return runDeviceTask({
      kind: 'network', icon: '⇪', title: '시스템 업데이트',
      stepTask: '업데이트 준비', stepRestart: '재부팅·업데이트 적용',
      msgTask: '업데이트를 적용하도록 준비하는 중입니다…',
      msgWait: '준비가 끝났습니다. 장치가 재부팅을 시작하기를 기다리는 중입니다…',
      msgDown: '장치를 재부팅하며 업데이트를 적용하는 중입니다…',
      failPrefix: '업데이트 실패', failSub: '업데이트를 끝내지 못했습니다.', doneSub: '장치가 다시 켜졌습니다.',
      action: async () => {
        const res = await apiFetch('/api/system/firmware/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (res.ok) { try { localStorage.setItem(FW_APPLIED_KEY, '1'); } catch { /* 저장을 못 해도 진행 */ } }
        return res;
      },
      // 스크립트는 최대 10분까지 돌 수 있다 — 재부팅 40초 + 실행 시간을 넉넉히 기다린다
      restart: false, rebootMs: 45000, wait: { maxSec: 720, assumeDoneSec: 60 },
    });
  }

  $('#fwFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) uploadFirmware(file);
  });
  const fwDrop = $('#fwIdle');
  fwDrop?.addEventListener('dragover', (e) => { e.preventDefault(); fwDrop.classList.add('drag-over'); });
  fwDrop?.addEventListener('dragleave', () => fwDrop.classList.remove('drag-over'));
  fwDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    fwDrop.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadFirmware(file);
  });
  $('#fwCancelBtn')?.addEventListener('click', async () => {
    fwMsg();
    try {
      const res = await apiFetch('/api/system/firmware', { method: 'DELETE' });
      if (!res.ok) { const e = await res.json().catch(() => ({})); fwMsg(`취소하지 못했습니다: ${errText(e.error) ?? `HTTP ${res.status}`}`); return; }
      fwShow('idle');
    } catch { fwMsg('서버에 연결할 수 없습니다. 다시 시도하세요.'); }
  });
  $('#fwApplyBtn')?.addEventListener('click', () => {
    if (!window.confirm('장치가 재부팅되고 업데이트가 적용됩니다.\n약 1분 동안 데이터 수집과 화면 접속이 끊깁니다. 진행하는 동안 전원을 끄지 마세요.\n\n계속하시겠습니까?')) return;
    runFirmwareApply();
  });

  // ── 포트 주소 설정(관리자) ───────────────────────────────────────
  // 포트 카드의 [주소 설정] → 입력 창 → PUT /api/system/network(그 포트 하나만 보냄) → 장치 재부팅 → 다시 연결.
  // 한 번에 한 포트만 바꾼다 — 주소를 잘못 넣어도 다른 포트로 접속해 고칠 수 있게.
  // 접속 중인 포트를 바꾸면 새 주소가 열리는지 확인한 뒤 새 주소의 로그인 화면으로 간다.
  const NET_DEFAULTS = {
    field:   { ipAddress: '192.168.0.150', prefixLength: 24, gateway: '192.168.0.1', dns: ['8.8.8.8'] },
    service: { ipAddress: '192.168.1.150', prefixLength: 24, gateway: '', dns: [] },
  };
  let _netEditRole = null;
  // 포트의 저장된 설정(configured). 없으면 실제 상태 값 — 케이블이 빠져 실제 주소가 비어 있어도 설정은 보이게
  const netCfg = (pt) => (pt ? { role: pt.role, ...(pt.configured ?? pt) } : null);

  // IPv4 글자 → 32비트 수(틀리면 null)
  function ipToInt(text) {
    const m = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(String(text).trim());   // 앞자리 0은 서버가 받지 않는다
    if (!m) return null;
    const p = m.slice(1).map(Number);
    return p.some((n) => n > 255) ? null : ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
  }
  const prefixMask = (len) => (len === 0 ? 0 : (0xFFFFFFFF << (32 - len)) >>> 0);
  const intToIp = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
  const netOf = (ip, len) => (ip & prefixMask(len)) >>> 0;

  // 입력 검사 — 서버도 같은 것을 거절한다. 문제가 있으면 안내 글자, 없으면 null
  function checkNetAddr(v, other) {
    const ip = ipToInt(v.ipAddress);
    if (ip === null) return 'IP 주소 형식이 올바르지 않습니다(예: 192.168.0.150).';
    const first = ip >>> 24;
    if (first === 0 || first === 127 || first >= 224 || (first === 169 && ((ip >>> 16) & 255) === 254))
      return '이 IP 주소는 쓸 수 없습니다.';
    const mask = prefixMask(v.prefixLength), net = netOf(ip, v.prefixLength);
    if (ip === net || ip === ((net | ~mask) >>> 0)) return 'IP 주소가 그 대역의 네트워크 주소나 브로드캐스트 주소입니다.';
    if (v.gateway) {
      const gw = ipToInt(v.gateway);
      if (gw === null) return '게이트웨이 형식이 올바르지 않습니다.';
      if (netOf(gw, v.prefixLength) !== net || gw === net || gw === ((net | ~mask) >>> 0)) return '게이트웨이가 이 포트의 대역 밖에 있습니다.';
      if (gw === ip) return '게이트웨이가 IP 주소와 같습니다.';
      if (other?.gateway) return '게이트웨이는 한 포트에만 둘 수 있습니다.';
    }
    if (v.dns.some((d) => ipToInt(d) === null)) return 'DNS 형식이 올바르지 않습니다.';
    const oip = other?.ipAddress ? ipToInt(other.ipAddress) : null;
    if (oip !== null && other.prefixLength > 0) {
      const len = Math.min(v.prefixLength, other.prefixLength);   // 더 넓은 쪽 기준으로 겹치는지 본다
      if (netOf(ip, len) === netOf(oip, len)) return `${PORT_ROLE[other.role]?.name ?? '다른 포트'}와 대역이 겹칩니다. 두 포트는 서로 다른 대역이어야 합니다.`;
    }
    return null;
  }

  function fillNetAddr(v) {
    $('#netAddrIp').value = v.ipAddress ?? '';
    $('#netAddrPrefix').value = String(v.prefixLength > 0 ? v.prefixLength : 24);
    $('#netAddrGw').value = v.gateway ?? '';
    const dns = Array.isArray(v.dns) ? v.dns : [];
    $('#netAddrDns1').value = dns[0] ?? '';
    $('#netAddrDns2').value = dns[1] ?? '';
  }
  function readNetAddr() {
    return {
      ipAddress: $('#netAddrIp').value.trim(),
      prefixLength: Number($('#netAddrPrefix').value),
      gateway: $('#netAddrGw').value.trim(),
      dns: [$('#netAddrDns1').value.trim(), $('#netAddrDns2').value.trim()].filter(Boolean),
    };
  }

  function openNetAddr(role) {
    const pt = _ports.find((x) => x.role === role);
    if (!pt) return;
    _netEditRole = role;
    const other = netCfg(_ports.find((x) => x.role !== role));
    const sel = $('#netAddrPrefix');
    if (!sel.options.length) {
      for (let len = 30; len >= 8; len--) sel.add(new Option(`${intToIp(prefixMask(len))}  (/${len})`, String(len)));
    }
    $('#netAddrTitle').textContent = `${PORT_ROLE[role]?.name ?? role} 주소 설정`;
    fillNetAddr(netCfg(pt));
    // 게이트웨이는 한 포트에만 — 다른 포트에 있으면 이 칸은 잠근다
    const gwLocked = !!other?.gateway;
    $('#netAddrGw').disabled = gwLocked;
    if (gwLocked) $('#netAddrGw').value = '';
    $('#netAddrGwNote').textContent = gwLocked ? `${PORT_ROLE[other.role]?.name ?? '다른 포트'}에 있어 여기에는 둘 수 없습니다` : '';
    _netNotice = _requestPort === role
      ? '지금 접속 중인 포트입니다. 저장하면 장치가 재부팅되고, 새 주소로 다시 접속해야 합니다.'
      : '저장하면 장치가 재부팅되고 약 1분 동안 데이터 수집이 멈춥니다.';
    setNetMsg();
    $('#netAddrModal').hidden = false;
    $('#netAddrIp').focus();
  }
  // 창 아래 한 줄: 평소에는 재부팅 안내, 입력에 문제가 있으면 그 문구(빨간색)로 바꾼다. 값을 고치면 안내로 돌아온다
  let _netNotice = '';
  function setNetMsg(errorText = null) {
    const el = $('#netAddrMsg');
    el.textContent = errorText ?? _netNotice;
    el.classList.toggle('error', errorText != null);
  }
  const closeNetAddr = () => { $('#netAddrModal').hidden = true; _netEditRole = null; };

  // 저장: 포트 주소 저장(서버) → 장치가 스스로 재부팅 → 다시 연결
  function runNetAddr(role, v) {
    const moved = _requestPort === role && v.ipAddress !== location.hostname;   // 접속 중인 주소가 바뀐다
    const base = moved ? `${location.protocol}//${v.ipAddress}${location.port ? `:${location.port}` : ''}` : null;
    return runDeviceTask({
      kind: 'network', icon: '⇄', title: `${PORT_ROLE[role]?.name ?? role} 주소 변경`,
      stepTask: '주소 저장', stepRestart: '장치 재부팅',
      noteHtml: moved ? `새 주소는 <b>${esc(base)}</b> 입니다.` : '재부팅 뒤에는 다시 로그인하세요.',
      msgTask: '새 주소를 저장하는 중입니다…',
      msgWait: '저장했습니다. 장치가 재부팅을 시작하기를 기다리는 중입니다…',
      msgDown: '장치를 재부팅하는 중입니다…',
      msgTimeout: moved ? `새 주소로 연결되지 않습니다. 이 PC의 네트워크 설정을 새 대역에 맞춘 뒤 ${base} 로 접속하세요.` : null,
      unchangedText: '바뀐 내용이 없어 저장하지 않았습니다.',
      failPrefix: '주소 변경 실패', failSub: moved ? '새 주소로 다시 연결하지 못했습니다.' : '주소 변경을 끝내지 못했습니다.', doneSub: '주소를 바꿨습니다.',
      action: () => apiFetch('/api/system/network', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ports: [{ role, ...v }] }) }),
      restart: false, rebootMs: 40000, wait: { maxSec: 180, assumeDoneSec: 60, base },
      leaveUrl: moved ? `${base}/login.html` : null,
    });
  }

  $('#netPorts')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-net-edit]');
    if (btn) openNetAddr(btn.dataset.netEdit);
  });
  $('#netAddrModal')?.addEventListener('input', () => setNetMsg());   // 값을 고치면 오류 문구를 지우고 안내로
  $('#netAddrClose')?.addEventListener('click', closeNetAddr);
  $('#netAddrCancel')?.addEventListener('click', closeNetAddr);
  $('#netAddrDefault')?.addEventListener('click', () => {
    const d = NET_DEFAULTS[_netEditRole];
    if (!d) return;
    const gwLocked = $('#netAddrGw').disabled;
    fillNetAddr({ ...d, gateway: gwLocked ? '' : d.gateway });
    setNetMsg();
  });
  $('#netAddrSave')?.addEventListener('click', () => {
    const role = _netEditRole;
    const pt = _ports.find((x) => x.role === role);
    if (!pt) return;
    const v = readNetAddr();
    const show = (text) => setNetMsg(text);
    const problem = checkNetAddr(v, netCfg(_ports.find((x) => x.role !== role)));
    if (problem) { show(problem); return; }
    const cur = netCfg(pt);
    const same = v.ipAddress === cur.ipAddress && v.prefixLength === cur.prefixLength && v.gateway === (cur.gateway ?? '')
      && v.dns.join(',') === (Array.isArray(cur.dns) ? cur.dns : []).join(',');
    if (same) { show('바뀐 내용이 없습니다.'); return; }
    const name = PORT_ROLE[role]?.name ?? role;
    const moved = _requestPort === role && v.ipAddress !== location.hostname;
    if (!window.confirm(`${name}의 주소를 ${v.ipAddress} / ${v.prefixLength}(으)로 바꿉니다.\n장치가 재부팅되고 약 1분 동안 데이터 수집과 화면 접속이 끊깁니다.`
      + (moved ? `\n\n지금 접속 중인 포트입니다. 재부팅 뒤에는 http://${v.ipAddress} 로 접속해야 합니다.` : '') + '\n\n계속하시겠습니까?')) return;
    closeNetAddr();
    runNetAddr(role, v);
  });

  // ── 트렌드 설정 ──────────────────────────────────────────────────

  async function loadTrendConfig() {
    const tbodyEl = $('#trendChannelList');
    if (!tbodyEl) return;

    try {
      // 레지스터 목록은 실시간 목록(/api/registers/realtime)이 아니라 장비별 레지스터 설정에서
      // 만든다 — 실시간 목록은 폴링을 한 번도 시작하지 않으면 비어 있어, 그 상태로 저장하면
      // 채널이 사라질 수 있다(백엔드 권고, api-changelog 2026-10-15 2차).
      const [devRes, cfgRes] = await Promise.all([
        apiFetch('/api/devices'),
        apiFetch('/api/trend/config'),
      ]);

      if (!devRes.ok || !cfgRes.ok) throw new Error('로드 실패');

      const devData = await devRes.json();
      const cfg     = await cfgRes.json();
      const devList = devData.devices ?? [];
      const regLists = await Promise.all(devList.map((d) =>
        apiFetch(`/api/devices/${d.id}/registers`)
          .then((r) => { if (!r.ok) throw new Error('로드 실패'); return r.json(); })));
      // 실시간 목록과 같은 모양으로 맞춘다(id = 통합주소)
      const regData = {
        registers: regLists.flatMap((rl, i) => (rl.registers ?? [])
          .filter((r) => r.unifiedAddress != null)
          .map((r) => ({
            id: r.unifiedAddress,
            registerId: r.id,
            deviceId: devList[i].id,
            localAddress: r.localAddress,
            displayName: r.displayName,
            tagName: r.tagName,
            unit: r.unit,
            scale: r.scale,
            isSigned: r.isSigned,
          }))),
      };

      // 디바이스 맵 (id → device)
      const devMap = {};
      (devData.devices ?? []).forEach((d) => { devMap[d.id] = d; });

      // 샘플 간격 라디오
      const radio = $(`input[name="trendInterval"][value="${cfg.sampleIntervalSec ?? 10}"]`);
      if (radio) radio.checked = true;

      // 레지스터 맵 / 기존 트렌드 채널 맵 저장 (PUT 시 참조)
      _trendRegMap   = {};
      _trendCfgChMap = {};

      (regData.registers ?? []).forEach((r) => { _trendRegMap[r.id] = r; });
      (cfg.channels ?? []).forEach((ch) => { _trendCfgChMap[ch.regId] = ch; });

      // 채널 테이블 상태 초기화 (페이지네이션은 클라이언트 측에서 처리)
      _trendRegistersAll = (regData.registers ?? []).slice().sort((a, b) => a.id - b.id);
      _trendDevMap       = devMap;
      _trendCheckedSet   = new Set((cfg.channels ?? []).map((ch) => ch.regId));
      _trendTagMap       = new Map((cfg.channels ?? []).filter((ch) => !isOldDefaultTag(ch.tag)).map((ch) => [ch.regId, ch.tag]));
      _trendPage         = 1;

      renderChannelPage();

    } catch (err) {
      tbodyEl.innerHTML = `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px 0;">불러오기 실패: ${esc(err.message)}</td></tr>`;
    }
  }

  // 트렌드 태그 기본값: 레지스터 태그명(15자까지). 태그는 파일에 Latin-1로 적히므로
  // 한글이 섞인 레지스터 이름(displayName)은 쓰지 않는다.
  function trendDefaultTag(r) { return String(r.tagName ?? '').trim().substring(0, 15); }
  // 예전 기본 태그(CH_01 등)는 채널 번호와 겹치므로 "태그 없음"으로 보고 새 기본값으로 바꾼다.
  function isOldDefaultTag(tag) { return /^CH_\d{2}$/.test(tag ?? ''); }

  // 현재 페이지(_trendPage)의 레지스터만 tbody에 그린다. 체크/태그 상태는
  // _trendCheckedSet/_trendTagMap에 보관되므로 페이지를 넘겨도 유지된다.
  function renderChannelPage() {
    const tbodyEl = $('#trendChannelList');
    const countEl = $('#trendChannelCount');
    if (!tbodyEl) return;

    const registers = _trendRegistersAll;
    if (registers.length === 0) {
      tbodyEl.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px 0;">등록된 레지스터가 없습니다.</td></tr>';
      updateChannelCount(countEl, 0);
      renderTrendPagination(1);
      const pageInfoEl = $('#trendPageInfo');
      if (pageInfoEl) pageInfoEl.textContent = '';
      return;
    }

    const totalPages = Math.max(1, Math.ceil(registers.length / TREND_PAGE_SIZE));
    _trendPage = Math.min(Math.max(1, _trendPage), totalPages);

    // 채널 번호(CH01~CH16)는 체크된 레지스터를 목록 순서로 센 순번 — 페이지와 무관하게
    // 전체 목록 기준. 트렌드 파일의 채널 순서와 같다(trends.js 카드의 CHnn과 일치).
    const slotIndexByRegId = new Map();
    let slot = 0;
    registers.forEach((r) => { if (_trendCheckedSet.has(r.id)) slotIndexByRegId.set(r.id, ++slot); });

    const start         = (_trendPage - 1) * TREND_PAGE_SIZE;
    const pageRegisters = registers.slice(start, start + TREND_PAGE_SIZE);

    tbodyEl.innerHTML = '';
    pageRegisters.forEach((r) => {
      const unifiedAddr = r.id;
      const isActive    = _trendCheckedSet.has(unifiedAddr);

      const addrStr  = `4${String(unifiedAddr).padStart(4, '0')}`;
      const dev      = _trendDevMap[r.deviceId] ?? {};
      const devName  = (dev.displayName || dev.name || `장치 ${r.deviceId}`) + (dev.enabled === false ? ' (비활성)' : '');
      const regName  = r.displayName || r.tagName || '—';

      const defaultTag = trendDefaultTag(r);
      const tagValue   = _trendTagMap.get(unifiedAddr) || (isActive ? defaultTag : '');
      const chNo       = isActive ? `CH${String(slotIndexByRegId.get(unifiedAddr)).padStart(2, '0')}` : '';

      const tr = document.createElement('tr');
      tr.innerHTML =
        `<td class="col-check"><input type="checkbox" value="${unifiedAddr}"${isActive ? ' checked' : ''}></td>` +
        `<td class="col-addr">${addrStr}</td>` +
        `<td class="col-devname">${esc(devName)}</td>` +
        `<td class="col-devaddr">${r.localAddress}</td>` +
        `<td class="col-regname">${esc(regName)}</td>` +
        `<td class="col-ch">${chNo}</td>` +
        `<td class="col-tag">` +
          `<input class="trend-tag-input" type="text" maxlength="15" ` +
            `placeholder="${esc(defaultTag)}" ` +
            `value="${esc(tagValue)}"${!isActive ? ' disabled' : ''}>` +
        `</td>`;

      const cb       = tr.querySelector('input[type="checkbox"]');
      const tagInput = tr.querySelector('.trend-tag-input');

      cb.addEventListener('change', (e) => {
        if (e.target.checked && _trendCheckedSet.size >= 16) {
          e.target.checked = false;
          showMsg('최대 16개 채널까지 선택 가능합니다.', 'error');
          return;
        }
        if (e.target.checked) {
          _trendCheckedSet.add(unifiedAddr);
        } else {
          _trendCheckedSet.delete(unifiedAddr);
        }
        renderChannelPage();   // 채널 번호가 뒤 줄까지 바뀌므로 페이지를 다시 그린다
      });

      tagInput.addEventListener('input', () => { _trendTagMap.set(unifiedAddr, tagInput.value); });

      tbodyEl.appendChild(tr);
    });

    updateChannelCount(countEl, _trendCheckedSet.size);
    syncSelectAll();
    renderTrendPagination(totalPages);

    const pageInfoEl = $('#trendPageInfo');
    if (pageInfoEl) {
      const endNum = start + pageRegisters.length;
      pageInfoEl.textContent = `${start + 1}–${endNum} / 전체 ${registers.length}개`;
    }

    updateTrendGuards();
  }

  // logs.js의 페이지네이션 렌더링 방식을 그대로 따른다(‹ 1 … n › + 생략 부호).
  function renderTrendPagination(totalPages) {
    const pagination = $('#trendPagination');
    if (!pagination) return;
    pagination.innerHTML = '';

    function makeBtn(label, page, active = false, disabled = false) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      if (active) btn.classList.add('active');
      btn.disabled = disabled;
      if (!disabled) btn.addEventListener('click', () => {
        _trendPage = page;
        renderChannelPage();
      });
      return btn;
    }

    function makeEllipsis() {
      const sp = document.createElement('span');
      sp.className = 'page-ellipsis';
      sp.textContent = '…';
      return sp;
    }

    pagination.appendChild(makeBtn('‹', _trendPage - 1, false, _trendPage <= 1));
    trendPageRange(_trendPage, totalPages).forEach((p) =>
      pagination.appendChild(p === '…' ? makeEllipsis() : makeBtn(p, p, p === _trendPage))
    );
    pagination.appendChild(makeBtn('›', _trendPage + 1, false, _trendPage >= totalPages));
  }

  function trendPageRange(cur, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    if (cur <= 4)         return [1, 2, 3, 4, 5, '…', total];
    if (cur >= total - 3) return [1, '…', total - 4, total - 3, total - 2, total - 1, total];
    return [1, '…', cur - 1, cur, cur + 1, '…', total];
  }

  // 전체 선택은 페이지 단위가 아니라 전체 레지스터 기준(최대 16개)으로 동작한다.
  $('#trendSelectAll')?.addEventListener('change', (e) => {
    // 16개(또는 전체)가 다 차 있으면 전체 해제, 아니면 지금 선택은 두고 앞에서부터 16개까지 채운다.
    if (_trendCheckedSet.size >= trendFullCount()) {
      _trendCheckedSet.clear();
    } else {
      for (const r of _trendRegistersAll) {
        if (_trendCheckedSet.size >= 16) break;
        _trendCheckedSet.add(r.id);
      }
    }
    renderChannelPage();
  });

  function syncSelectAll() {
    const selectAllCb = $('#trendSelectAll');
    if (!selectAllCb) return;

    const full    = trendFullCount();
    const checked = _trendCheckedSet.size;

    selectAllCb.indeterminate = checked > 0 && checked < full;
    selectAllCb.checked       = full > 0 && checked >= full;
  }

  // 더 고를 수 없는 개수: 채널 한도 16개 또는 레지스터 전체 수
  function trendFullCount() { return Math.min(16, _trendRegistersAll.length); }

  function updateChannelCount(countEl, n) {
    if (countEl) countEl.textContent = `(${n} / 16)`;
  }

  // ── 트렌드 설정 PUT 실행 ─────────────────────────────────────────
  async function applyTrendConfig(sampleIntervalSec, channels) {
    const btn = $('#trendApplyBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/trend/config', {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ sampleIntervalSec, channels }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(errText(e.error) ?? `HTTP ${res.status}`);
      }

      const saved = await res.json();

      _trendCfgChMap = {};
      _trendTagMap   = new Map();
      (saved.channels ?? []).forEach((ch) => {
        _trendCfgChMap[ch.regId] = ch;
        if (!isOldDefaultTag(ch.tag)) _trendTagMap.set(ch.regId, ch.tag);
      });
      renderChannelPage();
      showMsg('트렌드 설정이 저장되었습니다.');
    } catch (err) {
      showMsg(`저장 실패: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = _recordingActive;
    }
  }

  // ── 적용 버튼 ────────────────────────────────────────────────────
  // 파일 기반 기록은 채널 구성을 바꿔도 기존 파일(자체 헤더 보유)에 영향이 없으므로,
  // 과거 DB 방식처럼 "채널 변경 시 데이터 전체 삭제" 경고/확인 절차가 필요 없다.
  const trendApplyBtn = $('#trendApplyBtn');
  if (trendApplyBtn) {
    trendApplyBtn.addEventListener('click', async () => {
      if (_recordingActive) return;
      const sampleIntervalSec = parseInt($('input[name="trendInterval"]:checked')?.value ?? '10', 10);

      const channels = [];
      let slotIdx = 0;
      _trendRegistersAll.forEach((r) => {
        if (!_trendCheckedSet.has(r.id)) return;
        slotIdx++;
        const regId = r.id;
        const reg   = _trendRegMap[regId]   ?? {};
        const prev  = _trendCfgChMap[regId] ?? {};
        const tag   = (_trendTagMap.get(regId)?.trim() || trendDefaultTag(r) || `CH${String(slotIdx).padStart(2, '0')}`).substring(0, 15);
        channels.push({
          regId,
          tag,
          name:     reg.displayName || reg.tagName || String(regId),
          unit:     reg.unit     ?? '',
          scale:    reg.scale    ?? 1.0,
          isSigned: reg.isSigned ?? prev.isSigned ?? false,   // 레지스터의 부호 설정을 따른다
          minValue: prev.minValue ?? 0,
          maxValue: prev.maxValue ?? 65535,
        });
      });

      if (!window.confirm('트렌드 설정을 저장합니다. 계속하시겠습니까?')) return;
      await applyTrendConfig(sampleIntervalSec, channels);
    });
  }

  // ── 트렌드 기록 파일 전체 삭제 ────────────────────────────────────
  $('#trendDeleteAllBtn')?.addEventListener('click', () => {
    if (_recordingActive) return;
    const modal = $('#trendDeleteAllModal');
    if (modal) modal.hidden = false;
  });

  $('#trendDeleteAllModalClose')?.addEventListener('click', () => { $('#trendDeleteAllModal').hidden = true; });
  $('#trendDeleteAllModalCancel')?.addEventListener('click', () => { $('#trendDeleteAllModal').hidden = true; });
  $('#trendDeleteAllModal')?.addEventListener('click', (e) => {
    if (e.target === $('#trendDeleteAllModal')) $('#trendDeleteAllModal').hidden = true;
  });

  $('#trendDeleteAllModalConfirm')?.addEventListener('click', async () => {
    const confirmBtn = $('#trendDeleteAllModalConfirm');
    if (confirmBtn) confirmBtn.disabled = true;
    showBusy(); // 파일 개수에 따라 삭제가 순간적으로 끝날 수 있어 최소 노출 시간을 둔다
    const minDelay = new Promise((r) => setTimeout(r, 800));
    try {
      const [deletedCount] = await Promise.all([
        (async () => {
          const res = await apiFetch('/api/tfile/files');
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data  = await res.json();
          const files = data.files ?? [];

          for (const f of files) {
            const r = await apiFetch(`/api/tfile/files/${encodeURIComponent(f.filename)}`, { method: 'DELETE' });
            if (!r.ok) throw new Error(`${f.filename} 삭제 실패`);
          }
          return files.length;
        })(),
        minDelay,
      ]);

      $('#trendDeleteAllModal').hidden = true;
      showMsg(`기록 파일 ${deletedCount}개가 삭제되었습니다.`);
    } catch (err) {
      showMsg(`전체 삭제 실패: ${err.message}`, 'error');
    } finally {
      hideBusy();
      if (confirmBtn) confirmBtn.disabled = false;
    }
  });

  // ── 초기 실행 ────────────────────────────────────────────────────
  switchTab(currentTab);

  loadConfig();
  loadPorts();
  // 네트워크 탭을 보는 동안 5초마다 — 케이블 연결 상태가 바로 보이게
  const portsTimer = setInterval(() => { if (currentTab === 'settings') loadPorts(); }, 5000);
  loadSystemInfo();
  loadFirmware();
  loadLanguageSetting();
  loadCurrentUserRole();
  loadSystemResources();
  const sysResourcesTimer = setInterval(loadSystemResources, 8000);
  loadSystemTime();
  loadRecordingGuardState();
  const recordingGuardTimer = setInterval(loadRecordingGuardState, 8000);
  loadTrendConfig();

  // ── 페이지 전환 시 타이머/구독 정리 ────────────────────────────────
  // main.js가 loadPage()를 다시 부를 때마다(언어 전환으로 같은 페이지를 재로드하는
  // 경우 포함) 'spa:beforeload'가 발생하므로 그 시점에 무조건 정리한다.
  window.addEventListener('spa:beforeload', () => {
    clearInterval(sysResourcesTimer);
    clearInterval(recordingGuardTimer);
    clearInterval(portsTimer);
    unsubApplyPollWarning();
    unsubFactoryResetPoll();
    window.removeEventListener('hashchange', onHashChangeTab);
  }, { once: true });
})();
