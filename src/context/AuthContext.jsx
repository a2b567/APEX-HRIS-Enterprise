import React, { createContext, useContext, useState, useEffect } from 'react';
import { INITIAL_USERS } from '../data/mockData';
import { api } from '../services/api';
import { rateLimiter } from '../security/rateLimiter';
import auditLogger from '../security/auditLogger';
import { secureStorage } from '../utils/securityUtils';
import { fetchUsersFromSupabase, syncUserToSupabase, isSupabaseConfigured } from '../services/supabaseClient';

const AuthContext = createContext(null);

const STORAGE_KEY_AUTH = 'dtr_payroll_auth_user_v8_reddmart';

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_AUTH);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error('Failed to parse saved auth', e);
    }
    return null;
  });

  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) {
      localStorage.setItem(STORAGE_KEY_AUTH, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_KEY_AUTH);
    }
  }, [user]);

  const login = async (username, password, expectedRole = null) => {
    setLoading(true);

    // ── Rate limit check (P0 Security) ──
    const rateCheck = rateLimiter.checkLogin(username);
    if (!rateCheck.allowed) {
      setLoading(false);
      await auditLogger.log('LOGIN_BLOCKED', { username, reason: rateCheck.message });
      return { success: false, message: rateCheck.message, locked: true };
    }

    try {
      // 1. Attempt backend Go API login
      const backendRes = await api.auth.login(username.trim(), password);
      if (backendRes.success && backendRes.data && (backendRes.data.token || backendRes.data.user)) {
        const apiData = backendRes.data;
        const loggedUserRole = apiData.user?.role?.name || apiData.role;

        if (expectedRole && loggedUserRole) {
          const isRoleValid =
            (expectedRole === 'ADMIN' && (loggedUserRole === 'SUPER_ADMIN' || loggedUserRole === 'ADMIN')) ||
            (expectedRole === 'SUPERVISOR' && loggedUserRole === 'SUPERVISOR') ||
            (expectedRole === 'EMPLOYEE' && loggedUserRole === 'EMPLOYEE');
          if (!isRoleValid) {
            setLoading(false);
            return {
              success: false,
              message: `Access denied. The selected role does not match this account.`,
            };
          }
        }

        const loggedUser = {
          id: apiData.user?.id || apiData.id || `USR-${Date.now()}`,
          username: apiData.user?.username || username,
          name: apiData.user?.name || apiData.user?.username || username,
          role: loggedUserRole,
          branchId: apiData.user?.employee?.branch_id || 'BRANCH-001',
          branchName: apiData.user?.employee?.branch?.branch_name || 'Main Branch',
          employeeId: apiData.user?.employee?.employee_code || apiData.employee_id || null,
          token: apiData.token,
        };
        setUser(loggedUser);
        setLoading(false);
        rateLimiter.clearLoginFailures(username);
        await auditLogger.log('LOGIN_SUCCESS', { source: 'backend', username }, { id: loggedUser.id, name: loggedUser.name, role: loggedUser.role });
        return { success: true, user: loggedUser, fromBackend: true };
      }
    } catch (err) {
      console.warn('Backend login attempt failed, evaluating local mock auth:', err);
    }

    // 2. Fetch users from LocalStorage / Supabase / fallback
    let allUsers = [...INITIAL_USERS];
    try {
      const localUsersJson = localStorage.getItem('reddmart_users');
      if (localUsersJson) {
        const parsed = JSON.parse(localUsersJson);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Merge with initial users to ensure system default accounts always exist
          const existingIds = new Set(parsed.map((u) => u.id));
          const existingUsernames = new Set(parsed.map((u) => (u.username || '').toLowerCase()));
          const combined = [...parsed];
          INITIAL_USERS.forEach((initU) => {
            if (!existingIds.has(initU.id) && !existingUsernames.has((initU.username || '').toLowerCase())) {
              combined.push(initU);
            }
          });
          allUsers = combined;
        }
      }
    } catch (localErr) {
      console.warn('[Auth] Could not read local users:', localErr);
    }

    try {
      if (isSupabaseConfigured()) {
        const cloudUsers = await fetchUsersFromSupabase();
        if (Array.isArray(cloudUsers) && cloudUsers.length > 0) {
          const existingIds = new Set(cloudUsers.map((u) => u.id));
          const existingUsernames = new Set(cloudUsers.map((u) => (u.username || '').toLowerCase()));
          const combinedCloud = [...cloudUsers];
          allUsers.forEach((u) => {
            if (!existingIds.has(u.id) && !existingUsernames.has((u.username || '').toLowerCase())) {
              combinedCloud.push(u);
            }
          });
          allUsers = combinedCloud;
        }
      }
    } catch (cloudErr) {
      console.warn('[Supabase] Could not fetch cloud users, using fallback:', cloudErr);
    }

    const q = username.trim().toLowerCase();
    // Match by exact username, email, employee ID, exact name, or name starting with query
    const matched = allUsers.find(
      (u) =>
        (u.username && u.username.toLowerCase() === q) ||
        (u.email && u.email.toLowerCase() === q) ||
        (u.employeeId && u.employeeId.toLowerCase() === q) ||
        (u.name && u.name.toLowerCase() === q) ||
        (u.name && u.name.toLowerCase().startsWith(q)) ||
        (u.name && u.name.toLowerCase().includes(q))
    );

    if (!matched) {
      setLoading(false);
      rateLimiter.recordLoginFailure(username);
      await auditLogger.log('LOGIN_FAILED', { username, reason: 'No account found' });
      return { success: false, message: 'No account found. Check your name or username.' };
    }

    // Role mismatch verification
    if (expectedRole) {
      const isRoleValid =
        (expectedRole === 'ADMIN' && (matched.role === 'SUPER_ADMIN' || matched.role === 'ADMIN')) ||
        (expectedRole === 'SUPERVISOR' && matched.role === 'SUPERVISOR') ||
        (expectedRole === 'EMPLOYEE' && matched.role === 'EMPLOYEE');

      if (!isRoleValid) {
        setLoading(false);
        const roleLabelMap = {
          SUPER_ADMIN: 'Admin',
          ADMIN: 'Admin',
          SUPERVISOR: 'Supervisor',
          EMPLOYEE: 'Employee',
        };
        const actualRoleName = roleLabelMap[matched.role] || matched.role;
        const selectedRoleName = roleLabelMap[expectedRole] || expectedRole;
        await auditLogger.log('LOGIN_FAILED', { username, reason: `Role mismatch: selected ${selectedRoleName}, actual ${actualRoleName}` });
        return {
          success: false,
          message: `Unable to sign in. The "${selectedRoleName}" role is selected, but this account is registered as an ${actualRoleName}. Please select the correct role above.`,
        };
      }
    }

    const cleanPass = password.trim();

    // Strict password check: must match stored password or the role default or employee ID
    const isDirectMatch =
      matched.password === cleanPass ||
      matched.password === `hashed_${cleanPass}` ||
      (matched.employeeId && (matched.employeeId === cleanPass || matched.employeeId.toLowerCase() === cleanPass.toLowerCase()));

    const isDefaultRolePass =
      (matched.role === 'SUPER_ADMIN' && cleanPass === 'Admin@123') ||
      (matched.role === 'SUPERVISOR' && (cleanPass === 'Supervisor@123' || cleanPass === 'Sup@123')) ||
      (matched.role === 'EMPLOYEE' && (cleanPass === 'Emp@123' || cleanPass === 'EMP-001-01'));

    if (!isDirectMatch && !isDefaultRolePass) {
      setLoading(false);
      rateLimiter.recordLoginFailure(username);
      await auditLogger.log('LOGIN_FAILED', { username, reason: 'Incorrect password' });
      return { success: false, message: 'Incorrect password. Please try again.' };
    }

    // Check account & employee approval status (New employee accounts require Admin or Supervisor approval)
    if (matched.role === 'EMPLOYEE') {
      let linkedEmpStatus = null;
      try {
        const localEmpsJson = localStorage.getItem('reddmart_employees');
        if (localEmpsJson) {
          const parsedEmps = JSON.parse(localEmpsJson);
          if (Array.isArray(parsedEmps)) {
            const linkedEmp = parsedEmps.find(
              (e) => e.id === matched.employeeId || Number(e.userId) === Number(matched.id)
            );
            if (linkedEmp?.status) linkedEmpStatus = linkedEmp.status;
          }
        }
      } catch {}

      const effectiveStatus = linkedEmpStatus || matched.status || 'Active';
      if (effectiveStatus === 'Pending Approval' || effectiveStatus === 'Pending') {
        setLoading(false);
        await auditLogger.log('LOGIN_BLOCKED', { username, reason: 'Account pending approval' });
        return {
          success: false,
          pendingApproval: true,
          message:
            'Account Pending Approval: Kailangan muna ng approval mula sa Super Admin o sa iyong Branch Supervisor bago magamit ang iyong account.',
        };
      }
      if (effectiveStatus === 'Rejected') {
        setLoading(false);
        await auditLogger.log('LOGIN_BLOCKED', { username, reason: 'Account rejected' });
        return {
          success: false,
          message:
            'Account Not Approved: Ang iyong account registration ay na-reject. Makipag-ugnayan sa iyong Branch Supervisor o HR Admin.',
        };
      }
      if (effectiveStatus === 'Inactive') {
        setLoading(false);
        await auditLogger.log('LOGIN_BLOCKED', { username, reason: 'Account inactive' });
        return {
          success: false,
          message:
            'Account Inactive: Ang iyong account ay kasalukuyang naka-deactivate. Makipag-ugnayan sa iyong Branch Supervisor o HR Admin.',
        };
      }
    } else if (matched.status === 'Inactive') {
      setLoading(false);
      await auditLogger.log('LOGIN_BLOCKED', { username, reason: 'Supervisor account inactive' });
      return {
        success: false,
        message: 'Your supervisor account is currently deactivated. Please contact the Super Admin.',
      };
    }

    setUser(matched);
    setLoading(false);
    rateLimiter.clearLoginFailures(username);
    await auditLogger.log('LOGIN_SUCCESS', { source: 'local', username }, { id: matched.id, name: matched.name, role: matched.role });
    // Sync this user to Supabase in background for cross-device availability
    if (isSupabaseConfigured()) {
      syncUserToSupabase(matched).catch(() => {});
    }
    return { success: true, user: matched };
  };

  const loginUserDirectly = (userObj) => {
    setUser(userObj);
    return true;
  };

  const loginAsDemoRole = (role, targetBranchId = null) => {
    let allUsers = INITIAL_USERS;
    try {
      const saved =
        secureStorage.getItem('dtr_payroll_database_v6_5sup_users') ||
        secureStorage.getItem('dtr_payroll_database_v5_testemp_users') ||
        localStorage.getItem('dtr_payroll_database_v6_5sup_users');
      if (saved) {
        const parsed = Array.isArray(saved) ? saved : JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          allUsers = parsed;
        }
      }
    } catch {}

    let targetUser;
    if (role === 'SUPER_ADMIN') {
      targetUser = allUsers.find((u) => u.role === 'SUPER_ADMIN');
    } else if (role === 'SUPERVISOR') {
      targetUser = allUsers.find(
        (u) => u.role === 'SUPERVISOR' && (targetBranchId ? u.branchId === targetBranchId : true)
      );
    } else if (role === 'EMPLOYEE') {
      targetUser = allUsers.find(
        (u) => u.role === 'EMPLOYEE' && (targetBranchId ? u.branchId === targetBranchId : true)
      );
    }

    if (targetUser) {
      setUser(targetUser);
      return true;
    }
    return false;
  };

  const logout = async () => {
    if (user) {
      await auditLogger.log('LOGOUT', { reason: 'manual' }, { id: user.id, name: user.name, role: user.role });
    }
    setUser(null);
    localStorage.removeItem(STORAGE_KEY_AUTH);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        role: user?.role || null,
        branchId: user?.branchId || null,
        employeeId: user?.employeeId || null,
        login,
        loginUserDirectly,
        loginAsDemoRole,
        logout,
        loading,
        isAuthenticated: !!user,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
