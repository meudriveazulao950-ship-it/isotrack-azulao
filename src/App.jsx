import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search, CheckCircle2, Clock, AlertTriangle, Wifi, WifiOff,
  RefreshCw, UserCheck, HardHat, ClipboardList, RotateCcw,
  Smartphone, Download, Upload, ShieldAlert, ChevronRight,
  Layers, Filter, Send, Plus, Building2, Calendar, Award, Trash2,
  Ruler, BarChart3, Copy, Wrench, Hammer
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

// Pesos físicos das 3 etapas de isolamento térmico
const STAGE_WEIGHTS = {
  isol: 0.50, // 50% Montagem de Isolamento (Lã, Isotubo, Painel)
  fab: 0.20,  // 20% Fabricação da Funilaria na Oficina
  mont: 0.30, // 30% Aplicação / Montagem da Funilaria em Campo
};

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

// Helper: Desmembra a coluna DN para exportação Excel/CSV
function parseDNDetails(rawDn, rawTag = '') {
  const dnStr = String(rawDn || '').trim();
  const tagStr = String(rawTag || '').trim();
  const combined = `${dnStr} ${tagStr}`;

  if (!dnStr || dnStr === '-') {
    // Tenta extrair polegada da TAG se o DN vier vazio
    const tagInch = tagStr.match(/^(\d+(?:[.,/]\d+)?)\s*"/);
    return {
      dnOriginal: dnStr || '-',
      dnPolegada: tagInch ? `${tagInch[1]}"` : '-',
      espessuraMm: '-',
      revestimento: '-',
      especComplemento: '-',
    };
  }

  // 1. Polegada (ex: 6", 1 1/2", 14", 0.5", ou número puro de DN tipo 6 / 150)
  let dnPolegada = '-';
  const inchMatch = dnStr.match(/(\d+(?:\s+\d+\/\d+|[.,/]\d+)?)\s*(?:"|''|POL)/i);
  if (inchMatch) {
    dnPolegada = `${inchMatch[1].trim()}"`;
  } else {
    const firstToken = dnStr.split(/[-/xX\s]+/)[0];
    if (firstToken && /^\d+(?:[.,/]\d+)?$/.test(firstToken)) {
      dnPolegada = `${firstToken}"`;
    }
  }

  // 2. Espessura em mm (ex: 50mm, 75 mm, 100MM, ESP 60)
  let espessuraMm = '-';
  const mmMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*MM\b/i) || dnStr.match(/(?:ESP|E)[.:\s-]*(\d+(?:[.,]\d+)?)/i);
  if (mmMatch) {
    espessuraMm = `${mmMatch[1]} mm`;
  }

  // 3. Tipo de revestimento / material (AL, INOX, GALV, LÃ, ISOTUBO, PAINEL)
  let revestimento = '-';
  const matMatch = combined.match(/\b(INOX|ALUM[IÍ]NIO|AL|GALV(?:ANIZADO)?|L[ÃA]\s*DE\s*ROCHA|ISOTUBO|PAINEL|CALCIUM|SILICATO)\b/i);
  if (matMatch) {
    revestimento = matMatch[1].toUpperCase();
  }

  // 4. Restante / complemento limpo da string DN
  const parts = dnStr
    .split(/\s*[-/|;]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const especComplemento = parts.length > 1 ? parts.slice(1).join(' | ') : '-';

  return {
    dnOriginal: dnStr,
    dnPolegada,
    espessuraMm,
    revestimento,
    especComplemento,
  };
}

function hydrateInitialScope() {
  return rawScopeData.map((r) => {
    const comp = Number(r[8]) || 0;
    const pct = Number(r[11]) || 0;
    const initM = comp > 0 ? Number(((comp * pct) / 100).toFixed(2)) : 0;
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
      pct,
      isolM: initM,
      fabM: initM,
      montM: initM,
      isolPct: pct,
      fabPct: pct,
      montPct: pct,
      semProg: r[12] || '',
      updatedBy: 'Base Rev07 (09/12/26)',
      updatedAt: '09/12/2026',
      team: '',
      obs: '',
    };
  });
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

  // Scope items state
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

  // Field update modal (3 Stages in Linear Meters for TUB, or % for EQP)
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

  // Rework modal
  const [reworkItem, setReworkItem] = useState(null);
  const [reworkPct, setReworkPct] = useState(0);
  const [reworkReason, setReworkReason] = useState('');

  // Weekly scheduler search & Excel batch paste
  const [schedSearch, setSchedSearch] = useState('');
  const [schedArea, setSchedArea] = useState('TODAS');
  const [schedSubView, setSchedSubView] = useState('PROGRAMADAS'); // 'PROGRAMADAS' | 'RESUMO' | 'ADICIONAR'
  const [showBatchProgModal, setShowBatchProgModal] = useState(false);
  const [includeNewInBatch, setIncludeNewInBatch] = useState(true);
  const [exportDate, setExportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchPasteText, setBatchPasteText] = useState('');
  const [batchDefaultTeam, setBatchDefaultTeam] = useState('');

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

  // Real-time Firestore listener
  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(collection(db, 'isotrack_ute_azulao_items'), (snap) => {
      if (snap.empty) return;
      const cloudUpdates = {};
      snap.forEach((docSnap) => {
        cloudUpdates[docSnap.id] = docSnap.data();
      });
      setItems((prev) => {
        const existingIds = new Set(prev.map((it) => it.id));
        const merged = prev.map((it) =>
          cloudUpdates[it.id] ? { ...it, ...cloudUpdates[it.id] } : it
        );
        Object.entries(cloudUpdates).forEach(([docId, data]) => {
          if (!existingIds.has(docId) && data && data.tag) {
            merged.push({
              id: docId,
              tipoItem: data.tipoItem || 'TUB',
              tag: data.tag,
              iso: data.iso || '-',
              area: data.area || 'PROGRAMAÇÃO EXTRA',
              marco: data.marco || '-',
              pasta: data.pasta || '-',
              dn: data.dn || '-',
              comp: Number(data.comp) || 0,
              areaM2: Number(data.areaM2) || 0,
              mes: data.mes || '-',
              pct: Number(data.pct) || 0,
              isolM: Number(data.isolM) || 0,
              fabM: Number(data.fabM) || 0,
              montM: Number(data.montM) || 0,
              isolPct: Number(data.isolPct) || Number(data.pct) || 0,
              fabPct: Number(data.fabPct) || Number(data.pct) || 0,
              montPct: Number(data.montPct) || Number(data.pct) || 0,
              semProg: data.semProg || '',
              updatedBy: data.updatedBy || 'Nuvem Firebase',
              updatedAt: data.updatedAt || '-',
              team: data.team || '',
              obs: data.obs || '',
            });
          }
        });
        return merged;
      });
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

  // Consolidated Weekly Report
  const weeklySummary = useMemo(() => {
    const weekItems = items.filter((it) => String(it.semProg) === String(activeWeek));
    const byTeamMap = new Map();
    const byAreaMap = new Map();

    let totalCompM = 0;
    let execCompM = 0;
    let doneItems = 0;

    weekItems.forEach((it) => {
      const execArea = (it.areaM2 * it.pct) / 100;
      const c = Number(it.comp) || 0;
      totalCompM += c;
      execCompM += (c * it.pct) / 100;
      if (it.pct >= 100) doneItems += 1;

      const teamKey = it.team?.trim() || 'Sem Encarregado Definido';
      const tCur = byTeamMap.get(teamKey) || { name: teamKey, count: 0, done: 0, progM2: 0, execM2: 0, compM: 0 };
      tCur.count += 1;
      if (it.pct >= 100) tCur.done += 1;
      tCur.progM2 += it.areaM2;
      tCur.execM2 += execArea;
      tCur.compM += c;
      byTeamMap.set(teamKey, tCur);

      const areaKey = it.area || 'Sem Área';
      const aCur = byAreaMap.get(areaKey) || { name: areaKey, count: 0, done: 0, progM2: 0, execM2: 0 };
      aCur.count += 1;
      if (it.pct >= 100) aCur.done += 1;
      aCur.progM2 += it.areaM2;
      aCur.execM2 += execArea;
      byAreaMap.set(areaKey, aCur);
    });

    const byTeam = Array.from(byTeamMap.values()).sort((a, b) => b.progM2 - a.progM2);
    const byArea = Array.from(byAreaMap.values()).sort((a, b) => b.progM2 - a.progM2);

    return {
      totalItems: weekItems.length,
      doneItems,
      totalCompM,
      execCompM,
      byTeam,
      byArea,
    };
  }, [items, activeWeek]);

  const handleCopyWeeklyWhatsApp = () => {
    const lines = [
      `*PROGRAMAÇÃO SEMANAL ISOLAMENTO • SEM-${activeWeek}*`,
      `UTE Azulão 950 MW`,
      `• Total Programado: *${kpis.weekCount} itens* (${kpis.weekProgM2.toFixed(2)} m² | ${weeklySummary.totalCompM.toFixed(1)} m)`,
      `• Executado na Semana: *${kpis.weekExecM2.toFixed(2)} m²* (${kpis.weekAdherence.toFixed(1)}%)`,
      `• Concluídos 100%: *${weeklySummary.doneItems} / ${weeklySummary.totalItems}*`,
      ``,
      `*Por Frente / Encarregado:*`,
      ...weeklySummary.byTeam.map((t) => {
        const p = t.progM2 > 0 ? (t.execM2 / t.progM2) * 100 : 0;
        return `- ${t.name}: ${t.count} linhas | ${t.progM2.toFixed(1)} m² (${p.toFixed(0)}% exec.)`;
      }),
    ];
    navigator.clipboard?.writeText(lines.join('\n'));
    showToast('📋 Resumo da semana copiado para colar no WhatsApp!');
  };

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

  // Open Field Modal initializing the 3 stages
  const openFieldModal = (item) => {
    if (!user?.canEdit) {
      showToast('Perfil Gerência possui acesso somente leitura.');
      return;
    }
    setSelectedItem(item);
    const totalComp = Number(item.comp) || 0;

    // Recupera valores das 3 etapas se já existirem, ou inicializa proporcional ao pct atual
    const iPct = item.isolPct !== undefined ? Number(item.isolPct) : Number(item.pct) || 0;
    const fPct = item.fabPct !== undefined ? Number(item.fabPct) : Number(item.pct) || 0;
    const mPct = item.montPct !== undefined ? Number(item.montPct) : Number(item.pct) || 0;

    setIsolPctInput(iPct);
    setFabPctInput(fPct);
    setMontPctInput(mPct);

    if (totalComp > 0) {
      const iM = item.isolM !== undefined ? Number(item.isolM) : (totalComp * iPct) / 100;
      const fM = item.fabM !== undefined ? Number(item.fabM) : (totalComp * fPct) / 100;
      const mM = item.montM !== undefined ? Number(item.montM) : (totalComp * mPct) / 100;
      setIsolMetersInput(iM.toFixed(2));
      setFabMetersInput(fM.toFixed(2));
      setMontMetersInput(mM.toFixed(2));
    } else {
      setIsolMetersInput('0');
      setFabMetersInput('0');
      setMontMetersInput('0');
    }

    setTeamInput(item.team || user.name);
    setObsInput(item.obs || '');
  };

  // Real-time calculation of the 3 stages
  const modalCalc = useMemo(() => {
    if (!selectedItem) {
      return {
        hasLinear: false,
        totalComp: 0,
        isolPct: 0,
        fabPct: 0,
        montPct: 0,
        isolM: 0,
        fabM: 0,
        montM: 0,
        weightedPct: 0,
        equivMeters: 0,
        execM2: 0,
      };
    }

    const totalComp = Number(selectedItem.comp) || 0;
    const hasLinear = totalComp > 0;

    let isolPct = 0;
    let fabPct = 0;
    let montPct = 0;
    let isolM = 0;
    let fabM = 0;
    let montM = 0;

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

    const rawWeighted =
      isolPct * STAGE_WEIGHTS.isol +
      fabPct * STAGE_WEIGHTS.fab +
      montPct * STAGE_WEIGHTS.mont;

    const weightedPct = Math.min(100, Math.round(rawWeighted * 10) / 10);
    const equivMeters = hasLinear ? (totalComp * weightedPct) / 100 : 0;
    const execM2 = (selectedItem.areaM2 * weightedPct) / 100;

    return {
      hasLinear,
      totalComp,
      isolPct,
      fabPct,
      montPct,
      isolM,
      fabM,
      montM,
      weightedPct,
      equivMeters,
      execM2,
    };
  }, [selectedItem, isolMetersInput, fabMetersInput, montMetersInput, isolPctInput, fabPctInput, montPctInput]);

  // Confirm Field Update (Offline or Online)
  const handleConfirmFieldUpdate = async () => {
    if (!selectedItem) return;
    const clampedPct = modalCalc.weightedPct;
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const logId = `LOG-${Date.now()}`;

    const stageSummaryNote = modalCalc.hasLinear
      ? `Isol: ${modalCalc.isolM.toFixed(1)}m | Fab.Ofic: ${modalCalc.fabM.toFixed(1)}m | Mont.Fun: ${modalCalc.montM.toFixed(1)}m (de ${modalCalc.totalComp.toFixed(1)}m)`
      : `Isol: ${modalCalc.isolPct.toFixed(0)}% | Fab.Ofic: ${modalCalc.fabPct.toFixed(0)}% | Mont.Fun: ${modalCalc.montPct.toFixed(0)}%`;

    const cleanUserObs = obsInput.replace(/Isol:\s*[\d.,]+(?:m|%).*$/, '').trim();
    const finalObs = [cleanUserObs, stageSummaryNote].filter(Boolean).join(' • ');

    const payload = {
      pct: clampedPct,
      isolM: Number(modalCalc.isolM.toFixed(2)),
      fabM: Number(modalCalc.fabM.toFixed(2)),
      montM: Number(modalCalc.montM.toFixed(2)),
      isolPct: Number(modalCalc.isolPct.toFixed(1)),
      fabPct: Number(modalCalc.fabPct.toFixed(1)),
      montPct: Number(modalCalc.montPct.toFixed(1)),
      team: teamInput.trim() || user.name,
      obs: finalObs,
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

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
      showToast(`✅ Avanço de ${clampedPct}% (${modalCalc.equivMeters.toFixed(1)}m equiv.) confirmado!`);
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
    const comp = Number(reworkItem.comp) || 0;
    const adjM = comp > 0 ? Number(((comp * clampedPct) / 100).toFixed(2)) : 0;

    const payload = {
      pct: clampedPct,
      isolM: adjM,
      fabM: adjM,
      montM: adjM,
      isolPct: clampedPct,
      fabPct: clampedPct,
      montPct: clampedPct,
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

  // Real-time parser for Excel Copy & Paste
  const batchParsedPreview = useMemo(() => {
    const rawLines = batchPasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (rawLines.length === 0) {
      return { matched: [], newItems: [], totalAreaM2: 0 };
    }

    const norm = (s) =>
      String(s || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');

    const getBase = (s) => norm(String(s || '').split('_')[0]);

    const preparedItems = items.map((it) => ({
      it,
      nt: norm(it.tag),
      bt: getBase(it.tag),
      ni: norm(it.iso),
    }));

    const matchedMap = new Map();
    const newItemsMap = new Map();

    rawLines.forEach((line) => {
      const parts = line.includes('\t')
        ? line.split('\t').map((p) => p.trim())
        : line.includes(';')
        ? line.split(';').map((p) => p.trim())
        : [line.trim()];

      const rawKey = parts[0] || '';
      const rowTeam = parts[1] || '';
      const rowArea = parts[2] || 'PROGRAMAÇÃO SEMANAL (EXTRA)';
      const rowNum = Number(String(parts[3] || '').replace(',', '.')) || 0;

      const nKey = norm(rawKey);
      const bKey = getBase(rawKey);

      if (!nKey || ['TAG', 'LINHA', 'TAGLINHA', 'TAGLINHAEQUIP', 'ISOMETRICO'].includes(nKey)) {
        return;
      }

      let hits = preparedItems
        .filter((p) => p.nt === nKey || (p.ni && p.ni !== '-' && p.ni === nKey))
        .map((p) => p.it);

      if (hits.length === 0 && nKey.length >= 6) {
        hits = preparedItems
          .filter((p) => p.nt.includes(nKey) || nKey.includes(p.nt))
          .map((p) => p.it);
      }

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
        const cleanTag = rawKey.toUpperCase().trim();
        newItemsMap.set(nKey, {
          id: `EXT-${nKey}`,
          tipoItem: 'TUB',
          tag: cleanTag,
          iso: cleanTag,
          area: rowArea.toUpperCase(),
          marco: 'PROG. SEMANAL',
          pasta: '-',
          dn: '-',
          comp: rowNum,
          areaM2: rowNum,
          mes: '-',
          pct: 0,
          isolM: 0,
          fabM: 0,
          montM: 0,
          isolPct: 0,
          fabPct: 0,
          montPct: 0,
          semProg: String(activeWeek),
          team: rowTeam || batchDefaultTeam.trim(),
          obs: 'Incluída via Programação Semanal',
          updatedBy: `${user?.name || 'Planejamento'} (${user?.roleLabel || 'PCP'})`,
          updatedAt: new Date().toLocaleDateString('pt-BR'),
        });
      }
    });

    const matched = Array.from(matchedMap.values());
    const newItems = Array.from(newItemsMap.values());
    const totalAreaM2 =
      matched.reduce((acc, m) => acc + (Number(m.item.areaM2) || 0), 0) +
      (includeNewInBatch ? newItems.reduce((acc, n) => acc + (Number(n.areaM2) || 0), 0) : 0);

    return { matched, newItems, totalAreaM2 };
  }, [batchPasteText, batchDefaultTeam, items, includeNewInBatch, activeWeek, user]);

  const handleConfirmBatchSchedule = async () => {
    if (!user?.canSchedule) {
      showToast('Apenas Supervisor, Coordenador, Planejamento ou Engenheiro podem programar a semana.');
      return;
    }
    const { matched, newItems } = batchParsedPreview;
    const newToInsert = includeNewInBatch ? newItems : [];

    if (matched.length === 0 && newToInsert.length === 0) {
      showToast('⚠️ Nenhuma TAG válida encontrada no texto colado.');
      return;
    }

    const updatesById = new Map();
    matched.forEach(({ item, teamOverride }) => {
      const payload = { semProg: String(activeWeek) };
      if (teamOverride) payload.team = teamOverride;
      updatesById.set(item.id, payload);
    });

    setItems((prev) => {
      const existingIds = new Set(prev.map((it) => it.id));
      const updated = prev.map((it) =>
        updatesById.has(it.id) ? { ...it, ...updatesById.get(it.id) } : it
      );
      const filteredNew = newToInsert.filter((n) => !existingIds.has(n.id));
      return [...filteredNew, ...updated];
    });

    const allWriteEntries = [
      ...Array.from(updatesById.entries()),
      ...newToInsert.map((n) => [n.id, n]),
    ];

    if (effectiveOnline && db) {
      try {
        for (let i = 0; i < allWriteEntries.length; i += 400) {
          const batch = writeBatch(db);
          allWriteEntries.slice(i, i + 400).forEach(([itemId, payload]) => {
            batch.set(doc(db, 'isotrack_ute_azulao_items', itemId), payload, { merge: true });
          });
          await batch.commit();
        }
      } catch (err) {
        console.error('Erro ao gravar programação em lote no Firestore:', err);
        const queued = allWriteEntries.map(([itemId, payload]) => ({
          logId: `PRG-${Date.now()}-${itemId}`,
          itemId,
          payload,
        }));
        setPendingQueue((prev) => [...prev, ...queued]);
      }
    } else if (!effectiveOnline) {
      const queued = allWriteEntries.map(([itemId, payload]) => ({
        logId: `PRG-${Date.now()}-${itemId}`,
        itemId,
        payload,
      }));
      setPendingQueue((prev) => [...prev, ...queued]);
    }

    const totalAdded = matched.length + newToInsert.length;
    showToast(`✅ ${totalAdded} item(ns) programado(s) na Sem-${activeWeek}!`);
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

  // 1) Exportar Avanços do Dia (RDO Diário com DN desmembrado e 3 etapas)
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
      'PASTA_STH', 'DN_ORIGINAL', 'DN_POLEGADA', 'ESPESSURA_MM', 'TIPO_REVESTIMENTO', 'ESPEC_COMPLEMENTO',
      'COMP_TOTAL_M', 'ISOLAMENTO_M', 'ISOLAMENTO_PCT', 'FAB_FUNILARIA_M', 'FAB_FUNILARIA_PCT',
      'MONT_FUNILARIA_M', 'MONT_FUNILARIA_PCT', 'COMP_EQUIV_EXEC_M',
      'AREA_PREVISTA_M2', 'AVANCO_ANTERIOR_PCT', 'AVANCO_ATUAL_PCT',
      'PRODUCAO_DIA_M2', 'ACUMULADO_M2', 'SALDO_M2',
      'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];

    const rows = dailyItems.map((it) => {
      const dnInfo = parseDNDetails(it.dn, it.tag);
      const oldP = prevPctMap.has(it.id) ? prevPctMap.get(it.id) : 0;
      const deltaPct = Math.max(0, it.pct - oldP);
      const prodDiaM2 = ((it.areaM2 * deltaPct) / 100).toFixed(2);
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
        targetBrDate, it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`,
        `"${it.pasta}"`, `"${dnInfo.dnOriginal}"`, `"${dnInfo.dnPolegada}"`, `"${dnInfo.espessuraMm}"`,
        `"${dnInfo.revestimento}"`, `"${dnInfo.especComplemento}"`,
        compTot.toFixed(2), isolM.toFixed(2), isolPct.toFixed(1), fabM.toFixed(2), fabPct.toFixed(1),
        montM.toFixed(2), montPct.toFixed(1), compExec,
        it.areaM2.toFixed(2), oldP, it.pct, prodDiaM2, exec, saldo, it.semProg,
        `"${it.team}"`, `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });

    downloadCSVFile(header, rows, `IsoTrack_RDO_Dia_${dd}-${mm}-${yyyy}.csv`);
    showToast(`📅 Planilha do dia ${targetBrDate} exportada (${dailyItems.length} itens)!`);
  };

  // 2) Exportar Avanços da Semana Ativa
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
      'AREA', 'PASTA_STH', 'DN_ORIGINAL', 'DN_POLEGADA', 'ESPESSURA_MM', 'TIPO_REVESTIMENTO', 'ESPEC_COMPLEMENTO',
      'COMP_TOTAL_M', 'ISOLAMENTO_M', 'ISOLAMENTO_PCT', 'FAB_FUNILARIA_M', 'FAB_FUNILARIA_PCT',
      'MONT_FUNILARIA_M', 'MONT_FUNILARIA_PCT', 'COMP_EQUIV_EXEC_M',
      'AREA_PREVISTA_M2', 'AVANCO_PCT', 'AREA_EXECUTADA_M2', 'SALDO_M2',
      'STATUS', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];

    const rows = weeklyItems.map((it) => {
      const dnInfo = parseDNDetails(it.dn, it.tag);
      const inProg = String(it.semProg) === String(activeWeek);
      const origem = inProg ? `PROG. SEM-${activeWeek}` : 'EXTRA SEMANA';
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
      const status = it.pct >= 100 ? 'CONCLUÍDO' : it.pct > 0 ? 'EM ANDAMENTO' : 'PENDENTE';

      return [
        `Sem-${activeWeek}`, origem, it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`,
        `"${it.area}"`, `"${it.pasta}"`, `"${dnInfo.dnOriginal}"`, `"${dnInfo.dnPolegada}"`,
        `"${dnInfo.espessuraMm}"`, `"${dnInfo.revestimento}"`, `"${dnInfo.especComplemento}"`,
        compTot.toFixed(2), isolM.toFixed(2), isolPct.toFixed(1), fabM.toFixed(2), fabPct.toFixed(1),
        montM.toFixed(2), montPct.toFixed(1), compExec,
        it.areaM2.toFixed(2), it.pct, exec, saldo, status, `"${it.team}"`,
        `"${it.updatedBy}"`, `"${it.updatedAt}"`, `"${it.obs}"`
      ].join(';');
    });

    downloadCSVFile(header, rows, `IsoTrack_Sem-${activeWeek}_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast(`📆 Planilha da Sem-${activeWeek} exportada (${weeklyItems.length} itens)!`);
  };

  // 3) Exportar Base Completa
  const handleExportCSV = () => {
    const header = [
      'ID', 'TIPO', 'TAG_LINHA_EQUIP', 'ISOMETRICO_DOC', 'AREA', 'MARCO',
      'PASTA_STH', 'DN_ORIGINAL', 'DN_POLEGADA', 'ESPESSURA_MM', 'TIPO_REVESTIMENTO', 'ESPEC_COMPLEMENTO',
      'COMP_M', 'ISOLAMENTO_M', 'ISOLAMENTO_PCT', 'FAB_FUNILARIA_M', 'FAB_FUNILARIA_PCT',
      'MONT_FUNILARIA_M', 'MONT_FUNILARIA_PCT', 'COMP_EQUIV_EXEC_M',
      'AREA_PREVISTA_M2', 'AVANCO_PCT', 'AREA_EXECUTADA_M2', 'SALDO_M2',
      'SEMANA_PROG', 'EQUIPE', 'ATUALIZADO_POR', 'DATA_HORA', 'OBS'
    ];
    const rows = items.map((it) => {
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
        it.id, it.tipoItem, `"${it.tag}"`, `"${it.iso}"`, `"${it.area}"`,
        `"${it.marco}"`, `"${it.pasta}"`, `"${dnInfo.dnOriginal}"`, `"${dnInfo.dnPolegada}"`,
        `"${dnInfo.espessuraMm}"`, `"${dnInfo.revestimento}"`, `"${dnInfo.especComplemento}"`,
        compTot.toFixed(2), isolM.toFixed(2), isolPct.toFixed(1), fabM.toFixed(2), fabPct.toFixed(1),
        montM.toFixed(2), montPct.toFixed(1), compExec,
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
            Controle de Isolamento Térmico Industrial (<strong>{items.length.toLocaleString('pt-BR')} itens</strong> = <strong>{kpis.totalM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</strong>). Selecione seu perfil de acesso para iniciar:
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
                  <option value="TODOS">Tipo: Tubulação + Equip. ({items.length})</option>
                  <option value="TUB">Somente Tubulação ({kpis.tubCount})</option>
                  <option value="EQP">Somente Equipamentos ({kpis.eqpCount})</option>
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
                const compM = Number(item.comp) || 0;
                const execM = (compM * item.pct) / 100;
                const isolM = item.isolM !== undefined ? Number(item.isolM) : execM;
                const fabM = item.fabM !== undefined ? Number(item.fabM) : execM;
                const montM = item.montM !== undefined ? Number(item.montM) : execM;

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
                        <div className="text-[11px] font-bold text-slate-700 mt-1">{item.areaM2.toFixed(2)} m²</div>
                        {compM > 0 && (
                          <div className="text-[10px] font-semibold text-slate-500">
                            {execM.toFixed(1)} / {compM.toFixed(1)} m
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 3-Stage Mini Indicators when started */}
                    {compM > 0 && item.pct > 0 && (
                      <div className="grid grid-cols-3 gap-1.5 mt-2 text-[10px] font-semibold">
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700 truncate">
                          Isol: <strong>{isolM.toFixed(1)}m</strong>
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700 truncate">
                          Fab: <strong>{fabM.toFixed(1)}m</strong>
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700 truncate">
                          Mont: <strong>{montM.toFixed(1)}m</strong>
                        </div>
                      </div>
                    )}

                    {/* Progress bar */}
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mt-2">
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
                    <p className="text-xs text-slate-500">Acompanhe as linhas programadas da semana, veja o resumo por frente ou adicione novas.</p>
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
                    <span className="text-[10px] text-slate-400 block">{kpis.weekCount} itens • {weeklySummary.totalCompM.toFixed(0)} m</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Realizado na Semana</span>
                    <span className="text-sm font-black text-emerald-700">{kpis.weekExecM2.toFixed(1)} m²</span>
                    <span className="text-[10px] text-slate-400 block">{weeklySummary.execCompM.toFixed(0)} m lineares</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Aderência Semanal</span>
                    <span className="text-sm font-black text-amber-600">{kpis.weekAdherence.toFixed(1)}%</span>
                    <span className="text-[10px] text-slate-400 block">{weeklySummary.doneItems} concluídos</span>
                  </div>
                </div>

                {/* Sub-tabs */}
                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setSchedSubView('PROGRAMADAS')}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 ${
                      schedSubView === 'PROGRAMADAS'
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5 shrink-0" /> Linhas ({kpis.weekCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedSubView('RESUMO')}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 ${
                      schedSubView === 'RESUMO'
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5 shrink-0" /> Resumo Sem.
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchedSubView('ADICIONAR')}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 ${
                      schedSubView === 'ADICIONAR'
                        ? 'bg-slate-900 text-amber-400 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" /> + Incluir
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
                {schedSubView !== 'RESUMO' && (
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
                )}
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
                        Use o botão <strong>"Colar Programação do Excel (Lote)"</strong> acima ou clique em <strong>"+ Incluir"</strong>.
                      </p>
                    </div>
                  ) : (
                    scheduledList.map((it) => {
                      const isDone = it.pct >= 100;
                      const compM = Number(it.comp) || 0;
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
                              {it.area} • <strong>{it.areaM2.toFixed(2)} m²</strong>
                              {compM > 0 ? ` • ${compM.toFixed(1)} m` : ''} • ISO: {it.iso}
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

              {/* SUB-ABA B: RESUMO CONSOLIDADO DA SEMANA */}
              {schedSubView === 'RESUMO' && (
                <div className="space-y-3">
                  <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="font-extrabold text-sm text-slate-900">Consolidado por Encarregado / Frente (Sem-{activeWeek})</h3>
                        <p className="text-[11px] text-slate-500">Distribuição de carga e acompanhamento semanal por equipe.</p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyWeeklyWhatsApp}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copiar p/ WhatsApp
                      </button>
                    </div>

                    {weeklySummary.byTeam.length === 0 ? (
                      <p className="text-xs text-slate-400 py-4 text-center">Nenhuma linha programada nesta semana ainda.</p>
                    ) : (
                      <div className="space-y-2">
                        {weeklySummary.byTeam.map((t) => {
                          const pctTeam = t.progM2 > 0 ? (t.execM2 / t.progM2) * 100 : 0;
                          return (
                            <div key={t.name} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-extrabold text-slate-900">{t.name}</span>
                                <span className="font-black text-amber-700">{pctTeam.toFixed(1)}%</span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-600">
                                <span>{t.count} itens ({t.done} concluídos)</span>
                                <span>
                                  <strong>{t.execM2.toFixed(1)}</strong> / {t.progM2.toFixed(1)} m²
                                  {t.compM > 0 ? ` (${t.compM.toFixed(0)} m)` : ''}
                                </span>
                              </div>
                              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                                <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.min(100, pctTeam)}%` }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
                    <h3 className="font-extrabold text-sm text-slate-900">Consolidado por Área / Sistema (Sem-{activeWeek})</h3>
                    {weeklySummary.byArea.length === 0 ? (
                      <p className="text-xs text-slate-400 py-3 text-center">Sem dados para exibir.</p>
                    ) : (
                      <div className="space-y-2">
                        {weeklySummary.byArea.map((a) => {
                          const pctArea = a.progM2 > 0 ? (a.execM2 / a.progM2) * 100 : 0;
                          return (
                            <div key={a.name} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className="font-bold text-slate-800 block truncate">{a.name}</span>
                                <span className="text-[11px] text-slate-500">{a.count} itens • {a.execM2.toFixed(1)} / {a.progM2.toFixed(1)} m²</span>
                              </div>
                              <span className="font-black text-slate-900 bg-white border border-slate-200 px-2.5 py-1 rounded-lg shrink-0">
                                {pctArea.toFixed(0)}%
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SUB-ABA C: INCLUIR LINHAS MANUALMENTE DA BASE */}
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
                  <p className="text-xs text-slate-500">Inclui colunas das 3 etapas em metro linear e DN desmembrado (Polegada, Espessura, Revestimento).</p>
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
                Abra o link enviado no WhatsApp enquanto estiver na área com Wi-Fi/4G do canteiro para carregar todas as <strong>{items.length.toLocaleString('pt-BR')} linhas e equipamentos</strong>. Depois, adicione à tela inicial:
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

      {/* ==================== FIELD UPDATE MODAL (3 STAGES IN LINEAR METERS) ==================== */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border border-slate-200 space-y-3 my-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                  {selectedItem.tipoItem === 'EQP' ? 'Equipamento Mecânico' : `Tubulação • Ø ${selectedItem.dn}`}
                </span>
                <h3 className="font-black text-sm sm:text-base text-slate-900 mt-1 break-all">{selectedItem.tag}</h3>
                <p className="text-[11px] text-slate-500">
                  {selectedItem.area} • Área: <strong>{selectedItem.areaM2.toFixed(2)} m²</strong>
                  {modalCalc.hasLinear ? ` • Comp. Total: ${modalCalc.totalComp.toFixed(2)} m` : ''}
                </p>
              </div>

              {modalCalc.hasLinear && (
                <button
                  type="button"
                  onClick={() => {
                    const maxStr = modalCalc.totalComp.toFixed(2);
                    setIsolMetersInput(maxStr);
                    setFabMetersInput(maxStr);
                    setMontMetersInput(maxStr);
                  }}
                  className="bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-extrabold text-[10px] px-2.5 py-1.5 rounded-lg shrink-0 transition"
                >
                  Concluir 100%
                </button>
              )}
            </div>

            {/* 3 STAGES BLOCKS */}
            <div className="space-y-2">
              {/* STAGE 1: MONTAGEM ISOLAMENTO */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    1. Montagem Isolamento (Lã, Isotubo, Painel)
                  </span>
                  <span className="text-[10px] font-bold bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">
                    Peso 50%
                  </span>
                </div>

                {modalCalc.hasLinear ? (
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max={modalCalc.totalComp}
                        value={isolMetersInput}
                        onChange={(e) => setIsolMetersInput(e.target.value)}
                        className="w-full bg-white border border-slate-300 rounded-lg pl-3 pr-8 py-1.5 text-sm font-black text-slate-900 focus:outline-none focus:border-amber-500"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">m</span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                      de {modalCalc.totalComp.toFixed(1)}m
                    </span>
                    <span className="w-12 text-right text-xs font-black text-amber-700 shrink-0">
                      {modalCalc.isolPct.toFixed(0)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsolMetersInput(modalCalc.totalComp.toFixed(2))}
                      className="text-[10px] font-extrabold bg-slate-900 text-amber-400 px-2 py-1.5 rounded-lg shrink-0"
                    >
                      100%
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {[0, 50, 100].map((v) => (
                      <button
                        type="button"
                        key={v}
                        onClick={() => setIsolPctInput(v)}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-extrabold border ${
                          Number(isolPctInput) === v ? 'bg-amber-500 border-amber-600 text-slate-950' : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        {v}%
                      </button>
                    ))}
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={isolPctInput}
                      onChange={(e) => setIsolPctInput(e.target.value)}
                      className="w-16 bg-white border border-slate-300 rounded-lg py-1.5 text-xs font-black text-center"
                    />
                  </div>
                )}
              </div>

              {/* STAGE 2: FABRICAÇÃO FUNILARIA NA OFICINA */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    2. Fabricação Funilaria (Oficina)
                  </span>
                  <span className="text-[10px] font-bold bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">
                    Peso 20%
                  </span>
                </div>

                {modalCalc.hasLinear ? (
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max={modalCalc.totalComp}
                        value={fabMetersInput}
                        onChange={(e) => setFabMetersInput(e.target.value)}
                        className="w-full bg-white border border-slate-300 rounded-lg pl-3 pr-8 py-1.5 text-sm font-black text-slate-900 focus:outline-none focus:border-amber-500"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">m</span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                      de {modalCalc.totalComp.toFixed(1)}m
                    </span>
                    <span className="w-12 text-right text-xs font-black text-blue-700 shrink-0">
                      {modalCalc.fabPct.toFixed(0)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setFabMetersInput(modalCalc.totalComp.toFixed(2))}
                      className="text-[10px] font-extrabold bg-slate-900 text-amber-400 px-2 py-1.5 rounded-lg shrink-0"
                    >
                      100%
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap
