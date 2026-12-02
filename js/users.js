(() => {
  let allUsers = [];

  const ROLE_LABEL = { ADMIN: '관리자', MANAGER: '매니저', USER: '일반사용자' };
  const STATUS_LABEL = { ACTIVE: '사용', DISABLED: '비활성', LOCKED: '잠김' };
  const RESULT_LABEL = { success: '성공', invalid_password: '비밀번호 오류', account_disabled: '비활성 계정', account_locked: '잠긴 계정' };
  const ROLE_CLASS  = { ADMIN: 'admin',  MANAGER: 'manager',  USER: 'user' };

  const tbody         = $('#userTableBody');
  const tableCount    = $('#userTableCount');
  const countTotal    = $('#userCountTotal');
  const countActive   = $('#userCountActive');
  const countDisabled = $('#userCountDisabled');
  const countAdmin    = $('#userCountAdmin');
  const recentLogin   = $('#userRecentLogin');
  const searchInput   = $('#userSearch');
  const filterRole    = $('#filterRole');
  const filterStatus  = $('#filterStatus');
  const filterResetBtn    = $('#filterResetBtn');
  const loginHistoryBody  = $('#loginHistoryBody');

  function fmtDatetime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
         + `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function updateSummary(users) {
    const active   = users.filter((u) => (u.status ?? '').toUpperCase() === 'ACTIVE').length;
    const disabled = users.filter((u) => (u.status ?? '').toUpperCase() === 'DISABLED').length;
    const admin    = users.filter((u) => (u.role   ?? '').toUpperCase() === 'ADMIN').length;

    if (countTotal)    countTotal.textContent    = users.length;
    if (countActive)   countActive.textContent   = active;
    if (countDisabled) countDisabled.textContent = disabled;
    if (countAdmin)    countAdmin.textContent    = admin;

    if (recentLogin) {
      const latest = [...users]
        .filter((u) => u.lastLoginAt)
        .sort((a, b) => new Date(b.lastLoginAt) - new Date(a.lastLoginAt))[0];
      recentLogin.textContent = latest
        ? `${latest.username} / ${fmtDatetime(latest.lastLoginAt)}`
        : '—';
    }
  }

  function renderTable(users) {
    const query  = (searchInput?.value  ?? '').trim().toLowerCase();
    const role   = filterRole?.value   ?? '';
    const status = filterStatus?.value ?? '';

    const filtered = users.filter((u) => {
      if (role   && (u.role   ?? '').toUpperCase() !== role)   return false;
      if (status && (u.status ?? '').toUpperCase() !== status) return false;
      if (query) {
        const hay = `${u.username} ${u.displayName} ${u.description ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (tableCount) tableCount.textContent = `총 ${filtered.length}명`;
    if (!tbody) return;

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="6" style="text-align:center;color:#5a6b7e;padding:32px 0">검색 결과가 없습니다.</td>`;
      tbody.appendChild(tr);
      return;
    }

    filtered.forEach((u) => {
      const role      = (u.role ?? '').toUpperCase();
      const roleLabel = ROLE_LABEL[role] ?? u.role;
      const roleCls   = ROLE_CLASS[role] ?? 'user';
      const statusCls = (u.status ?? '').toLowerCase();

      const tr = document.createElement('tr');
      tr.dataset.username = u.username;

      tr.innerHTML = `
        <td><span class="account-status ${escHtml(statusCls)}">${escHtml(STATUS_LABEL[(u.status ?? '').toUpperCase()] ?? u.status ?? '—')}</span></td>
        <td class="mono">${escHtml(u.username)}</td>
        <td>${escHtml(u.displayName || '—')}</td>
        <td><span class="role-badge ${roleCls}">${escHtml(roleLabel)}</span></td>
        <td>${escHtml(u.description || '—')}</td>
        <td>${fmtDatetime(u.lastLoginAt)}</td>
      `;

      tbody.appendChild(tr);
    });
  }

  async function loadUsers() {
    try {
      const res = await apiFetch('/api/users');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allUsers = data.users ?? [];
      updateSummary(allUsers);
      renderTable(allUsers);
    } catch (err) {
      console.error('users fetch error:', err);
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#ff5d62;padding:32px 0">데이터를 불러오지 못했습니다.</td></tr>`;
      }
    }
  }

  searchInput?.addEventListener('input',  () => renderTable(allUsers));
  filterRole?.addEventListener('change',  () => renderTable(allUsers));
  filterStatus?.addEventListener('change', () => renderTable(allUsers));

  filterResetBtn?.addEventListener('click', () => {
    if (searchInput)  searchInput.value  = '';
    if (filterRole)   filterRole.value   = '';
    if (filterStatus) filterStatus.value = '';
    renderTable(allUsers);
  });

  loadUsers();
  loadLoginHistory();

  // ── 로그인 이력 ──────────────────────────────────────────────────────────────
  async function loadLoginHistory() {
    if (!loginHistoryBody) return;
    try {
      const res = await apiFetch('/api/users/login-history?limit=50');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = data.history ?? [];

      loginHistoryBody.innerHTML = '';

      if (list.length === 0) {
        loginHistoryBody.innerHTML =
          `<tr><td colspan="4" style="text-align:center;color:#5a6b7e;padding:24px 0">이력이 없습니다.</td></tr>`;
        return;
      }

      list.forEach((h) => {
        const isSuccess = (h.result ?? '').toLowerCase() === 'success';
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="mono" style="white-space:nowrap">${fmtDatetime(h.timestamp)}</td>
          <td class="mono">${escHtml(h.username ?? '—')}</td>
          <td class="login-result ${isSuccess ? 'success' : 'fail'}">${escHtml(RESULT_LABEL[(h.result ?? '').toLowerCase()] ?? h.result ?? '—')}</td>
          <td class="mono">${escHtml(h.ip ?? '—')}</td>
        `;
        loginHistoryBody.appendChild(tr);
      });
    } catch (err) {
      console.error('login-history fetch error:', err);
      loginHistoryBody.innerHTML =
        `<tr><td colspan="4" style="text-align:center;color:#ff5d62;padding:24px 0">이력을 불러오지 못했습니다.</td></tr>`;
    }
  }

  // ── 선택 사용자 상세 패널 ────────────────────────────────────────────────────
  let selectedUsername = null;
  let originalStatus   = null;

  const detailForm        = $('#detailForm');
  const detailUsername    = $('#detailUsername');
  const detailDisplayName = $('#detailDisplayName');
  const detailRole        = $('#detailRole');
  const detailStatus      = $('#detailStatus');
  const detailDescription = $('#detailDescription');
  const detailFormMsg     = $('#detailFormMsg');
  const detailSaveBtn     = $('#detailSaveBtn');
  const detailResetPwBtn  = $('#detailResetPwBtn');
  const detailDeleteBtn   = $('#detailDeleteBtn');

  function showDetailMsg(msg, isError = true) {
    if (!detailFormMsg) return;
    detailFormMsg.textContent = msg;
    detailFormMsg.style.color = isError ? '#ff5d62' : '#4cd96b';
    detailFormMsg.hidden = false;
  }

  function fillDetailPanel(user) {
    selectedUsername = user.username;
    originalStatus   = (user.status ?? '').toUpperCase();
    if (detailFormMsg) detailFormMsg.hidden = true;
    if (detailForm) detailForm.hidden = false;        // 삭제 뒤 숨겼던 폼을 다시 보여 준다
    if (detailDeleteBtn) detailDeleteBtn.disabled = false;

    if (detailUsername)    detailUsername.value    = user.username;
    if (detailDisplayName) detailDisplayName.value = user.displayName ?? '';
    if (detailRole)        detailRole.value        = (user.role ?? 'USER').toUpperCase();
    if (detailStatus)      detailStatus.value      = originalStatus;
    if (detailDescription) detailDescription.value = user.description ?? '';
  }

  tbody?.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-username]');
    if (!tr) return;
    $$('tr.selected-row', tbody).forEach((r) => r.classList.remove('selected-row'));
    tr.classList.add('selected-row');
    const user = allUsers.find((u) => u.username === tr.dataset.username);
    if (user) fillDetailPanel(user);
  });

  detailSaveBtn?.addEventListener('click', async () => {
    if (!selectedUsername) return;
    if (detailFormMsg) detailFormMsg.hidden = true;
    detailSaveBtn.disabled = true;

    try {
      const enc       = encodeURIComponent(selectedUsername);
      const newStatus = (detailStatus?.value ?? '').toUpperCase();

      // 기본 정보(이름/권한/설명)를 먼저 저장하고, 성공하면 상태를 바꾼다 —
      // 한쪽만 저장되는 일이 없게 차례로 보낸다.
      let failed = null, infoSaved = false;
      const infoRes = await apiFetch(`/api/users/${enc}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: detailDisplayName?.value.trim() ?? '',
          role:        (detailRole?.value ?? 'USER').toLowerCase(),
          description: detailDescription?.value.trim() ?? '',
        }),
      });
      if (!infoRes.ok) failed = infoRes;
      else {
        infoSaved = true;
        // 상태 변경 (ACTIVE / DISABLED / LOCKED 모두 PUT /status로 처리)
        if (newStatus !== originalStatus) {
          const stRes = await apiFetch(`/api/users/${enc}/status`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: newStatus.toLowerCase() }),
          });
          if (!stRes.ok) failed = stRes;
        }
      }

      if (failed) {
        const data = await failed.json().catch(() => ({}));
        showDetailMsg((infoSaved ? '기본 정보는 저장됐지만 상태 변경 실패: ' : '') + (errText(data.error) ?? `저장 실패 (${failed.status})`));
        if (infoSaved) await loadUsers();
      } else {
        showDetailMsg('저장되었습니다.', false);
        await loadUsers();
        const updated = allUsers.find((u) => u.username === selectedUsername);
        if (updated) fillDetailPanel(updated);
        const row = $$('tr[data-username]', tbody).find((tr) => tr.dataset.username === selectedUsername);
        row?.classList.add('selected-row');
      }
    } catch {
      showDetailMsg('네트워크 오류가 발생했습니다.');
    } finally {
      detailSaveBtn.disabled = false;
    }
  });

  detailResetPwBtn?.addEventListener('click', async () => {
    if (!selectedUsername) return;
    // 초기 비밀번호: 0을 비밀번호 최소 길이만큼(최소 8자리)
    const initPw = '0'.repeat(Math.max(8, minPwLen));
    if (!confirm(`'${selectedUsername}' 사용자의 비밀번호를 초기 비밀번호(${initPw})로 바꿉니다.\n지금 비밀번호로는 로그인할 수 없게 됩니다. 계속하시겠습니까?`)) return;
    if (detailFormMsg) detailFormMsg.hidden = true;
    detailResetPwBtn.disabled = true;

    try {
      const res = await apiFetch(
        `/api/users/${encodeURIComponent(selectedUsername)}/password`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword: initPw }),
        }
      );
      if (res.ok) {
        showDetailMsg(`초기 비밀번호 ${initPw}으로 바꿨습니다. 사용자에게 알리고, 로그인한 뒤 바꾸게 하세요.`, false);
      } else {
        const data = await res.json().catch(() => ({}));
        showDetailMsg(errText(data.error) ?? `초기화 실패 (${res.status})`);
      }
    } catch {
      showDetailMsg('네트워크 오류가 발생했습니다.');
    } finally {
      detailResetPwBtn.disabled = false;
    }
  });

  detailDeleteBtn?.addEventListener('click', async () => {
    if (!selectedUsername) return;
    if (!confirm(`'${selectedUsername}' 사용자를 삭제하시겠습니까?`)) return;
    if (detailFormMsg) detailFormMsg.hidden = true;
    detailDeleteBtn.disabled = true;

    try {
      const res = await apiFetch(
        `/api/users/${encodeURIComponent(selectedUsername)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        selectedUsername = null;
        originalStatus   = null;
        if (detailForm) detailForm.hidden = true;
        await loadUsers();
      } else {
        const data = await res.json().catch(() => ({}));
        showDetailMsg(errText(data.error) ?? `삭제 실패 (${res.status})`);
        detailDeleteBtn.disabled = false;
      }
    } catch {
      showDetailMsg('네트워크 오류가 발생했습니다.');
      detailDeleteBtn.disabled = false;
    }
  });

  // ── 사용자 추가 모달 ─────────────────────────────────────────────────────────
  const addUserModal    = $('#addUserModal');
  const nuUsername      = $('#nuUsername');
  const nuDisplayName   = $('#nuDisplayName');
  const nuPassword      = $('#nuPassword');
  const nuRole          = $('#nuRole');
  const nuDescription   = $('#nuDescription');
  const nuFormMsg       = $('#nuFormMsg');
  const nuSubmitBtn     = $('#nuSubmitBtn');

  function openAddModal() {
    resetAddForm();
    if (addUserModal) addUserModal.hidden = false;
  }

  function closeAddModal() {
    if (addUserModal) addUserModal.hidden = true;
  }

  function resetAddForm() {
    if (nuUsername)    nuUsername.value    = '';
    if (nuDisplayName) nuDisplayName.value = '';
    if (nuPassword)    nuPassword.value    = '';
    if (nuRole)        nuRole.value        = 'USER';
    if (nuDescription) nuDescription.value = '';
    if (nuFormMsg) { nuFormMsg.textContent = ''; nuFormMsg.hidden = true; }
    if (nuSubmitBtn) nuSubmitBtn.disabled = false;
  }

  function showFormMsg(msg) {
    if (!nuFormMsg) return;
    nuFormMsg.textContent = msg;
    nuFormMsg.hidden = false;
  }

  async function submitAddUser() {
    const username    = nuUsername?.value.trim()    ?? '';
    const displayName = nuDisplayName?.value.trim() ?? '';
    const password    = nuPassword?.value           ?? '';
    const role        = nuRole?.value               ?? 'USER';
    const description = nuDescription?.value.trim() ?? '';

    if (!username) { showFormMsg('사용자 ID를 입력하세요.'); return; }
    if (!password) { showFormMsg('비밀번호를 입력하세요.'); return; }
    if (password.length < minPwLen) { showFormMsg(`비밀번호는 ${minPwLen}자 이상이어야 합니다.`); return; }

    if (nuSubmitBtn) nuSubmitBtn.disabled = true;
    if (nuFormMsg)   nuFormMsg.hidden = true;

    try {
      const body = { username, password, role: role.toLowerCase() };
      if (displayName) body.displayName = displayName;
      if (description) body.description = description;

      const res = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        closeAddModal();
        await loadUsers();
      } else {
        const data = await res.json().catch(() => ({}));
        showFormMsg(errText(data.error ?? data.message) ?? `오류가 발생했습니다. (${res.status})`);
        if (nuSubmitBtn) nuSubmitBtn.disabled = false;
      }
    } catch (err) {
      showFormMsg('네트워크 오류가 발생했습니다.');
      if (nuSubmitBtn) nuSubmitBtn.disabled = false;
    }
  }

  $('#clearHistoryBtn')?.addEventListener('click', async () => {
    if (!confirm('로그인 이력 전체를 삭제하시겠습니까?')) return;
    try {
      const res = await apiFetch('/api/users/login-history', { method: 'DELETE' });

      if (res.ok) {
        await loadLoginHistory();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(errText(data.error) ?? `삭제 실패 (${res.status})`);
      }
    } catch {
      alert('네트워크 오류가 발생했습니다.');
    }
  });

  $('#addUserBtn')?.addEventListener('click', openAddModal);
  $('#addUserModalClose')?.addEventListener('click', closeAddModal);
  $('#nuCancelBtn')?.addEventListener('click', closeAddModal);
  $('#nuSubmitBtn')?.addEventListener('click', submitAddUser);

  // ── 로그인 보안 정책 ─────────────────────────────────────────────────────────
  const policyMaxFailed      = $('#policyMaxFailed');
  const policySessionTimeout = $('#policySessionTimeout');
  const policyMinPwLen       = $('#policyMinPwLen');
  const policyMsg            = $('#policyMsg');
  const policySaveBtn        = $('#policySaveBtn');

  function showPolicyMsg(msg, isError = true) {
    if (!policyMsg) return;
    policyMsg.textContent  = msg;
    policyMsg.style.color  = isError ? '#ff5d62' : '#4cd96b';
    policyMsg.hidden       = false;
  }

  let minPwLen = 8;   // 보안 정책의 비밀번호 최소 길이(사용자 추가·비밀번호 리셋에서 씀)

  async function loadSecurityPolicy() {
    try {
      const res = await apiFetch('/api/users/security-policy');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      // 선택지에 없는 값(API로 넣은 값 등)도 그대로 보여 준다 — 저장할 때 엉뚱한 값으로 덮지 않게
      setSelectValue(policyMaxFailed,      d.maxFailedAttempts,     (v) => `${v}회`);
      setSelectValue(policySessionTimeout, d.sessionTimeoutMinutes ?? 0, (v) => `${v}분`);
      setSelectValue(policyMinPwLen,       d.minPasswordLength,     (v) => `${v}자`);
      if (Number(d.minPasswordLength) > 0) minPwLen = Number(d.minPasswordLength);
      const pwInput = $('#nuPassword');
      if (pwInput) pwInput.placeholder = `${minPwLen}자 이상`;
    } catch (err) {
      console.error('security-policy fetch error:', err);
    }
  }

  policySaveBtn?.addEventListener('click', async () => {
    if (policyMsg) policyMsg.hidden = true;
    policySaveBtn.disabled = true;
    try {
      const res = await apiFetch('/api/users/security-policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maxFailedAttempts:     parseInt(policyMaxFailed?.value      ?? '5',  10),
          sessionTimeoutMinutes: parseInt(policySessionTimeout?.value ?? '0', 10),   // 0 = 적용 안 함(자동 로그아웃 없음)
          minPasswordLength:     parseInt(policyMinPwLen?.value       ?? '8',  10),
          // autoLogout은 보내지 않음 — 2단계(웹 무조작 자동 로그아웃) 보류로 화면에서 숨김, 서버 값 유지
        }),
      });
      if (res.ok) {
        minPwLen = parseInt(policyMinPwLen?.value ?? '8', 10) || 8;
        showPolicyMsg('저장되었습니다.', false);
      } else {
        const data = await res.json().catch(() => ({}));
        showPolicyMsg(errText(data.error) ?? `저장 실패 (${res.status})`);
      }
    } catch {
      showPolicyMsg('네트워크 오류가 발생했습니다.');
    } finally {
      policySaveBtn.disabled = false;
    }
  });

  loadSecurityPolicy();

})();
