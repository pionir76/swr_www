// ── 환경 설정 ──────────────────────────────────────────────────────────────
//
// [개발 환경] 백엔드·프론트·웹테스트를 동일 PC에서 진행하는 경우
//   - 백엔드(swr) : 로컬 포트 8080에서 실행
//   - 프론트(Live Server) : 포트 5500에서 실행
//   - swr가 CORS 헤더(Access-Control-Allow-Origin: *)를 직접 반환하므로
//     별도 프록시(dev-server.py) 없이 기기 주소(8080)를 직접 호출한다.
//
// [배포 환경] 빌드된 파일을 기기(192.168.0.150)에 배포하는 경우
//   - 기기의 lighttpd(80) → mod_proxy → swr(8080) 로 자동 중계
//   - 같은 오리진이므로 CORS 불필요, API_BASE = "" (상대 경로)
//   - deploy.py 실행 시 이 파일의 API_BASE가 자동으로 "" 로 패치됨
//
// ── 전환 방법 ──────────────────────────────────────────────────────────────
//   개발 → 배포 : deploy.py 실행 (자동 패치, 수동 수정 불필요)
//   배포 → 개발 : 아래 DEV_API_BASE 값 확인 (기기 IP:포트)
//
const DEV_API_BASE = "http://192.168.0.150:8080"; // swr 직접 호출 (CORS 헤더 포함)

const API_BASE = location.hostname === "192.168.0.150" ? "" : DEV_API_BASE;


// ── 인증 토큰 저장 ──────────────────────────────────────────────────────────────
// 백엔드는 쿠키가 아닌 Bearer 토큰 방식. /api/login, /api/logout 을 제외한
// 모든 API는 Authorization: Bearer <token> 헤더가 없으면 401을 반환한다.

const TOKEN_KEY = "smartroute_token";
const USER_KEY  = "smartroute_username";

function getToken()      { return localStorage.getItem(TOKEN_KEY); }
function setToken(t)     { localStorage.setItem(TOKEN_KEY, t); }
function getUsername()   { return localStorage.getItem(USER_KEY); }
function setUsername(u)  { localStorage.setItem(USER_KEY, u); }
function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

// 토큰을 자동으로 Authorization 헤더에 넣어주는 fetch 래퍼.
// 페이지별 js (dashboard.js, devices.js 등)에서 API 호출 시 이 함수를 사용한다.
//
// 사용 중 세션이 만료되면(토큰을 보냈는데 401) 로그인 화면으로 보낸다 — 화면마다
// 401을 따로 처리하지 않아도 되게 여기 한 곳에서. 세션 확인(/api/session)은
// 페이지 시작 시 main.js·login.js가 직접 판단하므로 제외한다.
const SESSION_EXEMPT = ["/api/login", "/api/logout", "/api/session"];
const isSessionExempt = (path) => SESSION_EXEMPT.some((p) => path.startsWith(p));
let _sessionExpired = false;
let _waitingRestart = false;   // 재시작·재부팅을 기다리는 동안 true(waitForDevice, holdSessionRedirect)
// 진행 창처럼 끝까지 보여 줘야 하는 작업이 시작할 때 켜고, 실패해서 화면에 남을 때 끈다
function holdSessionRedirect(on) { _waitingRestart = !!on; }

async function apiFetch(path, options = {}) {
  const token   = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401 && token && !isSessionExempt(path)) {
    // 동시 로그인 제한(최대 4)으로 다른 로그인에 밀려난 경우는 문구로 구분해 로그인 화면에서 따로 안내한다
    const e = await res.clone().json().catch(() => ({}));
    onSessionExpired(/newer login/i.test(e?.error ?? '') ? 'kicked' : '1');
  }
  return res;
}

function onSessionExpired(reason = '1') {
  // 재시작·재부팅을 기다리는 중에는 넘어가지 않는다 — 장치가 다시 켜지면 예전 세션이 모두 끝나 있어
  // 상단 바·하단 바의 주기 요청이 401을 받는데, 그때 바로 로그인 화면으로 가면 진행 창이 끝까지 보이지 않는다.
  // (기다리는 쪽이 끝나면 스스로 로그인 화면으로 보낸다)
  if (_waitingRestart) return;
  if (_sessionExpired) return;   // 동시에 여러 요청이 401을 받아도 한 번만
  _sessionExpired = true;
  clearAuth();
  window.location.replace(`./login.html?expired=${reason}`);
}

// ── 로그인한 사용자의 역할 ──────────────────────────────────────────────────────
// main.js가 세션 확인(GET /api/session) 때 한 번 채운다. 화면은 두 가지 방법으로 쓴다.
//   - HTML 속성: data-perm="manager|admin" → 권한이 없으면 숨김,
//                data-perm-lock="manager|admin" → 권한이 없으면 흐리게 하고 조작을 막음
//     (style.css의 body[data-role] 규칙이 처리 — 나중에 그려지는 요소에도 그대로 적용)
//   - 코드: Session.can('manager') / Session.can('admin')
// 최종 판단은 서버(403)가 한다. 권한표는 referencs/api-spec.md.
const Session = {
  role: null,   // 'admin' | 'manager' | 'user' | null(확인 전)
  set(role) {
    this.role = (role ?? '').toLowerCase() || null;
    document.body.dataset.role = this.role ?? '';
  },
  can(min) {
    return min === 'admin' ? this.role === 'admin' : (this.role === 'admin' || this.role === 'manager');
  },
};

// ── 버전·빌드 표기 ─────────────────────────────────────────────────────────────
// GET /api/system/info의 info로 만든다(사이드바 아래, 시스템 설정 → 시스템 정보).
// buildTime은 UTC(끝에 Z)라 브라우저 현지 시각으로 바꿔 보여 준다.
function versionLabel(info) {
  // 버전 2자리 + 리비전 3자리: ver 1, rev 0 → V01R000
  return info?.ver != null ? `V${String(info.ver).padStart(2, '0')}R${String(info.rev ?? 0).padStart(3, '0')}` : '';
}
// 빌드 시각(UTC) → 현지 "YYYY-MM-DD HH:mm". 값이 없거나 틀리면 null
function buildTimeLabel(info) {
  const d = info?.buildTime ? new Date(info.buildTime) : null;
  if (!d || isNaN(d)) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function buildLabel(info) {
  if (!info?.buildCommit) return null;
  const t = buildTimeLabel(info);
  return t ? `${info.buildCommit} (${t})` : info.buildCommit;
}

// 펌웨어 업데이트 결과(GET /api/system/firmware의 lastResult.result) → 화면 문구
const FW_RESULT = {
  ok:          { text: '성공', ok: true },
  fail:        { text: '실패', ok: false },
  rebooted:    { text: '적용 중 재부팅됨', ok: true },
  interrupted: { text: '중단됨(전원 차단) — 일부만 적용됐을 수 있습니다', ok: false },
  'no-script': { text: '적용 스크립트 없음', ok: false },
};
const fwResultText = (r) => FW_RESULT[r?.result]?.text ?? r?.result ?? '—';

// 이더넷 포트 이름 — 장치 내부 이름(eth0/eth1)은 보드 배선과 어긋날 수 있어 화면에는 역할로 표시.
// 역할은 앱 설정(/api/config network.interfaces[].role)을 따른다.
const PORT_ROLE = {
  field:   { name: "필드 포트",   desc: "현장 장비 통신용 네트워크" },
  service: { name: "서비스 포트", desc: "서비스 및 유지보수 접속용 네트워크" },
};
const portName = (iface) => PORT_ROLE[iface?.role]?.name ?? iface?.name ?? "—";

// 서버에서 온 글자(장비명·태그명·사용자 이름·로그 메시지 등)를 innerHTML에 넣을 때는 반드시
// 이 함수를 거친다 — `<`가 들어 있어도 화면이 깨지거나 스크립트로 실행되지 않게.
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// ── 서버 오류 문구 → 화면 문구 ─────────────────────────────────────────────────
// 서버는 오류를 { "error": "영어 문구" }로 돌려준다. 화면에 보여 줄 때는 errText()를 거친다.
// 표에 없는 문구는 원문 그대로 보여 준다(숨기는 것보다 낫다). 문구가 없으면 null.
//   사용: showMsg(errText(data.error) ?? `저장 실패 (${res.status})`)
// 포트 주소 오류 문구의 포트 이름(field/service) → 화면 이름
const _portKo = (role) => (role === 'service' ? '서비스 포트' : '필드 포트');
const API_ERRORS = [
  // 펌웨어 업데이트(/api/system/firmware)
  [/^Empty file$/i,                                                        '빈 파일입니다.'],
  [/^Not a tar file/i,                                                     '업데이트 파일 형식이 아닙니다(zip·gzip 파일은 받지 않습니다).'],
  [/^The package must be a flat tar without folders/i,                     '업데이트 파일 안에 폴더가 들어 있습니다. 폴더 없이 만든 파일만 받습니다.'],
  [/^firmware-rst\.sh is missing in the package/i,                         '업데이트 파일에 적용 스크립트(firmware-rst.sh)가 없습니다.'],
  [/^Package larger than (\d+) MB/i,                                       (m) => `업데이트 파일이 너무 큽니다(최대 ${m[1]} MB).`],
  [/^Not enough storage for the package/i,                                 '장치의 저장 공간이 부족해 업데이트 파일을 받을 수 없습니다.'],
  [/^Cannot extract the package/i,                                         '업데이트 파일을 풀지 못했습니다. 파일이 손상됐는지 확인하세요.'],
  [/^No update package uploaded/i,                                         '올려 둔 업데이트 파일이 없습니다.'],
  [/^This image does not support web update/i,                             '이 장치의 이미지는 웹 업데이트를 지원하지 않습니다.'],
  [/^Register limit reached \(max (\d+)\)/i,                              (m) => `레지스터는 전체 최대 ${m[1]}개까지 등록할 수 있습니다.`],
  [/^Device not found$/i,                                                  '장비를 찾을 수 없습니다. 목록을 새로 고친 뒤 다시 시도하세요.'],
  [/^backup has \d+ devices; this device takes at most/i,                  '허용 장비 수량 초과'],
  [/^backup has \d+ registers; this device takes at most/i,                '허용 레지스터 수량 초과'],
  [/^backup has \d+ HMI screens; this device takes at most/i,              '허용 화면 수량 초과'],
  [/^backup has \d+ HMI tags; this device takes at most/i,                 '허용 태그 수량 초과'],
  [/^sessionTimeoutMinutes must be/i,                                      '세션 타임아웃은 0(적용 안 함)~1440분 사이여야 합니다.'],
  // 포트 주소 설정(PUT /api/system/network) — 화면이 먼저 막지만 서버가 거절했을 때도 한글로
  [/^Invalid IP address for the (\w+) port/i,                              (m) => `${_portKo(m[1])}의 IP 주소 형식이 올바르지 않습니다.`],
  [/^IP address for the (\w+) port is not a usable host address/i,         (m) => `${_portKo(m[1])}에 쓸 수 없는 IP 주소입니다.`],
  [/^IP address for the (\w+) port is the network or broadcast address/i,  (m) => `${_portKo(m[1])}의 IP 주소가 그 대역의 네트워크 주소나 브로드캐스트 주소입니다.`],
  [/^Prefix length for the (\w+) port must be/i,                           (m) => `${_portKo(m[1])}의 서브넷 마스크가 허용 범위(/8~/30) 밖입니다.`],
  [/^Invalid gateway for the (\w+) port/i,                                 (m) => `${_portKo(m[1])}의 게이트웨이 형식이 올바르지 않습니다.`],
  [/^Gateway for the (\w+) port is outside its subnet/i,                   (m) => `${_portKo(m[1])}의 게이트웨이가 포트 대역 밖에 있습니다.`],
  [/^Gateway for the (\w+) port is the port's own address/i,               (m) => `${_portKo(m[1])}의 게이트웨이가 IP 주소와 같습니다.`],
  [/^Invalid DNS server for the (\w+) port/i,                              (m) => `${_portKo(m[1])}의 DNS 형식이 올바르지 않습니다.`],
  [/^At most 2 DNS servers per port/i,                                     'DNS는 포트마다 2개까지 넣을 수 있습니다.'],
  [/^The field and service port subnets overlap/i,                         '필드 포트와 서비스 포트의 대역이 겹칩니다. 두 포트는 서로 다른 대역이어야 합니다.'],
  [/^Only one port can have a gateway/i,                                   '게이트웨이는 한 포트에만 둘 수 있습니다.'],
  [/^Permission denied|role required$/i,                 '이 작업을 할 권한이 없습니다.'],
  [/^Polling is running/i,                               '폴링이 실행 중입니다. 폴링을 정지한 후 다시 시도하세요.'],
  [/^Stop polling before/i,                              '폴링이 실행 중입니다. 폴링을 정지한 후 다시 시도하세요.'],
  [/^No enabled devices to poll/i,                       '사용 중인 장비가 없어 폴링을 시작할 수 없습니다. 장비를 먼저 등록하세요.'],
  [/^polling stopped$/i,                                 '폴링이 멈춰 있어 쓸 수 없습니다. 폴링을 시작한 후 다시 시도하세요.'],
  [/^device disabled$/i,                                 '장비가 비활성 상태라 쓸 수 없습니다.'],
  [/^Device limit reached \(max (\d+)\)/i,               (m) => `장비는 최대 ${m[1]}대까지 등록할 수 있습니다.`],
  [/^deviceCode already in use/i,                        '이미 사용 중인 장비 코드입니다.'],
  [/^unifiedAddress already in use/i,                    '이미 사용 중인 통합 주소입니다.'],
  [/^Manual unifiedAddress must be (\d+)-(\d+)/i,        (m) => `통합 주소는 ${m[1]}~${m[2]} 사이여야 합니다.`],
  [/^Username already exists/i,                          '이미 있는 사용자 ID입니다.'],
  [/password must be at least (\d+) characters/i,        (m) => `비밀번호는 ${m[1]}자 이상이어야 합니다.`],
  [/^Current password is incorrect/i,                    '현재 비밀번호가 맞지 않습니다.'],
  [/^currentPassword is required/i,                      '현재 비밀번호를 입력하세요.'],
  [/^The admin account cannot be deleted/i,              '기본 관리자 계정은 삭제할 수 없습니다.'],
  [/^The admin account status cannot be changed/i,       '기본 관리자 계정의 상태는 바꿀 수 없습니다.'],
  [/^Default admin account cannot be modified/i,         '기본 관리자 계정은 수정할 수 없습니다.'],
  [/^Account is disabled/i,                              '비활성화된 계정입니다. 관리자에게 문의하세요.'],
  [/^Account is locked/i,                                '잠긴 계정입니다. 관리자에게 문의하세요.'],
  [/^Invalid username or password/i,                     '사용자 ID 또는 비밀번호가 올바르지 않습니다.'],
  [/^Storage is full/i,                                  '저장 공간이 부족합니다. 트렌드 기록 파일을 지운 뒤 다시 시도하세요.'],
  [/^Already recording/i,                                '이미 기록 중입니다.'],
  [/^Cannot delete file while recording/i,               '기록 중인 파일은 삭제할 수 없습니다.'],
  [/^File not found/i,                                   '파일을 찾을 수 없습니다.'],
  [/^Failed to delete file/i,                            '파일을 삭제하지 못했습니다.'],
  [/^Register is read-only|^HMI tag .* is read-only/i,   '읽기 전용이라 쓸 수 없습니다.'],
  [/is a computed tag and cannot be written/i,           '로직 태그에는 쓸 수 없습니다.'],
  [/supports single-word registers only/i,               '2워드 이상 레지스터에는 쓸 수 없습니다.'],
  [/^value (\S+) is outside the allowed range/i,         (m) => `값 ${m[1]}은(는) 허용 범위를 벗어납니다.`],
  [/^rawValues /i,                                       '쓸 수 없는 값입니다.'],
  [/^NTP is active/i,                                    'NTP 자동 동기화가 켜져 있습니다. NTP를 끈 뒤 수동 시간을 설정하세요.'],
  [/^Time is earlier than the OS build date/i,           '장치 소프트웨어의 빌드 날짜보다 이른 시간입니다. 더 늦은 날짜·시간을 입력하세요.'],
  [/^Invalid timezone/i,                                 '시간대를 바꾸지 못했습니다.'],
  [/^Invalid datetime format/i,                          '날짜·시간 형식이 올바르지 않습니다.'],
  [/^(Device|Register|Source register|User|Screen) not found|^HMI tag not found|^tag not found/i,
                                                         '대상을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.'],
  [/^slaveId must be (\d+)[-–](\d+)/i,                   (m) => `Slave ID는 ${m[1]}~${m[2]} 사이여야 합니다.`],
  [/^timeoutMs must be/i,                                '타임아웃은 100~60000 ms 사이여야 합니다.'],
  [/^intervalMs must be/i,                               '폴링 주기는 100~3600000 ms 사이여야 합니다.'],
  [/^retryCount must be/i,                               '재시도 횟수는 0~10 사이여야 합니다.'],
  [/^tcpPort must be|^port must be/i,                    'Port는 1~65535 사이여야 합니다.'],
  [/^ipAddress must be/i,                                'IP 주소 형식이 올바르지 않습니다.'],
  [/^protocol .* cannot be used with connType/i,         '연결 방식과 프로토콜이 맞지 않습니다.'],
  [/^length must be/i,                                   '길이는 1~4 워드여야 합니다.'],
  [/^localAddress must be/i,                             '주소는 0~65535 사이여야 합니다.'],
  [/^scale must be/i,                                    '스케일은 0이 아닌 숫자여야 합니다.'],
  [/^tagName( and type)? (is|are) required|^name is required/i, '이름(태그명)을 입력하세요.'],
  [/^displayName cannot be empty/i,                      '표시명을 입력하세요.'],
  [/^Invalid level:/i,                                   '로그 수준 값이 올바르지 않습니다.'],
  [/^afterId must be/i,                                  '요청 값이 올바르지 않습니다.'],
  [/^Invalid JSON body/i,                                '요청 형식이 올바르지 않습니다.'],
];
function errText(error) {
  if (error == null || error === '') return null;
  const text = String(error);
  for (const [re, out] of API_ERRORS) {
    const m = re.exec(text);
    if (m) return typeof out === 'function' ? out(m) : out;
  }
  return text;
}

// ── 재시작 기다리기 ────────────────────────────────────────────────────────────
// 장치(프로그램)가 내려갔다가 다시 응답할 때까지 2초마다 확인한다. 'up' 또는 'timeout'으로 끝난다.
//   maxSec        이 시간까지 응답이 없으면 'timeout'
//   assumeDoneSec 내려가는 것을 못 봤어도 이 시간이 지나 응답이 있으면 끝난 것으로 본다
//                 (프로그램 재시작은 몇 초, 장치 재부팅은 시작까지 15초쯤 걸리므로 재부팅은 넉넉히 준다)
//   onDown        내려간 것을 처음 봤을 때 한 번 부른다(진행 표시용)
// base를 주면 그 주소(예: 'http://10.0.5.20')를 본다 — 포트 주소를 바꾼 뒤 새 주소가 열리는지 확인할 때.
// 다른 주소라 응답 내용은 읽지 못하고(no-cors) 응답이 왔는지만 본다.
function waitForDevice({ maxSec = 120, assumeDoneSec = 15, onDown = null, base = null } = {}) {
  _waitingRestart = true;   // 기다리는 동안 401이 와도 로그인 화면으로 넘어가지 않게(onSessionExpired)
  return new Promise((resolve) => {
    const started = Date.now();
    let sawDown = false;
    const tick = async () => {
      let up = false;
      try {
        if (base) {
          // 이 PC가 새 대역에 없으면 요청이 오래 매달릴 수 있어 3초에서 끊는다
          await fetch(`${base}/api/system/language`, { cache: 'no-store', mode: 'no-cors', signal: AbortSignal.timeout(3000) });
          up = true;
        } else {
          const res = await fetch(`${API_BASE}/api/system/language`, { cache: 'no-store' });   // 인증이 필요 없는 조회
          up = res.ok;
        }
      } catch { /* 아직 내려가 있음 */ }
      if (!up && !sawDown) { sawDown = true; onDown?.(); }
      const sec = (Date.now() - started) / 1000;
      if (up && (sawDown || sec > assumeDoneSec)) { resolve('up'); return; }
      if (sec > maxSec) { resolve('timeout'); return; }
      setTimeout(tick, 2000);
    };
    setTimeout(tick, 2000);
  });
}

// 프로그램 재시작 뒤에 부른다. 화면을 덮고, 다시 응답하면 로그인 화면으로 보낸다
// (재시작하면 로그인 세션이 모두 끝난다). 끝내 응답이 없으면 안내만 남긴다.
function waitForRestart(message, opts = {}) {
  const overlay = $('#busyOverlay');
  const textEl  = overlay?.querySelector('p');
  if (overlay) overlay.hidden = false;
  if (textEl) textEl.textContent = message;
  waitForDevice(opts).then((r) => {
    if (r === 'up') window.location.replace('./login.html');
    else if (textEl) textEl.textContent = '장치가 응답하지 않습니다. 전원과 네트워크를 확인한 뒤 화면을 새로 고치세요.';
  });
}

// select에 값을 넣는다. 목록에 없는 값이면 선택지를 하나 더해 그대로 보여 준다 —
// 빈칸으로 보이다가 저장할 때 다른 값으로 바뀌는 일을 막는다(단위·스케일·보안 정책 등).
function setSelectValue(el, value, label = (v) => v) {
  if (!el) return;
  const str = String(value ?? '');
  if (![...el.options].some((o) => o.value === str)) {
    const opt = document.createElement('option');
    opt.value = str;
    opt.textContent = label(str);
    el.appendChild(opt);
  }
  el.value = str;
}

// ── 전역 폴링 상태 ──────────────────────────────────────────────────────────────
// 장비/레지스터/시스템 설정 등 모든 변경 API는 폴링이 실행 중이면 거부된다.
// 정지/시작 컨트롤은 topbar 한 곳(main.js)에서만 제공하고, 각 페이지(devices.js 등)는
// subscribe()로 상태만 받아 저장/삭제 버튼을 비활성화하는 식으로 사용한다.
const PollingState = (() => {
  const POLL_INTERVAL_MS = 3000;
  let running = null; // null = 아직 확인 전
  let online  = true; // 서버가 응답하는가(3초마다의 상태 조회로 판단)
  let timer = null;
  const listeners = [];
  const onlineListeners = [];

  function setOnline(v) {
    if (v === online) return;
    online = v;
    onlineListeners.forEach((fn) => fn(online));
  }

  function notify() {
    listeners.forEach((fn) => fn(running));
  }

  async function refresh() {
    try {
      const res = await apiFetch("/api/polling/status");
      if (!res.ok) { if (res.status >= 500) setOnline(false); return; }
      setOnline(true);
      const data = await res.json();
      if (data.running !== running) {
        running = data.running;
        notify();
      }
    } catch {
      setOnline(false);   // 네트워크 오류 — 다음 주기에 재시도
    }
  }

  // 서버 연결이 끊기거나 돌아올 때 알림(화면마다 따로 처리하지 않게 topbar 한 곳에서 표시)
  function onOnlineChange(fn) { onlineListeners.push(fn); }

  // 시작·정지가 거부됐을 때의 안내 문구(서버 문구를 한글로) — 실패하면 lastError에 남긴다
  let lastError = "";
  async function failText(res, fallback) {
    const d = await res.json().catch(() => ({}));
    return errText(d.error) ?? `${fallback} (HTTP ${res.status})`;
  }

  async function start() {
    try {
      const res = await apiFetch("/api/polling/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) { lastError = await failText(res, "폴링을 시작하지 못했습니다."); return false; }
      running = true;
      notify();
      return true;
    } catch {
      lastError = "서버에 연결할 수 없습니다.";
      return false;
    }
  }

  async function stop(skipConfirm = false) {
    if (!skipConfirm && !window.confirm("폴링을 정지하면 모든 장비의 데이터 수집이 중단됩니다.\n계속하시겠습니까?")) {
      return false;
    }
    try {
      const res = await apiFetch("/api/polling/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) { lastError = await failText(res, "폴링을 정지하지 못했습니다."); return false; }
      running = false;
      notify();
      return true;
    } catch {
      lastError = "서버에 연결할 수 없습니다.";
      return false;
    }
  }

  // 구독 시 이미 알고 있는 상태가 있으면 즉시 1회 전달한다.
  function subscribe(fn) {
    listeners.push(fn);
    if (running !== null) fn(running);
    return () => {
      const i = listeners.indexOf(fn);
      if (i !== -1) listeners.splice(i, 1);
    };
  }

  function startPolling() {
    if (timer) return;
    refresh();
    timer = setInterval(refresh, POLL_INTERVAL_MS);
  }

  return {
    subscribe,
    start,
    stop,
    startPolling,
    onOnlineChange,
    get running() { return running; },
    get online() { return online; },
    get lastError() { return lastError; },
  };
})();

// ── PageLoader ────────────────────────────────────────────────────────────────
// 페이지 첫 로딩 중 오버레이 표시, 성공 시 콘텐츠 공개, 실패 시 에러 안내.
// 각 페이지 JS에서 show() → (fetch) → hide(contentEl) 또는 showError(msg, fn) 호출.
const PageLoader = (() => {
  const overlay  = $('#pageOverlay');
  const loadEl   = $('#pageOverlayLoading');
  const errorEl  = $('#pageOverlayError');
  const msgEl    = $('#pageOverlayMsg');
  const retryBtn = $('#pageOverlayRetry');

  let _retryFn           = null;
  let _showTime          = 0;
  let _hideTimer         = null;
  let _pendingTransition = false;
  const MIN_SHOW_MS      = 300;

  retryBtn?.addEventListener('click', () => _retryFn?.());

  function _showOverlay() {
    loadEl.hidden  = false;
    errorEl.hidden = true;
    overlay.hidden = false;
  }

  // loadPage()가 호출 — 전환 구간을 오버레이로 덮음. 소유권은 전환 중.
  function beginTransition() {
    if (!overlay) return;
    clearTimeout(_hideTimer);
    _hideTimer         = null;
    _pendingTransition = true;
    _showTime          = Date.now();
    _showOverlay();
  }

  // 각 페이지 IIFE가 호출 — 소유권을 페이지 JS로 이전.
  function show() {
    if (!overlay) return;
    clearTimeout(_hideTimer);
    _hideTimer         = null;
    _pendingTransition = false;
    _showTime          = Date.now();
    _showOverlay();
  }

  function hide(contentEl) {
    if (!overlay) return;
    clearTimeout(_hideTimer);   // 기존 대기 타이머 취소
    const elapsed = Date.now() - _showTime;
    const delay   = Math.max(0, MIN_SHOW_MS - elapsed);
    _hideTimer = setTimeout(() => {
      _hideTimer     = null;
      overlay.hidden = true;
      if (contentEl) contentEl.hidden = false;
    }, delay);
  }

  // 스크립트 load 이벤트에서 호출 — 페이지 JS가 show()를 부르지 않은 경우에만 닫음.
  function hideIfTransition() {
    if (_pendingTransition) hide(null);
  }

  function showError(msg, retryFn) {
    if (!overlay) return;
    loadEl.hidden     = true;
    msgEl.textContent = msg ?? I18n.t('common.connectionFailedDesc');
    _retryFn          = retryFn ?? null;
    retryBtn.hidden   = !retryFn;
    errorEl.hidden    = false;
  }

  return { beginTransition, show, hide, showError, hideIfTransition };
})();

// ── 레지스터 값 공통 포맷터 ───────────────────────────────────────────────────
// 모든 페이지(dashboard, realtime, registers 등)에서 동일한 표현을 보장한다.
const RegFmt = (() => {
  // scale → 소수점 자릿수 (0.1 → 1, 0.01 → 2, 1 → 0 …)
  function decimalsFromScale(scale) {
    if (scale == null || scale <= 0) return 0;
    return Math.max(0, -Math.round(Math.log10(scale)));
  }

  // 스케일 적용 후 fixed-point 문자열 반환.
  function value(v, reg) {
    if (v == null) return '—';
    const n = Number(v);
    if (!isFinite(n)) return '—';
    return n.toFixed(decimalsFromScale(reg?.scale));
  }

  // ── 원본 → 값 (원본 데이터 원칙, docs/architecture/overview.md §5.1) ──
  // 서버는 원본 워드만 주고(2026-11-20부터 scaledValue·outOfRange 없음), 부호·스케일은 여기서 적용한다
  // (HMI WHMI.raw와 같은 규칙). 원본은 rawWords(상위 워드 먼저, byteOrder 적용 완료 —
  // docs/backend-realtime-raw-values-response.md §3-1). coil·discrete_input은 rawWord가 늘 0이라 rawWords만 쓴다.
  const hasLimit = (v) => v != null && Number.isFinite(v) && Math.abs(v) < 1e15;   // double 최댓값 = 제한 없음
  const isBitReg = (reg) => reg?.sourceType === 'coil' || reg?.sourceType === 'coil_status' || reg?.sourceType === 'discrete_input';

  // 레지스터의 원본 워드 배열(상위 워드 먼저). 없으면 null
  function words(reg) {
    if (!reg) return null;
    if (Array.isArray(reg.rawWords) && reg.rawWords.length) return reg.rawWords;
    if (isBitReg(reg)) return null;                  // coil의 rawWord는 의미 없음(늘 0)
    return reg.rawWord != null ? [reg.rawWord] : null;
  }

  // 원본 정수: 워드를 이어 붙이고 전체 최상위 비트로 부호 판단(BigInt — 64비트 대비)
  function rawInt(ws, signed) {
    let n = 0n;
    for (const w of ws) n = (n << 16n) | BigInt(w & 0xFFFF);
    const bits = BigInt(ws.length * 16);
    if (signed && (n >> (bits - 1n)) & 1n) n -= 1n << bits;
    return Number(n);
  }

  function rawValue(reg) {
    if (!reg) return null;
    const ws = words(reg);
    if (!ws) return null;
    if (isBitReg(reg)) return ws[0] ? 1 : 0;
    const s = reg.scale || 1;
    return Number((rawInt(ws, !!reg.isSigned) * s).toFixed(decimalsFromScale(s)));   // 2472 * 0.1 = 247.20000000000002 방지
  }

  // 값이 레지스터 최소/최대 밖인지("제한 없음"은 비교하지 않음)
  function outOfRange(v, reg) {
    if (v == null || !reg) return false;
    return (hasLimit(reg.minValue) && v < reg.minValue) || (hasLimit(reg.maxValue) && v > reg.maxValue);
  }

  // 값 → 원본 워드(쓰기용, uint16). 음수는 2의 보수. 워드에 담을 수 없으면 Error. 1워드만 지원
  function toRaw(v, reg) {
    if ((reg?.length || 1) > 1) throw new Error('2워드 이상 레지스터는 여기서 쓸 수 없습니다.');
    const s = reg?.scale || 1;
    const n = Math.round(Number(v) / s);
    const [lo, hi] = reg?.isSigned ? [-32768, 32767] : [0, 65535];
    if (!Number.isFinite(n) || n < lo || n > hi) {
      const f = (x) => (x * s).toFixed(decimalsFromScale(s));
      throw new Error(`쓸 수 있는 범위(${f(lo)} ~ ${f(hi)})를 벗어났습니다.`);
    }
    return n < 0 ? n + 65536 : n;
  }

  // 원본 워드(uint16) → "0x04D2". 값이 없으면 null
  function hex(raw) {
    if (raw == null || !isFinite(raw)) return null;
    return '0x' + (Number(raw) & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
  }

  // 레지스터 원본 전체 → "0x04D2" / 2워드 이상은 이어서 "0x0001_86A0"
  function regHex(reg) {
    const ws = words(reg);
    if (!ws) return null;
    return '0x' + ws.map((w) => (w & 0xFFFF).toString(16).toUpperCase().padStart(4, '0')).join('_');
  }

  // 비트 상태 표시용 워드 — 가장 낮은 워드(b15..b0)
  function lowWord(reg) {
    const ws = words(reg);
    return ws ? ws[ws.length - 1] : null;
  }

  // 원본 워드 → 16비트 배열(b15 → b0). 값이 없으면 null
  function bits(raw) {
    if (raw == null || !isFinite(raw)) return null;
    return Array.from({ length: 16 }, (_, k) => (Number(raw) >> (15 - k)) & 1);
  }

  // Modbus 주소 5자리 0-패딩 (0 → "00000", 2 → "00002")
  function address(addr) {
    return addr != null ? String(addr).padStart(5, '0') : '—';
  }

  return { value, rawValue, outOfRange, toRaw, words, hex, regHex, lowWord, bits, address };
})();
