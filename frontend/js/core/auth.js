/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - AUTHENTICATION, RBAC & DYNAMIC PAGE PERMISSIONS (V2.3)
 * File: frontend/js/core/auth.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const CANTEEN_POS_ROLES = ['canteen_admin', 'canteen_cashier', 'counter1', 'counter2', 'counter3'];
  const PM_CASHIER_ROLES = ['pm_cashier1', 'pm_cashier2'];

  const PERM_GROUPS = {
    ADMIN_FULL: [
      'can_view', 'can_add', 'can_edit', 'can_delete', 'can_manage_grades',
      'can_manage_coa', 'can_backup', 'can_access_hr', 'pos_admin', 'pos_sell', 'canteen_settle'
    ],
    ALL_LEDGERS_RW: [
      'can_view', 'can_add', 'can_edit', 'can_delete', 'can_manage_grades',
      'can_manage_coa', 'can_access_hr', 'can_backup', 'pos_admin', 'canteen_settle', 'pos_sell'
    ],
    GENERAL_LEDGERS_RW: [
      'can_view', 'can_add', 'can_edit', 'can_delete', 'pos_sell'
    ],
    VIEW_ONLY: ['can_view']
  };

  const NORMALIZED_ROLE_PERMS = {
    admin: PERM_GROUPS.ADMIN_FULL,
    finance: PERM_GROUPS.ALL_LEDGERS_RW,
    hr: PERM_GROUPS.ALL_LEDGERS_RW,
    hrstaff: PERM_GROUPS.ALL_LEDGERS_RW,
    accountant: PERM_GROUPS.GENERAL_LEDGERS_RW,
    cashier: PERM_GROUPS.GENERAL_LEDGERS_RW,
    maincashier: PERM_GROUPS.GENERAL_LEDGERS_RW,
    staff: PERM_GROUPS.GENERAL_LEDGERS_RW,
    owner: PERM_GROUPS.VIEW_ONLY,
    viewer: PERM_GROUPS.VIEW_ONLY
  };

  function getNormRole(roleOverride = null) {
    const raw = roleOverride || window.AppState?.currentUserRole || localStorage.getItem('golden_user_role') || 'Viewer';
    return String(raw).trim().toLowerCase().replace(/[\s_-]/g, '');
  }

  function getStoredRolePolicy() {
    if (window.AppState?.rolePolicy) return window.AppState.rolePolicy;
    try {
      const raw = localStorage.getItem('golden_role_policy');
      if (raw) {
        const parsed = JSON.parse(raw);
        window.AppState = window.AppState || {};
        window.AppState.rolePolicy = parsed;
        return parsed;
      }
    } catch (e) { }
    return null;
  }

  function onSystemTypeChange() {
    const systemTypeEl = document.getElementById('login-system-type');
    const roleSelect = document.getElementById('login-username');
    if (!systemTypeEl || !roleSelect) return;

    const isPos = systemTypeEl.value === 'pos';

    const posRoleOptions = [
      { value: 'canteen_admin', label: 'Canteen Admin (ကန်တင်းမန်နေဂျာ)' },
      { value: 'canteen_cashier', label: 'Canteen Cashier (ပင်မအရောင်း)' },
      { value: 'counter1', label: 'Counter 1 (ကောင်တာ ၁)' },
      { value: 'counter2', label: 'Counter 2 (ကောင်တာ ၂)' },
      { value: 'counter3', label: 'Counter 3 (ကောင်တာ ၃)' },
      { value: 'pm_cashier1', label: 'PM Cashier 1 (မုန့်ဖိုးငွေကိုင် ၁)' },
      { value: 'pm_cashier2', label: 'PM Cashier 2 (မုန့်ဖိုးငွေကိုင် ၂)' }
    ];

    const erpRoleOptions = [
      'Owner', 'Admin', 'Finance', 'HR', 'Accountant', 'Cashier', 'Staff', 'Viewer'
    ].map((r) => ({ value: r, label: r }));

    const roles = isPos ? posRoleOptions : erpRoleOptions;
    const defaultText = isPos ? '-- POS Role / Counter ရွေးချယ်ပါ --' : '-- Username ရွေးချယ်ပါ --';

    roleSelect.innerHTML = `<option value="">${defaultText}</option>` +
      roles.map((r) => `<option value="${r.value}">${r.label}</option>`).join('');
  }

  function resetLoginPasswordVisibility() {
    const passwordInput = document.getElementById('login-password');
    const toggleBtn = document.getElementById('toggle-login-password');
    const eyeOpen = document.getElementById('login-eye-open');
    const eyeClosed = document.getElementById('login-eye-closed');

    if (passwordInput) passwordInput.type = 'password';
    if (toggleBtn) {
      toggleBtn.classList.remove('is-visible');
      toggleBtn.setAttribute('aria-pressed', 'false');
      toggleBtn.setAttribute('aria-label', 'Show password');
    }
    if (eyeOpen) eyeOpen.classList.remove('hidden');
    if (eyeClosed) eyeClosed.classList.add('hidden');
  }

  function toggleLoginPassword() {
    const passwordInput = document.getElementById('login-password');
    const toggleBtn = document.getElementById('toggle-login-password');
    const eyeOpen = document.getElementById('login-eye-open');
    const eyeClosed = document.getElementById('login-eye-closed');
    if (!passwordInput) return;

    const showText = passwordInput.type === 'password';
    passwordInput.type = showText ? 'text' : 'password';

    if (toggleBtn) {
      toggleBtn.classList.toggle('is-visible', showText);
      toggleBtn.setAttribute('aria-pressed', showText ? 'true' : 'false');
      toggleBtn.setAttribute('aria-label', showText ? 'Hide password' : 'Show password');
    }
    if (eyeOpen) eyeOpen.classList.toggle('hidden', showText);
    if (eyeClosed) eyeClosed.classList.toggle('hidden', !showText);

    passwordInput.focus();
  }

  function hasPermission(permissionName) {
    const norm = getNormRole();
    if (norm === 'admin') return true;

    const policy = getStoredRolePolicy();
    if (policy) {
      if ((permissionName === 'can_edit' || permissionName === 'can_add') && policy.canEdit === false) return false;
      if (permissionName === 'can_delete' && policy.canDelete === false) return false;
      if (permissionName === 'can_export' && policy.canExport === false) return false;
      if (permissionName === 'can_manage_coa') {
        return Boolean(policy.pages?.coa && policy.canEdit !== false && ['finance', 'hr', 'hrstaff'].includes(norm));
      }
    }

    const allowed = NORMALIZED_ROLE_PERMS[norm] || PERM_GROUPS.VIEW_ONLY;
    return allowed.includes(permissionName);
  }

  function isTokenExpired(token) {
    if (!token) return true;

    const expiresAt = localStorage.getItem('golden_token_expires_at');
    if (expiresAt) {
      const expNum = Number(expiresAt);
      if (!isNaN(expNum) && expNum > 0) {
        const expMs = expNum < 10000000000 ? expNum * 1000 : expNum;
        // 60-second clock skew margin
        return Date.now() >= (expMs - 60000);
      }
    }

    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4) base64 += '=';
        const payloadJson = decodeURIComponent(
          atob(base64).split('').map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')
        );
        const payload = JSON.parse(payloadJson);
        if (payload?.exp) {
          return payload.exp < (Math.floor(Date.now() / 1000) + 60);
        }
      }
    } catch (err) {
      console.warn('[Auth] JWT parse fallback:', err.message);
    }

    return false;
  }

  function clearAuthStorage() {
    const keys = [
      'golden_user_name', 'golden_user_role', 'golden_auth_token',
      'golden_user', 'golden_token_expires_at', 'golden_role_policy',
      'token', 'user'
    ];
    keys.forEach((k) => localStorage.removeItem(k));

    if (window.AppState) {
      window.AppState.currentUser = null;
      window.AppState.currentUserRole = null;
      window.AppState.authToken = null;
      window.AppState.rolePolicy = null;
    }
  }

  function validateLoginInput(username, password) {
    const errors = [];
    if (!username || username.trim().length === 0) errors.push('အသုံးပြုသူအမည် / Counter ရွေးချယ်ပါ');
    if (!password || password.trim().length === 0) errors.push('လျှို့ဝှက်နံပါတ် ဖြည့်သွင်းပါ');
    else if (password.length < 4) errors.push('လျှို့ဝှက်နံပါတ် အနည်းဆုံး ၄ လုံး ရှိရပါမည်');
    return { isValid: errors.length === 0, errors };
  }

  async function syncLiveRolePolicy() {
    if (!navigator.onLine || !localStorage.getItem('golden_auth_token')) return;
    try {
      const res = await window.callApi('getMyRolePolicy', {}, 'GET');
      if (res && res.success && res.policy) {
        window.AppState = window.AppState || {};
        window.AppState.rolePolicy = res.policy;
        localStorage.setItem('golden_role_policy', JSON.stringify(res.policy));
        applyRoleRestrictions();
      }
    } catch (e) { }
  }

  async function handleLoginSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();

    const usernameSelect = document.getElementById('login-username');
    const passwordInput = document.getElementById('login-password');
    const errorBox = document.getElementById('login-error');

    if (!usernameSelect || !passwordInput) return;

    const username = (usernameSelect.value || '').trim();
    const password = (passwordInput.value || '').trim();

    const validation = validateLoginInput(username, password);
    if (!validation.isValid) {
      if (errorBox) {
        errorBox.innerText = validation.errors.join(' | ');
        errorBox.classList.remove('hidden');
      }
      return;
    }

    if (errorBox) errorBox.classList.add('hidden');
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    try {
      const response = await window.callApi('checkLogin', { username, password, forceRefresh: true });
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);

      if (response && response.success) {
        const resUser = String(response.user ? response.user.username : (response.username || username)).trim();
        const resRole = String(response.user ? response.user.role : (response.role || 'Admin')).trim();
        const resRoleLower = resRole.toLowerCase();
        const resName = String(response.user ? (response.user.name || resUser) : resUser).trim();
        const resToken = response.token;
        const resPolicy = response.policy || null;

        if (!resToken) {
          if (errorBox) {
            errorBox.innerText = 'Server မှ Auth Token မရရှိပါ။ ထပ်မံကြိုးစားပါ။';
            errorBox.classList.remove('hidden');
          }
          return;
        }

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        if (window.COAUI?.invalidateCOACache) window.COAUI.invalidateCOACache();

        window.AppState = window.AppState || {};
        window.AppState.currentUser = resUser;
        window.AppState.currentUserRole = resRole;
        window.AppState.authToken = resToken;
        window.AppState.rolePolicy = resPolicy;

        const defaultTtlMs = 8 * 60 * 60 * 1000;
        const expiresAt = Date.now() + (response.expiresInMs || defaultTtlMs);
        const userObj = JSON.stringify({ username: resUser, role: resRole, name: resName });

        localStorage.setItem('golden_user_name', resUser);
        localStorage.setItem('golden_user_role', resRole);
        localStorage.setItem('golden_auth_token', resToken);
        localStorage.setItem('golden_user', userObj);
        localStorage.setItem('golden_token_expires_at', String(expiresAt));
        if (resPolicy) {
          localStorage.setItem('golden_role_policy', JSON.stringify(resPolicy));
        }
        localStorage.setItem('token', resToken);
        localStorage.setItem('user', userObj);

        if (CANTEEN_POS_ROLES.includes(resRoleLower)) {
          window.location.replace('canteen-pos.html');
          return;
        }
        if (PM_CASHIER_ROLES.includes(resRoleLower)) {
          window.location.replace('pm-cashier.html');
          return;
        }

        if (window.location.search.includes('session_expired')) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }

        resetLoginPasswordVisibility();
        showWorkspace();
        applyRoleRestrictions();

        if (typeof window.switchTab === 'function') {
          const initialTab = (resRoleLower === 'cashier' || resRoleLower === 'maincashier') ? 'cashier' : 'dashboard';
          window.switchTab(initialTab);
        }

        if (typeof window.showToast === 'function') {
          window.showToast('SUCCESS', `မင်္ဂလာပါ ${resName} (${resRole})၊ လော့ဂ်အင် ဝင်ရောက်မှု အောင်မြင်ပါသည်။`);
        }

        if (typeof window.updatePendingUI === 'function') {
          window.updatePendingUI();
        }

        if (typeof window.prefetchOfflineMasterData === 'function') {
          window.prefetchOfflineMasterData(false);
        }
      } else if (errorBox) {
        errorBox.innerText = response?.message || 'အသုံးပြုသူအမည် သို့မဟုတ် လျှို့ဝှက်နံပါတ် မှားယွင်းနေပါသည်။';
        errorBox.classList.remove('hidden');
      }
    } catch (err) {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      if (errorBox) {
        errorBox.innerText = 'ဆာဗာ ချိတ်ဆက်မှု အမှား ဖြစ်ပေါ်ခဲ့သည်: ' + err.message;
        errorBox.classList.remove('hidden');
      }
    }
  }

  function checkExistingSession() {
    const savedUser = localStorage.getItem('golden_user_name');
    const savedRole = localStorage.getItem('golden_user_role');
    const savedToken = localStorage.getItem('golden_auth_token');

    if (savedUser && savedRole && savedToken) {
      if (isTokenExpired(savedToken)) {
        clearAuthStorage();
        showLogin();
        if (typeof window.showToast === 'function') {
          window.showToast('WARNING', 'လော့ဂ်အင် သက်တမ်း ကုန်ဆုံးသွားပါပြီ။ ကျေးဇူးပြု၍ ပြန်လည် လော့ဂ်အင် ဝင်ပါ။');
        }
        return;
      }

      const savedRoleLower = String(savedRole).trim().toLowerCase();
      if (CANTEEN_POS_ROLES.includes(savedRoleLower)) {
        if (!window.location.pathname.endsWith('canteen-pos.html')) {
          window.location.replace('canteen-pos.html');
        }
        return;
      }
      if (PM_CASHIER_ROLES.includes(savedRoleLower)) {
        if (!window.location.pathname.endsWith('pm-cashier.html')) {
          window.location.replace('pm-cashier.html');
        }
        return;
      }

      window.AppState = window.AppState || {};
      window.AppState.currentUser = savedUser;
      window.AppState.currentUserRole = savedRole;
      window.AppState.authToken = savedToken;
      window.AppState.rolePolicy = getStoredRolePolicy();

      showWorkspace();
      applyRoleRestrictions();

      if (typeof window.switchTab === 'function') {
        const initialTab = (savedRoleLower === 'cashier' || savedRoleLower === 'maincashier') ? 'cashier' : 'dashboard';
        window.switchTab(initialTab);
      }

      if (typeof window.updatePendingUI === 'function') {
        window.updatePendingUI();
      }

      // Sync latest permissions from database in background
      syncLiveRolePolicy();
    } else {
      showLogin();
    }
  }

  function applyRoleRestrictions() {
    const normRole = getNormRole();
    const isAdmin = normRole === 'admin';
    const policy = getStoredRolePolicy();

    // 1. System Settings: STRICTLY ADMIN-ONLY
    const btnSettings = document.getElementById('btn-settings');
    if (btnSettings) {
      btnSettings.classList.toggle('hidden', !isAdmin);
    }

    // 2. Dynamic Sidebar Page Permissions (15 ERP Pages)
    const pageKeyMap = {
      'dashboard': 'btn-dashboard',
      'bank': 'btn-bank',
      'cash': 'btn-cash',
      'income': 'btn-income',
      'office': 'btn-office',
      'kitchen': 'btn-kitchen',
      'hr': 'btn-hr',
      'student': 'btn-student',
      'staff': 'btn-staff',
      'uniform': 'btn-uniform',
      'promotion': 'btn-promotion',
      'cashier': 'btn-cashier',
      'student-money': 'btn-student-money',
      'report-financial': 'btn-report-financial',
      'coa': 'btn-coa'
    };

    Object.keys(pageKeyMap).forEach((pKey) => {
      const btn = document.getElementById(pageKeyMap[pKey]);
      if (!btn) return;

      if (isAdmin) {
        btn.classList.remove('hidden');
      } else if (policy && policy.pages && typeof policy.pages[pKey] === 'boolean') {
        btn.classList.toggle('hidden', !policy.pages[pKey]);
      } else {
        const isHrBlocked = ['accountant', 'cashier', 'maincashier', 'staff'].includes(normRole);
        if ((pKey === 'hr' || pKey === 'staff') && isHrBlocked) {
          btn.classList.add('hidden');
        } else {
          btn.classList.remove('hidden');
        }
      }
    });

    // 3. Action Capabilities (Can Add/Edit, Can Delete, Can Export)
    const canEdit = isAdmin || (policy ? policy.canEdit !== false : (normRole !== 'owner' && normRole !== 'viewer'));
    const canDelete = isAdmin || (policy ? policy.canDelete !== false : (normRole !== 'owner' && normRole !== 'viewer'));
    const canExport = isAdmin || (policy ? policy.canExport !== false : true);

    document.documentElement.classList.toggle('role-readonly', !canEdit);
    document.body.classList.toggle('hide-delete-btn', !canDelete);
    document.body.classList.toggle('hide-export-btn', !canExport);
  }

  function showWorkspace() {
    document.documentElement.className = 'dark is-authed';
    const overlay = document.getElementById('login-overlay');
    const ws = document.getElementById('erp-workspace');

    if (overlay) {
      overlay.classList.remove('flex');
      overlay.classList.add('hidden');
      overlay.style.setProperty('display', 'none', 'important');
    }
    if (ws) {
      ws.classList.remove('hidden');
      ws.classList.add('flex');
      ws.style.setProperty('display', 'flex', 'important');
    }
  }

  function showLogin() {
    document.documentElement.className = 'dark not-authed';
    const overlay = document.getElementById('login-overlay');
    const ws = document.getElementById('erp-workspace');

    if (overlay) {
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
      overlay.style.setProperty('display', 'flex', 'important');
    }
    if (ws) {
      ws.classList.remove('flex');
      ws.classList.add('hidden');
      ws.style.setProperty('display', 'none', 'important');
    }

    const passwordInput = document.getElementById('login-password');
    if (passwordInput) passwordInput.value = '';
    resetLoginPasswordVisibility();
  }

  function handleLogout() {
    if (confirm('စနစ်မှ ထွက်ခွာလိုပါသလား။')) {
      clearAuthStorage();
      if (window.clearAllApiCache) window.clearAllApiCache();
      if (window.COAUI?.invalidateCOACache) window.COAUI.invalidateCOACache();

      showLogin();
      if (typeof window.showToast === 'function') {
        window.showToast('SUCCESS', 'စနစ်မှ အောင်မြင်စွာ ထွက်ခွာပြီးပါပြီ။');
      }
      setTimeout(() => { window.location.href = '/'; }, 200);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      if (document.getElementById('login-system-type')) {
        onSystemTypeChange();
      }
    });
  }

  window.CANTEEN_POS_ROLES = CANTEEN_POS_ROLES;
  window.PM_CASHIER_ROLES = PM_CASHIER_ROLES;
  window.onSystemTypeChange = onSystemTypeChange;
  window.toggleLoginPassword = toggleLoginPassword;
  window.hasPermission = hasPermission;
  window.isTokenExpired = isTokenExpired;
  window.clearAuthStorage = clearAuthStorage;
  window.handleLoginSubmit = handleLoginSubmit;
  window.handleLogout = handleLogout;
  window.showWorkspace = showWorkspace;
  window.showLogin = showLogin;
  window.checkExistingSession = checkExistingSession;
  window.applyRoleRestrictions = applyRoleRestrictions;
  window.getStoredRolePolicy = getStoredRolePolicy;
  window.syncLiveRolePolicy = syncLiveRolePolicy;

})(window);
