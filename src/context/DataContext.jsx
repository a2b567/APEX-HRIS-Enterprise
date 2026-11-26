import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  INITIAL_BRANCHES,
  INITIAL_USERS,
  INITIAL_EMPLOYEES,
  INITIAL_SETTINGS,
  INITIAL_SHIFTS,
  INITIAL_SCHEDULES,
  INITIAL_CORRECTIONS,
  generateInitialAttendanceLogs,
} from '../data/mockData';
import { calculateTimeEntry } from '../utils/dtrCalculator';
import { parseQRPayload, createEmployeeQRToken } from '../utils/qrUtils';
import { soundFeedback } from '../utils/audioFeedback';
import {
  deleteUserFromSupabase,
  deleteEmployeeFromSupabase,
  deleteBranchFromSupabase,
  isSupabaseConfigured,
  fetchUsersFromSupabase,
  fetchEmployeesFromSupabase,
  fetchBranchesFromSupabase,
  fetchAttendanceLogsFromSupabase,
  logAttendanceToSupabase,
  fetchDisbursementsFromSupabase,
  syncUserToSupabase,
  syncEmployeeToSupabase,
  syncBranchToSupabase,
  subscribeToDataChanges,
  broadcastDataChanged,
} from '../services/supabaseClient';

export const DataContext = createContext(null);

export const DataProvider = ({ children }) => {
  const [branches, setBranches] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_branches');
      return saved ? JSON.parse(saved) : INITIAL_BRANCHES;
    } catch {
      return INITIAL_BRANCHES;
    }
  });

  const mergeWithInitialUsers = (list) => {
    if (!Array.isArray(list) || list.length === 0) return INITIAL_USERS;
    const existingIds = new Set(list.map((u) => Number(u.id)));
    const existingUsernames = new Set(list.map((u) => (u.username || '').toLowerCase()));
    const merged = [...list];
    INITIAL_USERS.forEach((initU) => {
      if (!existingIds.has(Number(initU.id)) && !existingUsernames.has((initU.username || '').toLowerCase())) {
        merged.push(initU);
      }
    });
    return merged;
  };

  const mergeWithInitialEmployees = (list) => {
    if (!Array.isArray(list) || list.length === 0) return INITIAL_EMPLOYEES;
    const existingIds = new Set(list.map((e) => e.id));
    const merged = [...list];
    INITIAL_EMPLOYEES.forEach((initE) => {
      if (!existingIds.has(initE.id)) {
        merged.push(initE);
      }
    });
    return merged;
  };

  const [users, setUsers] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_users');
      return saved ? mergeWithInitialUsers(JSON.parse(saved)) : INITIAL_USERS;
    } catch {
      return INITIAL_USERS;
    }
  });

  const [employees, setEmployees] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_employees');
      return saved ? mergeWithInitialEmployees(JSON.parse(saved)) : INITIAL_EMPLOYEES;
    } catch {
      return INITIAL_EMPLOYEES;
    }
  });

  const [attendanceLogs, setAttendanceLogs] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_attendance_logs');
      return saved ? JSON.parse(saved) : generateInitialAttendanceLogs();
    } catch {
      return generateInitialAttendanceLogs();
    }
  });

  const [disbursements, setDisbursements] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_disbursements');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    try { localStorage.setItem('reddmart_branches', JSON.stringify(branches)); } catch {}
  }, [branches]);

  useEffect(() => {
    try { localStorage.setItem('reddmart_users', JSON.stringify(users)); } catch {}
  }, [users]);

  useEffect(() => {
    try { localStorage.setItem('reddmart_employees', JSON.stringify(employees)); } catch {}
  }, [employees]);

  useEffect(() => {
    try { localStorage.setItem('reddmart_disbursements', JSON.stringify(disbursements)); } catch {}
  }, [disbursements]);

  const attendanceLogsRef = useRef(attendanceLogs);
  useEffect(() => {
    attendanceLogsRef.current = attendanceLogs;
  }, [attendanceLogs]);

  const [settings, setSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('reddmart_settings');
      return saved ? JSON.parse(saved) : INITIAL_SETTINGS;
    } catch {
      return INITIAL_SETTINGS;
    }
  });
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const [liveScanFeed, setLiveScanFeed] = useState([]);

  // Shift Scheduling & Work Hours
  const [shiftTemplates, setShiftTemplates] = useState(() => {
    try {
      const saved = localStorage.getItem('redmart_shift_templates');
      return saved ? JSON.parse(saved) : INITIAL_SHIFTS;
    } catch {
      return INITIAL_SHIFTS;
    }
  });

  // Employee Assigned Schedules (Work Schedules, Shifts & Rest Days)
  const [schedules, setSchedules] = useState(() => {
    try {
      const saved = localStorage.getItem('redmart_schedules');
      return saved ? JSON.parse(saved) : INITIAL_SCHEDULES;
    } catch {
      return INITIAL_SCHEDULES;
    }
  });

  // Attendance Correction Requests (Missed Time-In / Time-Out for Approval)
  const [attendanceCorrections, setAttendanceCorrections] = useState(() => {
    try {
      const saved = localStorage.getItem('redmart_corrections');
      return saved ? JSON.parse(saved) : INITIAL_CORRECTIONS;
    } catch {
      return INITIAL_CORRECTIONS;
    }
  });

  // Stable ref to silentRefresh so it can be called from outside the useEffect
  const silentRefreshRef = useRef(null);

  // ── Load all data from Supabase. Each table fetches INDEPENDENTLY. ──
  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }

    // ── silentRefresh: updates data in background without showing skeleton ──
    const silentRefresh = async () => {
      const [empRes, userRes, branchRes, attendRes, disburseRes] =
        await Promise.allSettled([
          fetchEmployeesFromSupabase(),
          fetchUsersFromSupabase(),
          fetchBranchesFromSupabase(),
          fetchAttendanceLogsFromSupabase(),
          fetchDisbursementsFromSupabase(),
        ]);

      if (empRes.status === 'fulfilled' && Array.isArray(empRes.value) && empRes.value.length > 0) {
        setEmployees((prev) => {
          const remoteMap = new Map(empRes.value.map((e) => [e.id, e]));
          const merged = [...empRes.value];
          (prev || []).forEach((p) => {
            if (p && !remoteMap.has(p.id)) {
              merged.push(p);
              remoteMap.set(p.id, p);
            }
          });
          return mergeWithInitialEmployees(merged);
        });
      }
      if (userRes.status === 'fulfilled' && Array.isArray(userRes.value) && userRes.value.length > 0) {
        setUsers((prev) => {
          const remoteIds = new Set(userRes.value.map((u) => Number(u.id)));
          const remoteUsernames = new Set(userRes.value.map((u) => (u.username || '').toLowerCase()));
          const merged = [...userRes.value];
          (prev || []).forEach((p) => {
            if (p && !remoteIds.has(Number(p.id)) && !remoteUsernames.has((p.username || '').toLowerCase())) {
              merged.push(p);
              remoteIds.add(Number(p.id));
              remoteUsernames.add((p.username || '').toLowerCase());
            }
          });
          return mergeWithInitialUsers(merged);
        });
      }
      if (branchRes.status === 'fulfilled' && Array.isArray(branchRes.value) && branchRes.value.length > 0) {
        setBranches(branchRes.value);
      }
      if (attendRes.status === 'fulfilled' && Array.isArray(attendRes.value)) {
        if (attendRes.value.length > 0) {
          setAttendanceLogs((prev) => {
            const remoteMap = new Map(attendRes.value.map((l) => [l.id, l]));
            const merged = [...attendRes.value];
            (prev || []).forEach((p) => {
              if (p && !remoteMap.has(p.id)) merged.push(p);
            });
            try { localStorage.setItem('reddmart_attendance_logs', JSON.stringify(merged)); } catch {}
            return merged;
          });
        }
      }
      if (disburseRes.status === 'fulfilled' && disburseRes.value) {
        setDisbursements(disburseRes.value || {});
      }
    };

    // Store ref so refreshData() in context can call it
    silentRefreshRef.current = silentRefresh;
    const initialLoad = async () => {
      setIsLoading(true);
      console.log('[DB] Initial load from Supabase...');
      await silentRefresh();
      setIsLoading(false);
      console.log('[DB] Initial load complete.');
    };

    // Run on mount (shows skeleton while loading)
    initialLoad();

    // Realtime: instant cross-device sync via Supabase Broadcast
    const channel = subscribeToDataChanges(silentRefresh);

    // 5s polling fallback — silent background, no skeleton flicker
    const interval = setInterval(silentRefresh, 5000);

    return () => {
      clearInterval(interval);
      try { channel?.unsubscribe(); } catch {}
    };
  }, []);


  // Reset database back to clean seed
  const resetToFactoryDefaults = () => {
    setBranches(INITIAL_BRANCHES);
    setUsers(INITIAL_USERS);
    setEmployees(INITIAL_EMPLOYEES);
    setAttendanceLogs(generateInitialAttendanceLogs());
    setSettings(INITIAL_SETTINGS);
    setLiveScanFeed([]);
    setShiftTemplates(INITIAL_SHIFTS);
    setSchedules(INITIAL_SCHEDULES);
    setAttendanceCorrections(INITIAL_CORRECTIONS);
    setDisbursements({});
    try {
      localStorage.removeItem('reddmart_branches');
      localStorage.removeItem('reddmart_users');
      localStorage.removeItem('reddmart_employees');
      localStorage.removeItem('reddmart_attendance_logs');
      localStorage.removeItem('reddmart_disbursements');
      localStorage.removeItem('reddmart_settings');
      localStorage.removeItem('redmart_shift_templates');
      localStorage.removeItem('redmart_schedules');
      localStorage.removeItem('redmart_corrections');
    } catch {}
  };

  /**
   * SUPERVISOR & BRANCH ASSIGNMENT RULES
   * Strict Rule: Exactly 1 Supervisor per Branch.
   */
  const reassignSupervisorToBranch = (supervisorId, newBranchId) => {
    const numId = Number(supervisorId);
    if (newBranchId) {
      const conflictingSupervisor = users.find(
        (u) => u.role === 'SUPERVISOR' && u.branchId === newBranchId && u.id !== numId && u.status === 'Active'
      );

      if (conflictingSupervisor) {
        return {
          success: false,
          message: `Branch is already assigned to ${conflictingSupervisor.name}. Exactly 1 Supervisor is allowed per Branch.`,
        };
      }
    }

    setUsers((prev) => {
      const updated = prev.map((u) => {
        if (u.id === numId) {
          const uUser = { ...u, branchId: newBranchId };
          if (isSupabaseConfigured()) {
            syncUserToSupabase(uUser).catch(() => {});
          }
          return uUser;
        }
        return u;
      });
      return updated;
    });

    setBranches((prev) => {
      const updated = prev.map((b) => {
        if (b.id === newBranchId) {
          const uBranch = { ...b, supervisorId: numId };
          if (isSupabaseConfigured()) {
            syncBranchToSupabase(uBranch).catch(() => {});
          }
          return uBranch;
        }
        if (b.supervisorId === numId && b.id !== newBranchId) {
          const uBranch = { ...b, supervisorId: null };
          if (isSupabaseConfigured()) {
            syncBranchToSupabase(uBranch).catch(() => {});
          }
          return uBranch;
        }
        return b;
      });
      return updated;
    });

    return { success: true, message: 'Supervisor reassigned successfully.' };
  };

  const addSupervisor = (supervisorData) => {
    if (supervisorData.branchId) {
      const existing = users.find(
        (u) => u.role === 'SUPERVISOR' && u.branchId === supervisorData.branchId && u.status === 'Active'
      );
      if (existing) {
        return {
          success: false,
          message: `Cannot assign: Branch already has an active supervisor (${existing.name}).`,
        };
      }
    }

    const newId = Math.max(...users.map((u) => u.id), 0) + 1;
    const newSupervisor = {
      ...supervisorData,
      id: newId,
      role: 'SUPERVISOR',
      password: supervisorData.password || 'hashed_Sup@123',
      status: supervisorData.status || 'Active',
      avatar: supervisorData.avatar || '',
    };

    setUsers((prev) => [...prev, newSupervisor]);

    if (newSupervisor.branchId) {
      setBranches((prev) =>
        prev.map((b) => (b.id === newSupervisor.branchId ? { ...b, supervisorId: newId } : b))
      );
    }

    if (isSupabaseConfigured()) {
      syncUserToSupabase(newSupervisor).catch(() => {});
    }

    return { success: true, supervisor: newSupervisor };
  };

  const updateSupervisor = (id, updatedFields) => {
    const numId = Number(id);
    if (updatedFields.branchId) {
      const existing = users.find(
        (u) =>
          u.role === 'SUPERVISOR' &&
          u.branchId === updatedFields.branchId &&
          u.id !== numId &&
          u.status === 'Active'
      );
      if (existing) {
        return {
          success: false,
          message: `Conflict: Branch already managed by ${existing.name}.`,
        };
      }
    }

    let targetPayload = null;
    setUsers((prev) => {
      const updated = prev.map((u) => {
        if (u.id === numId) {
          const merged = { ...u, ...updatedFields };
          targetPayload = merged;
          return merged;
        }
        return u;
      });
      return updated;
    });

    if (updatedFields.branchId !== undefined) {
      setBranches((prev) => {
        const updated = prev.map((b) => {
          if (b.id === updatedFields.branchId) return { ...b, supervisorId: numId };
          if (b.supervisorId === numId && b.id !== updatedFields.branchId) return { ...b, supervisorId: null };
          return b;
        });
        return updated;
      });
    }

    if (isSupabaseConfigured() && targetPayload) {
      syncUserToSupabase(targetPayload).catch(() => {});
    }

    return { success: true };
  };

  const toggleSupervisorStatus = (id) => {
    const numId = Number(id);
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id === numId) {
          const newStatus = u.status === 'Active' ? 'Inactive' : 'Active';
          if (isSupabaseConfigured()) {
            syncUserToSupabase({ ...u, status: newStatus }).catch(() => {});
          }
          return { ...u, status: newStatus };
        }
        return u;
      })
    );
  };

  const deleteSupervisor = (id) => {
    const numId = Number(id);
    const sup = users.find((u) => u.id === numId && u.role === 'SUPERVISOR');
    if (!sup) return { success: false, message: 'Supervisor not found.' };

    setUsers((prev) => prev.filter((u) => u.id !== numId));

    // Unassign from any branch
    setBranches((prev) =>
      prev.map((b) => {
        if (b.supervisorId === numId) {
          const uBranch = { ...b, supervisorId: null };
          if (isSupabaseConfigured()) {
            syncBranchToSupabase(uBranch).catch(() => {});
          }
          return uBranch;
        }
        return b;
      })
    );

    if (isSupabaseConfigured()) {
      deleteUserFromSupabase(numId).catch(() => {});
    }

    return { success: true };
  };

  const addBranch = (branchData) => {
    const existingCodes = branches.map((b) => {
      const num = parseInt(b.id.replace('BRANCH-', ''), 10);
      return isNaN(num) ? 0 : num;
    });
    const nextNum = (Math.max(...existingCodes, 0) + 1).toString().padStart(3, '0');
    const newId = `BRANCH-${nextNum}`;

    const newBranch = {
      id: newId,
      code: `B${nextNum}`,
      name: branchData.name.trim(),
      location: branchData.location?.trim() || '',
      contactNumber: branchData.contactNumber?.trim() || '',
      email: branchData.email?.trim() || `${newId.toLowerCase().replace('-', '.')}@company.com`,
      supervisorId: null,
      status: 'Active',
      establishedDate: new Date().toISOString().slice(0, 10),
    };

    setBranches((prev) => [...prev, newBranch]);

    if (isSupabaseConfigured()) {
      syncBranchToSupabase(newBranch)
        .then(() => broadcastDataChanged('branches'))
        .catch(() => {});
    }

    return { success: true, branch: newBranch };
  };

  const deleteBranch = (branchId) => {
    const branch = branches.find((b) => b.id === branchId);
    if (!branch) return { success: false, message: 'Branch not found.' };

    const hasEmployees = employees.some((e) => e.branchId === branchId);
    if (hasEmployees) {
      return { success: false, message: 'Cannot delete: branch still has employees assigned to it.' };
    }

    setBranches((prev) => prev.filter((b) => b.id !== branchId));

    // Clear the branch from any supervisor records
    setUsers((prev) =>
      prev.map((u) => {
        if (u.branchId === branchId) {
          const uUser = { ...u, branchId: null };
          if (isSupabaseConfigured()) {
            syncUserToSupabase(uUser).catch(() => {});
          }
          return uUser;
        }
        return u;
      })
    );

    if (isSupabaseConfigured()) {
      deleteBranchFromSupabase(branchId)
        .then(() => broadcastDataChanged('branches'))
        .catch(() => {});
    }
    return { success: true };
  };

  const updateBranch = (branchId, updates) => {
    setBranches((prev) =>
      prev.map((b) => (b.id === branchId ? { ...b, ...updates } : b))
    );

    if (isSupabaseConfigured()) {
      const b = branches.find((br) => br.id === branchId);
      if (b) syncBranchToSupabase({ ...b, ...updates }).catch(() => {});
    }
    return { success: true };
  };

  /**
   * Helper to calculate next guaranteed unique employee ID for a branch
   */
  const getNextEmployeeId = (branchId, currentList = employees) => {
    const branchNumber = (branchId || 'BRANCH-001').replace('BRANCH-', '');
    const pattern = new RegExp(`^EMP-${branchNumber}-(\\d+)$`);
    let maxSeq = 0;
    currentList.forEach((e) => {
      if (e.branchId === branchId && e.id) {
        const match = e.id.match(pattern);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxSeq) maxSeq = num;
        }
      }
    });
    return `EMP-${branchNumber}-${(maxSeq + 1).toString().padStart(2, '0')}`;
  };

  /**
   * EMPLOYEE MANAGEMENT (WITH AUTO QR TOKEN GENERATION & USER ACCOUNT CREATION)
   */
  const addEmployee = (empData) => {
    const branchId = empData.branchId || 'BRANCH-001';
    const newEmpId = empData.id && !employees.some((e) => e.id === empData.id)
      ? empData.id
      : getNextEmployeeId(branchId, employees);

    let linkedUserId = empData.userId || null;
    let createdUser = null;

    // Check if user account creation is requested (default: true)
    const shouldCreateAccount = empData.createAccount !== false;

    if (shouldCreateAccount) {
      const cleanName = (empData.name || 'Staff')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.|\.$/g, '');
      let baseUsername = (empData.username || cleanName || `emp.${newEmpId.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
      let generatedUsername = baseUsername;
      let counter = 1;
      while (users.some((u) => u.username.toLowerCase() === generatedUsername.toLowerCase())) {
        generatedUsername = `${baseUsername}.${counter++}`;
      }

      const existingUser = users.find(
        (u) =>
          (u.employeeId && u.employeeId === newEmpId) ||
          (u.username && u.username.toLowerCase() === generatedUsername.toLowerCase()) ||
          (empData.email && u.email && u.email.toLowerCase() === empData.email.toLowerCase())
      );

      if (existingUser) {
        linkedUserId = existingUser.id;
      } else {
        const nextUserId = Math.max(...users.map((u) => u.id), 0) + 1;
        const pass = empData.accountPassword || empData.password || 'Emp@123';

        createdUser = {
          id: nextUserId,
          role: 'EMPLOYEE',
          username: generatedUsername,
          password: pass.startsWith('hashed_') ? pass : `hashed_${pass}`,
          name: empData.name,
          email: empData.email || `${generatedUsername}@apexhris.enterprise`,
          position: empData.position || 'Staff',
          employeeId: newEmpId,
          branchId: branchId,
          avatar: '',
          status: empData.status || 'Active',
          phone: empData.phone || '',
        };

        linkedUserId = nextUserId;
        setUsers((prev) => {
          const updated = [...prev, createdUser];
          try { localStorage.setItem('reddmart_users', JSON.stringify(updated)); } catch {}
          return updated;
        });
      }
    }

    const newEmployee = {
      ...empData,
      id: newEmpId,
      uid: `EMP_UID_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userId: linkedUserId,
      dailyRate: Number(empData.dailyRate) || 750,
      hourlyRate: Number(empData.hourlyRate) || (Number(empData.dailyRate || 750) / 8),
      status: empData.status || 'Active',
      hireDate: empData.hireDate || new Date().toISOString().split('T')[0],
      qrToken: createEmployeeQRToken(newEmpId, branchId),
      qrIssuedAt: new Date().toISOString().split('T')[0],
      qrStatus: 'active',
      idType: empData.idType || 'Government ID / PhilID',
      idDocumentUrl: empData.idDocumentUrl || null,
      idDocumentName: empData.idDocumentName || '',
      idVerificationStatus: empData.idVerificationStatus || (empData.idDocumentUrl || empData.idDocumentName ? 'Verified' : 'Pending Verification'),
      idVerifiedAt: empData.idVerifiedAt || (empData.idDocumentUrl || empData.idDocumentName ? new Date().toISOString().split('T')[0] : null),
      idVerifiedBy: empData.idVerifiedBy || 'System Administrator',
    };

    setEmployees((prev) => {
      const updated = [...prev, newEmployee];
      try { localStorage.setItem('reddmart_employees', JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (isSupabaseConfigured()) {
      if (createdUser) {
        syncUserToSupabase(createdUser)
          .then(() => syncEmployeeToSupabase(newEmployee))
          .catch(() => {});
      } else {
        syncEmployeeToSupabase(newEmployee).catch(() => {});
      }
    }

    return { success: true, employee: newEmployee, user: createdUser };
  };

  /**
   * BULK IMPORT EMPLOYEES
   */
  const addEmployeesBulk = async (empList) => {
    let currentEmployees = [...employees];
    let currentUsers = [...users];
    const addedEmployees = [];
    const addedUsers = [];

    empList.forEach((empData, index) => {
      const branchId = empData.branchId || 'BRANCH-001';
      const newEmpId = getNextEmployeeId(branchId, currentEmployees);

      const cleanName = (empData.name || 'Staff')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.|\.$/g, '');
      let baseUsername = (empData.username || cleanName || `emp.${newEmpId.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
      let generatedUsername = baseUsername;
      let counter = 1;
      while (currentUsers.some((u) => u.username.toLowerCase() === generatedUsername.toLowerCase())) {
        generatedUsername = `${baseUsername}.${counter++}`;
      }

      const nextUserId = Math.max(...currentUsers.map((u) => u.id), 0) + 1;
      const pass = empData.accountPassword || empData.password || 'Emp@123';

      const newUser = {
        id: nextUserId,
        role: 'EMPLOYEE',
        username: generatedUsername,
        password: pass.startsWith('hashed_') ? pass : `hashed_${pass}`,
        name: empData.name,
        email: empData.email || `${generatedUsername}@apexhris.enterprise`,
        position: empData.position || 'Staff',
        employeeId: newEmpId,
        branchId: branchId,
        avatar: '',
        status: empData.status || 'Active',
        phone: empData.phone || '',
      };

      const newEmployee = {
        ...empData,
        id: newEmpId,
        uid: `EMP_UID_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`,
        userId: nextUserId,
        dailyRate: Number(empData.dailyRate) || 750,
        hourlyRate: Number(empData.hourlyRate) || (Number(empData.dailyRate || 750) / 8),
        status: empData.status || 'Active',
        hireDate: empData.hireDate || new Date().toISOString().split('T')[0],
        qrToken: createEmployeeQRToken(newEmpId, branchId),
        qrIssuedAt: new Date().toISOString().split('T')[0],
        qrStatus: 'active',
        idType: empData.idType || 'Government ID / PhilID',
        idDocumentUrl: empData.idDocumentUrl || null,
        idDocumentName: empData.idDocumentName || '',
        idVerificationStatus: empData.idVerificationStatus || (empData.idDocumentUrl || empData.idDocumentName ? 'Verified' : 'Pending Verification'),
        idVerifiedAt: empData.idVerifiedAt || (empData.idDocumentUrl || empData.idDocumentName ? new Date().toISOString().split('T')[0] : null),
        idVerifiedBy: empData.idVerifiedBy || 'System Administrator',
      };

      currentEmployees.push(newEmployee);
      currentUsers.push(newUser);
      addedEmployees.push(newEmployee);
      addedUsers.push(newUser);
    });

    setEmployees(currentEmployees);
    setUsers(currentUsers);

    // Save to Supabase and broadcast to all devices
    if (isSupabaseConfigured()) {
      try {
        await Promise.all(addedUsers.map((u) => syncUserToSupabase(u)));
        await Promise.all(addedEmployees.map((emp) => syncEmployeeToSupabase(emp)));
        broadcastDataChanged('employees'); // 🔔 Notify all other devices immediately
      } catch (err) {
        console.warn('[DB Sync] Bulk sync error:', err);
      }
    }

    return { success: true, employees: addedEmployees, users: addedUsers };
  };

  const updateEmployee = (employeeId, updates) => {
    setEmployees((prev) =>
      prev.map((e) =>
        e.id === employeeId || (e.uid && updates.uid && e.uid === updates.uid)
          ? {
              ...e,
              ...updates,
              dailyRate: Number(updates.dailyRate) || e.dailyRate,
              hourlyRate: Number(updates.hourlyRate) || e.hourlyRate,
            }
          : e
      )
    );

    if (updates.status) {
      setUsers((prev) =>
        prev.map((u) =>
          u.employeeId === employeeId || (updates.userId && u.id === updates.userId)
            ? { ...u, status: updates.status }
            : u
        )
      );
    }

    if (isSupabaseConfigured()) {
      const emp = employees.find((e) => e.id === employeeId || (e.uid && updates.uid && e.uid === updates.uid));
      if (emp) {
        syncEmployeeToSupabase({ ...emp, ...updates })
          .then(() => broadcastDataChanged('employees'))
          .catch(() => {});
      }
      if (updates.status) {
        const linkedUser = users.find((u) => u.employeeId === employeeId || (emp?.userId && u.id === emp.userId));
        if (linkedUser) {
          syncUserToSupabase({ ...linkedUser, status: updates.status }).catch(() => {});
        }
      }
    }
    return { success: true };
  };

  /**
   * DELETE EMPLOYEE
   */
  const deleteEmployee = (target) => {
    let targetEmp = null;

    if (typeof target === 'object' && target !== null) {
      if (target.uid) {
        targetEmp = employees.find((e) => e.uid === target.uid);
      }
      if (!targetEmp && target.id && target.name) {
        targetEmp = employees.find((e) => e.id === target.id && e.name === target.name);
      }
      if (!targetEmp && target.id) {
        targetEmp = employees.find((e) => e.id === target.id);
      }
    } else {
      targetEmp = employees.find((e) => e.uid === target || e.id === target);
    }

    if (!targetEmp) return { success: false, message: 'Employee not found' };

    const deletedId = targetEmp.id;
    const deletedUserId = targetEmp.userId;

    setEmployees((prev) =>
      prev.filter((e) => e.id !== deletedId && (!targetEmp.uid || e.uid !== targetEmp.uid))
    );
    setAttendanceLogs((prev) => prev.filter((l) => l.employeeId !== deletedId));

    if (deletedUserId) {
      setUsers((prev) => prev.filter((u) => u.id !== deletedUserId && u.employeeId !== deletedId));
    } else {
      setUsers((prev) => prev.filter((u) => u.employeeId !== deletedId));
    }

    if (isSupabaseConfigured()) {
      deleteEmployeeFromSupabase(deletedId)
        .then(() => broadcastDataChanged('employees'))
        .catch(() => {});
      if (deletedUserId) deleteUserFromSupabase(deletedUserId).catch(() => {});
    }

    return { success: true };
  };

  const createEmployeeUser = (employeeId, userData = {}) => {
    const employee = employees.find((e) => e.id === employeeId);
    if (!employee) return { success: false, message: 'Employee profile not found' };

    const existing = users.find((u) => u.employeeId === employeeId || u.id === employee.userId);
    if (existing) {
      return { success: false, message: `Account already exists (@${existing.username})` };
    }

    const nextUserId = Math.max(...users.map((u) => u.id), 0) + 1;
    const cleanName = (userData.name || employee.name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.|\.$/g, '');
    const username = userData.username || cleanName || `emp.${employee.id.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const password = userData.password || 'Emp@123';

    const usernameTaken = users.some((u) => u.username.toLowerCase() === username.toLowerCase());
    const finalUsername = usernameTaken ? `${username}.${Math.floor(100 + Math.random() * 900)}` : username;

    const newUser = {
      id: nextUserId,
      role: 'EMPLOYEE',
      username: finalUsername,
      password: password.startsWith('hashed_') ? password : `hashed_${password}`,
      name: userData.name || employee.name,
      email: userData.email || employee.email || `${finalUsername}@apexhris.enterprise`,
      position: employee.position,
      employeeId: employee.id,
      branchId: employee.branchId,
      avatar: '',
      status: employee.status || 'Active',
      phone: employee.phone || '',
    };

    setUsers((prev) => {
      const updated = [...prev, newUser];
      try { localStorage.setItem('reddmart_users', JSON.stringify(updated)); } catch {}
      return updated;
    });
    setEmployees((prev) => {
      const updated = prev.map((e) => (e.id === employeeId ? { ...e, userId: nextUserId } : e));
      try { localStorage.setItem('reddmart_employees', JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (isSupabaseConfigured()) {
      (async () => {
        await syncUserToSupabase(newUser);
        await syncEmployeeToSupabase({ ...employee, userId: nextUserId });
      })().catch(() => {});
    }

    return { success: true, user: newUser, message: `Account created for ${employee.name} (@${finalUsername})` };
  };

  const verifyEmployeeId = (employeeId, status = 'Verified', verifiedBy = 'Supervisor/Admin') => {
    const emp = employees.find((e) => e.id === employeeId);
    if (!emp) return { success: false, message: 'Employee not found' };

    const todayStr = new Date().toISOString().split('T')[0];
    const nextAccountStatus =
      status === 'Verified'
        ? 'Active'
        : status === 'Rejected'
          ? 'Rejected'
          : emp.status;
    const nextQrStatus =
      status === 'Verified'
        ? 'active'
        : status === 'Rejected'
          ? 'inactive'
          : emp.qrStatus;

    const updatedFields = {
      status: nextAccountStatus,
      qrStatus: nextQrStatus,
      idVerificationStatus: status,
      idVerifiedAt: status === 'Verified' ? todayStr : null,
      idVerifiedBy: status === 'Verified' || status === 'Rejected' ? verifiedBy : null,
    };

    setEmployees((prev) => {
      const next = prev.map((e) => (e.id === employeeId ? { ...e, ...updatedFields } : e));
      try { localStorage.setItem('reddmart_employees', JSON.stringify(next)); } catch {}
      return next;
    });

    let updatedLinkedUser = null;
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.employeeId === employeeId || (emp.userId && Number(u.id) === Number(emp.userId))) {
          updatedLinkedUser = { ...u, status: nextAccountStatus };
          return updatedLinkedUser;
        }
        return u;
      });
      try { localStorage.setItem('reddmart_users', JSON.stringify(next)); } catch {}
      return next;
    });

    if (isSupabaseConfigured()) {
      (async () => {
        await syncEmployeeToSupabase({ ...emp, ...updatedFields });
        if (updatedLinkedUser) {
          await syncUserToSupabase(updatedLinkedUser);
        }
        broadcastDataChanged('employees');
      })().catch(() => {});
    }

    return {
      success: true,
      message:
        status === 'Verified'
          ? `${emp.name}'s account and ID have been approved and activated!`
          : `${emp.name}'s account and ID have been marked as "${status}".`,
    };
  };

  const approveEmployeeAccount = (employeeId, approverName = 'Supervisor/Admin') => {
    return verifyEmployeeId(employeeId, 'Verified', approverName);
  };

  const rejectEmployeeAccount = (employeeId, approverName = 'Supervisor/Admin') => {
    return verifyEmployeeId(employeeId, 'Rejected', approverName);
  };

  const registerEmployeeAccount = (regData) => {
    const nameQuery = (regData.name || '').trim().toLowerCase();
    const emailQuery = (regData.email || '').trim().toLowerCase();
    const empIdQuery = (regData.employeeId || '').trim().toUpperCase();

    let matchedEmp = employees.find((e) => {
      if (empIdQuery && e.id.toUpperCase() === empIdQuery) return true;
      if (emailQuery && e.email && e.email.toLowerCase() === emailQuery) return true;
      if (nameQuery && e.name.toLowerCase() === nameQuery) return true;
      return false;
    });

    const targetBranchId = regData.branchId || (matchedEmp ? matchedEmp.branchId : (branches[0]?.id || 'BRANCH-001'));
    let assignedEmp = matchedEmp;

    const cleanUsername = (regData.username || regData.name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.|\.$/g, '');

    if (assignedEmp) {
      const existingAcc = users.find(
        (u) =>
          (u.employeeId && u.employeeId === assignedEmp.id) ||
          (u.username && u.username.toLowerCase() === cleanUsername.toLowerCase())
      );
      if (existingAcc) {
        return {
          success: false,
          message: `An account already exists for ${assignedEmp.name} (username: @${existingAcc.username}). Please sign in.`,
          user: existingAcc,
          employee: assignedEmp,
        };
      }
    } else {
      const usernameTaken = users.find(
        (u) => u.username && u.username.toLowerCase() === cleanUsername.toLowerCase()
      );
      if (usernameTaken) {
        return {
          success: false,
          message: `Username "@${cleanUsername}" is already taken. Please choose another username.`,
        };
      }
    }

    const nextUserId = Math.max(...users.map((u) => Number(u.id) || 0), 0) + 1;

    if (!assignedEmp) {
      const newEmpId = getNextEmployeeId(targetBranchId, employees);

      assignedEmp = {
        id: newEmpId,
        userId: nextUserId,
        name: regData.name.trim(),
        email: regData.email?.trim() || `${regData.name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@redmart.enterprise`,
        phone: regData.phone || '',
        branchId: targetBranchId,
        department: regData.department || 'Operations',
        position: regData.position || 'Staff Member',
        employmentType: 'Regular Full-Time',
        dailyRate: 750,
        hourlyRate: 93.75,
        status: 'Pending Approval',
        hireDate: new Date().toISOString().split('T')[0],
        qrToken: createEmployeeQRToken(newEmpId, targetBranchId),
        qrIssuedAt: new Date().toISOString().split('T')[0],
        qrStatus: 'pending',
        idType: regData.idType || 'PhilID / National ID',
        idDocumentUrl: regData.idDocumentUrl || null,
        idDocumentName: regData.idDocumentName || '',
        idVerificationStatus: 'Pending Verification',
        idVerifiedAt: null,
        idVerifiedBy: null,
      };
      setEmployees((prev) => {
        const next = [...prev, assignedEmp];
        try { localStorage.setItem('reddmart_employees', JSON.stringify(next)); } catch {}
        return next;
      });
    } else {
      assignedEmp = {
        ...assignedEmp,
        userId: nextUserId,
        status: 'Pending Approval',
        qrStatus: 'pending',
        idType: regData.idType || assignedEmp.idType || 'PhilID / National ID',
        idDocumentUrl: regData.idDocumentUrl || assignedEmp.idDocumentUrl || null,
        idDocumentName: regData.idDocumentName || assignedEmp.idDocumentName || 'id_document.jpg',
        idVerificationStatus: 'Pending Verification',
        idVerifiedAt: null,
        idVerifiedBy: null,
      };
      setEmployees((prev) => {
        const next = prev.map((e) => (e.id === assignedEmp.id ? assignedEmp : e));
        try { localStorage.setItem('reddmart_employees', JSON.stringify(next)); } catch {}
        return next;
      });
    }

    const finalPassword = regData.password || 'Emp@123';

    const newUser = {
      id: nextUserId,
      role: 'EMPLOYEE',
      username: cleanUsername || `emp.${assignedEmp.id.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      password: finalPassword.startsWith('hashed_') ? finalPassword : `hashed_${finalPassword}`,
      name: assignedEmp.name,
      email: assignedEmp.email || `${cleanUsername}@redmart.enterprise`,
      position: assignedEmp.position,
      employeeId: assignedEmp.id,
      branchId: targetBranchId,
      avatar: '',
      status: 'Pending Approval',
      phone: assignedEmp.phone || '',
    };

    setUsers((prev) => {
      const next = [...prev, newUser];
      try { localStorage.setItem('reddmart_users', JSON.stringify(next)); } catch {}
      return next;
    });

    if (isSupabaseConfigured()) {
      (async () => {
        await syncUserToSupabase(newUser);
        await syncEmployeeToSupabase(assignedEmp);
        broadcastDataChanged('employees');
      })().catch(() => {});
    }

    return {
      success: true,
      pendingApproval: true,
      message: `Account created for ${assignedEmp.name} and submitted for Admin / Branch Supervisor approval!`,
      user: newUser,
      employee: assignedEmp,
    };
  };

  const regenerateEmployeeQR = (employeeId) => {
    const emp = employees.find((e) => e.id === employeeId);
    if (!emp) return { success: false, message: 'Employee not found' };

    const newToken = createEmployeeQRToken(emp.id, emp.branchId);
    const newIssuedAt = new Date().toISOString().split('T')[0];

    setEmployees((prev) =>
      prev.map((e) =>
        e.id === employeeId ? { ...e, qrToken: newToken, qrIssuedAt: newIssuedAt } : e
      )
    );

    return { success: true, token: newToken };
  };

  /**
   * QR SCAN ATTENDANCE ENGINE (4 SESSIONS / 8 PUNCHES SUPPORT)
   * 8 punches per day:
   * Scan 1: In 1 - Morning Check-In (AM Arrival)
   * Scan 2: Out 1 - Morning Break Out (10:00 AM)
   * Scan 3: In 2 - Morning Break In (10:15 AM)
   * Scan 4: Out 2 - Lunch Break Out (12:00 NN)
   * Scan 5: In 3 - Lunch Break In (01:00 PM)
   * Scan 6: Out 3 - Regular Shift Dismissal (05:00 PM)
   * Scan 7: In 4 - Overtime In
   * Scan 8: Out 4 - Overtime Out
   * Scan 9+: Completed (Babala na tapos na ang lahat ng in/out pairs)
   */
  const recordQRScan = (qrString, scannerBranchId) => {
    const parsed = parseQRPayload(qrString);
    if (!parsed.success) {
      soundFeedback.playError();
      return {
        success: false,
        reason: 'INVALID_QR',
        message: parsed.error || 'Invalid or unrecognized QR badge code.',
      };
    }

    const searchTarget = String(parsed.employeeId).trim().toLowerCase();
    const employee = employees.find((e) => {
      const matchId = e.id && e.id.toLowerCase() === searchTarget;
      const matchEmpCode = e.employeeId && e.employeeId.toLowerCase() === searchTarget;
      const matchUserId = e.userId && String(e.userId) === searchTarget;
      const matchName = e.name && e.name.toLowerCase() === searchTarget;
      const matchToken = e.qrToken && e.qrToken.toLowerCase() === searchTarget;
      const matchIncludes = e.id && searchTarget.includes(e.id.toLowerCase());
      return matchId || matchEmpCode || matchUserId || matchName || matchToken || matchIncludes;
    });

    if (!employee) {
      try { soundFeedback.playError(); } catch {}
      return {
        success: false,
        reason: 'EMPLOYEE_NOT_FOUND',
        message: `Employee (${parsed.employeeId}) is not registered in the system.`,
      };
    }

    if (
      employee.status === 'Pending Approval' ||
      employee.status === 'Pending' ||
      employee.status === 'Rejected' ||
      employee.status === 'Inactive'
    ) {
      try { soundFeedback.playError(); } catch {}
      return {
        success: false,
        reason: 'ACCOUNT_NOT_APPROVED',
        employee,
        message:
          employee.status === 'Pending Approval' || employee.status === 'Pending'
            ? `Access Denied: ${employee.name}'s account is still Pending Approval from the Admin or Branch Supervisor.`
            : `Access Denied: ${employee.name}'s account status is "${employee.status}".`,
      };
    }

    if (scannerBranchId && employee.branchId !== scannerBranchId) {
      soundFeedback.playError();
      const empBranch = branches.find((b) => b.id === employee.branchId);
      const scanBranch = branches.find((b) => b.id === scannerBranchId);
      return {
        success: false,
        reason: 'WRONG_BRANCH',
        employee,
        message: `Access Denied: This employee belongs to ${empBranch?.name || employee.branchId}, not ${scanBranch?.name || scannerBranchId}.`,
      };
    }

    const now = new Date();
    const localYear = now.getFullYear();
    const localMonth = String(now.getMonth() + 1).padStart(2, '0');
    const localDay = String(now.getDate()).padStart(2, '0');
    const todayStr = `${localYear}-${localMonth}-${localDay}`;
    const timeHHMM = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    const displayTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    const currentSettings = settingsRef.current || settings;
    const currentShift = currentSettings?.defaultShift || { startTime: '08:00', endTime: '17:00', gracePeriodMinutes: 15 };

    const currentLogs = [...(attendanceLogsRef.current || [])];
    const existingIndex = currentLogs.findIndex(
      (log) =>
        log &&
        (log.employeeId === employee.id || String(log.employeeId).toLowerCase() === String(employee.id).toLowerCase()) &&
        log.date === todayStr
    );

    const existingLog = existingIndex >= 0 ? currentLogs[existingIndex] : null;

    // Guard against immediate duplicate scans (camera double-read debounce of 3 seconds)
    if (existingLog?.lastScanAt) {
      const elapsedMs = now.getTime() - new Date(existingLog.lastScanAt).getTime();
      if (elapsedMs < 3000) {
        return {
          success: false,
          reason: 'DEBOUNCE',
          employee,
          message: 'Duplicate scan prevented: please wait 3 seconds before next punch.',
        };
      }
    }

    // Existing punches resolution (with backward compatibility)
    let in1 = existingLog?.in1 || existingLog?.timeIn || null;
    let out1 = existingLog?.out1 || (existingLog?.in2 ? null : existingLog?.timeOut) || null;
    let in2 = existingLog?.in2 || null;
    let out2 = existingLog?.out2 || null;
    let in3 = existingLog?.in3 || null;
    let out3 = existingLog?.out3 || null;
    let in4 = existingLog?.in4 || null;
    let out4 = existingLog?.out4 || null;

    let stepAction = '';
    let stepLabel = '';
    let stepShortLabel = '';
    let stepType = ''; // 'IN' or 'OUT'
    let sessionNum = 1;
    let stepMessage = '';

    if (!in1) {
      // Scan 1: In 1 (Morning Check-In / AM Arrival)
      in1 = timeHHMM;
      stepAction = 'TIME_IN_1';
      stepLabel = 'Time In 1 (Morning Check-In / AM Arrival)';
      stepShortLabel = 'In 1';
      stepType = 'IN';
      sessionNum = 1;
    } else if (!out1) {
      // Scan 2: Out 1 (Morning Break Out)
      out1 = timeHHMM;
      stepAction = 'TIME_OUT_1';
      stepLabel = 'Time Out 1 (Morning Break Out)';
      stepShortLabel = 'Out 1';
      stepType = 'OUT';
      sessionNum = 1;
    } else if (!in2) {
      // Scan 3: In 2 (Morning Break In)
      in2 = timeHHMM;
      stepAction = 'TIME_IN_2';
      stepLabel = 'Time In 2 (Morning Break In)';
      stepShortLabel = 'In 2';
      stepType = 'IN';
      sessionNum = 2;
    } else if (!out2) {
      // Scan 4: Out 2 (Lunch Break Out)
      out2 = timeHHMM;
      stepAction = 'TIME_OUT_2';
      stepLabel = 'Time Out 2 (Lunch Break Out)';
      stepShortLabel = 'Out 2';
      stepType = 'OUT';
      sessionNum = 2;
    } else if (!in3) {
      // Scan 5: In 3 (Lunch Break In)
      in3 = timeHHMM;
      stepAction = 'TIME_IN_3';
      stepLabel = 'Time In 3 (Lunch Break In)';
      stepShortLabel = 'In 3';
      stepType = 'IN';
      sessionNum = 3;
    } else if (!out3) {
      // Scan 6: Out 3 (Regular Shift Dismissal)
      out3 = timeHHMM;
      stepAction = 'TIME_OUT_3';
      stepLabel = 'Time Out 3 (Regular Shift Dismissal)';
      stepShortLabel = 'Out 3';
      stepType = 'OUT';
      sessionNum = 3;
    } else if (!in4) {
      // Scan 7: In 4 (Overtime In)
      in4 = timeHHMM;
      stepAction = 'TIME_IN_4';
      stepLabel = 'Time In 4 (Overtime In)';
      stepShortLabel = 'In 4';
      stepType = 'IN';
      sessionNum = 4;
    } else if (!out4) {
      // Scan 8: Out 4 (Overtime Out)
      out4 = timeHHMM;
      stepAction = 'TIME_OUT_4';
      stepLabel = 'Time Out 4 (Overtime Out)';
      stepShortLabel = 'Out 4';
      stepType = 'OUT';
      sessionNum = 4;
    } else {
      // Scan 9+: All 4 Sessions (8 punches) Completed
      try { soundFeedback.playError(); } catch {}
      return {
        success: false,
        reason: 'ALREADY_COMPLETED',
        employee,
        message: `Babala: Tapos na ang lahat ng in/out pairs para kay ${employee.name} ngayon (8 scans completed: 4 In, 4 Out).`,
      };
    }

    const updatedPunches = { in1, out1, in2, out2, in3, out3, in4, out4 };
    const calc = calculateTimeEntry(updatedPunches, currentShift);

    // Formulate descriptive success feedback
    if (stepAction === 'TIME_IN_1') {
      stepMessage = `Time In 1 (Morning Check-In) recorded for ${employee.name} at ${displayTime} (${calc.lateMinutes > 0 ? `${calc.lateMinutes} mins late` : 'On Time'}). [Scan 1/8]`;
    } else if (stepAction === 'TIME_OUT_1') {
      stepMessage = `Time Out 1 (Morning Break Out) recorded for ${employee.name} at ${displayTime}. Take a quick rest! [Scan 2/8]`;
    } else if (stepAction === 'TIME_IN_2') {
      stepMessage = `Time In 2 (Morning Break In) recorded for ${employee.name} at ${displayTime}. Welcome back! [Scan 3/8]`;
    } else if (stepAction === 'TIME_OUT_2') {
      stepMessage = `Time Out 2 (Lunch Break Out) recorded for ${employee.name} at ${displayTime}. Have a great lunch! [Scan 4/8]`;
    } else if (stepAction === 'TIME_IN_3') {
      stepMessage = `Time In 3 (Lunch Break In) recorded for ${employee.name} at ${displayTime}. Ready for afternoon shift! [Scan 5/8]`;
    } else if (stepAction === 'TIME_OUT_3') {
      stepMessage = `Time Out 3 (Regular Shift Dismissal) recorded for ${employee.name} at ${displayTime}. Rendered: ${calc.regularHours}h regular. [Scan 6/8]`;
    } else if (stepAction === 'TIME_IN_4') {
      stepMessage = `Time In 4 (Overtime In) recorded for ${employee.name} at ${displayTime}. OT session started. [Scan 7/8]`;
    } else if (stepAction === 'TIME_OUT_4') {
      stepMessage = `Time Out 4 (Overtime Out) recorded for ${employee.name} at ${displayTime}. All daily scans finished! Total: ${calc.regularHours}h reg + ${calc.overtimeHours}h OT. [Scan 8/8]`;
    }

    const updatedLog = {
      id: existingLog?.id || `ATT-${employee.id}-${todayStr}`,
      employeeId: employee.id,
      employeeName: employee.name,
      branchId: employee.branchId,
      date: todayStr,
      timeIn: in1, // backward compatibility
      timeOut: out4 || out3 || out2 || out1 || null, // backward compatibility
      in1,
      out1,
      in2,
      out2,
      in3,
      out3,
      in4,
      out4,
      breakMinutes: 60,
      regularHours: calc.regularHours,
      overtimeHours: calc.overtimeHours,
      lateMinutes: calc.lateMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      status: calc.status,
      method: 'QR',
      remarks: stepLabel,
      isManual: false,
      lastScanAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    let nextLogs;
    if (existingIndex >= 0) {
      nextLogs = [...currentLogs];
      nextLogs[existingIndex] = updatedLog;
    } else {
      nextLogs = [updatedLog, ...currentLogs];
    }

    attendanceLogsRef.current = nextLogs;
    setAttendanceLogs(nextLogs);
    try { localStorage.setItem('reddmart_attendance_logs', JSON.stringify(nextLogs)); } catch {}
    logAttendanceToSupabase(updatedLog);
    try { broadcastDataChanged(); } catch {}

    const scanEntry = {
      id: `scan-${Date.now()}`,
      employeeId: employee.id,
      employeeName: employee.name,
      branchId: employee.branchId,
      action: stepAction,
      shortLabel: stepShortLabel,
      stepLabel,
      stepType,
      sessionNum,
      time: displayTime,
      timestamp: now.toISOString(),
      status: calc.status,
      method: 'QR',
    };
    setLiveScanFeed((prev) => [scanEntry, ...prev.slice(0, 19)]);

    if (stepAction === 'TIME_IN_1' && calc.lateMinutes > 0) {
      try { soundFeedback.playWarning(); } catch {}
    } else {
      try { soundFeedback.playSuccess(); } catch {}
    }

    return {
      success: true,
      action: stepAction,
      shortLabel: stepShortLabel,
      stepLabel,
      stepType,
      sessionNum,
      status: calc.status,
      time: displayTime,
      lateMinutes: calc.lateMinutes,
      regularHours: calc.regularHours,
      overtimeHours: calc.overtimeHours,
      punches: updatedPunches,
      employee,
      message: stepMessage,
    };
  };

  /**
   * MANUAL DTR / ATTENDANCE RECORD ACTIONS (Supports 4 In/Out pairs / 8 punches)
   */
  const recordPunch = (employeeId, type = 'AUTO', customTime = null) => {
    const now = new Date();
    const localYear = now.getFullYear();
    const localMonth = String(now.getMonth() + 1).padStart(2, '0');
    const localDay = String(now.getDate()).padStart(2, '0');
    const todayStr = `${localYear}-${localMonth}-${localDay}`;
    const timeHHMM = customTime || `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    const displayTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    const employee = employees.find((e) => e.id === employeeId);
    if (!employee) return { success: false, message: 'Employee not found' };

    const currentShift = settingsRef.current?.defaultShift || settings?.defaultShift || { startTime: '08:00', endTime: '17:00', gracePeriodMinutes: 15 };

    const currentLogs = [...(attendanceLogsRef.current || attendanceLogs || [])];
    const existingIndex = currentLogs.findIndex(
      (log) => log.employeeId === employeeId && log.date === todayStr
    );
    const existingLog = existingIndex >= 0 ? currentLogs[existingIndex] : null;

    let in1 = existingLog?.in1 || existingLog?.timeIn || null;
    let out1 = existingLog?.out1 || (existingLog?.in2 ? null : existingLog?.timeOut) || null;
    let in2 = existingLog?.in2 || null;
    let out2 = existingLog?.out2 || null;
    let in3 = existingLog?.in3 || null;
    let out3 = existingLog?.out3 || null;
    let in4 = existingLog?.in4 || null;
    let out4 = existingLog?.out4 || null;

    let stepAction = '';
    let stepLabel = '';

    // If type is IN or AUTO: find next open IN punch
    if (type === 'IN' || (type === 'AUTO' && (!in1 || (out1 && !in2) || (out2 && !in3) || (out3 && !in4)))) {
      if (!in1) {
        in1 = timeHHMM;
        stepAction = 'TIME_IN_1';
        stepLabel = 'Manual Punch In 1 (Morning Check-In)';
      } else if (out1 && !in2) {
        in2 = timeHHMM;
        stepAction = 'TIME_IN_2';
        stepLabel = 'Manual Punch In 2 (Morning Break In)';
      } else if (out2 && !in3) {
        in3 = timeHHMM;
        stepAction = 'TIME_IN_3';
        stepLabel = 'Manual Punch In 3 (Lunch Break In)';
      } else if (out3 && !in4) {
        in4 = timeHHMM;
        stepAction = 'TIME_IN_4';
        stepLabel = 'Manual Punch In 4 (Overtime In)';
      } else {
        return { success: false, message: 'Active punch in session already open. Please punch out first.' };
      }
    } else {
      // OUT or AUTO (when currently punched in)
      if (in1 && !out1) {
        out1 = timeHHMM;
        stepAction = 'TIME_OUT_1';
        stepLabel = 'Manual Punch Out 1 (Morning Break Out)';
      } else if (in2 && !out2) {
        out2 = timeHHMM;
        stepAction = 'TIME_OUT_2';
        stepLabel = 'Manual Punch Out 2 (Lunch Break Out)';
      } else if (in3 && !out3) {
        out3 = timeHHMM;
        stepAction = 'TIME_OUT_3';
        stepLabel = 'Manual Punch Out 3 (Regular Shift Dismissal)';
      } else if (in4 && !out4) {
        out4 = timeHHMM;
        stepAction = 'TIME_OUT_4';
        stepLabel = 'Manual Punch Out 4 (Overtime Out)';
      } else {
        return { success: false, message: 'No open Punch In found. Please punch in first.' };
      }
    }

    const updatedPunches = { in1, out1, in2, out2, in3, out3, in4, out4 };
    const calc = calculateTimeEntry(updatedPunches, currentShift);

    const updatedLog = {
      id: existingLog?.id || `ATT-${employeeId}-${todayStr}`,
      employeeId: employee.id,
      employeeName: employee.name,
      branchId: employee.branchId,
      date: todayStr,
      timeIn: in1,
      timeOut: out4 || out3 || out2 || out1 || null,
      in1,
      out1,
      in2,
      out2,
      in3,
      out3,
      in4,
      out4,
      breakMinutes: 60,
      regularHours: calc.regularHours,
      overtimeHours: calc.overtimeHours,
      lateMinutes: calc.lateMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      status: calc.status,
      method: 'MANUAL',
      remarks: stepLabel,
      isManual: true,
      lastScanAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    let nextLogs;
    if (existingIndex >= 0) {
      nextLogs = [...currentLogs];
      nextLogs[existingIndex] = updatedLog;
    } else {
      nextLogs = [updatedLog, ...currentLogs];
    }

    attendanceLogsRef.current = nextLogs;
    setAttendanceLogs(nextLogs);
    try { localStorage.setItem('reddmart_attendance_logs', JSON.stringify(nextLogs)); } catch {}
    logAttendanceToSupabase(updatedLog);
    try { broadcastDataChanged(); } catch {}

    setLiveScanFeed((prev) => [
      {
        id: `scan-${Date.now()}`,
        employeeId: employee.id,
        employeeName: employee.name,
        branchId: employee.branchId,
        action: stepAction,
        shortLabel: stepAction.replace('TIME_', '').replace('_', ' '),
        stepLabel,
        time: displayTime,
        timestamp: now.toISOString(),
        status: calc.status,
        method: 'MANUAL',
      },
      ...prev.slice(0, 19),
    ]);

    return { success: true, message: `${stepLabel} recorded at ${timeHHMM}. Total regular: ${calc.regularHours}h` };
  };

  const addManualAttendance = (entryData) => {
    const employee = employees.find((e) => e.id === entryData.employeeId);
    if (!employee) return { success: false, message: 'Employee not found' };

    const currentShift = settingsRef.current?.defaultShift || settings?.defaultShift || { startTime: '08:00', endTime: '17:00', gracePeriodMinutes: 15 };

    const in1 = entryData.in1 || entryData.timeIn || null;
    const out1 = entryData.out1 || (entryData.in2 ? null : entryData.timeOut) || null;
    const in2 = entryData.in2 || null;
    const out2 = entryData.out2 || null;
    const in3 = entryData.in3 || null;
    const out3 = entryData.out3 || null;
    const in4 = entryData.in4 || null;
    const out4 = entryData.out4 || null;

    const punches = { in1, out1, in2, out2, in3, out3, in4, out4 };
    const calc = calculateTimeEntry(punches, currentShift);

    const newLog = {
      id: `ATT-${employee.id}-${entryData.date}-${Date.now()}`,
      employeeId: employee.id,
      employeeName: employee.name,
      branchId: employee.branchId,
      date: entryData.date,
      timeIn: in1,
      timeOut: out4 || out3 || out2 || out1 || null,
      in1,
      out1,
      in2,
      out2,
      in3,
      out3,
      in4,
      out4,
      breakMinutes: Number(entryData.breakMinutes) || 60,
      regularHours: calc.regularHours,
      overtimeHours: calc.overtimeHours,
      lateMinutes: calc.lateMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      status: entryData.status || calc.status,
      method: 'MANUAL',
      remarks: entryData.remarks || 'Manual Adjustment',
      isManual: true,
      updatedAt: new Date().toISOString(),
    };

    const nextLogs = [newLog, ...attendanceLogs];
    attendanceLogsRef.current = nextLogs;
    setAttendanceLogs(nextLogs);
    try { localStorage.setItem('reddmart_attendance_logs', JSON.stringify(nextLogs)); } catch {}
    logAttendanceToSupabase(newLog);
    try { broadcastDataChanged(); } catch {}
    return { success: true, log: newLog };
  };

  const deleteAttendanceLog = (id) => {
    setAttendanceLogs((prev) => prev.filter((a) => a.id !== id));
    return { success: true };
  };

  const updateSettings = (newSettings) => {
    setSettings(newSettings);
    settingsRef.current = newSettings;
    try {
      localStorage.setItem('reddmart_settings', JSON.stringify(newSettings));
    } catch {}
    return { success: true };
  };

  const updateUserAccount = (userId, updatedFields) => {
    let updatedUser = null;
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id === userId || (u.username && updatedFields.currentUsername && u.username.toLowerCase() === updatedFields.currentUsername.toLowerCase())) {
          const pass = updatedFields.password;
          updatedUser = {
            ...u,
            ...updatedFields,
            password: pass ? (pass.startsWith('hashed_') ? pass : `hashed_${pass}`) : u.password,
          };
          delete updatedUser.currentUsername;
          return updatedUser;
        }
        return u;
      })
    );
    return { success: true, user: updatedUser };
  };

  /**
   * PAYROLL DISBURSEMENT & QR SCAN VERIFICATION
   */
  const markPayrollDisbursed = (employeeId, selectedMonth, cutoffType, method = 'Manual Check / QR', verifiedBy = 'Authorized Officer') => {
    const key = `${employeeId}_${selectedMonth}_${cutoffType}`;
    const now = new Date().toISOString();
    const record = {
      disbursed: true,
      disbursedAt: now,
      disbursedBy: verifiedBy,
      method,
    };
    setDisbursements((prev) => ({
      ...prev,
      [key]: record,
    }));
    return { success: true, record };
  };

  const togglePayrollDisbursement = (employeeId, selectedMonth, cutoffType, verifiedBy = 'Authorized Officer') => {
    const key = `${employeeId}_${selectedMonth}_${cutoffType}`;
    const existing = disbursements[key];
    if (existing?.disbursed) {
      setDisbursements((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return { success: true, disbursed: false, message: 'Status reset to Pending Disbursement.' };
    } else {
      return markPayrollDisbursed(employeeId, selectedMonth, cutoffType, 'Manual Action', verifiedBy);
    }
  };

  const disbursePayrollByQR = (qrString, selectedMonth, cutoffType, verifiedBy = 'Supervisor / HR') => {
    const parsed = parseQRPayload(qrString);
    if (!parsed.success || !parsed.employeeId) {
      try { soundFeedback.playError(); } catch {}
      return { success: false, message: parsed.error || 'Invalid QR code badge.' };
    }

    const searchTarget = String(parsed.employeeId).trim().toLowerCase();
    const emp = employees.find((e) => {
      const matchId = e.id && e.id.toLowerCase() === searchTarget;
      const matchEmpCode = e.employeeId && e.employeeId.toLowerCase() === searchTarget;
      const matchUserId = e.userId && String(e.userId) === searchTarget;
      const matchName = e.name && e.name.toLowerCase() === searchTarget;
      const matchToken = e.qrToken && e.qrToken.toLowerCase() === searchTarget;
      const matchIncludes = e.id && searchTarget.includes(e.id.toLowerCase());
      return matchId || matchEmpCode || matchUserId || matchName || matchToken || matchIncludes;
    });

    if (!emp) {
      try { soundFeedback.playError(); } catch {}
      return { success: false, message: `Employee record (${parsed.employeeId}) not found.` };
    }

    const key = `${emp.id}_${selectedMonth}_${cutoffType}`;
    const existing = disbursements[key];
    if (existing?.disbursed) {
      try { soundFeedback.playWarning(); } catch {}
      const timeStr = existing.disbursedAt ? new Date(existing.disbursedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'earlier';
      const dateStr = existing.disbursedAt ? new Date(existing.disbursedAt).toLocaleDateString() : '';
      return {
        success: false,
        alreadyDisbursed: true,
        employee: emp,
        record: existing,
        message: `⚠️ Bawal na i-scan ulit: Ang sahod ni ${emp.name} (${emp.id}) ay NAIBIGAY AT NAI-DISBURSE NA noong ${dateStr} ${timeStr} ni ${existing.disbursedBy || 'HR'}. (One-time scan only per cutoff)`,
      };
    }

    const res = markPayrollDisbursed(emp.id, selectedMonth, cutoffType, 'QR Code Badge Scan', verifiedBy);
    try { soundFeedback.playSuccess(); } catch {}

    return {
      success: true,
      employee: emp,
      record: res.record,
      message: `Salary for ${emp.name} (${emp.id}) successfully verified & marked DISBURSED via QR Badge Scan!`,
    };
  };

  const getDisbursementStatus = (employeeId, selectedMonth, cutoffType) => {
    const key = `${employeeId}_${selectedMonth}_${cutoffType}`;
    return disbursements[key] || { disbursed: false };
  };

  // ── Shift Scheduling Functions ──
  const saveShiftTemplate = (shiftData) => {
    setShiftTemplates((prev) => {
      const existingIdx = prev.findIndex((s) => s.id === shiftData.id);
      let next;
      if (existingIdx >= 0) {
        next = [...prev];
        next[existingIdx] = shiftData;
      } else {
        next = [...prev, shiftData];
      }
      try { localStorage.setItem('redmart_shift_templates', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Shift template saved successfully.' };
  };

  const deleteShiftTemplate = (shiftId) => {
    setShiftTemplates((prev) => {
      const next = prev.filter((s) => s.id !== shiftId);
      try { localStorage.setItem('redmart_shift_templates', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Shift template deleted.' };
  };

  const assignEmployeeSchedule = (schedData) => {
    setSchedules((prev) => {
      const existingIdx = prev.findIndex((s) => s.employeeId === schedData.employeeId);
      const newEntry = {
        id: schedData.id || `SCHED-${schedData.employeeId}`,
        updatedAt: new Date().toISOString(),
        ...schedData,
      };
      let next;
      if (existingIdx >= 0) {
        next = [...prev];
        next[existingIdx] = newEntry;
      } else {
        next = [newEntry, ...prev];
      }
      try { localStorage.setItem('redmart_schedules', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Work schedule & rest days successfully assigned!' };
  };

  const deleteEmployeeSchedule = (employeeId) => {
    setSchedules((prev) => {
      const next = prev.filter((s) => s.employeeId !== employeeId);
      try { localStorage.setItem('redmart_schedules', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Schedule assignment removed.' };
  };

  const getEmployeeSchedule = (employeeId) => {
    const found = schedules.find((s) => s.employeeId === employeeId);
    if (found) return found;
    const defShift = settings?.defaultShift || { startTime: '08:00', endTime: '17:00', gracePeriodMinutes: 15 };
    return {
      employeeId,
      shiftId: 'SHIFT-REGULAR',
      shiftName: 'Standard Day Shift',
      startTime: defShift.startTime || '08:00',
      endTime: defShift.endTime || '17:00',
      breakMinutes: 60,
      gracePeriodMinutes: defShift.gracePeriodMinutes || 15,
      restDays: ['Sunday'],
      notes: 'Standard 8-hour shift',
    };
  };

  // ── Attendance Correction Functions ──
  const submitAttendanceCorrection = (requestData) => {
    const newReq = {
      id: `CORR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: new Date().toISOString(),
      status: 'PENDING',
      ...requestData,
    };
    setAttendanceCorrections((prev) => {
      const next = [newReq, ...prev];
      try { localStorage.setItem('redmart_corrections', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Attendance correction request submitted for approval!' };
  };

  const approveAttendanceCorrection = (requestId, reviewerName = 'Supervisor') => {
    const targetReq = attendanceCorrections.find((r) => r.id === requestId);
    if (!targetReq) return { success: false, message: 'Correction request not found.' };

    const emp = employees.find((e) => e.id === targetReq.employeeId);
    const empSched = getEmployeeSchedule(targetReq.employeeId);
    const shift = {
      startTime: empSched?.startTime || '08:00',
      endTime: empSched?.endTime || '17:00',
      gracePeriodMinutes: empSched?.gracePeriodMinutes || 15,
    };

    const targetDate = targetReq.date;
    const existingLog = attendanceLogs.find((l) => l.employeeId === targetReq.employeeId && l.date === targetDate);

    const effectiveTimeIn = targetReq.requestedTimeIn || existingLog?.timeIn || '08:00';
    const effectiveTimeOut = targetReq.requestedTimeOut || existingLog?.timeOut || '17:00';

    const calc = calculateTimeEntry(effectiveTimeIn, effectiveTimeOut, 60, shift);

    const updatedLog = {
      id: existingLog?.id || `ATT-${targetReq.employeeId}-${targetDate}`,
      employeeId: targetReq.employeeId,
      employeeName: targetReq.employeeName || emp?.name || targetReq.employeeId,
      branchId: targetReq.branchId || emp?.branchId,
      date: targetDate,
      timeIn: effectiveTimeIn,
      timeOut: effectiveTimeOut,
      breakMinutes: 60,
      regularHours: calc.regularHours,
      overtimeHours: calc.overtimeHours,
      lateMinutes: calc.lateMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      status: calc.status,
      method: 'MANUAL',
      remarks: `Approved Correction (${targetReq.reason || 'Missed Punch'}) by ${reviewerName}`,
      isManual: true,
      updatedAt: new Date().toISOString(),
    };

    // Update attendance logs
    setAttendanceLogs((prev) => {
      const idx = prev.findIndex((l) => l.employeeId === targetReq.employeeId && l.date === targetDate);
      let nextLogs;
      if (idx >= 0) {
        nextLogs = [...prev];
        nextLogs[idx] = updatedLog;
      } else {
        nextLogs = [updatedLog, ...prev];
      }
      try { localStorage.setItem('reddmart_attendance_logs', JSON.stringify(nextLogs)); } catch {}
      return nextLogs;
    });

    if (isSupabaseConfigured()) {
      logAttendanceToSupabase(updatedLog).catch(() => {});
    }

    // Mark request as APPROVED
    setAttendanceCorrections((prev) => {
      const next = prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: 'APPROVED',
              reviewedBy: reviewerName,
              reviewedAt: new Date().toISOString(),
            }
          : r
      );
      try { localStorage.setItem('redmart_corrections', JSON.stringify(next)); } catch {}
      return next;
    });

    return { success: true, message: `Correction request approved and DTR log updated for ${targetDate}.` };
  };

  const rejectAttendanceCorrection = (requestId, reviewerName = 'Supervisor', reviewNote = '') => {
    setAttendanceCorrections((prev) => {
      const next = prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: 'REJECTED',
              reviewedBy: reviewerName,
              reviewedAt: new Date().toISOString(),
              reviewNote: reviewNote || 'Correction request rejected by approver',
            }
          : r
      );
      try { localStorage.setItem('redmart_corrections', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Attendance correction request rejected.' };
  };

  const deleteAttendanceCorrection = (requestId) => {
    setAttendanceCorrections((prev) => {
      const next = prev.filter((r) => r.id !== requestId);
      try { localStorage.setItem('redmart_corrections', JSON.stringify(next)); } catch {}
      return next;
    });
    return { success: true, message: 'Correction request deleted.' };
  };

  return (
    <DataContext.Provider
      value={{
        branches,
        users,
        supervisors: users.filter((u) => u.role === 'SUPERVISOR'),
        employees,
        attendanceLogs,
        settings,
        liveScanFeed,
        disbursements,
        shiftTemplates,
        schedules,
        attendanceCorrections,
        isLoading,
        refreshData: () => silentRefreshRef.current?.(),
        markPayrollDisbursed,
        togglePayrollDisbursement,
        disbursePayrollByQR,
        getDisbursementStatus,
        reassignSupervisorToBranch,
        addBranch,
        updateBranch,
        deleteBranch,
        addSupervisor,
        updateSupervisor,
        deleteSupervisor,
        toggleSupervisorStatus,
        addEmployee,
        addEmployeesBulk,
        updateEmployee,
        deleteEmployee,
        createEmployeeUser,
        registerEmployeeAccount,
        verifyEmployeeId,
        approveEmployeeAccount,
        rejectEmployeeAccount,
        regenerateEmployeeQR,
        recordQRScan,
        recordPunch,
        addManualAttendance,
        deleteAttendanceLog,
        updateSettings,
        updateUserAccount,
        resetToFactoryDefaults,
        saveShiftTemplate,
        deleteShiftTemplate,
        assignEmployeeSchedule,
        deleteEmployeeSchedule,
        getEmployeeSchedule,
        submitAttendanceCorrection,
        approveAttendanceCorrection,
        rejectAttendanceCorrection,
        deleteAttendanceCorrection,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export const useData = () => {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useData must be used within a DataProvider');
  }
  return context;
};
