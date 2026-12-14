import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, CheckCircle2, Wifi, WifiOff, HardHat, ClipboardList,
  RotateCcw, Smartphone, Download, ChevronRight, Layers, Plus,
  Calendar, Trash2, BarChart3, Copy
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import {
  getFirestore, collection, doc, onSnapshot, setDoc,
  writeBatch, enableIndexedDbPersistence
} from 'firebase/firestore';
import rawScopeData from './scopeData.json';
import { firebaseConfig } from './firebaseConfig';

let db = null;
const isFirebaseConfigured = firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('COLE_SUA');

if (isFirebaseConfigured) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    enableIndexedDbPersistence(db).catch(() => {});
  } catch (e) {
    console.error('Firebase init error:', e);
  }
}

const STAGE_WEIGHTS = { isol: 0.50, fab: 0.20, mont: 0.30 };

const ROLES = [
  { id: 'encarregado', label: 'Encarregado de Campo', desc: 'Apontamento diário de linhas e equipamentos', canEdit: true, canSchedule: false, canRework: false },
  { id: 'supervisor', label: 'Supervisor de Campo', desc: 'Conferência de frentes, apontamento e validação', canEdit: true, canSchedule: true, canRework: true },
  { id: 'coordenador', label: 'Coordenador de Campo', desc: 'Gestão de frentes, programação semanal e retrabalho', canEdit: true, canSchedule: true, canRework: true },
  { id: 'planejamento', label: 'Planejamento & Controle', desc: 'Curva S, programação semanal e exportação CSV', canEdit: true, canSchedule: true, canRework: true },
  { id: 'engenheiro', label: 'Engenheiro', desc: 'Gestão técnica, auditoria, programação e indicadores', canEdit: true, canSchedule: true, canRework: true },
  { id: 'gerencia', label: 'Gerência', desc: 'Visão executiva consolidada por pacote EAP', canEdit: false, canSchedule: false, canRework: false },
];

const EAP_PACKAGES = [
  { cod: '1.0', nome: 'CALDEIRA DE RECUPERAÇÃO (HRSG #21)', match: ['HRSG'] },
  { cod: '2.0', nome: 'TURBINA A GÁS #11 (GTG #11)', match: ['GTG#11', 'GTG #11'] },
  { cod: '3.0', nome: 'TURBINA A GÁS #21 (GTG #21)', match: ['GTG#21', 'GTG #21'] },
  { cod: '4.0', nome: 'TURBINA A VAPOR (STG #20)', match: ['STG#20', 'STG #20'] },
  { cod: '5.0', nome: 'PIPE RACKS & INTERLIGAÇÕES (ÁREAS 05 / 11)', match: ['PIPE RACK', 'ÁREA 05', 'ÁREA 11'] },
  { cod: '6.0', nome: 'SISTEMAS AUXILIARES & BOP (ÁREAS 01 / 02 / 12–15)', match: ['BOP', 'TORRE', 'PRÉDIO', 'PORTARIA', 'SALA DE CONTROLE', 'DEFINIR'] },
];

const DEFAULT_FOREMEN = [
  'Encarregado 01 — Caldeira HRSG #21',
  'Encarregado 02 — Turbina STG #20',
  'Encarregado 03 — Turbinas GTG #11 / #21',
  'Encarregado 04 — Pipe Racks & BOP',
];

function parseDNDetails(rawDn, rawTag = '') {
  const dnStr = String(rawDn || '').trim();
  const tagStr = String(rawTag || '').trim();
  const combined = `${dnStr} ${tagStr}`;

  if (!dnStr || dnStr === '-') {
    const tagInch = tagStr.match(/^(\d+(?:[.,/]\d+)?)\s*"/);
    return { dnOriginal: dnStr || '-', dnPolegada: tagInch ? `${tagInch[1]}"` : '-', espessuraMm: '-', revestimento: '-', especComplemento: '-' };
  }

  let dnPolegada = '-';
  const inchMatch = dnStr.match(/(\d+(?:\s+\d+\/\d+|[.,/]\d+)?)\s*(?:"|''|POL)/i);
  if (inchMatch) {
    dnPolegada = `${inchMatch[1].trim()}"`;
  } else {
    const firstToken = dnStr.split(/[-/xX\s]+/)[0];
    if (firstToken && /^\d+(?:[.,/]\d+)?$/.test(firstToken)) dnPolegada = `${firstToken}"`;
  }

  const mmMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*MM\b/i) || dnStr.match(/(?:ESP|E)[.:\s-]*(\d+(?:[.,]\d+)?)/i);
  const espessuraMm = mmMatch ? `${mmMatch[1]} mm` : '-';

  const matMatch = combined.match(/\b(INOX|ALUM[IÍ]NIO|AL|GALV(?:ANIZADO)?|L[ÃA]\s*DE\s*ROCHA|ISOTUBO|PAINEL|CALCIUM|SILICATO)\b/i);
  const revestimento = matMatch ? matMatch[1].toUpperCase() : '-';

  const parts = dnStr.split(/\s*[-/|;]\s*/).map((p) => p.trim()).filter(Boolean);
  const especComplemento = parts.length > 1 ? parts.slice(1).join(' | ') : '-';

  return { dnOriginal: dnStr, dnPolegada, espessuraMm, revestimento, especComplemento };
}

function hydrateInitialScope() {
  return rawScopeData.map((r) => {
    const comp = Number(r[8]) || 0;
    const pct = Number(r[11]) || 0;
    const initM = comp > 0 ? Number(((comp * pct) / 100).toFixed(2)) : 0;
    return {
      id: r[0], tipoItem: r[1], tag: r[2], iso: r[3], area: r[4], marco: r[5],
      pasta: r[6], dn: r[7], comp, areaM2: Number(r[9]) || 0, mes: r[10] || '-',
      pct, isolM: initM, fabM: initM, montM: initM, isolPct: pct, fabPct: pct, montPct: pct,
      semProg: r[12] || '', updatedBy: 'Base Rev07 (09/12/26)', updatedAt: '09/12/2026', team: '', obs: '',
    };
  });
}

export default function App() {
  const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('isotrack_user_v2')); } catch { return null; } });
  const [loginRole, setLoginRole] = useState('encarregado');
  const [loginName, setLoginName] = useState('');
  const [loginForeman, setLoginForeman] = useState(DEFAULT_FOREMEN[0]);
  const [foremenList, setForemenList] = useState(() => { try { return JSON.parse(localStorage.getItem('isotrack_foremen')) || DEFAULT_FOREMEN; } catch { return DEFAULT_FOREMEN; } });
  const [newForemanName, setNewForemanName] = useState('');

  const [items, setItems] = useState(() => {
    try {
      const c = JSON.parse(localStorage.getItem('isotrack_items_v2'));
      if (Array.isArray(c) && c.length > 0) return c;
    } catch {}
    return hydrateInitialScope();
  });

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const effectiveOnline = isOnline && !simulatedOffline;

  const [pendingQueue, setPendingQueue] = useState(() => { try { return JSON.parse(localStorage.getItem('isotrack_queue_v2')) || []; } catch { return []; } });
  const [auditLogs, setAuditLogs] = useState(() => { try { return JSON.parse(localStorage.getItem('isotrack_logs_v2')) || []; } catch { return []; } });

  const [activeTab, setActiveTab] = useState('campo');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('TODOS');
  const [filterArea, setFilterArea] = useState('TODAS');
  const [filterStatus, setFilterStatus] = useState('PENDENTES');
  const [activeWeek, setActiveWeek] = useState('146');
  const [visibleLimit, setVisibleLimit] = useState(60);

  const [selectedItem, setSelectedItem] = useState(null);
  const [isolMetersInput, setIsolMetersInput] = useState('0');
  const [fabMetersInput, setFabMetersInput] = useState('0');
  const [montMetersInput, setMontMetersInput] = useState('0');
  const [isolPctInput, setIsolPctInput] = useState(0);
  const [fabPctInput, setFabPctInput] = useState(0);
  const [montPctInput, setMontPctInput] = useState(0);
  const [teamInput, setTeamInput] = useState('');
  const [obsInput, setObsInput] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const [reworkItem, setReworkItem] = useState(null);
  const [reworkPct, setReworkPct] = useState(0);
  const [reworkReason, setReworkReason] = useState('');

  const [schedSearch, setSchedSearch] = useState('');
  const [schedArea, setSchedArea] = useState('TODAS');
  const [schedSubView, setSchedSubView] = useState('PROGRAMADAS');
  const [showBatchProgModal, setShowBatchProgModal] = useState(false);
  const [includeNewInBatch, setIncludeNewInBatch] = useState(true);
  const [exportDate, setExportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchPasteText, setBatchPasteText] = useState('');
  const [batchDefaultTeam, setBatchDefaultTeam] = useState('');

  const showToast = (msg) => { setToastMsg(msg); setTimeout(() => setToastMsg(''), 3500); };

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  useEffect(() => { try { localStorage.setItem('isotrack_items_v2', JSON.stringify(items)); } catch {} }, [items]);
  useEffect(() => { localStorage.setItem('isotrack_queue_v2', JSON.stringify(pendingQueue)); }, [pendingQueue]);
  useEffect(() => { localStorage.setItem('isotrack_logs_v2', JSON.stringify(auditLogs)); }, [auditLogs]);

  useEffect(() => {
    if (!db) return;
    return onSnapshot(collection(db, 'isotrack_ute_azulao_items'), (snap) => {
      if (snap.empty) return;
      const cloudUpdates = {};
      snap.forEach((d) => { cloudUpdates[d.id] = d.data(); });
      setItems((prev) => {
        const ids = new Set(prev.map((it) => it.id));
        const merged = prev.map((it) => (cloudUpdates[it.id] ? { ...it, ...cloudUpdates[it.id] } : it));
        Object.entries(cloudUpdates).forEach(([docId, data]) => {
          if (!ids.has(docId) && data?.tag) {
            merged.push({
              id: docId, tipoItem: data.tipoItem || 'TUB', tag: data.tag, iso: data.iso || '-',
              area: data.area || 'PROGRAMAÇÃO EXTRA', marco: data.marco || '-', pasta: data.pasta || '-',
              dn: data.dn || '-', comp: Number(data.comp) || 0, areaM2: Number(data.areaM2) || 0,
              mes: data.mes || '-', pct: Number(data.pct) || 0,
              isolM: Number(data.isolM) || 0, fabM: Number(data.fabM) || 0, montM: Number(data.montM) || 0,
              isolPct: Number(data.isolPct) || Number(data.pct) || 0,
              fabPct: Number(data.fabPct) || Number(data.pct) || 0,
              montPct: Number(data.montPct) || Number(data.pct) || 0,
              semProg: data.semProg || '', updatedBy: data.updatedBy || 'Nuvem Firebase',
              updatedAt: data.updatedAt || '-', team: data.team || '', obs: data.obs || '',
            });
          }
        });
        return merged;
      });
    });
  }, []);

  useEffect(() => {
    if (!effectiveOnline || pendingQueue.length === 0) return;
    const flushQueue = async () => {
      const copy = [...pendingQueue];
      const nowCloud = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      if (db) {
        try {
          const batch = writeBatch(db);
          copy.forEach((e) => batch.set(doc(db, 'isotrack_ute_azulao_items', e.itemId), e.payload, { merge: true }));
          await batch.commit();
        } catch { return; }
      }
      setAuditLogs((prev) => prev.map((l) => (copy.some((q) => q.logId === l.id) ? { ...l, synced: true, cloudTime: nowCloud } : l)));
      setPendingQueue([]);
      showToast(`✅ ${copy.length} apontamento(s) sincronizado(s)!`);
    };
    flushQueue();
  }, [effectiveOnline, pendingQueue]);

  const handleLogin = (e) => {
    e.preventDefault();
    const roleObj = ROLES.find((r) => r.id === loginRole) || ROLES[0];
    const finalName = loginRole === 'encarregado' ? loginName.trim() || loginForeman : loginName.trim() || roleObj.label;
    const newUser = { role: roleObj.id, roleLabel: roleObj.label, name: finalName, canEdit: roleObj.canEdit, canSchedule: roleObj.canSchedule, canRework: roleObj.canRework };
    setUser(newUser);
    localStorage.setItem('isotrack_user_v2', JSON.stringify(newUser));
    if (roleObj.id === 'gerencia') setActiveTab('painel');
  };

  const uniqueAreas = useMemo(() => ['TODAS', ...Array.from(new Set(items.map((i) => i.area).filter(Boolean))).sort()], [items]);

  const kpis = useMemo(() => {
    let totalM2 = 0, execM2 = 0, tubCount = 0, eqpCount = 0, doneCount = 0, weekProgM2 = 0, weekExecM2 = 0, weekCount = 0;
    items.forEach((it) => {
      totalM2 += it.areaM2;
      execM2 += (it.areaM2 * it.pct) / 100;
      if (it.tipoItem === 'TUB') tubCount++; else eqpCount++;
      if (it.pct >= 100) doneCount++;
      if (String(it.semProg) === String(activeWeek)) {
        weekCount++;
        weekProgM2 += it.areaM2;
        weekExecM2 += (it.areaM2 * it.pct) / 100;
      }
    });
    return {
      totalM2, execM2, saldoM2: Math.max(0, totalM2 - execM2),
      pctGlobal: totalM2 > 0 ? (execM2 / totalM2) * 100 : 0,
      tubCount, eqpCount, doneCount, weekCount, weekProgM2, weekExecM2,
      weekAdherence: weekProgM2 > 0 ? (weekExecM2 / weekProgM2) * 100 : 0,
    };
  }, [items, activeWeek]);

  const weeklySummary = useMemo(() => {
    const weekItems = items.filter((it) => String(it.semProg) === String(activeWeek));
    const byTeamMap = new Map(), byAreaMap = new Map();
    let totalCompM = 0, execCompM = 0, doneItems = 0;

    weekItems.forEach((it) => {
      const execArea = (it.areaM2 * it.pct) / 100;
      const c = Number(it.comp) || 0;
      totalCompM += c;
      execCompM += (c * it.pct) / 100;
      if (it.pct >= 100) doneItems++;

      const tk = it.team?.trim() || 'Sem Encarregado Definido';
      const tc = byTeamMap.get(tk) || { name: tk, count: 0, done: 0, progM2: 0, execM2: 0, compM: 0 };
      tc.count++; if (it.pct >= 100) tc.done++; tc.progM2 += it.areaM2; tc.execM2 += execArea; tc.compM += c;
      byTeamMap.set(tk, tc);

      const ak = it.area || 'Sem Área';
      const ac = byAreaMap.get(ak) || { name: ak, count: 0, done: 0, progM2: 0, execM2: 0 };
      ac.count++; if (it.pct >= 100) ac.done++; ac.progM2 += it.areaM2; ac.execM2 += execArea;
      byAreaMap.set(ak, ac);
    });

    return {
      totalItems: weekItems.length, doneItems, totalCompM, execCompM,
      byTeam: Array.from(byTeamMap.values()).sort((a, b) => b.progM2 - a.progM2),
      byArea: Array.from(byAreaMap.values()).sort((a, b) => b.progM2 - a.progM2),
    };
  }, [items, activeWeek]);

  const eapBreakdown = useMemo(() => EAP_PACKAGES.map((pkg) => {
    const matched = items.filter((it) => pkg.match.some((m) => it.area.toUpperCase().includes(m)));
    const areaScope = matched.reduce((acc, x) => acc + x.areaM2, 0);
    const areaExec = matched.reduce((acc, x) => acc + (x.areaM2 * x.pct) / 100, 0);
    return { ...pkg, areaScope, areaExec, pct: areaScope > 0 ? (areaExec / areaScope) * 100 : 0 };
  }), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (filterType !== 'TODOS' && it.tipoItem !== filterType) return false;
      if (filterArea !== 'TODAS' && it.area !== filterArea) return false;
      if (filterStatus === 'PENDENTES' && it.pct >= 100) return false;
      if (filterStatus === 'ANDAMENTO' && (it.pct <= 0 || it.pct >= 100)) return false;
      if (filterStatus === 'CONCLUIDOS' && it.pct < 100) return false;
      if (filterStatus === 'SEMANA' && String(it.semProg) !== String(activeWeek)) return false;
      if (q && !`${it.tag} ${it.iso} ${it.pasta} ${it.area} ${it.marco}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, searchQuery, filterType, filterArea, filterStatus, activeWeek]);

  const openFieldModal = (item) => {
    if (!user?.canEdit) { showToast('Perfil Gerência possui acesso somente leitura.'); return; }
    setSelectedItem(item);
    const totalComp = Number(item.comp) || 0;
    const iPct = item.isolPct !== undefined ? Number(item.isolPct) : Number(item.pct) || 0;
    const fPct = item.fabPct !== undefined ? Number(item.fabPct) : Number(item.pct) || 0;
    const mPct = item.montPct !== undefined ? Number(item.montPct) : Number(item.pct) || 0;
    setIsolPctInput(iPct); setFabPctInput(fPct); setMontPctInput(mPct);

    if (totalComp > 0) {
      setIsolMetersInput((item.isolM !== undefined ? Number(item.isolM) : (totalComp * iPct) / 100).toFixed(2));
      setFabMetersInput((item.fabM !== undefined ? Number(item.fabM) : (totalComp * fPct) / 100).toFixed(2));
      setMontMetersInput((item.montM !== undefined ? Number(item.montM) : (totalComp * mPct) / 100).toFixed(2));
    } else {
      setIsolMetersInput('0'); setFabMetersInput('0'); setMontMetersInput('0');
    }
    setTeamInput(item.team || user.name);
    setObsInput(item.obs || '');
  };

  const modalCalc = useMemo(() => {
    if (!selectedItem) return { hasLinear: false, totalComp: 0, isolPct: 0, fabPct: 0, montPct: 0, isolM: 0, fabM: 0, montM: 0, weightedPct: 0, equivMeters: 0, execM2: 0 };
    const totalComp = Number(selectedItem.comp) || 0;
    const hasLinear = totalComp > 0;
    let isolPct = 0, fabPct = 0, montPct = 0, isolM = 0, fabM = 0, montM = 0;

    if (hasLinear) {
      isolM = Math.min(totalComp, Math.max(0, Number(String(isolMetersInput).replace(',', '.')) || 0));
      fabM = Math.min(totalComp, Math.max(0, Number(String(fabMetersInput).replace(',', '.')) || 0));
      montM = Math.min(totalComp, Math.max(0, Number(String(montMetersInput).replace(',', '.')) || 0));
      isolPct = (isolM / totalComp) * 100;
      fabPct = (fabM / totalComp) * 100;
      montPct = (montM / totalComp) * 100;
    } else {
      isolPct = Math.min(100, Math.max(0, Number(isolPctInput) || 0));
      fabPct = Math.min(100, Math.max(0, Number(fabPctInput) || 0));
      montPct = Math.min(100, Math.max(0, Number(montPctInput) || 0));
    }

    const weightedPct = Math.min(100, Math.round((isolPct * STAGE_WEIGHTS.isol + fabPct * STAGE_WEIGHTS.fab + montPct * STAGE_WEIGHTS.mont) * 10) / 10);
    return {
      hasLinear, totalComp, isolPct, fabPct, montPct, isolM, fabM, montM, weightedPct,
      equivMeters: hasLinear ? (totalComp * weightedPct) / 100 : 0,
      execM2: (selectedItem.areaM2 * weightedPct) / 100,
    };
  }, [selectedItem, isolMetersInput, fabMetersInput, montMetersInput, isolPctInput, fabPctInput, montPctInput]);

  const handleConfirmFieldUpdate = async () => {
    if (!selectedItem) return;
    const clampedPct = modalCalc.weightedPct;
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const logId = `LOG-${Date.now()}`;

    const stageNote = modalCalc.hasLinear
      ? `Isol: ${modalCalc.isolM.toFixed(1)}m | Fab.Ofic: ${modalCalc.fabM.toFixed(1)}m | Mont.Fun: ${modalCalc.montM.toFixed(1)}m (de ${modalCalc.totalComp.toFixed(1)}m)`
      : `Isol: ${modalCalc.isolPct.toFixed(0)}% | Fab.Ofic: ${modalCalc.fabPct.toFixed(0)}% | Mont.Fun: ${modalCalc.montPct.toFixed(0)}%`;

    const cleanObs = obsInput.replace(/Isol:\s*[\d.,]+(?:m|%).*$/, '').trim();
    const payload = {
      pct: clampedPct,
      isolM: Number(modalCalc.isolM.toFixed(2)), fabM: Number(modalCalc.fabM.toFixed(2)), montM: Number(modalCalc.montM.toFixed(2)),
      isolPct: Number(modalCalc.isolPct.toFixed(1)), fabPct: Number(modalCalc.fabPct.toFixed(1)), montPct: Number(modalCalc.montPct.toFixed(1)),
      team: teamInput.trim() || user.name,
      obs: [cleanObs, stageNote].filter(Boolean).join(' • '),
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) => prev.map((it) => (it.id === selectedItem.id ? { ...it, ...payload } : it)));
    setAuditLogs((prev) => [{
      id: logId, itemId: selectedItem.id, tag: selectedItem.tag, area: selectedItem.area,
      oldPct: selectedItem.pct, newPct: clampedPct, areaM2: selectedItem.areaM2,
      user: user.name, role: user.roleLabel, team: payload.team,
      fieldTime: `${dateStr} ${fieldTime}`, cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline, type: 'AVANCO',
    }, ...prev.slice(0, 199)]);

    if (effectiveOnline && db) {
      try { await setDoc(doc(db, 'isotrack_ute_azulao_items', selectedItem.id), payload, { merge: true }); }
      catch { setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload }]); }
      showToast(`✅ Avanço de ${clampedPct}% confirmado!`);
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload }]);
      showToast(`📴 Salvo offline (${clampedPct}%).`);
    } else {
      showToast(`✅ Avanço de ${clampedPct}% confirmado!`);
    }
    setSelectedItem(null);
  };

  const handleConfirmRework = async () => {
    if (!reworkItem || !reworkReason.trim()) { showToast('⚠️ Informe o motivo técnico do retrabalho.'); return; }
    const clampedPct = Math.min(99, Math.max(0, Number(reworkPct) || 0));
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const logId = `RWK-${Date.now()}`;
    const comp = Number(reworkItem.comp) || 0;
    const adjM = comp > 0 ? Number(((comp * clampedPct) / 100).toFixed(2)) : 0;

    const payload = {
      pct: clampedPct, isolM: adjM, fabM: adjM, montM: adjM,
      isolPct: clampedPct, fabPct: clampedPct, montPct: clampedPct,
      obs: `[RETRABALHO] ${reworkReason.trim()}`,
      updatedBy: `${user.name} (${user.roleLabel})`, updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) => prev.map((it) => (it.id === reworkItem.id ? { ...it, ...payload } : it)));
    setAuditLogs((prev) => [{
      id: logId, itemId: reworkItem.id, tag: reworkItem.tag, area: reworkItem.area,
      oldPct: reworkItem.pct, newPct: clampedPct, areaM2: reworkItem.areaM2,
      user: user.name, role: user.roleLabel, team: reworkReason.trim(),
      fieldTime: `${dateStr} ${fieldTime}`, cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline, type: 'RETRABALHO',
    }, ...prev.slice(0, 199)]);

    if (effectiveOnline && db) {
      try { await setDoc(doc(db, 'isotrack_ute_azulao_items', reworkItem.id), payload, { merge: true }); }
      catch { setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload }]); }
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload }]);
    }
    showToast(`🔄 Linha reaberta para ${clampedPct}%.`);
    setReworkItem(null); setReworkReason('');
  };

  const toggleWeeklyItem = async (item) => {
    if (!user?.canSchedule) { showToast('Sem permissão para programar.'); return; }
    const nextSem = String(item.semProg) === String(activeWeek) ? '' : String(activeWeek);
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, semProg: nextSem } : it)));
    if (effectiveOnline && db) {
      try { await setDoc(doc(db, 'isotrack_ute_azulao_items', item.id), { semProg: nextSem }, { merge: true }); } catch {}
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId: `PRG-${Date.now()}-${item.id}`, itemId: item.id, payload: { semProg: nextSem } }]);
    }
  };

  const batchParsedPreview = useMemo(() => {
    const rawLines = batchPasteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 0) return { matched: [], newItems: [], totalAreaM2: 0 };
    const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const getBase = (s) => norm(String(s || '').split('_')[0]);
    const prepared = items.map((it) => ({ it, nt: norm(it.tag), bt: getBase(it.tag), ni: norm(it.iso) }));
    const matchedMap = new Map(), newItemsMap = new Map();

    rawLines.forEach((line) => {
      const parts = line.includes('\t') ? line.split('\t').map((p) => p.trim()) : line.includes(';') ? line.split(';').map((p) => p.trim()) : [line.trim()];
      const rawKey = parts[0] || '', rowTeam = parts[1] || '', rowArea = parts[2] || 'PROGRAMAÇÃO SEMANAL (EXTRA)';
      const rowNum = Number(String(parts[3] || '').replace(',', '.')) || 0;
      const nKey = norm(rawKey), bKey = getBase(rawKey);
      if (!nKey || ['TAG', 'LINHA', 'TAGLINHA', 'TAGLINHAEQUIP', 'ISOMETRICO'].includes(nKey)) return;

      let hits = prepared.filter((p) => p.nt === nKey || (p.ni && p.ni !== '-' && p.ni === nKey)).map((p) => p.it);
      if (hits.length === 0 && nKey.length >= 6) hits = prepared.filter((p) => p.nt.includes(nKey) || nKey.includes(p.nt)).map((p) => p.it);
      if (hits.length === 0 && bKey.length >= 6) hits = prepared.filter((p) => p.bt === bKey || p.nt.includes(bKey)).map((p) => p.it);

      if (hits.length > 0) {
        hits.forEach((found) => matchedMap.set(found.id, { item: found, teamOverride: rowTeam || batchDefaultTeam.trim() }));
      } else {
        const cleanTag = rawKey.toUpperCase().trim();
        newItemsMap.set(nKey, {
          id: `EXT-${nKey}`, tipoItem: 'TUB', tag: cleanTag, iso: cleanTag, area: rowArea.toUpperCase(),
          marco: 'PROG. SEMANAL', pasta: '-', dn: '-', comp: rowNum, areaM2: rowNum, mes: '-',
          pct: 0, isolM: 0, fabM: 0, montM: 0, isolPct: 0, fabPct: 0, montPct: 0,
          semProg: String(activeWeek), team: rowTeam || batchDefaultTeam.trim(),
          obs: 'Incluída via Programação Semanal', updatedBy: `${user?.name || 'PCP'}`, updatedAt: new Date().toLocaleDateString('pt-BR'),
        });
      }
    });

    const matched = Array.from(matchedMap.values());
    const newItems = Array.from(newItemsMap.values());
    const totalAreaM2 = matched.reduce((a, m) => a + (Number(m.item.areaM2) || 0), 0) + (includeNewInBatch ? newItems.reduce((a, n) => a + (Number(n.areaM2) || 0), 0) : 0);
    return { matched, newItems, totalAreaM2 };
  }, [batchPasteText, batchDefaultTeam, items, includeNewInBatch, activeWeek, user]);

  const handleConfirmBatchSchedule = async () => {
    if (!user?.canSchedule) { showToast('Sem permissão para programar.'); return; }
    const { matched, newItems } = batchParsedPreview;
    const newToInsert = includeNewInBatch ? newItems : [];
    if (matched.length === 0 && newToInsert.length === 0) return;

    const updatesById = new Map();
    matched.forEach(({ item, teamOverride }) => {
      const payload = { semProg: String(activeWeek) };
      if (teamOverride) payload.team = teamOverride;
      updatesById.set(item.id, payload);
    });

    setItems((prev) => {
      const ids = new Set(prev.map((it) => it.id));
      const updated = prev.map((it) => (updatesById.has(it.id) ? { ...it, ...updatesById.get(it.id) } : it));
      return [...newToInsert.filter((n) => !ids.has(n.id)), ...updated];
    });

    const allWrites = [...Array.from(updatesById.entries()), ...newToInsert.map((n) => [n.id, n])];
    if (effectiveOnline && db) {
      try {
        for (let i = 0; i < allWrites.length; i += 400) {
          const batch = writeBatch(db);
          allWrites.slice(i, i + 400).forEach(([id, p]) => batch.set(doc(db, 'isotrack_ute_azulao_items', id), p, { merge: true }));
          await batch.commit();
        }
      } catch {}
    }

    showToast(`✅ ${matched.length + newToInsert.length} item(ns) programado(s) na Sem-${activeWeek}!`);
    setBatchPasteText(''); setBatchDefaultTeam(''); setShowBatchProgModal(false); setSchedSubView('PROGRAMADAS');
  };

  const downloadCSVFile = (header, rows, filename) => {
    const blob = new Blob(['\uFEFF' + [header.join(';'), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  };

  const buildExportRow = (it, extraCols = []) => {
    const dnInfo = parseDNDetails(it.dn, it.tag);
    const exec = ((it.areaM2 * it.pct) / 100).toFixed(2);
    const saldo = (it.areaM2 - (it.areaM2 * it.pct) / 100).toFixed(2);
    const compTot = Number(it.comp) || 0;
    const compExec = ((compTot * it.pct) / 100).toFixed(2);
    const isolM = it.isolM !== undefined ? Number(it.isolM) : (compTot * it.pct) / 100;
    const fabM = it.fabM !== undefined ? Number(it.fabM) : (compTot * it.pct) / 100;
    const montM = it.montM !== undefined ? Number(it.montM) : (compTot * it.pct) / 100;
    const isolPct = it.isolPct !== undefined ? Number(it.isolPct) : it.pct;
    const fabPct = it.fabPct !== undefined ? Number(it.fabPct) : it.pct;
    const montPct = it.montPct !== undefined ? Number(it.montPct) : it.pct;

    return [
      ...extraCols, it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`, `"${it.pasta}"`,
      `"${dnInfo.dnOriginal}"`, `"${dnInfo.dnPolegada}"`, `"${dnInfo.espessuraMm}"`, `"${dnInfo.revestimento}"`, `"${dnInfo.especComplemento}"`,
      compTot.toFixed(2), isolM.toFixed(2), isolPct.toFixed(1), fabM.toFixed(2), fabPct.toFixed(1),
      montM.toFixed(2), montPct.toFixed(1), compExec, it.areaM2.toFixed(2), it.pct, exec, saldo,
      it.semProg, `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
    ].join(';');
  };

  const COMMON_EXPORT_HEADERS = [
    'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC', 'AREA', 'PASTA_STH',
    'DN_ORIGINAL', 'DN_POLEGADA', 'ESPESSURA_MM', 'TIPO_REVESTIMENTO', 'ESPEC_COMPLEMENTO',
    'COMP_TOTAL_M', 'ISOLAMENTO_M', 'ISOLAMENTO_PCT', 'FAB_FUNILARIA_M', 'FAB_FUNILARIA_PCT',
    'MONT_FUNILARIA_M', 'MONT_FUNILARIA_PCT', 'COMP_EQUIV_EXEC_M', 'AREA_PREVISTA_M2',
    'AVANCO_PCT', 'AREA_EXECUTADA_M2', 'SALDO_M2', 'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
  ];

  const handleExportDailyCSV = () => {
    const [yyyy, mm, dd] = exportDate.split('-');
    const brDate = `${dd}/${mm}/${yyyy}`;
    const list = items.filter((it) => String(it.updatedAt || '').startsWith(brDate));
    if (list.length === 0) { showToast(`⚠️ Nenhum apontamento em ${brDate}.`); return; }
    downloadCSVFile(['DATA_RDO', ...COMMON_EXPORT_HEADERS], list.map((it) => buildExportRow(it, [brDate])), `IsoTrack_RDO_Dia_${dd}-${mm}-${yyyy}.csv`);
    showToast(`📅 Planilha do dia ${brDate} exportada!`);
  };

  const handleExportWeeklyCSV = () => {
    const list = items.filter((it) => String(it.semProg) === String(activeWeek));
    if (list.length === 0) { showToast(`⚠️ Nenhum item na Sem-${activeWeek}.`); return; }
    downloadCSVFile(['SEMANA_REF', ...COMMON_EXPORT_HEADERS], list.map((it) => buildExportRow(it, [`Sem-${activeWeek}`])), `IsoTrack_Sem-${activeWeek}.csv`);
    showToast(`📆 Planilha da Sem-${activeWeek} exportada!`);
  };

  const handleExportCSV = () => {
    downloadCSVFile(COMMON_EXPORT_HEADERS, items.map((it) => buildExportRow(it)), `IsoTrack_Geral_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('📊 Planilha Geral exportada!');
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex flex-col justify-center p-4">
        <div className="max-w-md w-full mx-auto bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <HardHat className="w-7 h-7" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">UTE Azulão 950 MW</span>
              <h1 className="text-xl font-extrabold">IsoTrack Field</h1>
            </div>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto">
              {ROLES.map((r) => (
                <button type="button" key={r.id} onClick={() => setLoginRole(r.id)}
                  className={`text-left p-2.5 rounded-xl border ${loginRole === r.id ? 'bg-amber-500/20 border-amber-400' : 'bg-slate-900/60 border-slate-700 text-slate-300'}`}>
                  <div className="font-bold text-sm">{r.label}</div>
                  <div className="text-[11px] text-slate-400">{r.desc}</div>
                </button>
              ))}
            </div>
            {loginRole === 'encarregado' && (
              <select value={loginForeman} onChange={(e) => setLoginForeman(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm">
                {foremenList.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            )}
            <input type="text" placeholder="Seu Nome / Identificação" value={loginName} onChange={(e) => setLoginName(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-sm" />
            <button type="submit" className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold py-3 rounded-xl text-sm flex items-center justify-center gap-2">
              Entrar no Sistema <ChevronRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 pb-24 flex flex-col">
      <header className="bg-slate-900 text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-5xl mx-auto px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center font-black text-sm shrink-0">ISO</div>
            <div className="truncate">
              <div className="font-bold text-sm truncate">{user.name} <span className="text-[10px] text-amber-400">({user.roleLabel})</span></div>
              <p className="text-[11px] text-slate-400 truncate">UTE Azulão • {kpis.pctGlobal.toFixed(1)}% ({kpis.execM2.toFixed(0)} / {kpis.totalM2.toFixed(0)} m²)</p>
            </div>
          </div>
          <button onClick={() => { setUser(null); localStorage.removeItem('isotrack_user_v2'); }}
            className="text-xs bg-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-700 shrink-0">Trocar Perfil</button>
        </div>
        <div className={`px-3 py-1 text-xs font-semibold flex items-center justify-between ${effectiveOnline ? 'bg-emerald-950 text-emerald-300' : 'bg-amber-600 text-slate-950'}`}>
          <span className="flex items-center gap-1.5">
            {effectiveOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {effectiveOnline ? (isFirebaseConfigured ? 'ONLINE • BANCO EM TEMPO REAL' : 'ONLINE • MODO LOCAL') : `OFFLINE • ${pendingQueue.length} NA FILA`}
          </span>
          <button onClick={() => setSimulatedOffline((v) => !v)} className="text-[10px] underline font-bold">
            {simulatedOffline ? 'Restaurar Sinal' : 'Simular Sem Sinal'}
          </button>
        </div>
      </header>

      {toastMsg && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-xl border border-amber-400">
          {toastMsg}
        </div>
      )}

      <main className="max-w-5xl w-full mx-auto px-3 pt-3 flex-1">
        {activeTab === 'campo' && (
          <div className="space-y-3">
            <div className="bg-white p-3 rounded-2xl shadow-sm border border-slate-200 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input type="text" placeholder="Buscar TAG, Equipamento, Isométrico ou Pasta..." value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setVisibleLimit(60); }}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'PENDENTES', label: 'A Executar' },
                  { id: 'SEMANA', label: `Prog. Sem-${activeWeek} (${kpis.weekCount})` },
                  { id: 'ANDAMENTO', label: 'Em Andamento' },
                  { id: 'CONCLUIDOS', label: '100% Concluídos' },
                  { id: 'TODOS', label: `Todos (${items.length})` },
                ].map((st) => (
                  <button key={st.id} onClick={() => { setFilterStatus(st.id); setVisibleLimit(60); }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${filterStatus === st.id ? 'bg-slate-900 text-amber-400' : 'bg-slate-100 text-slate-600'}`}>
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-semibold">
                  <option value="TODOS">Todos ({items.length})</option>
                  <option value="TUB">Tubulação ({kpis.tubCount})</option>
                  <option value="EQP">Equipamentos ({kpis.eqpCount})</option>
                </select>
                <select value={filterArea} onChange={(e) => setFilterArea(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-semibold">
                  {uniqueAreas.map((a) => <option key={a} value={a}>{a === 'TODAS' ? 'Todas as Áreas' : a}</option>)}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {filteredItems.slice(0, visibleLimit).map((item) => {
                const isDone = item.pct >= 100;
                const compM = Number(item.comp) || 0;
                const execM = (compM * item.pct) / 100;
                return (
                  <div key={item.id} onClick={() => openFieldModal(item)}
                    className={`bg-white rounded-2xl p-3.5 shadow-sm border cursor-pointer ${isDone ? 'border-emerald-200 bg-emerald-50/30' : String(item.semProg) === String(activeWeek) ? 'border-amber-400' : 'border-slate-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${item.tipoItem === 'EQP' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>
                            {item.tipoItem === 'EQP' ? 'EQUIPAMENTO' : `TUB • Ø ${item.dn}`}
                          </span>
                          {String(item.semProg) === String(activeWeek) && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-800">SEM-{activeWeek}</span>
                          )}
                        </div>
                        <h3 className="font-extrabold text-sm text-slate-900 break-all">{item.tag}</h3>
                        <p className="text-xs text-slate-500 truncate">{item.area} • ISO: {item.iso}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={`inline-block text-sm font-black px-2.5 py-1 rounded-xl ${isDone ? 'bg-emerald-600 text-white' : item.pct > 0 ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'}`}>
                          {item.pct}%
                        </span>
                        <div className="text-[11px] font-bold text-slate-700 mt-1">{item.areaM2.toFixed(2)} m²</div>
                        {compM > 0 && <div className="text-[10px] text-slate-500">{execM.toFixed(1)} / {compM.toFixed(1)} m</div>}
                      </div>
                    </div>
                    {compM > 0 && item.pct > 0 && (
                      <div className="grid grid-cols-3 gap-1.5 mt-2 text-[10px] font-semibold">
                        <div className="bg-slate-50 border rounded px-2 py-1">Isol: <strong>{(item.isolM ?? execM).toFixed(1)}m</strong></div>
                        <div className="bg-slate-50 border rounded px-2 py-1">Fab: <strong>{(item.fabM ?? execM).toFixed(1)}m</strong></div>
                        <div className="bg-slate-50 border rounded px-2 py-1">Mont: <strong>{(item.montM ?? execM).toFixed(1)}m</strong></div>
                      </div>
                    )}
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mt-2">
                      <div className={`h-full ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${item.pct}%` }} />
                    </div>
                  </div>
                );
              })}
              {filteredItems.length > visibleLimit && (
                <button onClick={() => setVisibleLimit((v) => v + 60)} className="w-full py-3 bg-white border rounded-xl text-xs font-bold">
                  Carregar mais ({filteredItems.length - visibleLimit} restantes)...
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === 'prog' && (
          <div className="space-y-3">
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-base">Programação Semanal</h2>
                <select value={activeWeek} onChange={(e) => setActiveWeek(e.target.value)} className="bg-slate-900 text-amber-400 font-extrabold text-xs px-3 py-2 rounded-xl">
                  {['145', '146', '147', '148', '149', '150', '151', '152'].map((w) => <option key={w} value={w}>Sem-{w}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl border text-xs">
                <div><span className="text-slate-500 block">Programado</span><strong className="text-sm">{kpis.weekProgM2.toFixed(1)} m²</strong> ({kpis.weekCount})</div>
                <div><span className="text-slate-500 block">Realizado</span><strong className="text-sm text-emerald-700">{kpis.weekExecM2.toFixed(1)} m²</strong></div>
                <div><span className="text-slate-500 block">Aderência</span><strong className="text-sm text-amber-600">{kpis.weekAdherence.toFixed(1)}%</strong></div>
              </div>
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-extrabold">
                <button onClick={() => setSchedSubView('PROGRAMADAS')} className={`py-2 rounded-lg ${schedSubView === 'PROGRAMADAS' ? 'bg-slate-900 text-amber-400' : 'text-slate-600'}`}>Linhas ({kpis.weekCount})</button>
                <button onClick={() => setSchedSubView('RESUMO')} className={`py-2 rounded-lg ${schedSubView === 'RESUMO' ? 'bg-slate-900 text-amber-400' : 'text-slate-600'}`}>Resumo Sem.</button>
                <button onClick={() => setSchedSubView('ADICIONAR')} className={`py-2 rounded-lg ${schedSubView === 'ADICIONAR' ? 'bg-slate-900 text-amber-400' : 'text-slate-600'}`}>+ Incluir</button>
              </div>
              <button onClick={() => user?.canSchedule ? setShowBatchProgModal(true) : showToast('Sem permissão')}
                className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs py-2.5 rounded-xl flex items-center justify-center gap-1.5">
                <ClipboardList className="w-4 h-4" /> Colar Programação do Excel (Lote)
              </button>
              {schedSubView !== 'RESUMO' && (
                <div className="grid grid-cols-2 gap-2">
                  <input type="text" placeholder="Filtrar TAG..." value={schedSearch} onChange={(e) => setSchedSearch(e.target.value)} className="bg-slate-50 border rounded-xl px-3 py-2 text-xs" />
                  <select value={schedArea} onChange={(e) => setSchedArea(e.target.value)} className="bg-slate-50 border rounded-xl px-3 py-2 text-xs font-semibold">
                    {uniqueAreas.map((a) => <option key={a} value={a}>{a === 'TODAS' ? 'Todas Áreas' : a}</option>)}
                  </select>
                </div>
              )}
            </div>

            {schedSubView === 'PROGRAMADAS' && items.filter((it) => String(it.semProg) === String(activeWeek) && (schedArea === 'TODAS' || it.area === schedArea) && (!schedSearch || `${it.tag} ${it.area}`.toLowerCase().includes(schedSearch.toLowerCase()))).map((it) => (
              <div key={it.id} onClick={() => openFieldModal(it)} className="bg-white p-3.5 rounded-2xl border border-amber-400 flex items-center justify-between gap-2 cursor-pointer">
                <div className="min-w-0">
                  <h4 className="font-extrabold text-xs text-slate-900 break-all">{it.tag}</h4>
                  <p className="text-[11px] text-slate-500">{it.area} • {it.areaM2.toFixed(2)} m² {it.team ? `• ${it.team}` : ''}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black px-2 py-1 rounded-lg bg-amber-100 text-amber-900">{it.pct}%</span>
                  <button onClick={(e) => { e.stopPropagation(); toggleWeeklyItem(it); }} className="text-[10px] font-bold text-red-600 bg-red-50 px-2 py-1 rounded">Remover</button>
                </div>
              </div>
            ))}

            {schedSubView === 'RESUMO' && (
              <div className="bg-white p-4 rounded-2xl border space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm">Consolidado por Frente (Sem-{activeWeek})</h3>
                  <button onClick={() => {
                    const txt = `*PROG. SEM-${activeWeek}*\nTotal: ${kpis.weekCount} itens (${kpis.weekProgM2.toFixed(1)} m²)\n` + weeklySummary.byTeam.map((t) => `- ${t.name}: ${t.count} itens | ${t.progM2.toFixed(1)} m²`).join('\n');
                    navigator.clipboard?.writeText(txt); showToast('📋 Copiado!');
                  }} className="bg-emerald-600 text-white font-bold text-xs px-3 py-1.5 rounded-xl flex items-center gap-1"><Copy className="w-3.5 h-3.5" /> WhatsApp</button>
                </div>
                {weeklySummary.byTeam.map((t) => (
                  <div key={t.name} className="p-2.5 rounded-xl bg-slate-50 border text-xs flex justify-between">
                    <span className="font-bold">{t.name} ({t.count})</span>
                    <span className="font-black">{t.execM2.toFixed(1)} / {t.progM2.toFixed(1)} m²</span>
                  </div>
                ))}
              </div>
            )}

            {schedSubView === 'ADICIONAR' && items.filter((it) => String(it.semProg) !== String(activeWeek) && it.pct < 100 && (schedArea === 'TODAS' || it.area === schedArea) && (!schedSearch || `${it.tag} ${it.area}`.toLowerCase().includes(schedSearch.toLowerCase()))).slice(0, 50).map((it) => (
              <div key={it.id} className="bg-white p-3 rounded-xl border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-xs truncate">{it.tag}</div>
                  <div className="text-[11px] text-slate-500">{it.area} • {it.areaM2.toFixed(2)} m²</div>
                </div>
                <button onClick={() => toggleWeeklyItem(it)} className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-slate-900 text-white shrink-0">+ Programar</button>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'painel' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="bg-white p-3 rounded-2xl border"><span className="text-[11px] text-slate-500">Escopo</span><p className="text-base font-black">{kpis.totalM2.toFixed(1)} m²</p></div>
              <div className="bg-white p-3 rounded-2xl border"><span className="text-[11px] text-slate-500">Executado</span><p className="text-base font-black text-emerald-600">{kpis.execM2.toFixed(1)} m² ({kpis.pctGlobal.toFixed(1)}%)</p></div>
              <div className="bg-white p-3 rounded-2xl border"><span className="text-[11px] text-slate-500">Saldo</span><p className="text-base font-black text-amber-600">{kpis.saldoM2.toFixed(1)} m²</p></div>
              <div className="bg-white p-3 rounded-2xl border"><span className="text-[11px] text-slate-500">100% Concluídos</span><p className="text-base font-black">{kpis.doneCount} / {items.length}</p></div>
            </div>

            <div className="bg-white p-4 rounded-2xl border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-sm">Exportação Excel / CSV (DN Desmembrado + 3 Etapas)</h3>
                  <p className="text-xs text-slate-500">Separa DN_POLEGADA, ESPESSURA_MM, TIPO_REVESTIMENTO e metros de cada etapa.</p>
                </div>
                <input type="date" value={exportDate} onChange={(e) => setExportDate(e.target.value)} className="border rounded-xl px-2.5 py-1.5 text-xs font-bold" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button onClick={handleExportDailyCSV} className="bg-amber-500 text-slate-950 font-extrabold text-xs py-2.5 rounded-xl flex items-center justify-center gap-1.5"><Download className="w-4 h-4" /> Avanços do Dia</button>
                <button onClick={handleExportWeeklyCSV} className="bg-slate-900 text-amber-400 font-extrabold text-xs py-2.5 rounded-xl flex items-center justify-center gap-1.5"><Download className="w-4 h-4" /> Avanços Sem-{activeWeek}</button>
                <button onClick={handleExportCSV} className="bg-emerald-600 text-white font-bold text-xs py-2.5 rounded-xl flex items-center justify-center gap-1.5"><Download className="w-4 h-4" /> Base Geral ({items.length})</button>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border space-y-2.5">
              <h3 className="font-extrabold text-sm">Avanço por Pacote EAP</h3>
              {eapBreakdown.map((pkg) => (
                <div key={pkg.cod} className="space-y-1">
                  <div className="flex justify-between text-xs"><span className="font-bold">{pkg.cod} {pkg.nome}</span><span className="font-extrabold">{pkg.pct.toFixed(1)}%</span></div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-slate-800" style={{ width: `${Math.min(100, pkg.pct)}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'retrabalho' && (
          <div className="space-y-2">
            {items.filter((it) => it.pct > 0).slice(0, 50).map((it) => (
              <div key={it.id} className="bg-white p-3.5 rounded-2xl border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="font-bold text-xs truncate">{it.tag}</h4>
                  <span className="text-[11px] text-slate-500">{it.area} • Atual: <strong>{it.pct}%</strong></span>
                </div>
                <button onClick={() => { if (!user?.canRework) return showToast('Sem permissão'); setReworkItem(it); setReworkPct(Math.max(0, it.pct - 20)); }}
                  className="px-3 py-2 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-extrabold shrink-0">Reabrir</button>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'app' && (
          <div className="bg-white p-4 rounded-2xl border space-y-3">
            <h3 className="font-extrabold text-sm">Cadastro de Encarregados</h3>
            <div className="flex gap-2">
              <input type="text" placeholder="Nome do Encarregado / Frente" value={newForemanName} onChange={(e) => setNewForemanName(e.target.value)} className="flex-1 bg-slate-50 border rounded-xl px-3 py-2 text-xs" />
              <button onClick={() => { if (!newForemanName.trim()) return; const u = [...foremenList, newForemanName.trim()]; setForemenList(u); localStorage.setItem('isotrack_foremen', JSON.stringify(u)); setNewForemanName(''); showToast('Adicionado!'); }}
                className="bg-slate-900 text-amber-400 font-bold text-xs px-3 py-2 rounded-xl">+ Adicionar</button>
            </div>
            {foremenList.map((f, i) => <div key={i} className="text-xs bg-slate-50 px-3 py-2 rounded-lg border font-semibold">{f}</div>)}
          </div>
        )}
      </main>

      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-md rounded-2xl p-4 shadow-2xl space-y-3 my-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-800">{selectedItem.tipoItem === 'EQP' ? 'Equipamento' : `Tubulação • Ø ${selectedItem.dn}`}</span>
                <h3 className="font-black text-sm text-slate-900 mt-1 break-all">{selectedItem.tag}</h3>
                <p className="text-[11px] text-slate-500">{selectedItem.area} • {selectedItem.areaM2.toFixed(2)} m² {modalCalc.hasLinear ? `• Comp.: ${modalCalc.totalComp.toFixed(2)} m` : ''}</p>
              </div>
              {modalCalc.hasLinear && (
                <button type="button" onClick={() => { const m = modalCalc.totalComp.toFixed(2); setIsolMetersInput(m); setFabMetersInput(m); setMontMetersInput(m); }}
                  className="bg-emerald-100 text-emerald-800 font-extrabold text-[10px] px-2.5 py-1.5 rounded-lg shrink-0">Concluir 100%</button>
              )}
            </div>

            {[
              { label: '1. Montagem Isolamento (Lã, Isotubo, Painel)', weight: '50%', mVal: isolMetersInput, setM: setIsolMetersInput, pVal: isolPctInput, setP: setIsolPctInput, calcP: modalCalc.isolPct },
              { label: '2. Fabricação Funilaria (Oficina)', weight: '20%', mVal: fabMetersInput, setM: setFabMetersInput, pVal: fabPctInput, setP: setFabPctInput, calcP: modalCalc.fabPct },
              { label: '3. Aplicação / Montagem Funilaria', weight: '30%', mVal: montMetersInput, setM: setMontMetersInput, pVal: montPctInput, setP: setMontPctInput, calcP: modalCalc.montPct },
            ].map((st, idx) => (
              <div key={idx} className="bg-slate-50 border rounded-xl p-2.5 space-y-1.5">
                <div className="flex justify-between text-xs font-extrabold">
                  <span>{st.label}</span>
                  <span className="text-[10px] bg-slate-200 px-1.5 py-0.5 rounded">Peso {st.weight}</span>
                </div>
                {modalCalc.hasLinear ? (
                  <div className="flex items-center gap-2">
                    <input type="number" step="0.1" min="0" max={modalCalc.totalComp} value={st.mVal} onChange={(e) => st.setM(e.target.value)}
                      className="flex-1 bg-white border rounded-lg px-2.5 py-1.5 text-sm font-black" />
                    <span className="text-[11px] text-slate-500">de {modalCalc.totalComp.toFixed(1)}m</span>
                    <span className="w-11 text-right text-xs font-black text-amber-700">{st.calcP.toFixed(0)}%</span>
                    <button type="button" onClick={() => st.setM(modalCalc.totalComp.toFixed(2))} className="text-[10px] font-extrabold bg-slate-900 text-amber-400 px-2 py-1.5 rounded-lg">100%</button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {[0, 50, 100].map((v) => (
                      <button type="button" key={v} onClick={() => st.setP(v)} className={`flex-1 py-1.5 rounded-lg text-xs font-extrabold border ${Number(st.pVal) === v ? 'bg-amber-500 text-slate-950' : 'bg-white'}`}>{v}%</button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            <div className="bg-slate-900 text-white rounded-xl p-3 grid grid-cols-3 gap-2 text-center">
              <div><span className="text-[10px] text-slate-400 block">AVANÇO</span><span className="text-base font-black text-amber-400">{modalCalc.weightedPct.toFixed(1)}%</span></div>
              <div className="border-x border-slate-700"><span className="text-[10px] text-slate-400 block">METROS EQUIV.</span><span className="text-sm font-black">{modalCalc.hasLinear ? `${modalCalc.equivMeters.toFixed(1)} / ${modalCalc.totalComp.toFixed(1)}m` : '—'}</span></div>
              <div><span className="text-[10px] text-slate-400 block">ÁREA EXEC.</span><span className="text-sm font-black text-emerald-400">{modalCalc.execM2.toFixed(2)} m²</span></div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input type="text" placeholder="Encarregado" value={teamInput} onChange={(e) => setTeamInput(e.target.value)} className="bg-slate-50 border rounded-xl px-2.5 py-2 text-xs font-semibold" />
              <input type="text" placeholder="Observação..." value={obsInput} onChange={(e) => setObsInput(e.target.value)} className="bg-slate-50 border rounded-xl px-2.5 py-2 text-xs" />
            </div>

            <div className="flex gap-2">
              <button type="button" onClick={() => setSelectedItem(null)} className="flex-1 py-2.5 rounded-xl bg-slate-100 text-xs font-bold">Cancelar</button>
              <button type="button" onClick={handleConfirmFieldUpdate} className="w-2/3 py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold text-xs">Confirmar ({modalCalc.weightedPct.toFixed(1)}%)</button>
            </div>
          </div>
        </div>
      )}

      {reworkItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 space-y-3">
            <h3 className="font-black text-sm break-all">Retrabalho: {reworkItem.tag}</h3>
            <input type="number" min="0" max="99" value={reworkPct} onChange={(e) => setReworkPct(e.target.value)} className="w-full border rounded-xl px-3 py-2 text-sm font-black" />
            <input type="text" placeholder="Motivo técnico obrigatório..." value={reworkReason} onChange={(e) => setReworkReason(e.target.value)} className="w-full border rounded-xl px-3 py-2 text-xs" />
            <div className="flex gap-2">
              <button onClick={() => setReworkItem(null)} className="flex-1 py-2 rounded-xl bg-slate-100 text-xs font-bold">Cancelar</button>
              <button onClick={handleConfirmRework} className="flex-1 py-2 rounded-xl bg-red-600 text-white font-extrabold text-xs">Confirmar</button>
            </div>
          </div>
        </div>
      )}

      {showBatchProgModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl p-5 space-y-3">
            <h3 className="font-black text-base">Colar Lista de TAGs do Excel (Sem-{activeWeek})</h3>
            <textarea rows={5} placeholder="Cole a coluna de TAGs do Excel aqui..." value={batchPasteText} onChange={(e) => setBatchPasteText(e.target.value)}
              className="w-full bg-slate-50 border rounded-xl p-3 text-xs font-mono" />
            <input type="text" placeholder="Encarregado padrão (Opcional)" value={batchDefaultTeam} onChange={(e) => setBatchDefaultTeam(e.target.value)}
              className="w-full bg-slate-50 border rounded-xl px-3 py-2 text-xs" />
            {batchPasteText.trim() && (
              <div className="bg-slate-50 border rounded-xl p-2.5 text-xs space-y-1">
                <div className="font-extrabold text-emerald-700">✅ {batchParsedPreview.matched.length} na base (+{batchParsedPreview.totalAreaM2.toFixed(1)} m²)</div>
                {batchParsedPreview.newItems.length > 0 && (
                  <label className="flex items-center gap-2 font-bold text-blue-900">
                    <input type="checkbox" checked={includeNewInBatch} onChange={(e) => setIncludeNewInBatch(e.target.checked)} />
                    Incluir {batchParsedPreview.newItems.length} linha(s) nova(s) (HAD/HAC)
                  </label>
                )}
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={() => setShowBatchProgModal(false)} className="flex-1 py-2.5 rounded-xl bg-slate-100 text-xs font-bold">Cancelar</button>
              <button onClick={handleConfirmBatchSchedule} className="w-2/3 py-2.5 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs">Programar na Sem-{activeWeek}</button>
            </div>
          </div>
        </div>
      )}

      <nav className="fixed bottom-0 inset-x-0 bg-slate-900 text-slate-400 border-t border-slate-800 z-30">
        <div className="max-w-5xl mx-auto grid grid-cols-5">
          {[
            { id: 'campo', label: 'Campo', icon: HardHat },
            { id: 'prog', label: 'Prog. Sem.', icon: Calendar },
            { id: 'painel', label: 'Painel / PCP', icon: ClipboardList },
            { id: 'retrabalho', label: 'Retrabalho', icon: RotateCcw },
            { id: 'app', label: 'Equipes', icon: Smartphone },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 flex flex-col items-center gap-1 ${activeTab === tab.id ? 'text-amber-400 bg-slate-800/70' : ''}`}>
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
