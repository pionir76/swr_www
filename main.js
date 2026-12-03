const pageRoot     = $("#pageRoot");
const navMenu      = $("#navMenu");
const menuButton   = $("#menuButton");
const userBtn      = $("#userBtn");
const userLabel    = $("#userLabel");
const userDropdown = $("#userDropdown");
const logoutBtn    = $("#logoutBtn");
const topbarTime   = $("#topbarTime");
const pollingPill     = $("#pollingPill");
const pollingDot      = $("#pollingDot");
const pollingPillText = $("#pollingPillText");

// ── Sidebar toggle ────────────────────────────────────────────────────────────

if (localStorage.getItem("sidebarCollapsed") === "1") {
  document.body.classList.add("sidebar-collapsed");
}

menuButton.addEventListener("click", () => {
  document.body.classList.toggle("sidebar-collapsed");
  localStorage.setItem(
    "sidebarCollapsed",
    document.body.classList.contains("sidebar-collapsed") ? "1" : "0"
  );
});

const topbarOkCount  = $("#topbarOkCount");
const topbarErrCount = $("#topbarErrCount");

const pageMap = {
  dashboard: "dashboard.html",
  devices:   "devices.html",
  registers: "registers.html",
  realtime:  "realtime.html",
  settings:  "settings.html",
  users:     "users.html",
  logs:      "logs.html",
  trends:    "trends.html",
  hmi:       "hmi.html",
};

// 권한이 있어야 열 수 있는 페이지(메뉴는 index.html의 data-perm으로 숨김)
const PAGE_PERM = { users: "admin" };

// ── 장비 상태 요약 (topbar) ───────────────────────────────────────────────────

let _disabledIds = new Set();   // 통신 비활성 장비 id
let _disabledAt  = 0;           // 마지막으로 받은 때

async function refreshDeviceStatusSummary() {
  try {
    // 통신 비활성 장비는 상태가 갱신되지 않으므로 집계에서 뺀다(비활성 여부는 장비 목록에 있다)
    // 비활성 목록은 자주 바뀌지 않으므로 30초에 한 번만 다시 받는다(상태는 3초마다)
    if (Date.now() - _disabledAt > 30000) {
      const listRes = await apiFetch("/api/devices");
      if (listRes.ok) {
        _disabledIds = new Set(((await listRes.json()).devices ?? []).filter((d) => d.enabled === false).map((d) => d.id));
        _disabledAt = Date.now();
      }
    }
    const res = await apiFetch("/api/devices/status");
    if (!res.ok) return;
    const data = await res.json();
    const devices = (data.devices ?? []).filter((d) => !_disabledIds.has(d.id ?? d.deviceId));
    let ok = 0, err = 0;
    for (const d of devices) {
      if (d.state === "ok")         ok++;
      else if (d.state === "error") err++;
    }
    if (topbarOkCount)  topbarOkCount.textContent  = ok;
    if (topbarErrCount) topbarErrCount.textContent  = err;
  } catch {
    // 네트워크 오류 시 기존 값 유지
  }
}

// ── Clock ─────────────────────────────────────────────────────────────────────

function tickClock() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  topbarTime.textContent =
    `◷ ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

// ── Auth ──────────────────────────────────────────────────────────────────────

const Auth = {
  async checkSession() {
    const token = getToken();
    if (!token) return false;

    try {
      const res = await apiFetch("/api/session");
      if (res.status === 401) {          // 세션이 없거나 만료됨 → 로그인 화면으로
        clearAuth();
        return false;
      }
      if (!res.ok) return null;          // 재시작 중(502 등) — 토큰은 두고 '연결 실패'로 처리
      const data = await res.json();
      if (data.valid) {
        if (data.username) setUsername(data.username);
        userLabel.textContent = getUsername() ?? "-";
        Session.set(data.role);
        return true;
      }
    } catch {
      // 네트워크 오류 — 토큰은 두고 '연결 실패'로 처리(다시 시도할 수 있게)
      return null;
    }

    clearAuth();
    return false;
  },

  async logout() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      // 토큰을 함께 보내야 서버가 이 세션을 끝낸다(없으면 200만 돌려주고 세션은 남는다)
      const token = getToken();
      await fetch(`${API_BASE}/api/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: "{}",
        signal: controller.signal,
      });
    } catch {
      // 오류 무시 — 어떤 경우에도 로그인 페이지로 이동
    } finally {
      clearTimeout(timer);
    }

    clearAuth();
    window.location.replace("./login.html");
  },
};

// ── 전역 폴링 상태 (topbar) ───────────────────────────────────────────────────

function updatePollingPill(running) {
  if (!PollingState.online) return;   // 연결 끊김 표시 중에는 덮어쓰지 않는다
  if (running === null) {
    pollingPillText.textContent = "CHECKING…";
    pollingDot.className = "dot";
    return;
  }
  if (running) {
    pollingPillText.textContent = "LIVE";
    pollingDot.className = "dot green";
    document.body.classList.add("polling-live");
  } else {
    pollingPillText.textContent = "IDLE";
    pollingDot.className = "dot red";
    document.body.classList.remove("polling-live");
  }
}

PollingState.subscribe(updatePollingPill);

// 서버가 응답하지 않으면 topbar에 '연결 끊김'을 띄운다 — 화면의 값은 마지막으로 받은 것이므로
// 사용자가 '정상'으로 오해하지 않게. 다시 응답하면 원래 표시로 돌아간다.
PollingState.onOnlineChange((online) => {
  document.body.classList.toggle("server-offline", !online);
  if (!online) {
    pollingPillText.textContent = "연결 끊김";
    pollingDot.className = "dot red";
    if (topbarOkCount)  topbarOkCount.textContent  = "—";
    if (topbarErrCount) topbarErrCount.textContent = "—";
  } else {
    updatePollingPill(PollingState.running);
    refreshDeviceStatusSummary();
  }
});

const busyOverlay = $("#busyOverlay");
function showBusy() { if (busyOverlay) busyOverlay.hidden = false; }
function hideBusy() { if (busyOverlay) busyOverlay.hidden = true; }

pollingPill.addEventListener("click", async () => {
  if (!Session.can("manager")) return;   // 폴링 시작/정지는 Manager 이상
  if (!PollingState.online) return;
  if (PollingState.running) {
    if (!window.confirm("폴링을 정지하면 모든 장비의 데이터 수집이 중단됩니다.\n계속하시겠습니까?")) return;
  }
  pollingPill.disabled = true;
  showBusy();
  const minDelay = new Promise(r => setTimeout(r, 800));
  const [ok] = await Promise.all([PollingState.running ? PollingState.stop(true) : PollingState.start(), minDelay]);
  hideBusy();
  pollingPill.disabled = false;
  // 거부되면 사유를 알려 준다(예: 사용 중인 장비가 없어 시작할 수 없음)
  if (!ok) window.alert(PollingState.lastError);
});

// ── User Dropdown ─────────────────────────────────────────────────────────────

userBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  userDropdown.hidden = !userDropdown.hidden;
  if (!userDropdown.hidden) {
    // position:fixed라 .topbar의 overflow:hidden에 안 잘리는 대신, 매번 열 때
    // 버튼 위치 기준으로 좌표를 직접 계산해야 한다.
    const rect = userBtn.getBoundingClientRect();
    userDropdown.style.top   = `${rect.bottom + 8}px`;
    userDropdown.style.right = `${window.innerWidth - rect.right}px`;
    // userDropdown이 DOM상 버튼과 멀리 떨어져 있어(.workspace 직속) Tab 자연
    // 순서로는 안 이어지므로, 열릴 때 포커스를 직접 안으로 옮겨준다.
    logoutBtn.focus();
  }
});

logoutBtn.addEventListener("click", () => Auth.logout());

// ── 본인 비밀번호 변경 (PUT /api/users/{본인}/password) ────────────────────────
(() => {
  const modal = $("#changePwModal");
  const cur = $("#cpCurrent"), nw = $("#cpNew"), cf = $("#cpConfirm");
  const msg = $("#cpMsg"), submit = $("#cpSubmitBtn");
  const show = (text, ok = false) => { msg.textContent = text; msg.style.color = ok ? "#4cd96b" : ""; msg.hidden = false; };
  const close = () => { modal.hidden = true; };
  $("#changePwBtn").addEventListener("click", () => {
    userDropdown.hidden = true;
    cur.value = nw.value = cf.value = "";
    msg.hidden = true;
    submit.disabled = false;
    modal.hidden = false;
    cur.focus();
  });
  $("#cpCloseBtn").addEventListener("click", close);
  $("#cpCancelBtn").addEventListener("click", close);

  async function change() {
    if (!cur.value || !nw.value) { show("현재 비밀번호와 새 비밀번호를 입력하세요."); return; }
    if (nw.value !== cf.value)   { show("새 비밀번호와 확인 칸이 서로 다릅니다."); return; }
    if (nw.value === cur.value)  { show("새 비밀번호가 현재 비밀번호와 같습니다."); return; }
    submit.disabled = true;
    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(getUsername())}/password`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: cur.value, newPassword: nw.value }),
      });
      if (res.ok) {
        show("비밀번호를 바꿨습니다.", true);
        setTimeout(close, 1200);
        return;
      }
      const d = await res.json().catch(() => ({}));
      show(errText(d.error) ?? `변경 실패 (${res.status})`);
    } catch {
      show("서버에 연결할 수 없습니다.");
    }
    submit.disabled = false;
  }
  submit.addEventListener("click", change);
  [cur, nw, cf].forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") change(); }));
})();

document.addEventListener("click", (e) => {
  // userDropdown은 이제 #userMenu 밖(.workspace 직속)에 있으므로 둘 다 확인해야 한다.
  if (!$("#userMenu").contains(e.target) && !userDropdown.contains(e.target)) {
    userDropdown.hidden = true;
  }
});

// 포커스가 버튼/드롭다운 바깥으로 빠지면(Tab 이동 등) 자동으로 닫는다.
// focusout은 버블링하므로 버튼 쪽과 드롭다운 쪽 양쪽에 걸어야 한다(서로 다른
// 서브트리라 하나로는 못 잡음). relatedTarget이 없을 때(포커스가 완전히
// 문서 밖으로 나갈 때)도 안전하게 닫는다.
function hideUserDropdownIfFocusLeft(e) {
  const next = e.relatedTarget;
  if (next && ($("#userMenu").contains(next) || userDropdown.contains(next))) return;
  userDropdown.hidden = true;
}
$("#userMenu").addEventListener("focusout", hideUserDropdownIfFocusLeft);
userDropdown.addEventListener("focusout", hideUserDropdownIfFocusLeft);

// ── 모달 공통: Esc로 닫기 ──────────────────────────────────────────────────────
// 열려 있는 모달(.modal-backdrop) 가운데 맨 위 것의 닫기 단추(×)를 누른 것으로 처리한다.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const open = $$(".modal-backdrop").filter((m) => !m.hidden && m.getClientRects().length);
  open.pop()?.querySelector(".modal-close")?.click();
});

// ── Router ────────────────────────────────────────────────────────────────────

function getCurrentPage() {
  const hash = window.location.hash.replace("#", "").trim();
  // settings 계열 서브탭은 단일 settings 페이지 내부에서 처리
  if (hash.startsWith("settings")) return "settings";
  if (PAGE_PERM[hash] && !Session.can(PAGE_PERM[hash])) return "dashboard";
  return pageMap[hash] ? hash : "dashboard";
}


function loadPageCss(pageName) {
  $$("link[data-page-css]").forEach((el) => el.remove());
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `./css/${pageName}.css`;
  link.dataset.pageCss = pageName;

  document.head.appendChild(link);
}

function loadPageJs(pageName) {
  $$("script[data-page-js]").forEach((el) => el.remove());
  const script = document.createElement("script");
  script.src = `./js/${pageName}.js`;
  script.dataset.pageJs = pageName;
  // 페이지 JS가 PageLoader.show()를 호출하면 _pendingTransition이 false로 바뀌어 hideIfTransition은 무시됨.
  // show()를 호출하지 않는 페이지(빈 파일, 미적용 페이지)는 스크립트 로드 완료 후 자동으로 오버레이를 닫음.
  script.addEventListener('load',  () => PageLoader.hideIfTransition());
  script.addEventListener('error', () => PageLoader.hide(null));
  document.body.appendChild(script);
}

async function loadPage(pageName) {
  // 페이지 스크립트(realtime.js, trends.js 등)가 자신의 타이머/폴링을 정리할 신호.
  // 실제 해시 변경 여부와 무관하게 loadPage()가 다시 불릴 때마다(언어 전환 등으로
  // 같은 페이지를 재로드하는 경우 포함) 항상 발생시켜야 이전 인스턴스가 남지 않는다.
  window.dispatchEvent(new CustomEvent("spa:beforeload"));

  PageLoader.beginTransition();   // 전환 즉시 오버레이 → 이전 페이지 콘텐츠/CSS 불일치 플래시 방지
  const fileName = pageMap[pageName] || pageMap.dashboard;

  try {
    const response = await fetch(`./pages/${fileName}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    loadPageCss(pageName);
    pageRoot.innerHTML = await response.text();
    pageRoot.scrollTop = 0;   // 콘텐츠 영역만 스크롤되므로, 화면을 바꾸면 맨 위부터
    I18n.applyI18n(pageRoot);
    loadPageJs(pageName);
    updateActiveMenu(pageName);

  } catch (error) {
    pageRoot.innerHTML = `
      <section class="page blank-page">
        <article class="panel blank-panel">
          <div class="blank-icon">!</div>
          <h2>${I18n.t("common.pageLoadFailedTitle")}</h2>
          <p>${I18n.t("common.pageLoadFailedDesc", { file: fileName })}</p>
        </article>
      </section>
    `;
    PageLoader.hide(null);
    console.error(error);
  }
}

function navGroup(pageName) {
  if (pageName.startsWith("settings")) return "settings";
  return pageName;
}

function updateActiveMenu(pageName) {
  const group = navGroup(pageName);
  $$(".nav-item", navMenu).forEach((item) => {
    item.classList.toggle("active", item.dataset.page === group);
  });
}

// ── 페이지 이탈 가드 ──────────────────────────────────────────────────────────
// 저장 안 한 편집이 있는 페이지(HMI 편집기)가 등록한다. guard()는 Promise<boolean> —
// false면 이동을 취소하고 주소를 원래대로 돌린다. 페이지가 바뀌면(spa:beforeload) 자동 해제.
let leaveGuard = null;
window.setLeaveGuard = (fn) => { leaveGuard = fn || null; };
window.addEventListener("spa:beforeload", () => { leaveGuard = null; });

window.addEventListener("hashchange", async (e) => {
  const prev = new URL(e.oldURL).hash.replace("#", "");
  const next = getCurrentPage();

  // settings 내부 탭 간 이동은 settings.js가 show/hide로 처리 — 페이지 재로드 생략
  if (next === "settings" && prev.startsWith("settings")) return;

  if (leaveGuard) {
    const guard = leaveGuard;
    // 일단 주소를 되돌려 두고(hashchange 없이) 확인 후 다시 이동
    history.replaceState(null, "", e.oldURL);
    if (!(await guard())) return;
    leaveGuard = null;
    window.location.hash = `#${next}`;
    return;
  }
  loadPage(next);
});

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  await I18n.init();
  I18n.applyI18n(document);

  setInterval(tickClock, 1000);
  tickClock();

  const loggedIn = await Auth.checkSession();
  if (loggedIn === null) {
    // 서버가 잠깐 응답하지 않는 것(재시작 중 등) — 로그아웃시키지 않고 다시 시도하게 한다
    PageLoader.show();
    PageLoader.showError("서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.", () => window.location.reload());
    return;
  }
  if (!loggedIn) {
    window.location.replace("./login.html");
    return;
  }

  if (!Session.can("manager")) {
    pollingPill.removeAttribute("title");
    pollingPill.style.cursor = "default";
  }

  PollingState.startPolling();
  AppFooter.start();

  // 시스템 업데이트를 적용한 뒤 처음 로그인하면 결과를 한 번 알려 준다(설정 화면이 적용 때 표시를 남긴다)
  try {
    if (localStorage.getItem('swr_fw_applied') && Session.can('admin')) {
      localStorage.removeItem('swr_fw_applied');
      apiFetch('/api/system/firmware').then((r) => (r.ok ? r.json() : null)).then((d) => {
        const last = d?.lastResult;
        if (!last) return;
        const b = d.build ?? {};
        window.alert(`시스템 업데이트 결과: ${fwResultText(last)}${last.detail ? ` (${last.detail})` : ''}\n`
          + `지금 버전: ${versionLabel(b) || b.version || '—'}${buildLabel(b) ? ` · ${buildLabel(b)}` : ''}\n\n`
          + '자세한 기록은 시스템 설정 → 유지보수 → 시스템 업데이트에서 볼 수 있습니다.');
      }).catch(() => {});
    }
  } catch { /* 저장소를 못 읽으면 건너뛴다 */ }

  // 하단 바의 버전(마우스를 올리면 빌드 정보)
  apiFetch("/api/system/info").then((r) => (r.ok ? r.json() : null)).then((d) => {
    const el = $("#appVersion");
    if (!el || !d?.info) return;
    el.textContent = versionLabel(d.info);
    el.parentElement.title = buildLabel(d.info) ? `빌드 ${buildLabel(d.info)}` : "";
  }).catch(() => {});

  refreshDeviceStatusSummary();
  setInterval(refreshDeviceStatusSummary, 3000);

  if (!window.location.hash) {
    window.location.hash = "#dashboard";
    return;
  }

  loadPage(getCurrentPage());
});
