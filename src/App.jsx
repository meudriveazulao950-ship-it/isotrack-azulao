import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search, CheckCircle2, Clock, AlertTriangle, Wifi, WifiOff,
  RefreshCw, UserCheck, HardHat, ClipboardList, RotateCcw,
  Smartphone, Download, Upload, ShieldAlert, ChevronRight,
  Layers, Filter, Send, Plus, Building2, Calendar, Award, Trash2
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
  { id: 'encarregado', label: 'Encarregado de Campo', desc: 'Apontamento diário de linhas e equipamentos (Offline/Online)', canEdit: true, canSchedule: false, canRework: false },
  { id: 'supervisor', label: 'Supervisor de Campo', desc: 'Conferência de frentes, apontamento e validação', canEdit: true, canSchedule: true, canRework: true },
  { id: 'coordenador', label: 'Coordenador de Campo', desc: 'Gestão de frentes, programação semanal e retrabalho', canEdit: true, canSchedule: true, canRework: true },
  { id: 'planejamento', label: 'Planejamento & Controle', desc: 'Curva S, programação semanal, importação/exportação CSV', canEdit: true, canSchedule: true, canRework: true },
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

function hydrateInitialScope() {
  return rawScopeData.map((r) => ({
    id: r[0],
    tipoItem: r[1], // 'EQP' or 'TUB'
    tag: r[2],
    iso: r[3],
    area: r[4],
    marco: r[5],
    pasta: r[6],
    dn: r[7],
    comp: Number(r[8]) || 0,
    areaM2: Number(r[9]) || 0,
    mes: r[10] || '-',
    pct: Number(r[11]) || 0,
    semProg: r[12] || '',
    updatedBy: 'Base Rev07 (09/12/26)',
    updatedAt: '09/12/2026',
    team: '',
    obs: '',
  }));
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
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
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

  // Field update modal
  const [selectedItem, setSelectedItem] = useState(null);
  const [pctInput, setPctInput] = useState(0);
  const [teamInput, setTeamInput] = useState('');
  const [obsInput, setObsInput] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Rework modal
  const [reworkItem, setReworkItem] = useState(null);
  const [reworkPct, setReworkPct] = useState(0);
  const [reworkReason, setReworkReason] = useState('');

  // Weekly scheduler search & Excel batch paste
  const [schedSearch, setSchedSearch] = useState('');
  const [schedArea, setSchedArea] = useState('TODAS');
  const [schedSubView, setSchedSubView] = useState('PROGRAMADAS'); // 'PROGRAMADAS' | 'ADICIONAR'
  const [showBatchProgModal, setShowBatchProgModal] = useState(false);
  const [exportDate, setExportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchPasteText, setBatchPasteText] = useState('');
  const [batchDefaultTeam, setBatchDefaultTeam] = useState('');

  const fileInputRef = useRef(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  // Monitor browser online/offline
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

  // Save items, queue, logs to localStorage for instant offline persistence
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

  // Real-time Firestore listener (when Firebase is configured)
  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(collection(db, 'isotrack_ute_azulao_items'), (snap) => {
      if (snap.empty) return;
      const cloudUpdates = {};
      snap.forEach((docSnap) => {
        cloudUpdates[docSnap.id] = docSnap.data();
      });
      setItems((prev) =>
        prev.map((it) => (cloudUpdates[it.id] ? { ...it, ...cloudUpdates[it.id] } : it))
      );
    });
    return () => unsub();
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
            const ref = doc(db, 'isotrack_ute_azulao_items', entry.itemId);
            batch.set(ref, entry.payload, { merge: true });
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
      showToast(`✅ ${queueCopy.length} apontamento(s) sincronizado(s) com o banco central!`);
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

  // Areas list
  const uniqueAreas = useMemo(() => {
    const setA = new Set(items.map((i) => i.area).filter(Boolean));
    return ['TODAS', ...Array.from(setA).sort()];
  }, [items]);

  // Global KPIs
  const kpis = useMemo(() => {
    let totalM2 = 0;
    let execM2 = 0;
    let tubCount = 0;
    let eqpCount = 0;
    let doneCount = 0;
    let weekProgM2 = 0;
    let weekExecM2 = 0;
    let weekCount = 0;

    items.forEach((it) => {
      totalM2 += it.areaM2;
      execM2 += (it.areaM2 * it.pct) / 100;
      if (it.tipoItem === 'TUB') tubCount += 1;
      else eqpCount += 1;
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
    };
  }, [items, activeWeek]);

  // EAP breakdown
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

  // Filtered list for Field tab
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

  // Open Field Modal
  const openFieldModal = (item) => {
    if (!user?.canEdit) {
      showToast('Perfil Gerência possui acesso somente leitura.');
      return;
    }
    setSelectedItem(item);
    setPctInput(item.pct);
    setTeamInput(item.team || user.name);
    setObsInput(item.obs || '');
  };

  // Confirm Field Update (Offline or Online)
  const handleConfirmFieldUpdate = async () => {
    if (!selectedItem) return;
    const clampedPct = Math.min(100, Math.max(0, Number(pctInput) || 0));
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const logId = `LOG-${Date.now()}`;

    const payload = {
      pct: clampedPct,
      team: teamInput.trim() || user.name,
      obs: obsInput.trim(),
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    // Update local state immediately
    setItems((prev) =>
      prev.map((it) => (it.id === selectedItem.id ? { ...it, ...payload } : it))
    );

    const newLog = {
      id: logId,
      itemId: selectedItem.id,
      tag: selectedItem.tag,
      area: selectedItem.area,
      oldPct: selectedItem.pct,
      newPct: clampedPct,
      areaM2: selectedItem.areaM2,
      user: user.name,
      role: user.roleLabel,
      team: payload.team,
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'AVANCO',
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 199)]);

    if (effectiveOnline) {
      if (db) {
        try {
          await setDoc(doc(db, 'isotrack_ute_azulao_items', selectedItem.id), payload, { merge: true });
        } catch (err) {
          console.error('Firestore write error, falling back to queue:', err);
          setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload }]);
        }
      }
      showToast(`✅ Avanço de ${clampedPct}% confirmado e sincronizado!`);
    } else {
      setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload }]);
      showToast(`📴 Salvo offline no celular (${clampedPct}%). Sincronizará quando voltar o sinal.`);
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
    const clampedPct = Math.min(99, Math.max(0, Number(reworkPct) || 0));
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const logId = `RWK-${Date.now()}`;

    const payload = {
      pct: clampedPct,
      obs: `[RETRABALHO] ${reworkReason.trim()}`,
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) =>
      prev.map((it) => (it.id === reworkItem.id ? { ...it, ...payload } : it))
    );

    const newLog = {
      id: logId,
      itemId: reworkItem.id,
      tag: reworkItem.tag,
      area: reworkItem.area,
      oldPct: reworkItem.pct,
      newPct: clampedPct,
      areaM2: reworkItem.areaM2,
      user: user.name,
      role: user.roleLabel,
      team: reworkReason.trim(),
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'RETRABALHO',
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 199)]);

    if (effectiveOnline && db) {
      try {
        await setDoc(doc(db, 'isotrack_ute_azulao_items', reworkItem.id), payload, { merge: true });
      } catch {
        setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload }]);
      }
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload }]);
    }

    showToast(`🔄 Linha reaberta para ${clampedPct}% (Retrabalho registrado).`);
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
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [
        ...prev,
        { logId: `PRG-${Date.now()}-${item.id}`, itemId: item.id, payload: { semProg: nextSem } },
      ]);
    }
  };

  // Real-time parser for Excel Copy & Paste (supports 1 col: TAG, or 2 cols: TAG + Equipe/Frente)
  const batchParsedPreview = useMemo(() => {
    const rawLines = batchPasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (rawLines.length === 0) {
      return { matched: [], notFound: [], totalAreaM2: 0 };
    }

    const norm = (s) =>
      String(s || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');

    // Extrai o tronco base da linha (antes do "_" de módulo/spool, ex: 20LAB60BR002_UMY00Y-F1 -> 20LAB60BR002)
    const getBase = (s) => norm(String(s || '').split('_')[0]);

    const preparedItems = items.map((it) => ({
      it,
      nt: norm(it.tag),
      bt: getBase(it.tag),
      ni: norm(it.iso),
    }));

    const matchedMap = new Map();
    const notFound = [];

    rawLines.forEach((line) => {
      // Excel copies columns separated by Tab (\t); also accept semicolon (;)
      const parts = line.includes('\t')
        ? line.split('\t').map((p) => p.trim())
        : line.includes(';')
        ? line.split(';').map((p) => p.trim())
        : [line.trim()];

      const rawKey = parts[0] || '';
      const rowTeam = parts[1] || '';
      const nKey = norm(rawKey);
      const bKey = getBase(rawKey);

      // Ignore common header names
      if (!nKey || ['TAG', 'LINHA', 'TAGLINHA', 'TAGLINHAEQUIP', 'ISOMETRICO'].includes(nKey)) {
        return;
      }

      // 1º: Busca exata por TAG ou Isométrico
      let hits = preparedItems
        .filter((p) => p.nt === nKey || (p.ni && p.ni !== '-' && p.ni === nKey))
        .map((p) => p.it);

      // 2º: Busca parcial por TAG contida (ex: colou 20LAB60BR002 e na base está 14"-20LAB60BR002-CS2AA1)
      if (hits.length === 0 && nKey.length >= 6) {
        hits = preparedItems
          .filter((p) => p.nt.includes(nKey) || nKey.includes(p.nt))
          .map((p) => p.it);
      }

      // 3º: Busca pelo tronco base sem sufixo de módulo/spool (ex: 20LAB60BR002_UMY00Y-F1 -> 20LAB60BR002)
      if (hits.length === 0 && bKey.length >= 6) {
        hits = preparedItems
          .filter((p) => p.bt === bKey || p.nt.includes(bKey))
          .map((p) => p.it);
      }

      if (hits.length > 0) {
        hits.forEach((found) => {
          matchedMap.set(found.id, {
            item: found,
            teamOverride: rowTeam || batchDefaultTeam.trim(),
          });
        });
      } else {
        notFound.push(rawKey);
      }
    });

    const matched = Array.from(matchedMap.values());
    const totalAreaM2 = matched.reduce((acc, m) => acc + (Number(m.item.areaM2) || 0), 0);

    return { matched, notFound, totalAreaM2 };
  }, [batchPasteText, batchDefaultTeam, items]);

  const handleConfirmBatchSchedule = async () => {
    if (!user?.canSchedule) {
      showToast('Apenas Supervisor, Coordenador, Planejamento ou Engenheiro podem programar a semana.');
      return;
    }
    const { matched } = batchParsedPreview;
    if (matched.length === 0) {
      showToast('⚠️ Nenhuma TAG válida encontrada no texto colado.');
      return;
    }

    const updatesById = new Map();
    matched.forEach(({ item, teamOverride }) => {
      const payload = { semProg: String(activeWeek) };
      if (teamOverride) payload.team = teamOverride;
      updatesById.set(item.id, payload);
    });

    // Update local state immediately
    setItems((prev) =>
      prev.map((it) => (updatesById.has(it.id) ? { ...it, ...updatesById.get(it.id) } : it))
    );

    if (effectiveOnline && db) {
      try {
        const entries = Array.from(updatesById.entries());
        for (let i = 0; i < entries.length; i += 400) {
          const batch = writeBatch(db);
          entries.slice(i, i + 400).forEach(([itemId, payload]) => {
            batch.set(doc(db, 'isotrack_ute_azulao_items', itemId), payload, { merge: true });
          });
          await batch.commit();
        }
      } catch (err) {
        console.error('Erro ao gravar programação em lote no Firestore:', err);
        const queued = Array.from(updatesById.entries()).map(([itemId, payload]) => ({
          logId: `PRG-${Date.now()}-${itemId}`,
          itemId,
          payload,
        }));
        setPendingQueue((prev) => [...prev, ...queued]);
      }
    } else if (!effectiveOnline) {
      const queued = Array.from(updatesById.entries()).map(([itemId, payload]) => ({
        logId: `PRG-${Date.now()}-${itemId}`,
        itemId,
        payload,
      }));
      setPendingQueue((prev) => [...prev, ...queued]);
    }

    showToast(`✅ ${matched.length} item(ns) programado(s) na Sem-${activeWeek}!`);
    setBatchPasteText('');
    setBatchDefaultTeam('');
    setShowBatchProgModal(false);
    setSchedSubView('PROGRAMADAS');
  };

  const handleClearActiveWeek = async () => {
    if (!user?.canSchedule) {
      showToast('Apenas Supervisor, Coordenador, Planejamento ou Engenheiro podem alterar a programação.');
      return;
    }
    const inWeek = items.filter((it) => String(it.semProg) === String(activeWeek));
    if (inWeek.length === 0) {
      showToast(`A Sem-${activeWeek} já está vazia.`);
      return;
    }

    setItems((prev) =>
      prev.map((it) => (String(it.semProg) === String(activeWeek) ? { ...it, semProg: '' } : it))
    );

    if (effectiveOnline && db) {
      try {
        for (let i = 0; i < inWeek.length; i += 400) {
          const batch = writeBatch(db);
          inWeek.slice(i, i + 400).forEach((it) => {
            batch.set(doc(db, 'isotrack_ute_azulao_items', it.id), { semProg: '' }, { merge: true });
          });
          await batch.commit();
        }
      } catch {}
    }

    showToast(`🧹 Programação da Sem-${activeWeek} limpa (${inWeek.length} itens removidos).`);
  };

  // Helper to download CSV
  const downloadCSVFile = (header, rows, filename) => {
    const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  };

  // 1) Exportar Avanços do Dia (RDO Diário)
  const handleExportDailyCSV = () => {
    const [yyyy, mm, dd] = exportDate.split('-');
    const targetBrDate = `${dd}/${mm}/${yyyy}`;

    const dailyItems = items.filter((it) =>
      String(it.updatedAt || '').startsWith(targetBrDate)
    );

    const prevPctMap = new Map();
    [...auditLogs].reverse().forEach((log) => {
      if (String(log.fieldTime || '').startsWith(targetBrDate)) {
        if (!prevPctMap.has(log.itemId)) {
          prevPctMap.set(log.itemId, Number(log.oldPct) || 0);
        }
      }
    });

    if (dailyItems.length === 0) {
      showToast(`⚠️ Nenhum apontamento registrado em ${targetBrDate}.`);
      return;
    }

    const header = [
      'DATA_RDO', 'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC', 'AREA',
      'PASTA_STH', 'DN', 'AREA_PREVISTA_M2', 'AVANCO_ANTERIOR_PCT',
      'AVANCO_ATUAL_PCT', 'PRODUCAO_DIA_M2', 'ACUMULADO_M2', 'SALDO_M2',
      'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];

    const rows = dailyItems.map((it) => {
      const oldP = prevPctMap.has(it.id) ? prevPctMap.get(it.id) : 0;
      const deltaPct = Math.max(0, it.pct - oldP);
      const prodDiaM2 = ((it.areaM2 * deltaPct) / 100).toFixed(2);
      const exec = ((it.areaM2 * it.pct) / 100).toFixed(2);
      const saldo = (it.areaM2 - (it.areaM2 * it.pct) / 100).toFixed(2);
      return [
        targetBrDate, it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`,
        `"${it.pasta}"`, `"${it.dn}"`, it.areaM2.toFixed(2), oldP,
        it.pct, prodDiaM2, exec, saldo, it.semProg,
        `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });

    downloadCSVFile(header, rows, `IsoTrack_RDO_Dia_${dd}-${mm}-${yyyy}.csv`);
    showToast(`📅 Planilha do dia ${targetBrDate} exportada (${dailyItems.length} itens)!`);
  };

  // 2) Exportar Avanços da Semana Ativa (Programados na Semana + Movimentados nos últimos 7 dias)
  const handleExportWeeklyCSV = () => {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const parseBrDate = (str) => {
      const m = String(str || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
      if (!m) return null;
      return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    };

    const weeklyItems = items.filter((it) => {
      const inProg = String(it.semProg) === String(activeWeek);
      const d = parseBrDate(it.updatedAt);
      const inLast7d = d && d >= sevenDaysAgo && it.updatedBy !== 'Base Rev07 (09/12/26)';
      return inProg || inLast7d;
    });

    if (weeklyItems.length === 0) {
      showToast(`⚠️ Nenhum item programado ou movimentado na Sem-${activeWeek}.`);
      return;
    }

    const header = [
      'SEMANA_REF', 'ORIGEM', 'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC',
      'AREA', 'PASTA_STH', 'DN', 'AREA_PREVISTA_M2', 'AVANCO_PCT',
      'AREA_EXECUTADA_M2', 'SALDO_M2', 'STATUS', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];

    const rows = weeklyItems.map((it) => {
      const inProg = String(it.semProg) === String(activeWeek);
      const origem = inProg ? `PROG. SEM-${activeWeek}` : 'EXTRA SEMANA';
      const exec = ((it.areaM2 * it.pct) / 100).toFixed(2);
      const saldo = (it.areaM2 - (it.areaM2 * it.pct) / 100).toFixed(2);
      const status = it.pct >= 100 ? 'CONCLUÍDO' : it.pct > 0 ? 'EM ANDAMENTO' : 'PENDENTE';
      return [
        `Sem-${activeWeek}`, origem, it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`,
        `"${it.area}"`, `"${it.pasta}"`, `"${it.dn}"`, it.areaM2.toFixed(2), it.pct,
        exec, saldo, status, `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });

    downloadCSVFile(header, rows, `IsoTrack_Sem-${activeWeek}_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast(`📆 Planilha da Sem-${activeWeek} exportada (${weeklyItems.length} itens)!`);
  };

  // 3) Exportar Base Completa (Todos os 1.586 itens)
  const handleExportCSV = () => {
    const header = [
      'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC', 'AREA', 'MARCO',
      'PASTA_STH', 'DN', 'COMP_M', 'AREA_PREVISTA_M2', 'AVANCO_PCT',
      'AREA_EXECUTADA_M2', 'SALDO_M2', 'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];
    const rows = items.map((it) => {
      const exec = ((it.areaM2 * it.pct) / 100).toFixed(2);
      const saldo = (it.areaM2 - (it.areaM2 * it.pct) / 100).toFixed(2);
      return [
        it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`,
        `"${it.marco}"`, `"${it.pasta}"`, `"${it.dn}"`, it.comp,
        it.areaM2.toFixed(2), it.pct, exec, saldo, it.semProg,
        `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });
    downloadCSVFile(header, rows, `IsoTrack_UTE_Azulao_Geral_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('📊 Planilha Geral completa exportada com sucesso!');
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
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">UTE Azulão 950 MW • Silves/Itapiranga</span>
              <h1 className="text-xl font-extrabold text-white">IsoTrack Field</h1>
            </div>
          </div>

          <p className="text-xs text-slate-300 mb-5 leading-relaxed">
            Controle de Isolamento Térmico Industrial (<strong>1.559 linhas</strong> + <strong>27 equipamentos</strong> = <strong>10.974,25 m²</strong>). Selecione seu perfil de acesso para iniciar:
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
            <span>Modo Banco: {isFirebaseConfigured ? 'Firebase Nuvem Ativo' : 'Local + Fila Offline Pronta'}</span>
            <span>Rev.07 (09/12/26)</span>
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
                  : 'ONLINE • MODO DEMONSTRAÇÃO (CONFIGURE FIREBASE P/ NUVEM)'
                : `OFFLINE (ÁREA SEM SINAL) • ${pendingQueue.length} APONTAMENTO(S) NA FILA LOCAL`}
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
            {/* Search & Quick Filters */}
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

            {/* Results Counter */}
            <div className="flex items-center justify-between px-1 text-xs text-slate-500 font-medium">
              <span>Exibindo {Math.min(visibleLimit, filteredItems.length)} de {filteredItems.length} itens encontrados</span>
              {filterStatus === 'SEMANA' && (
                <span className="text-amber-700 font-bold">Meta Sem-{activeWeek}: {kpis.weekProgM2.toFixed(1)} m²</span>
              )}
            </div>

            {/* Cards List */}
            <div className="space-y-2.5">
              {filteredItems.slice(0, visibleLimit).map((item) => {
                const isDone = item.pct >= 100;
                const isProgWeek = String(item.semProg) === String(activeWeek);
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
                            {item.tipoItem === 'EQP' ? 'EQUIPAMENTO' : `TUB • Ø ${item.dn}`}
                          </span>
                          {isProgWeek && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                              PROG. SEM-{activeWeek}
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-slate-500">{item.pasta !== '-' ? `Pasta: ${item.pasta}` : ''}</span>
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

                    {/* Progress bar */}
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mt-2.5">
                      <div
                        className={`h-full transition-all ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}`}
                        style={{ width: `${item.pct}%` }}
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
        {activeTab === 'prog' && (() => {
          const scheduledList = items.filter((it) => {
            if (String(it.semProg) !== String(activeWeek)) return false;
            if (schedArea !== 'TODAS' && it.area !== schedArea) return false;
            if (schedSearch.trim()) {
              const q = schedSearch.toLowerCase();
              return `${it.tag} ${it.iso} ${it.area} ${it.team}`.toLowerCase().includes(q);
            }
            return true;
          });

          const availableToAddList = items.filter((it) => {
            if (String(it.semProg) === String(activeWeek)) return false;
            if (schedArea !== 'TODAS' && it.area !== schedArea) return false;
            if (schedSearch.trim()) {
              const q = schedSearch.toLowerCase();
              return `${it.tag} ${it.iso} ${it.area}`.toLowerCase().includes(q);
            }
            return it.pct < 100;
          });

          return (
            <div className="space-y-3">
              <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-extrabold text-base text-slate-900">Programação Semanal</h2>
                    <p className="text-xs text-slate-500">Acompanhe exclusivamente as linhas programadas da semana ou adicione novas.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-bold text-slate-600">Semana:</label>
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

                {/* Weekly Adherence KPIs */}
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

                {/* Sub-tabs: Somente Programadas vs Adicionar Linhas */}
                <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setSchedSubView('PROGRAMADAS')}
                    className={`py-2.5 px-2 rounded-lg text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
                      schedSubView === 'PROGRAMADAS'
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5" /> Programadas Sem-{activeWeek} ({kpis.weekCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedSubView('ADICIONAR')}
                    className={`py-2.5 px-2 rounded-lg text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
                      schedSubView === 'ADICIONAR'
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" /> Incluir Linhas Manualmente
                  </button>
                </div>

                {/* Batch Excel Paste & Clear Week Actions */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!user?.canSchedule) {
                        showToast('Apenas Supervisor, Coordenador, Planejamento ou Engenheiro podem programar a semana.');
                        return;
                      }
                      setShowBatchProgModal(true);
                    }}
                    className="flex-1 min-w-[200px] bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs px-3.5 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition"
                  >
                    <ClipboardList className="w-4 h-4" /> Colar Programação do Excel (Lote)
                  </button>

                  {kpis.weekCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearActiveWeek}
                      className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-xs px-3 py-2.5 rounded-xl flex items-center justify-center gap-1 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Limpar Sem-{activeWeek}
                    </button>
                  )}
                </div>

                {/* Search & Area Filter */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder={
                      schedSubView === 'PROGRAMADAS'
                        ? `Filtrar dentro das ${kpis.weekCount} programadas da Sem-${activeWeek}...`
                        : `Buscar na base para incluir na Sem-${activeWeek}...`
                    }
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

              {/* SUB-ABA A: SOMENTE LINHAS PROGRAMADAS DA SEMANA */}
              {schedSubView === 'PROGRAMADAS' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1 text-xs text-slate-500 font-semibold">
                    <span>Mostrando apenas itens programados na Sem-{activeWeek} ({scheduledList.length})</span>
                    <span>Toque no card para apontar avanço</span>
                  </div>

                  {scheduledList.length === 0 ? (
                    <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-2">
                      <p className="text-sm font-bold text-slate-700">
                        Nenhuma linha programada na Sem-{activeWeek} ainda.
                      </p>
                      <p className="text-xs text-slate-500">
                        Use o botão <strong>"Colar Programação do Excel (Lote)"</strong> acima ou clique em <strong>"Incluir Linhas Manualmente"</strong>.
                      </p>
                    </div>
                  ) : (
                    scheduledList.map((it) => {
                      const isDone = it.pct >= 100;
                      return (
                        <div
                          key={it.id}
                          onClick={() => openFieldModal(it)}
                          className={`bg-white p-3.5 rounded-2xl border shadow-xs flex items-center justify-between gap-2 cursor-pointer transition active:scale-[0.99] ${
                            isDone
                              ? 'border-emerald-300 bg-emerald-50/40'
                              : 'border-amber-400 bg-amber-50/20 hover:border-amber-500'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                                SEM-{activeWeek}
                              </span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                {it.tipoItem} {it.dn && it.dn !== '-' ? `• Ø ${it.dn}` : ''}
                              </span>
                              {it.team && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 truncate max-w-[160px]">
                                  {it.team}
                                </span>
                              )}
                            </div>
                            <h4 className="font-extrabold text-xs sm:text-sm text-slate-900 break-all">{it.tag}</h4>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {it.area} • <strong>{it.areaM2.toFixed(2)} m²</strong> • ISO: {it.iso}
                            </p>
                            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                              <div
                                className={`h-full ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}`}
                                style={{ width: `${it.pct}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span
                              className={`text-xs font-black px-2.5 py-1 rounded-xl ${
                                isDone
                                  ? 'bg-emerald-600 text-white'
                                  : it.pct > 0
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {it.pct}%
                            </span>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleWeeklyItem(it);
                              }}
                              className="text-[10px] font-bold text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 px-2 py-1 rounded-lg transition"
                            >
                              Remover
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* SUB-ABA B: INCLUIR LINHAS MANUALMENTE DA BASE */}
              {schedSubView === 'ADICIONAR' && (
                <div className="space-y-2">
                  <div className="px-1 text-xs text-slate-500 font-semibold">
                    Exibindo {Math.min(60, availableToAddList.length)} de {availableToAddList.length} itens disponíveis fora da Sem-{activeWeek}
                  </div>

                  {availableToAddList.slice(0, 60).map((it) => (
                    <div
                      key={it.id}
                      className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {it.tipoItem}
                          </span>
                          <span className="font-bold text-xs text-slate-900 truncate">{it.tag}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">{it.area} • {it.areaM2.toFixed(2)} m² • Atual: {it.pct}%</p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleWeeklyItem(it)}
                        className="px-3 py-1.5 rounded-lg text-xs font-extrabold shrink-0 bg-slate-900 text-white hover:bg-slate-700 transition"
                      >
                        + Programar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* ==================== TAB 3: PAINEL GERENCIAL / PCP ==================== */}
        {activeTab === 'painel' && (
          <div className="space-y-3">
            {/* Top Executive KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Escopo Total Ativo</span>
                <p className="text-lg font-black text-slate-900 mt-0.5">{kpis.totalM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</p>
                <span className="text-[10px] text-slate-400">{kpis.tubCount} linhas + {kpis.eqpCount} equip.</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Avanço Físico Real</span>
                <p className="text-lg font-black text-emerald-600 mt-0.5">{kpis.execM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</p>
                <span className="text-[10px] font-bold text-emerald-700">{kpis.pctGlobal.toFixed(1)}% concluído</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Saldo a Executar</span>
                <p className="text-lg font-black text-amber-600 mt-0.5">{kpis.saldoM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</p>
                <span className="text-[10px] text-slate-400">{(100 - kpis.pctGlobal).toFixed(1)}% restante</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
                <span className="text-[11px] font-semibold text-slate-500">Itens 100% Isolados</span>
                <p className="text-lg font-black text-slate-900 mt-0.5">{kpis.doneCount} / {items.length}</p>
                <span className="text-[10px] text-slate-400">Meta contratual: Mar/2027</span>
              </div>
            </div>

            {/* Export Buttons: Dia, Semana e Geral */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">Exportação de Relatórios (Excel / CSV)</h3>
                  <p className="text-xs text-slate-500">Extraia somente os avanços do dia (RDO), o fechamento da semana ou a base completa.</p>
                </div>
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                  <label className="text-[11px] font-bold text-slate-600">Data do Dia:</label>
                  <input
                    type="date"
                    value={exportDate}
                    onChange={(e) => setExportDate(e.target.value)}
                    className="bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  onClick={handleExportDailyCSV}
                  className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs px-3.5 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition"
                >
                  <Download className="w-4 h-4" /> Avanços do Dia ({exportDate.split('-').reverse().slice(0, 2).join('/')})
                </button>

                <button
                  onClick={handleExportWeeklyCSV}
                  className="bg-slate-900 hover:bg-slate-800 text-amber-400 font-extrabold text-xs px-3.5 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition"
                >
                  <Download className="w-4 h-4" /> Avanços Sem-{activeWeek}
                </button>

                <button
                  onClick={handleExportCSV}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-xs transition"
                >
                  <Download className="w-4 h-4" /> Base Geral ({items.length})
                </button>
              </div>
            </div>

            {/* EAP Packages Progress */}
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

            {/* Live Feed of Field Confirmations */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <h3 className="font-extrabold text-sm text-slate-900 mb-2">Feed Ao Vivo — Últimos Apontamentos de Campo</h3>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Nenhum apontamento novo realizado nesta sessão ainda. Vá na aba <strong>Campo</strong> e confirme o avanço de uma linha!
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${log.type === 'RETRABALHO' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {log.type}
                          </span>
                          <span className="font-bold text-slate-900 truncate">{log.tag}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          Por <strong>{log.user}</strong> ({log.role}) • {log.oldPct}% → <strong>{log.newPct}%</strong>
                        </p>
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
              <h2 className="font-extrabold text-base text-slate-900">Reabertura & Retrabalho Controlado</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Selecione uma linha ou equipamento já avançado ou concluído (100%) para reabrir percentual devido a teste STH, interferência ou ajuste de funilaria.
              </p>
            </div>

            <div className="space-y-2">
              {items
                .filter((it) => it.pct > 0)
                .slice(0, 50)
                .map((it) => (
                  <div key={it.id} className="bg-white p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-slate-500">{it.area}</span>
                      <h4 className="font-bold text-xs text-slate-900 truncate">{it.tag}</h4>
                      <span className="text-[11px] text-slate-500">Avanço atual: <strong>{it.pct}%</strong> ({it.areaM2.toFixed(2)} m²)</span>
                    </div>
                    <button
                      onClick={() => {
                        if (!user?.canRework) {
                          showToast('Somente Supervisor, Coordenador, Planejamento ou Engenheiro podem lançar retrabalho.');
                          return;
                        }
                        setReworkItem(it);
                        setReworkPct(Math.max(0, it.pct - 20));
                      }}
                      className="px-3 py-2 rounded-xl bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 text-xs font-extrabold shrink-0"
                    >
                      Reabrir / Editar
                    </button>
                  </div>
                ))}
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

            {/* Manage Foremen List */}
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

      {/* ==================== FIELD UPDATE MODAL ==================== */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl border border-slate-200 space-y-4">
            <div>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                {selectedItem.tipoItem === 'EQP' ? 'Equipamento Mecânico' : `Tubulação • Ø ${selectedItem.dn}`}
              </span>
              <h3 className="font-black text-base text-slate-900 mt-1 break-all">{selectedItem.tag}</h3>
              <p className="text-xs text-slate-500">{selectedItem.area} • Área Total: <strong>{selectedItem.areaM2.toFixed(2)} m²</strong></p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Percentual Executado (%)</label>
              <div className="grid grid-cols-6 gap-1.5 mb-2.5">
                {[25, 30, 33, 50, 80, 100].map((val) => (
                  <button
                    type="button"
                    key={val}
                    onClick={() => setPctInput(val)}
                    className={`py-2 rounded-xl text-xs font-extrabold border transition ${
                      Number(pctInput) === val
                        ? 'bg-amber-500 border-amber-600 text-slate-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {val}%
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={pctInput}
                  onChange={(e) => setPctInput(e.target.value)}
                  className="w-24 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-base font-black text-center"
                />
                <div className="text-xs text-slate-600">
                  Equivale a <strong>{((selectedItem.areaM2 * (Number(pctInput) || 0)) / 100).toFixed(2)} m²</strong> executados
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Encarregado / Dupla Executora</label>
              <input
                type="text"
                value={teamInput}
                onChange={(e) => setTeamInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Observação de Campo (Opcional)</label>
              <input
                type="text"
                placeholder="Ex.: Lã aplicada, falta capeamento de alumínio..."
                value={obsInput}
                onChange={(e) => setObsInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs"
              />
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
                className="flex-2 w-2/3 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-lg flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Confirmar Avanço
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== REWORK MODAL ==================== */}
      {reworkItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl border border-red-200 space-y-4">
            <div>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-red-100 text-red-700">
                Reabertura por Retrabalho
              </span>
              <h3 className="font-black text-base text-slate-900 mt-1 break-all">{reworkItem.tag}</h3>
              <p className="text-xs text-slate-500">Avanço anterior: <strong>{reworkItem.pct}%</strong></p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Novo Percentual Válido (%)</label>
              <input
                type="number"
                min="0"
                max="99"
                value={reworkPct}
                onChange={(e) => setReworkPct(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm font-black"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Motivo Técnico Obrigatório</label>
              <input
                type="text"
                placeholder="Ex.: Remoção para reteste hidrostático STH / ajuste chapa..."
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

      {/* ==================== BATCH EXCEL PASTE MODAL ==================== */}
      {showBatchProgModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border border-slate-200 space-y-3.5 my-auto">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                  Importação Rápida • Semana {activeWeek}
                </span>
                <span className="text-xs font-bold text-slate-500">Excel → Ctrl+C / Ctrl+V</span>
              </div>
              <h3 className="font-black text-base text-slate-900 mt-1">Colar Lista de TAGs do Excel</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Selecione a coluna de <strong>TAGs</strong> no seu Excel (ou 2 colunas: <strong>TAG + Encarregado/Equipe</strong>), copie (<strong>Ctrl+C</strong>) e cole abaixo:
              </p>
            </div>

            <textarea
              rows={6}
              placeholder={"Cole aqui as linhas copiadas do Excel...\nExemplo:\n20LAB20BR002\tEncarregado 01\n20LAB20BR003\tEncarregado 01\n20LCA10BR001"}
              value={batchPasteText}
              onChange={(e) => setBatchPasteText(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs font-mono text-slate-800 focus:outline-none focus:border-amber-500"
            />

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Atribuir Frente / Encarregado padrão para este lote (Opcional)
              </label>
              <input
                type="text"
                list="foremen-suggestions"
                placeholder="Deixe em branco para manter ou usar a 2ª coluna do Excel"
                value={batchDefaultTeam}
                onChange={(e) => setBatchDefaultTeam(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold"
              />
              <datalist id="foremen-suggestions">
                {foremenList.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </div>

            {/* Live Validation Summary */}
            {batchPasteText.trim().length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-emerald-700">
                    ✅ {batchParsedPreview.matched.length} linha(s)/equip. reconhecida(s)
                  </span>
                  <span className="font-black text-slate-900">
                    +{batchParsedPreview.totalAreaM2.toFixed(2)} m²
                  </span>
                </div>

                {batchParsedPreview.notFound.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-[11px] text-amber-900">
                    <span className="font-bold block">
                      ⚠️ {batchParsedPreview.notFound.length} código(s) não encontrado(s) na base:
                    </span>
                    <span className="text-[10px] font-mono break-all">
                      {batchParsedPreview.notFound.slice(0, 10).join(', ')}
                      {batchParsedPreview.notFound.length > 10 ? '...' : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowBatchProgModal(false);
                  setBatchPasteText('');
                  setBatchDefaultTeam('');
                }}
                className="flex-1 py-3 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={batchParsedPreview.matched.length === 0}
                onClick={handleConfirmBatchSchedule}
                className="w-2/3 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs shadow-lg flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                Programar {batchParsedPreview.matched.length} Itens na Sem-{activeWeek}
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
