import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, CheckCircle2, Wifi, WifiOff,
  HardHat, ClipboardList, RotateCcw,
  Smartphone, Download, ChevronRight,
  Plus, Calendar
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import {
  getFirestore, collection, doc, onSnapshot, setDoc,
  writeBatch, enableIndexedDbPersistence
} from 'firebase/firestore';
import rawScopeData from './scopeData.json';
import { firebaseConfig } from './firebaseConfig';

// Initialize Firebase safely
let db = null;
const isFirebaseConfigured = firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('COLE_SUA');

if (isFirebaseConfigured) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    enableIndexedDbPersistence(db).catch((err) => {
      console.warn('Firestore persistence warning:', err.code);
    });
  } catch (e) {
    console.error('Firebase init error:', e);
  }
}

const ROLES = [
  { id: 'encarregado', label: 'Encarregado de Campo', desc: 'Apontamento rápido em metros (m) e etapas (Offline/Online)', canEdit: true, canSchedule: false, canRework: false },
  { id: 'supervisor', label: 'Supervisor de Campo', desc: 'Conferência de frentes, apontamento e validação', canEdit: true, canSchedule: true, canRework: true },
  { id: 'coordenador', label: 'Coordenador de Campo', desc: 'Gestão de frentes, programação semanal e retrabalho', canEdit: true, canSchedule: true, canRework: true },
  { id: 'planejamento', label: 'Planejamento & Controle', desc: 'Curva S, programação semanal, exportação CSV detalhada', canEdit: true, canSchedule: true, canRework: true },
  { id: 'engenheiro', label: 'Engenheiro', desc: 'Gestão técnica, auditoria, programação e indicadores', canEdit: true, canSchedule: true, canRework: true },
  { id: 'gerencia', label: 'Gerência', desc: 'Visão executiva consolidada por pacote EAP e aderência', canEdit: false, canSchedule: false, canRework: false },
];

const EAP_PACKAGES = [
  { cod: '1.0', nome: 'CALDEIRA DE RECUPERAÇÃO (HRSG #21)', match: ['HRSG'], baseline: 4575.57 },
  { cod: '2.0', nome: 'TURBINA A GÁS #11 (GTG #11)', match: ['GTG#11', 'GTG #11'], baseline: 1173.56 },
  { cod: '3.0', nome: 'TURBINA A GÁS #21 (GTG #21)', match: ['GTG#21', 'GTG #21'], baseline: 1133.86 },
  { cod: '4.0', nome: 'TURBINA A VAPOR (STG #20)', match: ['STG#20', 'STG #20'], baseline: 2179.27 },
  { cod: '5.0', nome: 'PIPE RACKS & INTERLIGAÇÕES (ÁREAS 05 / 11)', match: ['PIPE RACK', 'ÁREA 05', 'ÁREA 11'], baseline: 1092.19 },
  { cod: '6.0', nome: 'SISTEMAS AUXILIARES & BOP (ÁREAS 01 / 02 / 12–15)', match: ['BOP', 'TORRE', 'PRÉDIO', 'PORTARIA', 'SALA DE CONTROLE', 'DEFINIR'], baseline: 819.80 },
];

const DEFAULT_FOREMEN = [
  'Encarregado 01 — Caldeira HRSG #21',
  'Encarregado 02 — Turbina STG #20',
  'Encarregado 03 — Turbinas GTG #11 / #21',
  'Encarregado 04 — Pipe Racks & BOP',
];

// Weighted stages: 30% Fab. Funilaria + 40% Isolamento Térmico + 30% Mont. Funilaria
function calcWeightedPct(fabPct, isoPct, montPct) {
  const f = Math.min(100, Math.max(0, Number(fabPct) || 0));
  const i = Math.min(100, Math.max(0, Number(isoPct) || 0));
  const m = Math.min(100, Math.max(0, Number(montPct) || 0));
  const raw = f * 0.30 + i * 0.40 + m * 0.30;
  return Math.round(raw * 10) / 10;
}

function hydrateInitialScope() {
  return rawScopeData.map((r) => {
    const basePct = Number(r[11]) || 0;
    const comp = Number(r[8]) || 0;
    const execM = Math.round(((comp * basePct) / 100) * 100) / 100;
    return {
      id: r[0],
      tipoItem: r[1], // 'EQP' or 'TUB'
      tag: r[2],
      iso: r[3],
      area: r[4],
      marco: r[5],
      pasta: r[6],
      dn: r[7],
      comp,
      areaM2: Number(r[9]) || 0,
      mes: r[10] || '-',
      pct: basePct,
      pctFab: basePct,
      pctIso: basePct,
      pctMont: basePct,
      mFab: execM,
      mIso: execM,
      mMont: execM,
      semProg: r[12] || '',
      updatedBy: 'Base Rev07 (09/12/26)',
      updatedAt: '09/12/2026',
      team: '',
      obs: '',
    };
  });
}

function normalizeItem(it) {
  const basePct = Number(it.pct) || 0;
  const comp = Number(it.comp) || 0;
  const pctFab = it.pctFab !== undefined ? Number(it.pctFab) : basePct;
  const pctIso = it.pctIso !== undefined ? Number(it.pctIso) : basePct;
  const pctMont = it.pctMont !== undefined ? Number(it.pctMont) : basePct;
  const mFab = it.mFab !== undefined ? Number(it.mFab) : Math.round(((comp * pctFab) / 100) * 100) / 100;
  const mIso = it.mIso !== undefined ? Number(it.mIso) : Math.round(((comp * pctIso) / 100) * 100) / 100;
  const mMont = it.mMont !== undefined ? Number(it.mMont) : Math.round(((comp * pctMont) / 100) * 100) / 100;
  return { ...it, pctFab, pctIso, pctMont, mFab, mIso, mMont };
}

export default function App() {
  // User profile state
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('isotrack_user_v2');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loginRole, setLoginRole] = useState('encarregado');
  const [loginName, setLoginName] = useState('');
  const [loginForeman, setLoginForeman] = useState(DEFAULT_FOREMEN[0]);
  const [foremenList, setForemenList] = useState(() => {
    try {
      const saved = localStorage.getItem('isotrack_foremen');
      return saved ? JSON.parse(saved) : DEFAULT_FOREMEN;
    } catch {
      return DEFAULT_FOREMEN;
    }
  });
  const [newForemanName, setNewForemanName] = useState('');

  // Scope items state (1,559 lines + 27 equipments = 1,586 items)
  const [items, setItems] = useState(() => {
    try {
      const cached = localStorage.getItem('isotrack_items_v2');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(normalizeItem);
      }
    } catch {}
    return hydrateInitialScope();
  });

  // Offline Queue & Network status
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const effectiveOnline = isOnline && !simulatedOffline;

  const [pendingQueue, setPendingQueue] = useState(() => {
    try {
      const q = localStorage.getItem('isotrack_queue_v2');
      return q ? JSON.parse(q) : [];
    } catch {
      return [];
    }
  });

  const [auditLogs, setAuditLogs] = useState(() => {
    try {
      const l = localStorage.getItem('isotrack_logs_v2');
      return l ? JSON.parse(l) : [];
    } catch {
      return [];
    }
  });

  // Navigation & Filters
  const [activeTab, setActiveTab] = useState('campo'); // campo | prog | painel | retrabalho | app
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('TODOS'); // TODOS | TUB | EQP
  const [filterArea, setFilterArea] = useState('TODAS');
  const [filterStatus, setFilterStatus] = useState('PENDENTES'); // TODOS | PENDENTES | ANDAMENTO | CONCLUIDOS | SEMANA
  const [activeWeek, setActiveWeek] = useState('146');
  const [visibleLimit, setVisibleLimit] = useState(60);

  // Ultra-Direct Field Modal State
  const [selectedItem, setSelectedItem] = useState(null);
  const [fabPctInput, setFabPctInput] = useState(0);     // Always % (0 / 50 / 100)
  const [isoInputVal, setIsoInputVal] = useState(0);     // Meters (if comp > 0) or % (if EQP/comp=0)
  const [montInputVal, setMontInputVal] = useState(0);   // Meters (if comp > 0) or % (if EQP/comp=0)
  const [teamInput, setTeamInput] = useState('');
  const [obsInput, setObsInput] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Rework modal
  const [reworkItem, setReworkItem] = useState(null);
  const [reworkFabPct, setReworkFabPct] = useState(0);
  const [reworkIsoPct, setReworkIsoPct] = useState(0);
  const [reworkMontPct, setReworkMontPct] = useState(0);
  const [reworkReason, setReworkReason] = useState('');

  // Weekly scheduler search
  const [schedSearch, setSchedSearch] = useState('');
  const [schedArea, setSchedArea] = useState('TODAS');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3800);
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('isotrack_items_v2', JSON.stringify(items));
    } catch (e) {
      console.warn('LocalStorage quota warning:', e);
    }
  }, [items]);

  useEffect(() => {
    localStorage.setItem('isotrack_queue_v2', JSON.stringify(pendingQueue));
  }, [pendingQueue]);

  useEffect(() => {
    localStorage.setItem('isotrack_logs_v2', JSON.stringify(auditLogs));
  }, [auditLogs]);

  // Real-time Firestore listener (items + persistent movement logs)
  useEffect(() => {
    if (!db) return;
    const unsubItems = onSnapshot(collection(db, 'isotrack_ute_azulao_items'), (snap) => {
      if (snap.empty) return;
      const cloudUpdates = {};
      snap.forEach((docSnap) => {
        cloudUpdates[docSnap.id] = docSnap.data();
      });
      setItems((prev) =>
        prev.map((it) => (cloudUpdates[it.id] ? normalizeItem({ ...it, ...cloudUpdates[it.id] }) : it))
      );
    });

    const unsubLogs = onSnapshot(collection(db, 'isotrack_ute_azulao_logs'), (snap) => {
      if (snap.empty) return;
      const cloudLogs = [];
      snap.forEach((d) => cloudLogs.push(d.data()));
      cloudLogs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      setAuditLogs((prev) => {
        const unsyncedLocal = prev.filter((l) => !l.synced);
        const merged = [...unsyncedLocal, ...cloudLogs];
        const seen = new Set();
        return merged.filter((x) => {
          if (seen.has(x.id)) return false;
          seen.add(x.id);
          return true;
        }).slice(0, 250);
      });
    });

    return () => {
      unsubItems();
      unsubLogs();
    };
  }, []);

  // Auto-flush pending offline queue when connection returns
  useEffect(() => {
    if (!effectiveOnline || pendingQueue.length === 0) return;

    const flushQueue = async () => {
      const queueCopy = [...pendingQueue];
      const nowCloud = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      if (db) {
        try {
          const batch = writeBatch(db);
          queueCopy.forEach((entry) => {
            const itemRef = doc(db, 'isotrack_ute_azulao_items', entry.itemId);
            batch.set(itemRef, entry.payload, { merge: true });
            if (entry.logEntry) {
              const logRef = doc(db, 'isotrack_ute_azulao_logs', entry.logId);
              batch.set(logRef, { ...entry.logEntry, synced: true, cloudTime: nowCloud }, { merge: true });
            }
          });
          await batch.commit();
        } catch (err) {
          console.error('Erro ao sincronizar fila offline:', err);
          return;
        }
      }

      setAuditLogs((prev) =>
        prev.map((log) =>
          queueCopy.some((q) => q.logId === log.id)
            ? { ...log, synced: true, cloudTime: nowCloud }
            : log
        )
      );
      setPendingQueue([]);
      showToast(`✅ ${queueCopy.length} movimento(s) sincronizado(s) com a nuvem!`);
    };

    flushQueue();
  }, [effectiveOnline, pendingQueue]);

  const handleLogin = (e) => {
    e.preventDefault();
    const roleObj = ROLES.find((r) => r.id === loginRole) || ROLES[0];
    const finalName =
      loginRole === 'encarregado'
        ? loginName.trim() || loginForeman
        : loginName.trim() || roleObj.label;

    const newUser = {
      role: roleObj.id,
      roleLabel: roleObj.label,
      name: finalName,
      canEdit: roleObj.canEdit,
      canSchedule: roleObj.canSchedule,
      canRework: roleObj.canRework,
    };
    setUser(newUser);
    localStorage.setItem('isotrack_user_v2', JSON.stringify(newUser));
    if (roleObj.id === 'gerencia') setActiveTab('painel');
  };

  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('isotrack_user_v2');
  };

  const uniqueAreas = useMemo(() => {
    const setA = new Set(items.map((i) => i.area).filter(Boolean));
    return ['TODAS', ...Array.from(setA).sort()];
  }, [items]);

  const kpis = useMemo(() => {
    let totalM2 = 0;
    let execM2 = 0;
    let tubCount = 0;
    let eqpCount = 0;
    let doneCount = 0;
    let weekProgM2 = 0;
    let weekExecM2 = 0;
    let weekCount = 0;
    let totalLinearM = 0;
    let execIsoM = 0;
    let execMontM = 0;

    items.forEach((it) => {
      totalM2 += it.areaM2;
      execM2 += (it.areaM2 * it.pct) / 100;
      if (it.tipoItem === 'TUB') {
        tubCount += 1;
        totalLinearM += it.comp;
        execIsoM += (it.comp * (it.pctIso ?? it.pct)) / 100;
        execMontM += (it.comp * (it.pctMont ?? it.pct)) / 100;
      } else {
        eqpCount += 1;
      }
      if (it.pct >= 100) doneCount += 1;
      if (String(it.semProg) === String(activeWeek)) {
        weekCount += 1;
        weekProgM2 += it.areaM2;
        weekExecM2 += (it.areaM2 * it.pct) / 100;
      }
    });

    const saldoM2 = Math.max(0, totalM2 - execM2);
    const pctGlobal = totalM2 > 0 ? (execM2 / totalM2) * 100 : 0;
    const weekAdherence = weekProgM2 > 0 ? (weekExecM2 / weekProgM2) * 100 : 0;

    return {
      totalM2,
      execM2,
      saldoM2,
      pctGlobal,
      tubCount,
      eqpCount,
      doneCount,
      weekCount,
      weekProgM2,
      weekExecM2,
      weekAdherence,
      totalLinearM,
      execIsoM,
      execMontM,
    };
  }, [items, activeWeek]);

  const eapBreakdown = useMemo(() => {
    return EAP_PACKAGES.map((pkg) => {
      const matched = items.filter((it) =>
        pkg.match.some((m) => it.area.toUpperCase().includes(m))
      );
      const areaScope = matched.reduce((acc, x) => acc + x.areaM2, 0);
      const areaExec = matched.reduce((acc, x) => acc + (x.areaM2 * x.pct) / 100, 0);
      const pct = areaScope > 0 ? (areaExec / areaScope) * 100 : 0;
      return { ...pkg, count: matched.length, areaScope, areaExec, pct };
    });
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (filterType !== 'TODOS' && it.tipoItem !== filterType) return false;
      if (filterArea !== 'TODAS' && it.area !== filterArea) return false;
      if (filterStatus === 'PENDENTES' && it.pct >= 100) return false;
      if (filterStatus === 'ANDAMENTO' && (it.pct <= 0 || it.pct >= 100)) return false;
      if (filterStatus === 'CONCLUIDOS' && it.pct < 100) return false;
      if (filterStatus === 'SEMANA' && String(it.semProg) !== String(activeWeek)) return false;
      if (q) {
        const hay = `${it.tag} ${it.iso} ${it.pasta} ${it.area} ${it.marco}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, searchQuery, filterType, filterArea, filterStatus, activeWeek]);

  // Open Ultra-Direct Field Modal
  const openFieldModal = (item) => {
    if (!user?.canEdit) {
      showToast('Perfil Gerência possui acesso somente leitura.');
      return;
    }
    const norm = normalizeItem(item);
    setSelectedItem(norm);
    setFabPctInput(norm.pctFab);

    const hasLinear = norm.tipoItem === 'TUB' && norm.comp > 0;
    if (hasLinear) {
      setIsoInputVal(Number(((norm.comp * norm.pctIso) / 100).toFixed(2)));
      setMontInputVal(Number(((norm.comp * norm.pctMont) / 100).toFixed(2)));
    } else {
      setIsoInputVal(norm.pctIso);
      setMontInputVal(norm.pctMont);
    }

    setTeamInput(norm.team || user.name);
    setObsInput(norm.obs || '');
  };

  // Real-time calculation inside modal
  const modalPreview = useMemo(() => {
    if (!selectedItem) {
      return {
        isLinear: false,
        pctFab: 0, pctIso: 0, pctMont: 0,
        mFab: 0, mIso: 0, mMont: 0,
        weightedPct: 0, execM2: 0
      };
    }
    const comp = selectedItem.comp || 0;
    const isLinear = selectedItem.tipoItem === 'TUB' && comp > 0;
    const pctFab = Math.min(100, Math.max(0, Number(fabPctInput) || 0));
    const mFab = Math.round(((comp * pctFab) / 100) * 100) / 100;

    let pctIso = 0, pctMont = 0, mIso = 0, mMont = 0;

    if (isLinear) {
      mIso = Math.min(comp, Math.max(0, Number(isoInputVal) || 0));
      mMont = Math.min(comp, Math.max(0, Number(montInputVal) || 0));
      pctIso = Math.round((mIso / comp) * 1000) / 10;
      pctMont = Math.round((mMont / comp) * 1000) / 10;
    } else {
      pctIso = Math.min(100, Math.max(0, Number(isoInputVal) || 0));
      pctMont = Math.min(100, Math.max(0, Number(montInputVal) || 0));
      mIso = 0;
      mMont = 0;
    }

    const weightedPct = calcWeightedPct(pctFab, pctIso, pctMont);
    const execM2 = (selectedItem.areaM2 * weightedPct) / 100;
    return { isLinear, pctFab, pctIso, pctMont, mFab, mIso, mMont, weightedPct, execM2 };
  }, [selectedItem, fabPctInput, isoInputVal, montInputVal]);

  // Helper to add meters safely (+1m, +5m)
  const addMeters = (currentVal, delta, maxComp) => {
    const next = Math.min(maxComp, Math.max(0, (Number(currentVal) || 0) + delta));
    return Number(next.toFixed(2));
  };

  // Confirm Field Update
  const handleConfirmFieldUpdate = async () => {
    if (!selectedItem) return;
    const { isLinear, pctFab, pctIso, pctMont, mFab, mIso, mMont, weightedPct } = modalPreview;
    const nowTs = Date.now();
    const fieldTime = new Date(nowTs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date(nowTs).toLocaleDateString('pt-BR');
    const logId = `LOG-${nowTs}-${Math.random().toString(36).slice(2, 6)}`;

    const payload = {
      pct: weightedPct,
      pctFab,
      pctIso,
      pctMont,
      mFab,
      mIso,
      mMont,
      team: teamInput.trim() || user.name,
      obs: obsInput.trim(),
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) =>
      prev.map((it) => (it.id === selectedItem.id ? { ...it, ...payload } : it))
    );

    const stageDetail = isLinear
      ? `Fab: ${pctFab}% | Isol: ${mIso.toFixed(2)}m (${pctIso}%) | Funil: ${mMont.toFixed(2)}m (${pctMont}%)`
      : `Fab: ${pctFab}% | Isol: ${pctIso}% | Funil: ${pctMont}%`;

    const newLog = {
      id: logId,
      timestamp: nowTs,
      itemId: selectedItem.id,
      tag: selectedItem.tag,
      area: selectedItem.area,
      oldPct: selectedItem.pct,
      newPct: weightedPct,
      stageDetail,
      areaM2: selectedItem.areaM2,
      user: user.name,
      role: user.roleLabel,
      team: payload.team,
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'AVANCO',
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 249)]);

    if (effectiveOnline) {
      if (db) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'isotrack_ute_azulao_items', selectedItem.id), payload, { merge: true });
          batch.set(doc(db, 'isotrack_ute_azulao_logs', logId), newLog);
          await batch.commit();
        } catch (err) {
          console.error('Firestore write error, falling back to queue:', err);
          setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload, logEntry: newLog }]);
        }
      }
      showToast(`✅ Avanço de ${weightedPct}% registrado com sucesso!`);
    } else {
      setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload, logEntry: newLog }]);
      showToast(`📴 Salvo offline (${weightedPct}%). Sincronizará ao voltar o sinal.`);
    }

    setSelectedItem(null);
  };

  // Confirm Rework
  const handleConfirmRework = async () => {
    if (!reworkItem) return;
    if (!reworkReason.trim()) {
      showToast('⚠️ Informe o motivo técnico do retrabalho.');
      return;
    }
    const fPct = Math.min(100, Math.max(0, Number(reworkFabPct) || 0));
    const iPct = Math.min(100, Math.max(0, Number(reworkIsoPct) || 0));
    const mPct = Math.min(100, Math.max(0, Number(reworkMontPct) || 0));
    const newWeighted = Math.min(99.9, calcWeightedPct(fPct, iPct, mPct));
    const comp = reworkItem.comp || 0;

    const nowTs = Date.now();
    const fieldTime = new Date(nowTs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date(nowTs).toLocaleDateString('pt-BR');
    const logId = `RWK-${nowTs}-${Math.random().toString(36).slice(2, 6)}`;

    const payload = {
      pct: newWeighted,
      pctFab: fPct,
      pctIso: iPct,
      pctMont: mPct,
      mFab: Math.round(((comp * fPct) / 100) * 100) / 100,
      mIso: Math.round(((comp * iPct) / 100) * 100) / 100,
      mMont: Math.round(((comp * mPct) / 100) * 100) / 100,
      obs: `[RETRABALHO] ${reworkReason.trim()}`,
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) =>
      prev.map((it) => (it.id === reworkItem.id ? { ...it, ...payload } : it))
    );

    const newLog = {
      id: logId,
      timestamp: nowTs,
      itemId: reworkItem.id,
      tag: reworkItem.tag,
      area: reworkItem.area,
      oldPct: reworkItem.pct,
      newPct: newWeighted,
      stageDetail: `Motivo: ${reworkReason.trim()} (Fab ${fPct}% | Isol ${iPct}% | Funil ${mPct}%)`,
      areaM2: reworkItem.areaM2,
      user: user.name,
      role: user.roleLabel,
      team: reworkReason.trim(),
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'RETRABALHO',
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 249)]);

    if (effectiveOnline && db) {
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'isotrack_ute_azulao_items', reworkItem.id), payload, { merge: true });
        batch.set(doc(db, 'isotrack_ute_azulao_logs', logId), newLog);
        await batch.commit();
      } catch {
        setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload, logEntry: newLog }]);
      }
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload, logEntry: newLog }]);
    }

    showToast(`🔄 Linha reaberta para ${newWeighted}% (Retrabalho registrado).`);
    setReworkItem(null);
    setReworkReason('');
  };

  // Toggle item in Weekly Schedule
  const toggleWeeklyItem = async (item) => {
    if (!user?.canSchedule) {
      showToast('Apenas Supervisor, Coordenador, Planejamento ou Engenheiro podem programar a semana.');
      return;
    }
    const isScheduled = String(item.semProg) === String(activeWeek);
    const nextSem = isScheduled ? '' : String(activeWeek);

    setItems((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, semProg: nextSem } : it))
    );

    if (effectiveOnline && db) {
      try {
        await setDoc(doc(db, 'isotrack_ute_azulao_items', item.id), { semProg: nextSem }, { merge: true });
      } catch {}
    }
  };

  // Export CSV
  const handleExportCSV = () => {
    const header = [
      'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC', 'AREA', 'MARCO',
      'PASTA_STH', 'DN', 'COMP_TOTAL_M', 'AREA_PREVISTA_M2',
      'FAB_FUNILARIA_PCT', 'ISOLAMENTO_TERMICO_M', 'ISOLAMENTO_TERMICO_PCT',
      'MONT_FUNILARIA_M', 'MONT_FUNILARIA_PCT',
      'AVANCO_PONDERADO_PCT', 'AREA_EXECUTADA_M2', 'SALDO_M2',
      'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];
    const rows = items.map((rawIt) => {
      const it = normalizeItem(rawIt);
      const exec = ((it.areaM2 * it.pct) / 100).toFixed(2);
      const saldo = (it.areaM2 - (it.areaM2 * it.pct) / 100).toFixed(2);
      return [
        it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`,
        `"${it.marco}"`, `"${it.pasta}"`, `"${it.dn}"`, it.comp.toFixed(2),
        it.areaM2.toFixed(2),
        it.pctFab, it.mIso.toFixed(2), it.pctIso,
        it.mMont.toFixed(2), it.pctMont,
        it.pct, exec, saldo, it.semProg,
        `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });
    const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `IsoTrack_UTE_Azulao_Detalhado_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast('📊 Planilha CSV detalhada (Metros + Etapas) exportada!');
  };

  const handleExportLogsCSV = () => {
    const header = ['ID_MOVIMENTO', 'DATA_HORA_CAMPO', 'SINCRONIA_NUVEM', 'TIPO', 'TAG', 'AREA', 'DE_PCT', 'PARA_PCT', 'DETALHE_ETAPAS', 'USUARIO', 'PERFIL'];
    const rows = auditLogs.map((l) => [
      l.id, `"${l.fieldTime}"`, `"${l.cloudTime}"`, l.type, `"${l.tag}"`,
      `"${l.area}"`, l.oldPct, l.newPct, `"${l.stageDetail || ''}"`, `"${l.user}"`, `"${l.role}"`
    ].join(';'));
    const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `IsoTrack_Historico_Movimentos_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast('📜 Histórico completo de movimentos exportado!');
  };

  // ============================================================================
  // LOGIN / ROLE SELECTION SCREEN
  // ============================================================================
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex flex-col justify-center p-4">
        <div className="max-w-md w-full mx-auto bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-2xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <HardHat className="w-7 h-7" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">UTE Azulão 950 MW • v2.1 Campo Direto</span>
              <h1 className="text-xl font-extrabold text-white">IsoTrack Field</h1>
            </div>
          </div>

          <p className="text-xs text-slate-300 mb-5 leading-relaxed">
            Controle de Isolamento Térmico Industrial (<strong>1.559 linhas</strong> + <strong>27 equipamentos</strong> = <strong>10.974,25 m²</strong>). Selecione seu perfil para iniciar:
          </p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">1. Perfil na Obra</label>
              <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto pr-1">
                {ROLES.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    onClick={() => setLoginRole(r.id)}
                    className={`text-left p-3 rounded-xl border transition ${
                      loginRole === r.id
                        ? 'bg-amber-500/20 border-amber-400 text-white'
                        : 'bg-slate-900/60 border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{r.label}</span>
                      {loginRole === r.id && <CheckCircle2 className="w-4 h-4 text-amber-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">{r.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {loginRole === 'encarregado' && (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">2. Frente / Encarregado Padrão</label>
                <select
                  value={loginForeman}
                  onChange={(e) => setLoginForeman(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {foremenList.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                {loginRole === 'encarregado' ? '3. Seu Nome (Opcional)' : '2. Seu Nome / Identificação'}
              </label>
              <input
                type="text"
                placeholder={loginRole === 'engenheiro' ? 'Ex.: Eng. Ricardo Costa' : 'Digite seu nome'}
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <button
              type="submit"
              className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold py-3 rounded-xl text-sm shadow-lg transition flex items-center justify-center gap-2"
            >
              Entrar no Sistema <ChevronRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-4 pt-3 border-t border-slate-700/80 flex items-center justify-between text-[11px] text-slate-400">
            <span>Banco: {isFirebaseConfigured ? 'Firebase Nuvem Ativo' : 'Local + Fila Offline'}</span>
            <span>v2.1 • Metros + Etapas</span>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // MAIN APPLICATION SHELL
  // ============================================================================
  return (
    <div className="min-h-screen bg-slate-100 pb-24 flex flex-col">
      {/* TOP STATUS BAR */}
      <header className="bg-slate-900 text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-5xl mx-auto px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center font-black text-sm shrink-0">
              ISO
            </div>
            <div className="truncate">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm truncate">{user.name}</span>
                <span className="text-[10px] bg-slate-800 border border-slate-700 text-amber-400 px-1.5 py-0.5 rounded font-semibold shrink-0">
                  {user.roleLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">UTE Azulão 950 MW • {kpis.pctGlobal.toFixed(1)}% ({kpis.execM2.toFixed(0)} / {kpis.totalM2.toFixed(0)} m²)</p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-lg border border-slate-700 shrink-0"
          >
            Trocar Perfil
          </button>
        </div>

        {/* OFFLINE / ONLINE SYNC BANNER */}
        <div
          className={`px-3 py-1.5 text-xs font-semibold flex items-center justify-between ${
            effectiveOnline
              ? 'bg-emerald-950/90 text-emerald-300 border-t border-emerald-800/60'
              : 'bg-amber-600 text-slate-950'
          }`}
        >
          <div className="flex items-center gap-1.5">
            {effectiveOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>
              {effectiveOnline
                ? pendingQueue.length > 0
                  ? `SINCRONIZANDO (${pendingQueue.length} pendentes)...`
                  : isFirebaseConfigured
                  ? 'ONLINE • BANCO EM TEMPO REAL ATIVO'
                  : 'ONLINE • MODO LOCAL'
                : `OFFLINE (ÁREA SEM SINAL) • ${pendingQueue.length} MOVIMENTO(S) NA FILA`}
            </span>
          </div>

          <button
            onClick={() => setSimulatedOffline((v) => !v)}
            className={`text-[10px] px-2 py-0.5 rounded font-bold underline ${
              effectiveOnline ? 'bg-emerald-900/80 text-emerald-200' : 'bg-slate-900 text-amber-300'
            }`}
          >
            {simulatedOffline ? 'Restaurar Sinal' : 'Simular Sem Sinal'}
          </button>
        </div>
      </header>

      {/* TOAST NOTIFICATION */}
      {toastMsg && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-xl border border-amber-400/50 max-w-[92vw] text-center">
          {toastMsg}
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="max-w-5xl w-full mx-auto px-3 pt-3 flex-1">
        {/* ==================== TAB 1: CAMPO ==================== */}
        {activeTab === 'campo' && (
          <div className="space-y-3">
            <div className="bg-white p-3 rounded-2xl shadow-sm border border-slate-200 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar TAG da linha, Equipamento, Isométrico ou Pasta STH..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleLimit(60);
                  }}
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'PENDENTES', label: 'A Executar' },
                  { id: 'SEMANA', label: `Prog. Sem-${activeWeek} (${kpis.weekCount})` },
                  { id: 'ANDAMENTO', label: 'Em Andamento' },
                  { id: 'CONCLUIDOS', label: '100% Concluídos' },
                  { id: 'TODOS', label: `Todos (${items.length})` },
                ].map((st) => (
                  <button
                    key={st.id}
                    onClick={() => {
                      setFilterStatus(st.id);
                      setVisibleLimit(60);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                      filterStatus === st.id
                        ? 'bg-slate-900 text-amber-400'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  <option value="TODOS">Tipo: Tubulação + Equip. (1.586)</option>
                  <option value="TUB">Somente Tubulação (1.559)</option>
                  <option value="EQP">Somente Equipamentos (27)</option>
                </select>

                <select
                  value={filterArea}
                  onChange={(e) => setFilterArea(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  {uniqueAreas.map((a) => (
                    <option key={a} value={a}>{a === 'TODAS' ? 'Área: Todas as Áreas' : a}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between px-1 text-xs text-slate-500 font-medium">
              <span>Exibindo {Math.min(visibleLimit, filteredItems.length)} de {filteredItems.length} itens</span>
              {filterStatus === 'SEMANA' && (
                <span className="text-amber-700 font-bold">Meta Sem-{activeWeek}: {kpis.weekProgM2.toFixed(1)} m²</span>
              )}
            </div>

            {/* Cards List */}
            <div className="space-y-2.5">
              {filteredItems.slice(0, visibleLimit).map((rawIt) => {
                const item = normalizeItem(rawIt);
                const isDone = item.pct >= 100;
                const isProgWeek = String(item.semProg) === String(activeWeek);
                const hasLinear = item.tipoItem === 'TUB' && item.comp > 0;
                return (
                  <div
                    key={item.id}
                    onClick={() => openFieldModal(item)}
                    className={`bg-white rounded-2xl p-3.5 shadow-sm border transition cursor-pointer active:scale-[0.99] ${
                      isDone
                        ? 'border-emerald-200 bg-emerald-50/30'
                        : isProgWeek
                        ? 'border-amber-400 ring-1 ring-amber-400/40'
                        : 'border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                              item.tipoItem === 'EQP'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {item.tipoItem === 'EQP'
                              ? 'EQUIPAMENTO'
                              : `TUB • Ø ${item.dn} • ${item.comp.toFixed(2)} m`}
                          </span>
                          {isProgWeek && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                              PROG. SEM-{activeWeek}
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-slate-500">
                            {item.pasta !== '-' ? `Pasta: ${item.pasta}` : ''}
                          </span>
                        </div>
                        <h3 className="font-extrabold text-sm text-slate-900 break-all">{item.tag}</h3>
                        <p className="text-xs text-slate-500 truncate mt-0.5">{item.area} • ISO: {item.iso}</p>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`inline-block text-sm font-black px-2.5 py-1 rounded-xl ${
                            isDone
                              ? 'bg-emerald-600 text-white'
                              : item.pct > 0
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {item.pct}%
                        </span>
                        <div className="text-[11px] font-bold text-slate-600 mt-1">{item.areaM2.toFixed(2)} m²</div>
                      </div>
                    </div>

                    {/* Clean Stage Summary */}
                    <div className="grid grid-cols-3 gap-1.5 mt-2.5 text-[10px]">
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1">
                        <span className="text-slate-400 block">Oficina (30%)</span>
                        <strong className="text-slate-800">{item.pctFab}%</strong>
                      </div>
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1">
                        <span className="text-slate-400 block">Isolam. (40%)</span>
                        <strong className="text-slate-800">
                          {hasLinear ? `${item.mIso.toFixed(1)}m (${item.pctIso}%)` : `${item.pctIso}%`}
                        </strong>
                      </div>
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1">
                        <span className="text-slate-400 block">Funilaria (30%)</span>
                        <strong className="text-slate-800">
                          {hasLinear ? `${item.mMont.toFixed(1)}m (${item.pctMont}%)` : `${item.pctMont}%`}
                        </strong>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mt-2">
                      <div
                        className={`h-full transition-all ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}`}
                        style={{ width: `${Math.min(100, item.pct)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2">
                      <span>{item.team ? `Equipe: ${item.team}` : item.marco}</span>
                      <span>{item.updatedAt}</span>
                    </div>
                  </div>
                );
              })}

              {filteredItems.length > visibleLimit && (
                <button
                  onClick={() => setVisibleLimit((v) => v + 60)}
                  className="w-full py-3 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Carregar mais itens ({filteredItems.length - visibleLimit} restantes)...
                </button>
              )}

              {filteredItems.length === 0 && (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <p className="text-sm font-bold text-slate-700">Nenhuma linha ou equipamento encontrado com esse filtro.</p>
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setFilterArea('TODAS');
                      setFilterType('TODOS');
                      setFilterStatus('TODOS');
                    }}
                    className="mt-3 text-xs font-bold text-amber-600 underline"
                  >
                    Limpar filtros
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2: PROGRAMAÇÃO SEMANAL ==================== */}
        {activeTab === 'prog' && (
          <div className="space-y-3">
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="font-extrabold text-base text-slate-900">Programação Semanal (Multi-Áreas & Sistemas)</h2>
                  <p className="text-xs text-slate-500">Selecione linhas e equipamentos de qualquer área para compor a meta da semana.</p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-slate-600">Semana Ativa:</label>
                  <select
                    value={activeWeek}
                    onChange={(e) => setActiveWeek(e.target.value)}
                    className="bg-slate-900 text-amber-400 font-extrabold text-xs px-3 py-2 rounded-xl"
                  >
                    {['145', '146', '147', '148', '149', '150', '151', '152'].map((w) => (
                      <option key={w} value={w}>Sem-{w}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[11px] text-slate-500 block">Programado Sem-{activeWeek}</span>
                  <span className="text-sm font-black text-slate-900">{kpis.weekProgM2.toFixed(1)} m²</span>
                  <span className="text-[10px] text-slate-400 block">{kpis.weekCount} itens</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Realizado na Semana</span>
                  <span className="text-sm font-black text-emerald-700">{kpis.weekExecM2.toFixed(1)} m²</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Aderência Semanal</span>
                  <span className="text-sm font-black text-amber-600">{kpis.weekAdherence.toFixed(1)}%</span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Buscar TAG para incluir/remover da semana..."
                  value={schedSearch}
                  onChange={(e) => setSchedSearch(e.target.value)}
                  className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
                <select
                  value={schedArea}
                  onChange={(e) => setSchedArea(e.target.value)}
                  className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  {uniqueAreas.map((a) => (
                    <option key={a} value={a}>{a === 'TODAS' ? 'Filtrar Área: Todas' : a}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {items
                .filter((it) => {
                  if (schedArea !== 'TODAS' && it.area !== schedArea) return false;
                  if (schedSearch.trim()) {
                    const q = schedSearch.toLowerCase();
                    return `${it.tag} ${it.iso} ${it.area}`.toLowerCase().includes(q);
                  }
                  return String(it.semProg) === String(activeWeek) || it.pct < 100;
                })
                .slice(0, 50)
                .map((it) => {
                  const isInWeek = String(it.semProg) === String(activeWeek);
                  return (
                    <div
                      key={it.id}
                      className={`bg-white p-3 rounded-xl border flex items-center justify-between gap-2 ${
                        isInWeek ? 'border-amber-400 bg-amber-50/40' : 'border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {it.tipoItem}
                          </span>
                          <span className="font-bold text-xs text-slate-900 truncate">{it.tag}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {it.area} • {it.tipoItem === 'TUB' ? `${it.comp.toFixed(1)} m • ` : ''}{it.areaM2.toFixed(2)} m² • Ponderado: {it.pct}%
                        </p>
                      </div>

                      <button
                        onClick={() => toggleWeeklyItem(it)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-extrabold shrink-0 transition ${
                          isInWeek
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-slate-900 text-white hover:bg-slate-700'
                        }`}
                      >
                        {isInWeek ? `✓ Na Sem-${activeWeek}` : `+ Programar`}
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* ==================== TAB 3: PAINEL GERENCIAL / PCP ==================== */}
        {activeTab === 'painel' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Escopo Total Ativo</span>
                <p className="text-lg font-black text-slate-900 mt-0.5">{kpis.totalM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</p>
                <span className="text-[10px] text-slate-400">{kpis.tubCount} linhas ({kpis.totalLinearM.toFixed(0)} m) + {kpis.eqpCount} equip.</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Avanço Físico Ponderado</span>
                <p className="text-lg font-black text-emerald-600 mt-0.5">{kpis.execM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</p>
                <span className="text-[10px] font-bold text-emerald-700">{kpis.pctGlobal.toFixed(1)}% concluído</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Metros Lineares (Tub.)</span>
                <p className="text-lg font-black text-blue-700 mt-0.5">{kpis.execMontM.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} m</p>
                <span className="text-[10px] text-slate-400">Isol.: {kpis.execIsoM.toFixed(0)} m / {kpis.totalLinearM.toFixed(0)} m</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Itens 100% Concluídos</span>
                <p className="text-lg font-black text-slate-900 mt-0.5">{kpis.doneCount} / {items.length}</p>
                <span className="text-[10px] text-slate-400">Saldo: {kpis.saldoM2.toFixed(1)} m²</span>
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">Exportação para Planilha Mestra & Auditoria</h3>
                <p className="text-xs text-slate-500">Baixe os 1.586 itens por etapa (m e %) ou o histórico completo de movimentos.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleExportCSV}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm"
                >
                  <Download className="w-4 h-4" /> Avanço Detalhado (CSV)
                </button>
                <button
                  onClick={handleExportLogsCSV}
                  className="bg-slate-800 hover:bg-slate-700 text-amber-400 font-bold text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm"
                >
                  <Download className="w-4 h-4" /> Histórico Movimentos (CSV)
                </button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <h3 className="font-extrabold text-sm text-slate-900">Avanço por Pacote Executivo (EAP 1.0 a 6.0)</h3>
              {eapBreakdown.map((pkg) => (
                <div key={pkg.cod} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-bold text-slate-800">{pkg.cod} {pkg.nome}</span>
                    <span className="font-extrabold text-slate-900">
                      {pkg.pct.toFixed(1)}% ({pkg.areaExec.toFixed(0)} / {pkg.areaScope.toFixed(0)} m²)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-slate-800 rounded-full"
                      style={{ width: `${Math.min(100, pkg.pct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-extrabold text-sm text-slate-900">Histórico Permanente de Movimentos em Campo</h3>
                <span className="text-[11px] font-bold text-slate-400">{auditLogs.length} registros</span>
              </div>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Nenhum movimento novo registrado ainda. Todo apontamento feito em campo fica salvo aqui permanentemente!
                </p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${log.type === 'RETRABALHO' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {log.type}
                          </span>
                          <span className="font-bold text-slate-900 truncate">{log.tag}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Por <strong>{log.user}</strong> ({log.role}) • {log.oldPct}% → <strong>{log.newPct}%</strong>
                        </p>
                        {log.stageDetail && (
                          <p className="text-[10px] font-semibold text-slate-500 mt-0.5">{log.stageDetail}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0 text-[10px] text-slate-500">
                        <div>Campo: {log.fieldTime}</div>
                        <div className={log.synced ? 'text-emerald-600 font-bold' : 'text-amber-600 font-bold'}>
                          Nuvem: {log.cloudTime}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 4: RETRABALHO ==================== */}
        {activeTab === 'retrabalho' && (
          <div className="space-y-3">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <h2 className="font-extrabold text-base text-slate-900">Reabertura & Retrabalho Controlado por Etapa</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Selecione um item avançado ou concluído para ajustar individualmente Oficina, Isolamento ou Funilaria devido a teste STH ou interferência.
              </p>
            </div>

            <div className="space-y-2">
              {items
                .filter((it) => it.pct > 0)
                .slice(0, 50)
                .map((rawIt) => {
                  const it = normalizeItem(rawIt);
                  return (
                    <div key={it.id} className="bg-white p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold text-slate-500">{it.area}</span>
                        <h4 className="font-bold text-xs text-slate-900 truncate">{it.tag}</h4>
                        <span className="text-[11px] text-slate-500">
                          Ponderado: <strong>{it.pct}%</strong> (Ofic {it.pctFab}% | Isol {it.pctIso}% | Funil {it.pctMont}%)
                        </span>
                      </div>
                      <button
                        onClick={() => {
                          if (!user?.canRework) {
                            showToast('Somente Supervisor, Coordenador, Planejamento ou Engenheiro podem lançar retrabalho.');
                            return;
                          }
                          setReworkItem(it);
                          setReworkFabPct(it.pctFab);
                          setReworkIsoPct(it.pctIso);
                          setReworkMontPct(Math.max(0, it.pctMont - 30));
                        }}
                        className="px-3 py-2 rounded-xl bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 text-xs font-extrabold shrink-0"
                      >
                        Reabrir / Editar
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* ==================== TAB 5: INSTALAR PWA & EQUIPES ==================== */}
        {activeTab === 'app' && (
          <div className="space-y-3">
            <div className="bg-slate-900 text-white p-4 rounded-2xl shadow-md space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Instalação no Celular (Android & iOS)</span>
              <h2 className="text-base font-extrabold">Como usar como Aplicativo em Campo</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Abra o link enviado no WhatsApp enquanto estiver na área com Wi-Fi/4G do canteiro para carregar todas as <strong>1.586 linhas e equipamentos</strong>. Depois, adicione à tela inicial:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <div className="bg-slate-800 p-3 rounded-xl border border-slate-700 text-xs space-y-1">
                  <div className="font-extrabold text-amber-400">📱 Android (Google Chrome)</div>
                  <p className="text-slate-300">1. Toque nos <strong>3 pontinhos (⋮)</strong> no canto superior direito.</p>
                  <p className="text-slate-300">2. Selecione <strong>"Adicionar à tela inicial"</strong> ou <strong>"Instalar aplicativo"</strong>.</p>
                  <p className="text-slate-300">3. Abra pelo ícone <strong>IsoTrack Azulão</strong> antes de ir para área sem sinal.</p>
                </div>
                <div className="bg-slate-800 p-3 rounded-xl border border-slate-700 text-xs space-y-1">
                  <div className="font-extrabold text-amber-400">🍎 iPhone / iPad (Safari)</div>
                  <p className="text-slate-300">1. Abra o link no navegador <strong>Safari</strong>.</p>
                  <p className="text-slate-300">2. Toque no ícone <strong>Compartilhar</strong> (quadrado com seta para cima).</p>
                  <p className="text-slate-300">3. Toque em <strong>"Adicionar à Tela de Início"</strong>.</p>
                </div>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <h3 className="font-extrabold text-sm text-slate-900">Cadastro de Encarregados de Campo</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Ex.: Encarregado 05 — João Silva (STG #20)"
                  value={newForemanName}
                  onChange={(e) => setNewForemanName(e.target.value)}
                  className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
                <button
                  onClick={() => {
                    if (!newForemanName.trim()) return;
                    const updated = [...foremenList, newForemanName.trim()];
                    setForemenList(updated);
                    localStorage.setItem('isotrack_foremen', JSON.stringify(updated));
                    setNewForemanName('');
                    showToast('Encarregado adicionado à lista!');
                  }}
                  className="bg-slate-900 text-amber-400 font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1"
                >
                  <Plus className="w-4 h-4" /> Adicionar
                </button>
              </div>
              <div className="space-y-1.5">
                {foremenList.map((f, idx) => (
                  <div key={idx} className="text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-200 flex items-center justify-between">
                    <span className="font-semibold text-slate-700">{f}</span>
                    <span className="text-[10px] text-emerald-600 font-bold">Ativo</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ==================== ULTRA-DIRECT FIELD MODAL ==================== */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border border-slate-200 space-y-3 my-auto">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                  {modalPreview.isLinear
                    ? `Tubulação • Ø ${selectedItem.dn} • Total: ${selectedItem.comp.toFixed(2)} m`
                    : selectedItem.tipoItem === 'EQP'
                    ? 'Equipamento Mecânico'
                    : 'Tubulação (Por %)'}
                </span>
                <span className="text-xs font-black text-slate-700">{selectedItem.areaM2.toFixed(2)} m²</span>
              </div>
              <h3 className="font-black text-base text-slate-900 mt-1 break-all">{selectedItem.tag}</h3>
              <p className="text-xs text-slate-500">{selectedItem.area}</p>
            </div>

            {/* 1. Fabricação Funilaria (1-tap quick buttons) */}
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-slate-800">1. Fabricação Funilaria (Oficina)</span>
                <span className="text-[10px] font-extrabold text-slate-500">Peso 30%</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[0, 50, 100].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setFabPctInput(v)}
                    className={`py-2 rounded-lg text-xs font-extrabold transition ${
                      Number(fabPctInput) === v
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {v === 0 ? '0% (Pendente)' : v === 50 ? '50% (Parcial)' : '100% (Pronto)'}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Montagem Isolamento Térmico (Direct Meters if linear, quick % if EQP) */}
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">2. Isolamento Térmico (Lã)</span>
                <span className="text-[10px] font-extrabold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                  Peso 40% • {modalPreview.pctIso}%
                </span>
              </div>

              {modalPreview.isLinear ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={selectedItem.comp}
                      value={isoInputVal}
                      onChange={(e) => setIsoInputVal(e.target.value)}
                      className="w-24 bg-white border border-slate-300 rounded-lg px-2 py-2 text-sm font-black text-center"
                    />
                    <span className="text-xs font-bold text-slate-500 shrink-0">/ {selectedItem.comp.toFixed(2)} m</span>
                    <div className="ml-auto flex gap-1">
                      <button
                        type="button"
                        onClick={() => setIsoInputVal((v) => addMeters(v, 1, selectedItem.comp))}
                        className="px-2 py-2 rounded-lg bg-white border border-slate-300 text-[11px] font-extrabold text-slate-700 hover:bg-slate-100"
                      >
                        +1m
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsoInputVal((v) => addMeters(v, 5, selectedItem.comp))}
                        className="px-2 py-2 rounded-lg bg-white border border-slate-300 text-[11px] font-extrabold text-slate-700 hover:bg-slate-100"
                      >
                        +5m
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsoInputVal(selectedItem.comp)}
                        className="px-2 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold"
                      >
                        Total
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-5 gap-1">
                  {[0, 25, 50, 75, 100].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setIsoInputVal(v)}
                      className={`py-2 rounded-lg text-xs font-extrabold ${
                        Number(isoInputVal) === v
                          ? 'bg-slate-900 text-amber-400'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      {v}%
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Montagem Funilaria / Acabamento (Direct Meters if linear, quick % if EQP) */}
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">3. Montagem Funilaria (Chapa)</span>
                <span className="text-[10px] font-extrabold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                  Peso 30% • {modalPreview.pctMont}%
                </span>
              </div>

              {modalPreview.isLinear ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={selectedItem.comp}
                      value={montInputVal}
                      onChange={(e) => setMontInputVal(e.target.value)}
                      className="w-24 bg-white border border-slate-300 rounded-lg px-2 py-2 text-sm font-black text-center"
                    />
                    <span className="text-xs font-bold text-slate-500 shrink-0">/ {selectedItem.comp.toFixed(2)} m</span>
                    <div className="ml-auto flex gap-1">
                      <button
                        type="button"
                        onClick={() => setMontInputVal((v) => addMeters(v, 1, selectedItem.comp))}
                        className="px-2 py-2 rounded-lg bg-white border border-slate-300 text-[11px] font-extrabold text-slate-700 hover:bg-slate-100"
                      >
                        +1m
                      </button>
                      <button
                        type="button"
                        onClick={() => setMontInputVal((v) => addMeters(v, 5, selectedItem.comp))}
                        className="px-2 py-2 rounded-lg bg-white border border-slate-300 text-[11px] font-extrabold text-slate-700 hover:bg-slate-100"
                      >
                        +5m
                      </button>
                      <button
                        type="button"
                        onClick={() => setMontInputVal(selectedItem.comp)}
                        className="px-2 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold"
                      >
                        Total
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-5 gap-1">
                  {[0, 25, 50, 75, 100].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setMontInputVal(v)}
                      className={`py-2 rounded-lg text-xs font-extrabold ${
                        Number(montInputVal) === v
                          ? 'bg-slate-900 text-amber-400'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      {v}%
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 1-Tap Complete All */}
            <button
              type="button"
              onClick={() => {
                setFabPctInput(100);
                const full = modalPreview.isLinear ? selectedItem.comp : 100;
                setIsoInputVal(full);
                setMontInputVal(full);
              }}
              className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-400 text-xs font-extrabold transition"
            >
              ⚡ Concluir 100% Tudo
            </button>

            {/* Weighted Result Banner */}
            <div className="bg-emerald-950 text-white p-3 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-emerald-300 block font-bold">Avanço Ponderado Total</span>
                <span className="text-xs text-emerald-100">
                  Área medida: <strong>{modalPreview.execM2.toFixed(2)} m²</strong> de {selectedItem.areaM2.toFixed(2)} m²
                </span>
              </div>
              <span className="text-xl font-black text-amber-400">{modalPreview.weightedPct}%</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Encarregado / Equipe</label>
                <input
                  type="text"
                  value={teamInput}
                  onChange={(e) => setTeamInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Observação (Opcional)</label>
                <input
                  type="text"
                  placeholder="Ex.: Falta junta / curva..."
                  value={obsInput}
                  onChange={(e) => setObsInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="flex-1 py-3 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmFieldUpdate}
                className="w-2/3 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-lg flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Confirmar Avanço
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== REWORK MODAL ==================== */}
      {reworkItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl border border-red-200 space-y-4">
            <div>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-red-100 text-red-700">
                Reabertura por Retrabalho (Por Etapa)
              </span>
              <h3 className="font-black text-base text-slate-900 mt-1 break-all">{reworkItem.tag}</h3>
              <p className="text-xs text-slate-500">Avanço ponderado anterior: <strong>{reworkItem.pct}%</strong></p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">Oficina (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={reworkFabPct}
                  onChange={(e) => setReworkFabPct(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-sm font-black text-center"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">Isolamento (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={reworkIsoPct}
                  onChange={(e) => setReworkIsoPct(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-sm font-black text-center"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-1">Funilaria (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={reworkMontPct}
                  onChange={(e) => setReworkMontPct(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-sm font-black text-center"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Motivo Técnico Obrigatório</label>
              <input
                type="text"
                placeholder="Ex.: Remoção de chapa para reteste hidrostático STH..."
                value={reworkReason}
                onChange={(e) => setReworkReason(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReworkItem(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmRework}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-extrabold text-xs"
              >
                Confirmar Retrabalho
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== BOTTOM NAVIGATION BAR ==================== */}
      <nav className="fixed bottom-0 inset-x-0 bg-slate-900 text-slate-400 border-t border-slate-800 z-30">
        <div className="max-w-5xl mx-auto grid grid-cols-5">
          {[
            { id: 'campo', label: 'Campo', icon: HardHat },
            { id: 'prog', label: 'Prog. Sem.', icon: Calendar },
            { id: 'painel', label: 'Painel / PCP', icon: ClipboardList },
            { id: 'retrabalho', label: 'Retrabalho', icon: RotateCcw },
            { id: 'app', label: 'Instalar App', icon: Smartphone },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 flex flex-col items-center justify-center gap-1 transition ${
                  active ? 'text-amber-400 bg-slate-800/70' : 'hover:text-slate-200'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-bold">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
