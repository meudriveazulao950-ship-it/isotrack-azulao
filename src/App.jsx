import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, CheckCircle2, Wifi, WifiOff, HardHat, ClipboardList,
  RotateCcw, Smartphone, Download, ChevronRight, Layers, Plus,
  Calendar, Trash2, BarChart3, Copy, Clock, History, Paintbrush,
  AlertTriangle, Users, SlidersHorizontal, ArrowLeftRight, FileSpreadsheet
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import {
  getFirestore, collection, doc, onSnapshot, setDoc,
  writeBatch, enableIndexedDbPersistence
} from 'firebase/firestore';
import rawScopeData from './scopeData.json';
import { firebaseConfig } from './firebaseConfig';
import Maquete3D from './Maquete3D.jsx';
// Carregador dinâmico de SheetJS (XLSX) via CDN em tempo de execução (evita erro de build no Vite/Vercel)
async function getXLSX() {
  if (window.XLSX) return window.XLSX;
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    script.onload = () => resolve(window.XLSX);
    script.onerror = () => reject(new Error('Falha ao carregar biblioteca Excel'));
    document.head.appendChild(script);
  });
}

let db = null;
const isFirebaseConfigured = firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('COLE_SUA');

if (isFirebaseConfigured) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    enableIndexedDbPersistence(db).catch(() => {});
  } catch (e) {
    console.error('Firebase init error:', e);
  }
}

const STAGE_WEIGHTS = { isol: 0.60, mont: 0.40 };

const ROLES = [
  { id: 'encarregado', label: 'Encarregado de Campo', desc: 'Apontamento diário de linhas e equipamentos', canEdit: true, canSchedule: false, canRework: false },
  { id: 'supervisor', label: 'Supervisor de Campo', desc: 'Conferência de frentes, apontamento e validação', canEdit: true, canSchedule: true, canRework: true },
  { id: 'coordenador', label: 'Coordenador de Campo', desc: 'Gestão de frentes, programação semanal e retrabalho', canEdit: true, canSchedule: true, canRework: true },
  { id: 'planejamento', label: 'Planejamento & Controle (PCP)', desc: 'Curva S, Dashboard KPIs, programação semanal e exportação Excel', canEdit: true, canSchedule: true, canRework: true },
  { id: 'engenheiro', label: 'Engenheiro', desc: 'Gestão técnica, auditoria, programação e indicadores', canEdit: true, canSchedule: true, canRework: true },
  { id: 'gerencia', label: 'Gerência', desc: 'Visão executiva consolidada por pacote EAP e KPIs', canEdit: false, canSchedule: false, canRework: false },
];

const EAP_PACKAGES = [
  { cod: '1.0', nome: 'CALDEIRA DE RECUPERAÇÃO (HRSG #21)', short: 'Caldeira HRSG #21', match: ['HRSG'] },
  { cod: '2.0', nome: 'TURBINA A GÁS #11 (GTG #11)', short: 'Turbina GTG #11', match: ['GTG#11', 'GTG #11'] },
  { cod: '3.0', nome: 'TURBINA A GÁS #21 (GTG #21)', short: 'Turbina GTG #21', match: ['GTG#21', 'GTG #21'] },
  { cod: '4.0', nome: 'TURBINA A VAPOR (STG #20)', short: 'Turbina STG #20', match: ['STG#20', 'STG #20'] },
  { cod: '5.0', nome: 'PIPE RACKS & INTERLIGAÇÕES (ÁREAS 05 / 11)', short: 'Pipe Racks', match: ['PIPE RACK', 'ÁREA 05', 'ÁREA 11'] },
  { cod: '6.0', nome: 'SISTEMAS AUXILIARES & BOP (ÁREAS 01 / 02 / 12–15)', short: 'Auxiliares & BOP', match: ['BOP', 'TORRE', 'PRÉDIO', 'PORTARIA', 'SALA DE CONTROLE', 'DEFINIR'] },
];

const DEFAULT_FOREMEN = [
  'Encarregado 01 — Caldeira HRSG #21',
  'Encarregado 02 — Turbina STG #20',
  'Encarregado 03 — Turbinas GTG #11 / #21',
  'Encarregado 04 — Pipe Racks & BOP',
];

const CHART_COLORS = ['#10b981', '#f97316', '#0ea5e9', '#14b8a6', '#eab308', '#6366f1'];

const fmtNum = (n, dec = 2) =>
  Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec });

function sanitizeCsvText(val) {
  return String(val ?? '')
    .replace(/"/g, ' pol')
    .replace(/[\r\n;]+/g, ' ')
    .trim();
}

function parseDNDetails(rawDn, rawTag = '') {
  const dnStr = String(rawDn || '').trim();
  const tagStr = String(rawTag || '').trim();
  const combined = `${dnStr} ${tagStr}`;

  if (!dnStr || dnStr === '-') {
    const tagInch = tagStr.match(/^(\d+(?:[.,/]\d+)?)\s*"/);
    return {
      dnOriginal: sanitizeCsvText(dnStr || '-'),
      dnPolegada: tagInch ? `${tagInch[1]} pol` : '-',
      espessuraMm: '-',
      revestimento: '-',
      especComplemento: '-',
    };
  }

  let dnPolegada = '-';
  const inchMatch = dnStr.match(/(\d+(?:\s+\d+\/\d+|[.,/]\d+)?)\s*(?:"|''|POL)/i);
  if (inchMatch) {
    dnPolegada = `${inchMatch[1].trim()} pol`;
  } else {
    const firstToken = dnStr.split(/[-/xX\s]+/)[0];
    if (firstToken && /^\d+(?:[.,/]\d+)?$/.test(firstToken)) dnPolegada = `${firstToken} pol`;
  }

  const mmMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*MM\b/i) || dnStr.match(/(?:ESP|E)[.:\s-]*(\d+(?:[.,]\d+)?)/i);
  const espessuraMm = mmMatch ? `${mmMatch[1]} mm` : '-';

  const matMatch = combined.match(/\b(INOX|ALUM[IÍ]NIO|AL|GALV(?:ANIZADO)?|L[ÃA]\s*DE\s*ROCHA|ISOTUBO|PAINEL|CALCIUM|SILICATO)\b/i);
  const revestimento = matMatch ? matMatch[1].toUpperCase() : '-';

  const parts = dnStr.split(/\s*[-/|;]\s*/).map((p) => p.trim()).filter(Boolean);
  const especComplemento = parts.length > 1 ? sanitizeCsvText(parts.slice(1).join(' | ')) : '-';

  return {
    dnOriginal: sanitizeCsvText(dnStr),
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
      tipoItem: r[1],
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
      montM: initM,
      isolPct: pct,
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
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('isotrack_user_v3')); } catch { return null; }
  });
  const [loginRole, setLoginRole] = useState('encarregado');
  const [loginName, setLoginName] = useState('');
  const [loginForeman, setLoginForeman] = useState(DEFAULT_FOREMEN[0]);
  const [foremenList, setForemenList] = useState(() => {
    try { return JSON.parse(localStorage.getItem('isotrack_foremen')) || DEFAULT_FOREMEN; } catch { return DEFAULT_FOREMEN; }
  });
  const [newForemanName, setNewForemanName] = useState('');

  const [items, setItems] = useState(() => {
    try {
      const c = JSON.parse(localStorage.getItem('isotrack_items_v3'));
      if (Array.isArray(c) && c.length > 0) return c;
    } catch {}
    return hydrateInitialScope();
  });

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const effectiveOnline = isOnline && !simulatedOffline;

  const [pendingQueue, setPendingQueue] = useState(() => {
    try { return JSON.parse(localStorage.getItem('isotrack_queue_v3')) || []; } catch { return []; }
  });

  const [auditLogs, setAuditLogs] = useState(() => {
    try { return JSON.parse(localStorage.getItem('isotrack_logs_v3')) || []; } catch { return []; }
  });

  const [activeTab, setActiveTab] = useState('campo');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('TODOS');
  const [filterArea, setFilterArea] = useState('TODAS');
  const [filterStatus, setFilterStatus] = useState('PENDENTES');
 const [activeWeek, setActiveWeek] = useState(() => {
    const saved = localStorage.getItem('isotrack_activeWeek');
    if (saved) return saved;
    const now = new Date();
    const diffDays = Math.floor((now - new Date(2024, 2, 4)) / 86400000);
    return diffDays >= 0 ? String(Math.floor(diffDays / 7) + 1) : '146';
  });

  useEffect(() => {
    localStorage.setItem('isotrack_activeWeek', String(activeWeek));
  }, [activeWeek]);
  const [visibleLimit, setVisibleLimit] = useState(50);

  // Modal de Lançamento Híbrido (Metros `m` <-> Porcentagem `%` Manual)
  const [selectedItem, setSelectedItem] = useState(null);
  const [isolMetersInput, setIsolMetersInput] = useState('0');
  const [montMetersInput, setMontMetersInput] = useState('0');
  const [isolPctInput, setIsolPctInput] = useState('0');
  const [montPctInput, setMontPctInput] = useState('0');
  const [teamInput, setTeamInput] = useState('');
  const [obsInput, setObsInput] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Filtro da aba Histórico Multi-Dia
  const [histSearch, setHistSearch] = useState('');
  const [histProfileFilter, setHistProfileFilter] = useState('TODOS');

  // Retrabalho
  const [reworkItem, setReworkItem] = useState(null);
  const [reworkPct, setReworkPct] = useState(0);
  const [reworkReason, setReworkReason] = useState('');

  // Programação Semanal
  const [schedSearch, setSchedSearch] = useState('');
  const [schedArea, setSchedArea] = useState('TODAS');
  const [schedSubView, setSchedSubView] = useState('PROGRAMADAS');
  const [expandedTeam, setExpandedTeam] = useState(null);
  const [showBatchProgModal, setShowBatchProgModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [includeNewInBatch, setIncludeNewInBatch] = useState(true);
  const [exportDate, setExportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchPasteText, setBatchPasteText] = useState('');
  const [batchDefaultTeam, setBatchDefaultTeam] = useState('');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem('isotrack_items_v3', JSON.stringify(items)); } catch {}
  }, [items]);
  useEffect(() => {
    localStorage.setItem('isotrack_queue_v3', JSON.stringify(pendingQueue));
  }, [pendingQueue]);
  useEffect(() => {
    localStorage.setItem('isotrack_logs_v3', JSON.stringify(auditLogs));
  }, [auditLogs]);

  // Sincronização Firebase Firestore em tempo real (Itens + Histórico Multi-Dia)
  useEffect(() => {
    if (!db) return;
    const unsubItems = onSnapshot(collection(db, 'isotrack_ute_azulao_items'), (snap) => {
      if (snap.empty) return;
      const cloudUpdates = {};
      snap.forEach((d) => { cloudUpdates[d.id] = d.data(); });
      setItems((prev) => {
        const ids = new Set(prev.map((it) => it.id));
        const merged = prev.map((it) => (cloudUpdates[it.id] ? { ...it, ...cloudUpdates[it.id] } : it));
        Object.entries(cloudUpdates).forEach(([docId, data]) => {
          if (!ids.has(docId) && data?.tag) {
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
              montM: Number(data.montM) || 0,
              isolPct: Number(data.isolPct) || Number(data.pct) || 0,
              montPct: Number(data.montPct) || Number(data.pct) || 0,
              semProg: data.semProg || '',
              semProgHistory: Array.isArray(data.semProgHistory) ? data.semProgHistory.map(String) : [],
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

    const unsubLogs = onSnapshot(collection(db, 'isotrack_ute_azulao_historico'), (snap) => {
      if (snap.empty) return;
      const cloudLogs = [];
      snap.forEach((d) => cloudLogs.push(d.data()));
      cloudLogs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      setAuditLogs((prev) => {
        const unsynced = prev.filter((l) => !l.synced);
        const merged = [...unsynced, ...cloudLogs];
        const seen = new Set();
        return merged.filter((x) => {
          if (!x?.id || seen.has(x.id)) return false;
          seen.add(x.id);
          return true;
        }).slice(0, 500);
      });
    });

    return () => {
      unsubItems();
      unsubLogs();
    };
  }, []);

  // Flush da fila offline
  useEffect(() => {
    if (!effectiveOnline || pendingQueue.length === 0) return;
    const flushQueue = async () => {
      const copy = [...pendingQueue];
      const nowCloud = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      if (db) {
        try {
          const batch = writeBatch(db);
          copy.forEach((e) => {
            batch.set(doc(db, 'isotrack_ute_azulao_items', e.itemId), e.payload, { merge: true });
            if (e.logEntry) {
              batch.set(doc(db, 'isotrack_ute_azulao_historico', e.logId), {
                ...e.logEntry,
                synced: true,
                cloudTime: nowCloud,
              }, { merge: true });
            }
          });
          await batch.commit();
        } catch {
          return;
        }
      }
      setAuditLogs((prev) => prev.map((l) => (copy.some((q) => q.logId === l.id) ? { ...l, synced: true, cloudTime: nowCloud } : l)));
      setPendingQueue([]);
      showToast(`${copy.length} apontamento(s) sincronizado(s) com a nuvem!`);
    };
    flushQueue();
  }, [effectiveOnline, pendingQueue]);

  const handleLogin = (e) => {
    e.preventDefault();
    const roleObj = ROLES.find((r) => r.id === loginRole) || ROLES[0];
    const finalName = loginRole === 'encarregado' ? loginName.trim() || loginForeman : loginName.trim() || roleObj.label;
    const newUser = {
      role: roleObj.id,
      roleLabel: roleObj.label,
      name: finalName,
      canEdit: roleObj.canEdit,
      canSchedule: roleObj.canSchedule,
      canRework: roleObj.canRework,
    };
    setUser(newUser);
    localStorage.setItem('isotrack_user_v3', JSON.stringify(newUser));
    if (roleObj.id === 'gerencia' || roleObj.id === 'planejamento') setActiveTab('painel');
  };

  const uniqueAreas = useMemo(
    () => ['TODAS', ...Array.from(new Set(items.map((i) => i.area).filter(Boolean))).sort()],
    [items]
  );

  // ============================================================================
  // KPIS CONSOLIDADOS (REAGEM EM TEMPO REAL A TODO LANÇAMENTO DE CAMPO)
  // ============================================================================
  const kpis = useMemo(() => {
    let totalM2 = 0, execM2 = 0, isolEqM2 = 0, montEqM2 = 0;
    let tubM2 = 0, tubExecM2 = 0, tubCount = 0;
    let eqpM2 = 0, eqpExecM2 = 0, eqpCount = 0;
    let doneCount = 0, inProgressCount = 0;
  let weekProgM2 = 0, weekExecM2 = 0, weekCount = 0;
let unschedExecM2 = 0, unschedCount = 0;
let reworkM2 = 0, reworkCount = 0;

    items.forEach((it) => {
      const a = Number(it.areaM2) || 0;
      const p = Number(it.pct) || 0;
      const iP = it.isolPct !== undefined ? Number(it.isolPct) : p;
      const mP = it.montPct !== undefined ? Number(it.montPct) : p;
      const ex = (a * p) / 100;

      totalM2 += a;
      execM2 += ex;
      isolEqM2 += (a * iP) / 100;
      montEqM2 += (a * mP) / 100;

      if (it.tipoItem === 'TUB') {
        tubCount++;
        tubM2 += a;
        tubExecM2 += ex;
      } else {
        eqpCount++;
        eqpM2 += a;
        eqpExecM2 += ex;
      }

      if (p >= 100) doneCount++;
     if (String(it.semProg) === String(activeWeek)) {
      weekCount++;
      weekProgM2 += a;      
    }
  });

  // Mapeia TAGs que ESTÃO programadas na semana ativa
  const progTagSet = new Set(
    items
      .filter((it) => String(it.semProg) === String(activeWeek))
      .map((it) => String(it.tag || '').trim().toUpperCase())
  );

  // Calcula número da semana (ex: "146") a partir de fieldTime ("DD/MM/YYYY HH:mm")
  const getWeekFromFieldTime = (ft) => {
    if (!ft) return null;
    const datePart = String(ft).split(' ')[0];
    const [dd, mm, yyyy] = datePart.split('/').map(Number);
    if (!dd || !mm || !yyyy) return null;
    const d = new Date(yyyy, mm - 1, dd);
    const start = new Date(2024, 2, 4); // 04/03/2024 = ref. semana 1
    const diffDays = Math.floor((d - start) / 86400000);
    return diffDays >= 0 ? String(Math.floor(diffDays / 7) + 1) : null;
  };

  const unschedTags = new Set();

  (auditLogs || []).forEach((log) => {
    const logWeek = getWeekFromFieldTime(log.fieldTime);
    if (String(logWeek) !== String(activeWeek)) return;

  const m2 =
  log.type === 'RETRABALHO'
    ? Math.abs(Number(log.execM2) || 0)
    : log.deltaM2 !== undefined
    ? Math.max(0, Number(log.deltaM2) || 0)
    : log.newPct !== undefined && log.oldPct !== undefined && log.areaM2
    ? Math.max(0, Number(((Number(log.areaM2) * (Number(log.newPct) - Number(log.oldPct))) / 100).toFixed(2)))
    : Math.max(0, Number(log.execM2) || 0);
    const tagKey = String(log.tag || '').trim().toUpperCase();

   if (log.type === 'RETRABALHO') {
        reworkCount++;
        reworkM2 += m2;
      } else if (m2 > 0) {
        if (progTagSet.has(tagKey)) {
          weekExecM2 += m2;
        } else {
          unschedExecM2 += m2;
          unschedTags.add(tagKey);
        }
      }
  });

  unschedCount = unschedTags.size;
    const unschedTagList = Array.from(unschedTags);

    return {      
      totalM2,
      execM2,
      saldoM2: Math.max(0, totalM2 - execM2),
      pctGlobal: totalM2 > 0 ? (execM2 / totalM2) * 100 : 0,
      isolEqM2,
      isolGlobalPct: totalM2 > 0 ? (isolEqM2 / totalM2) * 100 : 0,
      montEqM2,
      montGlobalPct: totalM2 > 0 ? (montEqM2 / totalM2) * 100 : 0,
      tubM2,
      tubExecM2,
      tubPct: tubM2 > 0 ? (tubExecM2 / tubM2) * 100 : 0,
      tubCount,
      eqpM2,
      eqpExecM2,
      eqpPct: eqpM2 > 0 ? (eqpExecM2 / eqpM2) * 100 : 0,
      eqpCount,
      doneCount,
      inProgressCount,
      weekCount,
      weekProgM2,
      weekExecM2,
     unschedExecM2,   
    unschedCount,
    unschedTagList,
    reworkM2,
    reworkCount,     
    weekTotalExecM2: weekExecM2 + unschedExecM2,
    weekAdherence: weekProgM2 > 0 ? (weekExecM2 / weekProgM2) * 100 : 0,
  };
}, [items, activeWeek, auditLogs]);

  // Breakdown por Pacote EAP
  const eapBreakdown = useMemo(
    () =>
      EAP_PACKAGES.map((pkg) => {
        const matched = items.filter((it) => pkg.match.some((m) => it.area.toUpperCase().includes(m)));
        const areaScope = matched.reduce((acc, x) => acc + x.areaM2, 0);
        const areaExec = matched.reduce((acc, x) => acc + (x.areaM2 * x.pct) / 100, 0);
        return {
          ...pkg,
          count: matched.length,
          areaScope,
          areaExec,
          saldo: Math.max(0, areaScope - areaExec),
          pct: areaScope > 0 ? (areaExec / areaScope) * 100 : 0,
        };
      }),
    [items]
  );

  // Top 12 Áreas para gráfico do Dashboard
  const topAreasChart = useMemo(() => {
    const map = {};
    items.forEach((it) => {
      const k = it.area.replace(/^ÁREA\s+\d+\s*-\s*/i, '').slice(0, 26);
      if (!map[k]) map[k] = { area: k, previsto: 0, executado: 0 };
      map[k].previsto += it.areaM2;
      map[k].executado += (it.areaM2 * it.pct) / 100;
    });
    return Object.values(map)
      .sort((a, b) => b.previsto - a.previsto)
      .slice(0, 10)
      .map((x) => ({
        ...x,
        pct: x.previsto > 0 ? (x.executado / x.previsto) * 100 : 0,
      }));
  }, [items]);

 const weeklySummary = useMemo(() => {
 const weekItems = items.filter(
  (it) =>
    String(it.semProg) === String(activeWeek) ||
    (Array.isArray(it.semProgHistory) && it.semProgHistory.map(String).includes(String(activeWeek)))
);
    const weekTagSet = new Set(weekItems.map((it) => String(it.tag || '').trim().toUpperCase()));
    const byTeamMap = new Map(), byAreaMap = new Map();
    let totalCompM = 0, execCompM = 0, doneItems = 0;

     // 1. Itens programados da semana
    weekItems.forEach((it) => {
      const execArea = (it.areaM2 * it.pct) / 100;
      const c = Number(it.comp) || 0;
      totalCompM += c;
      execCompM += (c * it.pct) / 100;
      if (it.pct >= 100) doneItems++;

      const ak = it.area || 'Sem Área';
      const ac = byAreaMap.get(ak) || { name: ak, count: 0, done: 0, progM2: 0, execM2: 0 };
      ac.count++;
      if (it.pct >= 100) ac.done++;
      ac.progM2 += it.areaM2;
      ac.execM2 += execArea;
      byAreaMap.set(ak, ac);
    });
    // 2. Lançamentos do auditLogs na semana (Fora da Prog. + Histórico diário)
    (auditLogs || []).forEach((log) => {
      const datePart = String(log.fieldTime || '').split(' ')[0];
      const [dd, mm, yyyy] = datePart.split('/').map(Number);
      if (!dd || !mm || !yyyy) return;
      const diffDays = Math.floor((new Date(yyyy, mm - 1, dd) - new Date(2024, 2, 4)) / 86400000);
      const logWeek = diffDays >= 0 ? String(Math.floor(diffDays / 7) + 1) : null;
      if (String(logWeek) !== String(activeWeek)) return;

     const tk = (log.user || log.team || 'Sem Encarregado Definido').trim();
      const tc = byTeamMap.get(tk) || {
        name: tk,
        count: 0,
        done: 0,
        progM2: 0,
        execM2: 0,
        unschedM2: 0,
        unschedCount: 0,
        reworkM2: 0,
        compM: 0,
        dailyMap: new Map(),
      };

      const tagKey = String(log.tag || '').trim().toUpperCase();
      const m2 =
  log.type === 'RETRABALHO'
    ? Math.abs(Number(log.execM2) || 0)
    : log.deltaM2 !== undefined
    ? Math.max(0, Number(log.deltaM2) || 0)
    : log.newPct !== undefined && log.oldPct !== undefined && log.areaM2
    ? Math.max(0, Number(((Number(log.areaM2) * (Number(log.newPct) - Number(log.oldPct))) / 100).toFixed(2)))
    : Math.max(0, Number(log.execM2) || 0);
      const isRework = log.type === 'RETRABALHO';
      const isProg = weekTagSet.has(tagKey);

      if (isRework) {
        tc.reworkM2 += m2;
      } else if (!isProg) {
        tc.unschedM2 += m2;
        tc.unschedCount++;
      } else {
  tc.execM2 += m2;
}

      const dayEntry = tc.dailyMap.get(datePart) || { date: datePart, totalM2: 0, logs: [] };
      dayEntry.totalM2 += isRework ? 0 : m2;
      dayEntry.logs.push({
        tag: tagKey || '-',
        m2,
        isProg,
        isRework,
        time: String(log.fieldTime || '').split(' ')[1] || '',
      });
      tc.dailyMap.set(datePart, dayEntry);
      byTeamMap.set(tk, tc);
    });

    const byTeam = Array.from(byTeamMap.values())
      .map((t) => ({
        ...t,
        totalExecM2: t.execM2 + t.unschedM2,
        daily: Array.from(t.dailyMap.values()).sort((a, b) => {
          const [d1, m1, y1] = a.date.split('/').map(Number);
          const [d2, m2, y2] = b.date.split('/').map(Number);
          return new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1);
        }),
      }))
      .sort((a, b) => b.totalExecM2 - a.totalExecM2);

    return {
      totalItems: weekItems.length,
      doneItems,
      totalCompM,
      execCompM,
      byTeam,
      byArea: Array.from(byAreaMap.values()).sort((a, b) => b.progM2 - a.progM2),
    };
  }, [items, activeWeek, auditLogs]);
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

  // ============================================================================
  // ABERTURA E SINCRONIZAÇÃO BIDIRECIONAL (METROS `m` <-> PORCENTAGEM `%` MANUAL)
  // ============================================================================
  const openFieldModal = (item) => {
    if (!user?.canEdit) {
      showToast('Perfil Gerência possui acesso somente leitura.');
      return;
    }
    setSelectedItem(item);
    const baseLen = Number(item.comp) > 0 ? Number(item.comp) : Number(item.areaM2) || 0;
    const iPct = item.isolPct !== undefined ? Number(item.isolPct) : Number(item.pct) || 0;
    const mPct = item.montPct !== undefined ? Number(item.montPct) : Number(item.pct) || 0;

    setIsolPctInput(iPct.toFixed(1));
    setMontPctInput(mPct.toFixed(1));

    if (baseLen > 0) {
      const iM = item.isolM !== undefined && Number(item.isolM) > 0 ? Number(item.isolM) : (baseLen * iPct) / 100;
      const mM = item.montM !== undefined && Number(item.montM) > 0 ? Number(item.montM) : (baseLen * mPct) / 100;
      setIsolMetersInput(iM.toFixed(2));
      setMontMetersInput(mM.toFixed(2));
    } else {
      setIsolMetersInput('0');
      setMontMetersInput('0');
    }

    setTeamInput(item.team || user.name);
    setObsInput(item.obs || '');
  };

  // Handlers bidirecionais Etapa 1 (Isolamento de Lã)
  const handleIsolMetersChange = (valStr) => {
    setIsolMetersInput(valStr);
    if (!selectedItem) return;
    const baseLen = Number(selectedItem.comp) > 0 ? Number(selectedItem.comp) : Number(selectedItem.areaM2) || 0;
    if (baseLen > 0) {
      const m = Math.min(baseLen, Math.max(0, Number(String(valStr).replace(',', '.')) || 0));
      setIsolPctInput(((m / baseLen) * 100).toFixed(1));
    }
  };

  const handleIsolPctChange = (valStr) => {
    setIsolPctInput(valStr);
    if (!selectedItem) return;
    const baseLen = Number(selectedItem.comp) > 0 ? Number(selectedItem.comp) : Number(selectedItem.areaM2) || 0;
    const p = Math.min(100, Math.max(0, Number(String(valStr).replace(',', '.')) || 0));
    if (baseLen > 0) {
      setIsolMetersInput(((baseLen * p) / 100).toFixed(2));
    }
  };

  // Handlers bidirecionais Etapa 2 (Montagem de Funilaria em Campo)
  const handleMontMetersChange = (valStr) => {
    setMontMetersInput(valStr);
    if (!selectedItem) return;
    const baseLen = Number(selectedItem.comp) > 0 ? Number(selectedItem.comp) : Number(selectedItem.areaM2) || 0;
    if (baseLen > 0) {
      const m = Math.min(baseLen, Math.max(0, Number(String(valStr).replace(',', '.')) || 0));
      setMontPctInput(((m / baseLen) * 100).toFixed(1));
    }
  };

  const handleMontPctChange = (valStr) => {
    setMontPctInput(valStr);
    if (!selectedItem) return;
    const baseLen = Number(selectedItem.comp) > 0 ? Number(selectedItem.comp) : Number(selectedItem.areaM2) || 0;
    const p = Math.min(100, Math.max(0, Number(String(valStr).replace(',', '.')) || 0));
    if (baseLen > 0) {
      setMontMetersInput(((baseLen * p) / 100).toFixed(2));
    }
  };

  const handleSetStageQuickPct = (stage, pctVal) => {
    if (stage === 'isol') handleIsolPctChange(String(pctVal));
    else handleMontPctChange(String(pctVal));
  };

  const modalCalc = useMemo(() => {
    if (!selectedItem) {
      return { baseLen: 0, hasBaseLen: false, isolPct: 0, montPct: 0, isolM: 0, montM: 0, weightedPct: 0, equivMeters: 0, execM2: 0 };
    }
    const baseLen = Number(selectedItem.comp) > 0 ? Number(selectedItem.comp) : Number(selectedItem.areaM2) || 0;
    const hasBaseLen = baseLen > 0;
    const isolPct = Math.min(100, Math.max(0, Number(String(isolPctInput).replace(',', '.')) || 0));
    const montPct = Math.min(100, Math.max(0, Number(String(montPctInput).replace(',', '.')) || 0));
    const isolM = hasBaseLen ? Math.min(baseLen, Math.max(0, Number(String(isolMetersInput).replace(',', '.')) || 0)) : 0;
    const montM = hasBaseLen ? Math.min(baseLen, Math.max(0, Number(String(montMetersInput).replace(',', '.')) || 0)) : 0;

    const weightedPct = Math.min(100, Math.round((isolPct * STAGE_WEIGHTS.isol + montPct * STAGE_WEIGHTS.mont) * 10) / 10);
    return {
      baseLen,
      hasBaseLen,
      isolPct,
      montPct,
      isolM,
      montM,
      weightedPct,
      equivMeters: hasBaseLen ? (baseLen * weightedPct) / 100 : 0,
      execM2: (selectedItem.areaM2 * weightedPct) / 100,
    };
  }, [selectedItem, isolMetersInput, montMetersInput, isolPctInput, montPctInput]);

  const handleConfirmFieldUpdate = async () => {
    if (!selectedItem) return;
    const clampedPct = modalCalc.weightedPct;
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const nowTs = Date.now();
    const logId = `LOG-${nowTs}-${Math.random().toString(36).slice(2, 6)}`;

    const prevIsolM = Number(selectedItem.isolM) || 0;
    const prevMontM = Number(selectedItem.montM) || 0;
    const isolDeltaM = Number((modalCalc.isolM - prevIsolM).toFixed(2));
    const montDeltaM = Number((modalCalc.montM - prevMontM).toFixed(2));

    const prevDaysCount = auditLogs.filter((l) => l.tag === selectedItem.tag && l.type === 'AVANCO').length;
    const dayNum = prevDaysCount + 1;

    const cleanObs = obsInput.trim();
    const payload = {
      pct: clampedPct,
      isolM: Number(modalCalc.isolM.toFixed(2)),
      montM: Number(modalCalc.montM.toFixed(2)),
      isolPct: Number(modalCalc.isolPct.toFixed(1)),
      montPct: Number(modalCalc.montPct.toFixed(1)),
      team: teamInput.trim() || user.name,
      obs: cleanObs,
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) => prev.map((it) => (it.id === selectedItem.id ? { ...it, ...payload } : it)));

    const newLog = {
      id: logId,
      timestamp: nowTs,
      itemId: selectedItem.id,
      tipoItem: selectedItem.tipoItem,
      tag: selectedItem.tag,
      area: selectedItem.area,
      dayNum,
      oldPct: selectedItem.pct,
      newPct: clampedPct,
      isolDeltaM,
      montDeltaM,
      isolTotalM: payload.isolM,
      montTotalM: payload.montM,
      isolPct: payload.isolPct,
      montPct: payload.montPct,
      totalBaseM: modalCalc.baseLen,
      areaM2: selectedItem.areaM2,
     deltaM2: Number(((selectedItem.areaM2 * (clampedPct - (Number(selectedItem.pct) || 0))) / 100).toFixed(2)),
execM2: Number(modalCalc.execM2.toFixed(2)),
      user: user.name,
      role: user.roleLabel,
      team: payload.team,
      obs: cleanObs || 'Apontamento diário de campo',
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'AVANCO',
    };

    setAuditLogs((prev) => [newLog, ...prev.slice(0, 499)]);

    if (effectiveOnline && db) {
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'isotrack_ute_azulao_items', selectedItem.id), payload, { merge: true });
        batch.set(doc(db, 'isotrack_ute_azulao_historico', logId), newLog);
        await batch.commit();
      } catch {
        setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload, logEntry: newLog }]);
      }
      showToast(`Avanço de ${clampedPct}% registrado (Dia ${dayNum} neste item)!`);
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: selectedItem.id, payload, logEntry: newLog }]);
      showToast(`Salvo offline (${clampedPct}% • Dia ${dayNum}).`);
    } else {
      showToast(`Avanço de ${clampedPct}% registrado (Dia ${dayNum} neste item)!`);
    }
    setSelectedItem(null);
  };

  const handleConfirmRework = async () => {
    if (!reworkItem || !reworkReason.trim()) {
      showToast('Informe o motivo técnico do retrabalho.');
      return;
    }
    const clampedPct = Math.min(99, Math.max(0, Number(reworkPct) || 0));
    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const nowTs = Date.now();
    const logId = `RWK-${nowTs}-${Math.random().toString(36).slice(2, 6)}`;
    const baseLen = Number(reworkItem.comp) > 0 ? Number(reworkItem.comp) : Number(reworkItem.areaM2) || 0;
    const adjM = baseLen > 0 ? Number(((baseLen * clampedPct) / 100).toFixed(2)) : 0;

    const payload = {
      pct: clampedPct,
      isolM: adjM,
      montM: adjM,
      isolPct: clampedPct,
      montPct: clampedPct,
      obs: `[RETRABALHO] ${reworkReason.trim()}`,
      updatedBy: `${user.name} (${user.roleLabel})`,
      updatedAt: `${dateStr} ${fieldTime}`,
    };

    setItems((prev) => prev.map((it) => (it.id === reworkItem.id ? { ...it, ...payload } : it)));
    const newLog = {
      id: logId,
      timestamp: nowTs,
      itemId: reworkItem.id,
      tipoItem: reworkItem.tipoItem,
      tag: reworkItem.tag,
      area: reworkItem.area,
      dayNum: 0,
      oldPct: reworkItem.pct,
      newPct: clampedPct,
      isolDeltaM: 0,
      montDeltaM: 0,
      isolTotalM: adjM,
      montTotalM: adjM,
      isolPct: clampedPct,
      montPct: clampedPct,
      totalBaseM: baseLen,
      areaM2: reworkItem.areaM2,
      execM2: Number(((reworkItem.areaM2 * clampedPct) / 100).toFixed(2)),
      user: user.name,
      role: user.roleLabel,
      team: reworkItem.team || user.name,
      obs: `[RETRABALHO] ${reworkReason.trim()}`,
      fieldTime: `${dateStr} ${fieldTime}`,
      cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
      synced: effectiveOnline,
      type: 'RETRABALHO',
    };

    setAuditLogs((prev) => [newLog, ...prev.slice(0, 499)]);

    if (effectiveOnline && db) {
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'isotrack_ute_azulao_items', reworkItem.id), payload, { merge: true });
        batch.set(doc(db, 'isotrack_ute_azulao_historico', logId), newLog);
        await batch.commit();
      } catch {
        setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload, logEntry: newLog }]);
      }
    } else if (!effectiveOnline) {
      setPendingQueue((prev) => [...prev, { logId, itemId: reworkItem.id, payload, logEntry: newLog }]);
    }
    showToast(`Item reaberto para ${clampedPct}%.`);
    setReworkItem(null);
    setReworkReason('');
  };

  const toggleWeeklyItem = async (item) => {
    if (!user?.canSchedule) {
      showToast('Sem permissão para programar.');
      return;
    }
    const nextSem = String(item.semProg) === String(activeWeek) ? '' : String(activeWeek);
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, semProg: nextSem } : it)));
    if (effectiveOnline && db) {
      try {
        await setDoc(doc(db, 'isotrack_ute_azulao_items', item.id), { semProg: nextSem }, { merge: true });
      } catch {}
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
      const parts = line.includes('\t')
        ? line.split('\t').map((p) => p.trim())
        : line.includes(';')
        ? line.split(';').map((p) => p.trim())
        : [line.trim()];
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
          montM: 0,
          isolPct: 0,
          montPct: 0,
          semProg: String(activeWeek),
          team: rowTeam || batchDefaultTeam.trim(),
          obs: 'Incluída via Programação Semanal',
          updatedBy: `${user?.name || 'PCP'}`,
          updatedAt: new Date().toLocaleDateString('pt-BR'),
        });
      }
    });

    const matched = Array.from(matchedMap.values());
    const newItems = Array.from(newItemsMap.values());
    const totalAreaM2 =
      matched.reduce((a, m) => a + (Number(m.item.areaM2) || 0), 0) +
      (includeNewInBatch ? newItems.reduce((a, n) => a + (Number(n.areaM2) || 0), 0) : 0);
    return { matched, newItems, totalAreaM2 };
  }, [batchPasteText, batchDefaultTeam, items, includeNewInBatch, activeWeek, user]);

  const handleConfirmBatchSchedule = async () => {
    if (!user?.canSchedule) {
      showToast('Sem permissão para programar.');
      return;
    }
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

    showToast(`${matched.length + newToInsert.length} item(ns) programado(s) na Sem-${activeWeek}!`);
    setBatchPasteText('');
    setBatchDefaultTeam('');
    setShowBatchProgModal(false);
    setSchedSubView('PROGRAMADAS');
  };

  // ============================================================================
  // EXPORTAÇÃO EXCEL (.XLSX) CLARA E ESTRUTURADA (COM FALLBACK CSV)
  // ============================================================================
  const handleSelectPlannerExcel = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      const XLSX = await getXLSX();
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });

      const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const parsePct = (val) => {
        if (val === '' || val === null || val === undefined) return NaN;
        if (typeof val === 'number') {
          return val > 0 && val <= 1 ? Number((val * 100).toFixed(1)) : Number(val.toFixed(1));
        }
        const cleaned = String(val).replace('%', '').replace(',', '.').trim();
        const num = Number(cleaned);
        if (isNaN(num)) return NaN;
        return num > 0 && num <= 1 ? Number((num * 100).toFixed(1)) : Number(num.toFixed(1));
      };

      const isTub = wb.SheetNames.includes('AVANÇO JK');
      const isMec = !isTub && wb.SheetNames.includes('BASE');
      const sheetName = isTub ? 'AVANÇO JK' : isMec ? 'BASE' : wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];

      const headerRowIdx = isTub ? 1 : isMec ? 10 : 0;
      const rows = XLSX.utils.sheet_to_json(ws, { range: headerRowIdx, defval: '' });

      if (!rows.length) {
        showToast('A planilha selecionada está vazia.');
        return;
      }

      const headers = Object.keys(rows[0]);
      const tagCol = isTub
        ? 'LINHA'
        : isMec
        ? 'TAG'
        : headers.find((h) => /tag|linha|equip/i.test(h)) || headers[0];

      const pctCol = isTub
        ? '% AVANÇO LINHA'
        : isMec
        ? headers.find((h) => /avanço mont|avanço fab|%/i.test(h)) || headers[20]
        : headers.find((h) => /avan|%|pct|real|concl/i.test(h)) || headers[1];

      const itemByNormTag = new Map();
      items.forEach((it) => {
        itemByNormTag.set(norm(it.tag), it);
        if (it.iso && it.iso !== '-') itemByNormTag.set(norm(it.iso), it);
      });

      const toUpdate = [];
      const skippedHigherField = [];
      const notFound = [];

      rows.forEach((row) => {
        const rawTag = String(row[tagCol] || '').trim();
        const nTag = norm(rawTag);
        if (!nTag || nTag === 'TAG' || nTag === 'LINHA') return;

        const newPctRaw = parsePct(row[pctCol]);
        if (isNaN(newPctRaw)) return;
        const newPct = Math.min(100, Math.max(0, newPctRaw));

        const matched = itemByNormTag.get(nTag);
        if (!matched) {
          notFound.push({ tag: rawTag, newPct });
          return;
        }

        const currentPct = Number(matched.pct) || 0;
        if (newPct > currentPct) {
          toUpdate.push({ item: matched, oldPct: currentPct, newPct });
        } else {
          skippedHigherField.push({ item: matched, currentPct, sheetPct: newPct });
        }
      });

      setImportPreview({
        fileName: file.name,
        sheetName,
        tagCol,
        pctCol,
        toUpdate,
        skippedHigherField,
        notFound,
      });
      setShowImportModal(true);
    } catch (err) {
      console.error(err);
      showToast('Erro ao ler a planilha. Verifique se é um arquivo .xlsx válido.');
    }
  };

  const handleConfirmPlannerImport = async () => {
    if (!importPreview || importPreview.toUpdate.length === 0) {
      setShowImportModal(false);
      return;
    }

    const fieldTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = new Date().toLocaleDateString('pt-BR');
    const nowTs = Date.now();
    const updatesMap = new Map();
    const newLogs = [];

    importPreview.toUpdate.forEach(({ item, oldPct, newPct }, idx) => {
      const baseLen = Number(item.comp) > 0 ? Number(item.comp) : Number(item.areaM2) || 0;
      const newM = baseLen > 0 ? Number(((baseLen * newPct) / 100).toFixed(2)) : 0;

      const payload = {
        pct: newPct,
        isolM: newM,
        montM: newM,
        isolPct: newPct,
        montPct: newPct,
        updatedBy: `${user.name} (Importação Planilha)`,
        updatedAt: `${dateStr} ${fieldTime}`,
      };
      updatesMap.set(item.id, payload);

      newLogs.push({
        id: `IMP-${nowTs}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: nowTs,
        itemId: item.id,
        tipoItem: item.tipoItem,
        tag: item.tag,
        area: item.area,
        dayNum: 0,
        oldPct,
        newPct,
        isolDeltaM: Number((newM - (Number(item.isolM) || 0)).toFixed(2)),
        montDeltaM: Number((newM - (Number(item.montM) || 0)).toFixed(2)),
        isolTotalM: newM,
        montTotalM: newM,
        isolPct: newPct,
        montPct: newPct,
        totalBaseM: baseLen,
        areaM2: item.areaM2,
        execM2: Number(((item.areaM2 * newPct) / 100).toFixed(2)),
        user: user.name,
        role: 'Importação Planejamento',
        team: item.team || '-',
        obs: `Atualizado via planilha: ${importPreview.fileName} (${importPreview.sheetName})`,
        fieldTime: `${dateStr} ${fieldTime}`,
        cloudTime: effectiveOnline ? fieldTime : 'Aguardando sinal...',
        synced: effectiveOnline,
        type: 'AVANCO',
      });
    });

    setItems((prev) => prev.map((it) => (updatesMap.has(it.id) ? { ...it, ...updatesMap.get(it.id) } : it)));
    setAuditLogs((prev) => [...newLogs, ...prev].slice(0, 500));

    if (effectiveOnline && db) {
      try {
        const entries = Array.from(updatesMap.entries());
        for (let i = 0; i < entries.length; i += 200) {
          const batch = writeBatch(db);
          entries.slice(i, i + 200).forEach(([id, payload]) => {
            batch.set(doc(db, 'isotrack_ute_azulao_items', id), payload, { merge: true });
          });
          newLogs.slice(i, i + 200).forEach((log) => {
            batch.set(doc(db, 'isotrack_ute_azulao_historico', log.id), log, { merge: true });
          });
          await batch.commit();
        }
      } catch (err) {
        console.error(err);
        showToast('Atualizado localmente, mas falhou ao gravar no Firebase.');
      }
    }

    showToast(`${importPreview.toUpdate.length} item(ns) atualizado(s) sem perder dados de campo!`);
    setShowImportModal(false);
    setImportPreview(null);
  };
  const mapItemToExcelObj = (it, extraObj = {}) => {
    const dnInfo = parseDNDetails(it.dn, it.tag);
    const execM2 = Number(((it.areaM2 * it.pct) / 100).toFixed(2));
    const saldoM2 = Number(Math.max(0, it.areaM2 - execM2).toFixed(2));
    const compTot = Number(it.comp) || 0;
    const compExec = Number(((compTot * it.pct) / 100).toFixed(2));
    const isolM = it.isolM !== undefined ? Number(it.isolM) : compExec;
    const montM = it.montM !== undefined ? Number(it.montM) : compExec;
    const isolPct = it.isolPct !== undefined ? Number(it.isolPct) : it.pct;
    const montPct = it.montPct !== undefined ? Number(it.montPct) : it.pct;

    return {
      ...extraObj,
      'ID': it.id,
      'Disciplina': it.tipoItem === 'EQP' ? 'EQUIPAMENTO' : 'TUBULAÇÃO',
      'TAG / Linha / Equipamento': it.tag,
      'Isométrico / Documento': it.iso,
      'Área da Planta': it.area,
      'Marco / ID P6': it.marco,
      'Pasta STH': it.pasta,
      'DN / Especificação': dnInfo.dnOriginal,
      'Diâmetro (pol)': dnInfo.dnPolegada,
      'Espessura Isol. (mm)': dnInfo.espessuraMm,
      'Comp. / Base Linear (m)': Number(compTot.toFixed(2)),
      'Etapa 1 - Isolamento Lã (m)': Number(isolM.toFixed(2)),
      'Etapa 1 - Isolamento Lã (%)': Number(isolPct.toFixed(1)),
      'Etapa 2 - Funilaria Campo (m)': Number(montM.toFixed(2)),
      'Etapa 2 - Funilaria Campo (%)': Number(montPct.toFixed(1)),
      'Metros Equivalentes Exec. (m)': compExec,
      'Área Prevista Total (m²)': Number(it.areaM2.toFixed(2)),
      'Avanço Ponderado Total (%)': Number(it.pct.toFixed(1)),
      'Área Executada (m²)': execM2,
      'Saldo a Executar (m²)': saldoM2,
      'Status': it.pct >= 100 ? 'CONCLUÍDO' : it.pct > 0 ? 'EM ANDAMENTO' : 'PENDENTE',
      'Semana Programada': it.semProg ? `Sem-${it.semProg}` : '-',
      'Equipe / Encarregado': it.team || '-',
      'Última Atualização Por': it.updatedBy || '-',
      'Data / Hora Registro': it.updatedAt || '-',
      'Observações de Campo': it.obs || '-',
    };
  };

  const mapLogsToExcelObj = (logsList) =>
    logsList.map((h, idx) => ({
      'Seq.': idx + 1,
      'Data / Hora Lançamento': h.fieldTime,
      'Perfil / Usuário': `${h.user} (${h.role})`,
      'Dia de Atuação no Item': h.dayNum > 0 ? `Dia ${h.dayNum}` : 'Retrabalho',
      'Disciplina': h.tipoItem === 'EQP' ? 'EQUIPAMENTO' : 'TUBULAÇÃO',
      'TAG / Linha / Equipamento': h.tag,
      'Área': h.area,
      'Ganho Isol. Lã no Turno (m)': Number(h.isolDeltaM || 0),
      'Isol. Lã Acumulado (m)': Number(h.isolTotalM || 0),
      'Isol. Lã (%)': Number(h.isolPct || 0),
      'Ganho Funilaria no Turno (m)': Number(h.montDeltaM || 0),
      'Funilaria Acumulada (m)': Number(h.montTotalM || 0),
      'Funilaria (%)': Number(h.montPct || 0),
      'Avanço Anterior (%)': Number(h.oldPct || 0),
      'Avanço Atualizado (%)': Number(h.newPct || 0),
      'Área Executada Acum. (m²)': Number(h.execM2 || 0),
      'Observação': h.obs || '-',
    }));

  const exportWorkbook = async (sheetsObj, filenameBase) => {
    try {
      const XLSX = await getXLSX();
      const wb = XLSX.utils.book_new();
      Object.entries(sheetsObj).forEach(([sheetName, rows]) => {
        const data = rows && rows.length > 0 ? rows : [{ Informacao: 'Sem registros para este filtro' }];
        const ws = XLSX.utils.json_to_sheet(data);
        XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
      });
      XLSX.writeFile(wb, `${filenameBase}.xlsx`);
      showToast(`Arquivo Excel "${filenameBase}.xlsx" exportado com sucesso!`);
    } catch {
      const firstSheet = Object.values(sheetsObj)[0] || [];
      if (firstSheet.length === 0) return;
      const headers = Object.keys(firstSheet[0]);
      const csv =
        '\uFEFF' +
        [headers.join(';'), ...firstSheet.map((r) => headers.map((h) => `"${sanitizeCsvText(r[h])}"`).join(';'))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${filenameBase}.csv`;
      a.click();
      showToast(`Planilha CSV "${filenameBase}.csv" exportada!`);
    }
  };

  const handleExportDailyExcel = () => {
    const [yyyy, mm, dd] = exportDate.split('-');
    const brDate = `${dd}/${mm}/${yyyy}`;
    const list = items.filter((it) => String(it.updatedAt || '').startsWith(brDate));
    const dayLogs = auditLogs.filter((l) => String(l.fieldTime || '').startsWith(brDate));
    if (list.length === 0 && dayLogs.length === 0) {
      showToast(`Nenhum apontamento registrado em ${brDate}.`);
      return;
    }
    const resumoDia = [
      {
        'Data RDO': brDate,
        'Itens Movimentados no Dia': list.length,
        'Lançamentos Registrados': dayLogs.length,
        'Área Executada Acum. dos Itens (m²)': Number(list.reduce((a, b) => a + (b.areaM2 * b.pct) / 100, 0).toFixed(2)),
        'Avanço Global da UTE (%)': Number(kpis.pctGlobal.toFixed(2)),
      },
    ];
    exportWorkbook(
      {
        Resumo_RDO_Dia: resumoDia,
        Avancos_Consolidados_Dia: list.map((it) => mapItemToExcelObj(it, { 'Data RDO': brDate })),
        Historico_Turnos_Dia: mapLogsToExcelObj(dayLogs),
      },
      `IsoTrack_UTE_RDO_${dd}-${mm}-${yyyy}`
    );
  };

  const handleExportWeeklyExcel = () => {
    const list = items.filter((it) => String(it.semProg) === String(activeWeek));
    if (list.length === 0) {
      showToast(`Nenhum item programado na Sem-${activeWeek}.`);
      return;
    }
    const resumoSem = [
      {
        'Semana': `Sem-${activeWeek}`,
        'Total Itens Programados': list.length,
        'Concluídos 100%': list.filter((x) => x.pct >= 100).length,
        'Área Programada (m²)': Number(kpis.weekProgM2.toFixed(2)),
        'Área Realizada (m²)': Number(kpis.weekExecM2.toFixed(2)),
        'Aderência Semanal (%)': Number(kpis.weekAdherence.toFixed(1)),
      },
    ];
    exportWorkbook(
      {
        Resumo_Semanal: resumoSem,
        Programacao_Avanco_Semanal: list.map((it) => mapItemToExcelObj(it, { 'Semana Ref.': `Sem-${activeWeek}` })),
      },
      `IsoTrack_UTE_Sem-${activeWeek}`
    );
  };
const handleCarryOverPrevWeek = async () => {
    const prevWeek = String(Number(activeWeek) - 1);
    const pendingItems = items.filter(
      (it) => String(it.semProg) === prevWeek && (Number(it.pct) || 0) < 100
    );

    if (pendingItems.length === 0) {
      showToast(`Nenhuma pendência não concluída na Semana ${prevWeek}.`);
      return;
    }

    const ok = window.confirm(
      `Encontramos ${pendingItems.length} item(ns) da Semana ${prevWeek} ainda não concluído(s) (< 100%).\n\nDeseja puxar todos para a Semana ${activeWeek}?`
    );
    if (!ok) return;

    const pendingIds = new Set(pendingItems.map((it) => it.id));

   const prevWeekStr = String(Number(activeWeek) - 1);
 const activeWeekStr = String(activeWeek);

 const buildNextHistory = (it) => {
   const base = Array.isArray(it.semProgHistory) ? it.semProgHistory.map(String) : [];
   return Array.from(new Set([...base, prevWeekStr, activeWeekStr]));
 };

 // Atualiza na tela imediatamente
 setItems((prev) =>
   prev.map((it) =>
     pendingIds.has(it.id)
       ? { ...it, semProg: activeWeekStr, semProgHistory: buildNextHistory(it) }
       : it
   )
 );

 // Atualiza no Firebase (Firestore) usando o mesmo padrão em lote do app
 if (effectiveOnline && db) {
   try {
     for (let i = 0; i < pendingItems.length; i += 400) {
       const batch = writeBatch(db);
       pendingItems.slice(i, i + 400).forEach((it) => {
         batch.set(
           doc(db, 'isotrack_ute_azulao_items', it.id),
           {
             semProg: activeWeekStr,
             semProgHistory: buildNextHistory(it),
           },
           { merge: true }
         );
       });
       await batch.commit();
     }
     showToast(`${pendingItems.length} pendência(s) puxada(s) para a Semana ${activeWeek} (histórico preservado)!`);
   } catch (err) {
     console.error('Erro ao puxar pendências:', err);
     showToast('Atualizado localmente. Verifique a conexão para sincronizar.');
   }
 } else if (!effectiveOnline) {
   setPendingQueue((prev) => [
     ...prev,
     ...pendingItems.map((it) => ({
       logId: `PRG-${Date.now()}-${it.id}`,
       itemId: it.id,
       payload: {
         semProg: activeWeekStr,
         semProgHistory: buildNextHistory(it),
       },
     })),
   ]);
   showToast(`${pendingItems.length} pendência(s) na fila offline para sincronizar.`);
 }
  };
  const handleExportFullExcel = () => {
    const resumoEap = eapBreakdown.map((p) => ({
      'Código EAP': p.cod,
      'Pacote / Área': p.nome,
      'Qtd. Itens': p.count,
      'Escopo Previsto (m²)': Number(p.areaScope.toFixed(2)),
      'Área Executada (m²)': Number(p.areaExec.toFixed(2)),
      'Saldo a Executar (m²)': Number(p.saldo.toFixed(2)),
      'Avanço Físico (%)': Number(p.pct.toFixed(1)),
    }));
    exportWorkbook(
      {
        Resumo_PCP_EAP: resumoEap,
        Base_Tubulacao: items.filter((i) => i.tipoItem === 'TUB').map((it) => mapItemToExcelObj(it)),
        Base_Equipamentos: items.filter((i) => i.tipoItem === 'EQP').map((it) => mapItemToExcelObj(it)),
        Historico_MultiDia_Perfis: mapLogsToExcelObj(auditLogs),
      },
      `IsoTrack_UTE_Geral_PCP_${new Date().toISOString().slice(0, 10)}`
    );
  };

  // Histórico filtrado
  const filteredLogs = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (histProfileFilter !== 'TODOS' && l.user !== histProfileFilter) return false;
      if (q && !`${l.tag} ${l.user} ${l.area} ${l.obs}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [auditLogs, histSearch, histProfileFilter]);

  const uniqueLogProfiles = useMemo(
    () => ['TODOS', ...Array.from(new Set(auditLogs.map((l) => l.user).filter(Boolean)))],
    [auditLogs]
  );

  // ============================================================================
  // TELA DE LOGIN / SELEÇÃO DE PERFIL
  // ============================================================================
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-center p-4">
        <div className="max-w-md w-full mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-slate-950 font-black text-base shadow-lg shadow-emerald-500/20">
              ISO
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-orange-400">UTE Azulão 950 MW • Elecnor</span>
              <h1 className="text-xl font-extrabold text-white">Isolamento Térmico UTE</h1>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <label className="block text-xs font-bold text-slate-400">Selecione seu Perfil de Acesso:</label>
            <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto pr-1">
              {ROLES.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  onClick={() => setLoginRole(r.id)}
                  className={`text-left p-3 rounded-xl border transition ${
                    loginRole === r.id
                      ? 'bg-emerald-500/15 border-emerald-400 text-white'
                      : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-sm">{r.label}</div>
                  <div className="text-[11px] text-slate-400">{r.desc}</div>
                </button>
              ))}
            </div>

            {loginRole === 'encarregado' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">Frente / Encarregado</label>
                <select
                  value={loginForeman}
                  onChange={(e) => setLoginForeman(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
                >
                  {foremenList.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">Seu Nome (para registro no histórico multi-dia)</label>
              <input
                type="text"
                placeholder="Ex: João Silva"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-extrabold py-3 rounded-xl text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
            >
              Entrar no Sistema <ChevronRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-20 flex flex-col">
      {/* TOP HEADER */}
      <header className="bg-slate-900/95 backdrop-blur border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-slate-950 flex items-center justify-center font-black text-sm shrink-0 shadow-lg shadow-emerald-500/20">
              ISO
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base sm:text-lg font-extrabold text-white truncate">Isolamento Térmico UTE</h1>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/40">
                  UTE Azulão 950 MW
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                Perfil: <strong className="text-emerald-400">{user.name}</strong> ({user.roleLabel}) • Avanço Global:{' '}
                <strong className="text-orange-400">{fmtNum(kpis.pctGlobal, 1)}%</strong> ({fmtNum(kpis.execM2, 1)} / {fmtNum(kpis.totalM2, 1)} m²)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setSimulatedOffline((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
                effectiveOnline
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-orange-500/20 border-orange-500/40 text-orange-300'
              }`}
              title="Alternar modo online/offline"
            >
              {effectiveOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {effectiveOnline ? (isFirebaseConfigured ? 'Online • Nuvem' : 'Online • Local') : `Offline (${pendingQueue.length})`}
            </button>

            <button
              onClick={() => {
                setUser(null);
                localStorage.removeItem('isotrack_user_v3');
              }}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold px-3 py-1.5 rounded-lg border border-slate-700"
            >
              Trocar Perfil
            </button>
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div className="max-w-7xl mx-auto px-4 flex gap-1 overflow-x-auto border-t border-slate-800/80">
          {[
            { id: 'campo', label: 'Lançamento de Campo', icon: HardHat },
      { id: 'maquete3d', label: 'Maquete 3D', icon: Layers },
            { id: 'historico', label: `Histórico Multi-Dia (${auditLogs.length})`, icon: History },
            { id: 'prog', label: `Programação Semanal (${kpis.weekCount})`, icon: Calendar },
            { id: 'painel', label: 'Painel / PCP — Visão Geral & KPIs', icon: BarChart3 },
            { id: 'retrabalho', label: 'Retrabalho', icon: RotateCcw },
            { id: 'app', label: 'Equipes', icon: Users },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 whitespace-nowrap transition ${
                  active
                    ? 'border-orange-500 text-orange-400 bg-orange-500/10'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* TOAST */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl border border-emerald-500/60 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          {toastMsg}
        </div>
      )}

      {/* MAIN CONTENT */}
      {activeTab === 'maquete3d' && (
  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
    <Maquete3D
      linhas={items.map((it) => ({
        tag: it.tag,
        status: it.pct >= 100 ? 'Concluído' : it.pct > 0 ? 'Em Andamento' : 'Pendente',
      }))}
    />
  </div>
)}
      <main className="max-w-7xl w-full mx-auto px-4 py-6 flex-1 space-y-6">
        {/* ===================================================================== */}
        {/* ABA 1: CAMPO UNIFICADO (TUBULAÇÃO + EQUIPAMENTOS) + ÚLTIMOS REGISTROS */}
        {/* ===================================================================== */}
        {activeTab === 'campo' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* COLUNA ESQUERDA (2/3): BUSCA E LISTA DE LINHAS & EQUIPAMENTOS */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Buscar TAG da Linha, Equipamento, Isométrico ou Pasta STH..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setVisibleLimit(50);
                    }}
                    className="w-full pl-10 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'PENDENTES', label: 'A Executar' },
                    { id: 'SEMANA', label: `Prog. Sem-${activeWeek} (${kpis.weekCount})` },
                    { id: 'ANDAMENTO', label: `Em Andamento (${kpis.inProgressCount})` },
                    { id: 'CONCLUIDOS', label: `100% Concluídos (${kpis.doneCount})` },
                    { id: 'TODOS', label: `Todos (${items.length})` },
                  ].map((st) => (
                    <button
                      key={st.id}
                      onClick={() => {
                        setFilterStatus(st.id);
                        setVisibleLimit(50);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                        filterStatus === st.id
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white"
                  >
                    <option value="TODOS">Disciplina: Todas ({items.length})</option>
                    <option value="TUB">Tubulação ({kpis.tubCount})</option>
                    <option value="EQP">Equipamentos ({kpis.eqpCount})</option>
                  </select>

                  <select
                    value={filterArea}
                    onChange={(e) => setFilterArea(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white"
                  >
                    {uniqueAreas.map((a) => (
                      <option key={a} value={a}>{a === 'TODAS' ? 'Área: Todas' : a}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* CARDS DE TUBULAÇÃO & EQUIPAMENTOS */}
              <div className="space-y-2.5">
                {filteredItems.slice(0, visibleLimit).map((item) => {
                  const isDone = item.pct >= 100;
                  const baseM = Number(item.comp) > 0 ? Number(item.comp) : Number(item.areaM2) || 0;
                  const execM = (baseM * item.pct) / 100;
                  const execArea = (item.areaM2 * item.pct) / 100;
                  const itemDays = auditLogs.filter((l) => l.tag === item.tag && l.type === 'AVANCO').length;

                  return (
                    <div
                      key={item.id}
                      onClick={() => openFieldModal(item)}
                      className={`bg-slate-900 rounded-2xl p-4 border cursor-pointer transition hover:border-orange-500/70 ${
                        isDone
                          ? 'border-emerald-500/40 bg-emerald-950/10'
                          : String(item.semProg) === String(activeWeek)
                          ? 'border-orange-500/40'
                          : 'border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                                item.tipoItem === 'EQP'
                                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                              }`}
                            >
                              {item.tipoItem === 'EQP' ? 'EQUIPAMENTO' : `TUB • ${item.dn}`}
                            </span>
                            {String(item.semProg) === String(activeWeek) && (
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">
                                SEM-{activeWeek}
                              </span>
                            )}
                            {itemDays > 0 && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-sky-300">
                                {itemDays} dia(s) lançado(s)
                              </span>
                            )}
                          </div>
                          <h3 className="font-mono font-bold text-sm text-white break-all">{item.tag}</h3>
                          <p className="text-xs text-slate-400 truncate mt-0.5">
                            {item.area} • Doc: {item.iso}
                          </p>
                          {item.obs && <p className="text-[11px] text-orange-300 mt-1">Obs.: {item.obs}</p>}
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`inline-block text-sm font-black px-3 py-1 rounded-xl ${
                              isDone
                                ? 'bg-emerald-500 text-slate-950'
                                : item.pct > 0
                                ? 'bg-orange-500 text-slate-950'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {fmtNum(item.pct, 1)}%
                          </span>
                          <div className="text-xs font-bold text-slate-200 mt-1">
                            {fmtNum(execArea, 2)} / {fmtNum(item.areaM2, 2)} m²
                          </div>
                          {baseM > 0 && (
                            <div className="text-[11px] text-slate-400">
                              {fmtNum(execM, 1)} / {fmtNum(baseM, 1)} {item.tipoItem === 'EQP' ? 'm (equiv.)' : 'm'}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">
                        <div className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex justify-between">
                          <span className="text-slate-400">Isol. Lã (60%):</span>
                          <strong className="text-emerald-400">
                            {fmtNum(item.isolM ?? execM, 1)}m ({fmtNum(item.isolPct ?? item.pct, 0)}%)
                          </strong>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex justify-between">
                          <span className="text-slate-400">Funilaria (40%):</span>
                          <strong className="text-sky-400">
                            {fmtNum(item.montM ?? execM, 1)}m ({fmtNum(item.montPct ?? item.pct, 0)}%)
                          </strong>
                        </div>
                      </div>

                      <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden mt-2.5">
                        <div
                          className={`h-full transition-all ${isDone ? 'bg-emerald-500' : 'bg-orange-500'}`}
                          style={{ width: `${Math.min(100, item.pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}

                {filteredItems.length > visibleLimit && (
                  <button
                    onClick={() => setVisibleLimit((v) => v + 50)}
                    className="w-full py-3 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs font-bold text-slate-200"
                  >
                    Carregar mais ({filteredItems.length - visibleLimit} restantes)...
                  </button>
                )}
              </div>
            </div>

            {/* COLUNA DIREITA (1/3): HISTÓRICO MULTI-DIA AO VIVO DO PERFIL / CAMPO */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 h-fit lg:sticky lg:top-28">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                    <History className="w-4 h-4 text-orange-400" />
                    Últimos Lançamentos (Multi-Dia)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Acompanhe cada dia trabalhado na mesma linha ou equipamento
                  </p>
                </div>
                <button
                  onClick={() => setActiveTab('historico')}
                  className="text-[11px] font-bold text-sky-400 hover:text-sky-300"
                >
                  Ver tudo →
                </button>
              </div>

              {auditLogs.length === 0 ? (
                <div className="text-center py-8 px-3 text-xs text-slate-500 space-y-1">
                  <p className="font-semibold text-slate-400">Nenhum lançamento realizado nesta sessão ainda.</p>
                  <p>Clique em qualquer linha ou equipamento ao lado para registrar o avanço do dia.</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                  {auditLogs.slice(0, 20).map((log) => (
                    <div key={log.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                            log.type === 'RETRABALHO'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {log.type === 'RETRABALHO' ? 'RETRABALHO' : `Dia ${log.dayNum} no Item`}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">{log.fieldTime}</span>
                      </div>

                      <div className="font-mono text-xs font-bold text-white break-all">{log.tag}</div>
                      <div className="text-[11px] text-slate-400">
                        Perfil: <strong className="text-sky-300">{log.user}</strong>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 text-[10px] bg-slate-900 p-2 rounded-lg">
                        <div>
                          <span className="text-slate-400 block">Isol. Lã Acum.:</span>
                          <strong className="text-emerald-400">
                            {fmtNum(log.isolTotalM, 1)}m ({log.isolDeltaM >= 0 ? `+${fmtNum(log.isolDeltaM, 1)}` : fmtNum(log.isolDeltaM, 1)}m)
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Funilaria Acum.:</span>
                          <strong className="text-sky-400">
                            {fmtNum(log.montTotalM, 1)}m ({log.montDeltaM >= 0 ? `+${fmtNum(log.montDeltaM, 1)}` : fmtNum(log.montDeltaM, 1)}m)
                          </strong>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] pt-0.5">
                        <span className="text-slate-400">
                          {fmtNum(log.oldPct, 1)}% → <strong className="text-orange-400">{fmtNum(log.newPct, 1)}%</strong>
                        </span>
                       {(() => {
  const d =
    log.type === 'RETRABALHO'
      ? Math.abs(Number(log.execM2) || 0)
      : log.deltaM2 !== undefined
      ? Math.max(0, Number(log.deltaM2) || 0)
      : log.newPct !== undefined && log.oldPct !== undefined && log.areaM2
      ? Math.max(0, Number(((Number(log.areaM2) * (Number(log.newPct) - Number(log.oldPct))) / 100).toFixed(2)))
      : Math.max(0, Number(log.execM2) || 0);
  return (
    <span className="font-bold text-emerald-300">
      +{fmtNum(d, 2)} m² <span className="text-[10px] text-slate-500 font-normal">(acum: {fmtNum(log.execM2, 2)})</span>
    </span>
  );
})()}
                      </div>

                      {log.obs && <div className="text-[10px] text-slate-400 italic">“{log.obs}”</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===================================================================== */}
        {/* ABA 2: HISTÓRICO DETALHADO POR PERFIL E LINHA / EQUIPAMENTO           */}
        {/* ===================================================================== */}
        {activeTab === 'historico' && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">Histórico Completo de Lançamentos por Perfil / Linha / Equipamento</h2>
                <p className="text-xs text-slate-400">
                  Rastreabilidade multi-dia para o campo e planejamento (PCP) acompanharem cada turno executado no mesmo TAG.
                </p>
              </div>
              <button
                onClick={handleExportDailyExcel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-extrabold text-white"
              >
                <Download className="w-4 h-4" />
                Exportar Histórico / RDO (.xlsx)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Filtrar por TAG, Área ou Observação..."
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <select
                value={histProfileFilter}
                onChange={(e) => setHistProfileFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white font-semibold"
              >
                {uniqueLogProfiles.map((p) => (
                  <option key={p} value={p}>{p === 'TODOS' ? 'Perfil / Usuário: Todos' : p}</option>
                ))}
              </select>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500">
                Nenhum registro de histórico encontrado para este filtro.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      <th className="py-2.5 px-3">Data / Hora</th>
                      <th className="py-2.5 px-3">Perfil / Encarregado</th>
                      <th className="py-2.5 px-3">Dia no Item</th>
                      <th className="py-2.5 px-3">TAG / Equipamento</th>
                      <th className="py-2.5 px-3 text-right">Isol. Lã (Acum. / Ganho)</th>
                      <th className="py-2.5 px-3 text-right">Funilaria (Acum. / Ganho)</th>
                      <th className="py-2.5 px-3 text-right">Avanço (%)</th>
                      <th className="py-2.5 px-3 text-right">Área Exec. (m²)</th>
                      <th className="py-2.5 px-3">Observação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {filteredLogs.map((h) => (
                      <tr key={h.id} className="hover:bg-slate-800/40">
                        <td className="py-2 px-3 text-slate-300 font-mono whitespace-nowrap">{h.fieldTime}</td>
                        <td className="py-2 px-3 font-semibold text-sky-300">{h.user}</td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                            {h.dayNum > 0 ? `Dia ${h.dayNum}` : 'Retrab.'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-white">{h.tag}</td>
                        <td className="py-2 px-3 text-right text-emerald-400 font-semibold whitespace-nowrap">
                          {fmtNum(h.isolTotalM, 2)} m ({h.isolDeltaM >= 0 ? `+${fmtNum(h.isolDeltaM, 2)}` : fmtNum(h.isolDeltaM, 2)}m)
                        </td>
                        <td className="py-2 px-3 text-right text-sky-400 font-semibold whitespace-nowrap">
                          {fmtNum(h.montTotalM, 2)} m ({h.montDeltaM >= 0 ? `+${fmtNum(h.montDeltaM, 2)}` : fmtNum(h.montDeltaM, 2)}m)
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-orange-400">
                          {fmtNum(h.oldPct, 1)}% → {fmtNum(h.newPct, 1)}%
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
  {(() => {
    const d =
      h.type === 'RETRABALHO'
        ? Math.abs(Number(h.execM2) || 0)
        : h.deltaM2 !== undefined
        ? Math.max(0, Number(h.deltaM2) || 0)
        : h.newPct !== undefined && h.oldPct !== undefined && h.areaM2
        ? Math.max(0, Number(((Number(h.areaM2) * (Number(h.newPct) - Number(h.oldPct))) / 100).toFixed(2)))
        : Math.max(0, Number(h.execM2) || 0);
    return (
      <>
        <div className="font-bold text-emerald-400">+{fmtNum(d, 2)} m²</div>
        <div className="text-[10px] text-slate-500">acum: {fmtNum(h.execM2, 2)} m²</div>
      </>
    );
  })()}
</td>
                        <td className="py-2 px-3 text-slate-400">{h.obs}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ===================================================================== */}
        {/* ABA 3: PROGRAMAÇÃO SEMANAL                                            */}
        {/* ===================================================================== */}
        {activeTab === 'prog' && (
          <div className="space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-white">Programação Semanal de Isolamento Térmico</h2>
                  <p className="text-xs text-slate-400">Cole listas de TAGs direto do Excel ou selecione itens da base para programar a semana.</p>
                </div>
                <select
                  value={activeWeek}
                  onChange={(e) => setActiveWeek(e.target.value)}
                  className="bg-slate-950 border border-orange-500/50 text-orange-400 font-extrabold text-xs px-3.5 py-2 rounded-xl"
                >
                  {['145', '146', '147', '148', '149', '150', '151', '152'].map((w) => (
                    <option key={w} value={w}>Semana {w}</option>
                  ))}
                </select>
              <div>
   <div className="flex flex-wrap items-center gap-5">
                <div>
                  <span className="text-slate-400 block">Programado ({kpis.weekCount})</span>
                  <strong className="text-base text-amber-400">{fmtNum(kpis.weekProgM2, 1)} m²</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Realizado na Programação</span>
                  <strong className="text-base text-emerald-400">{fmtNum(kpis.weekExecM2, 1)} m²</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Fora da Prog. ({kpis.unschedCount})</span>
                  <strong className="text-base text-sky-400">{fmtNum(kpis.unschedExecM2, 1)} m²</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Retrabalho ({kpis.reworkCount})</span>
                  <strong className="text-base text-rose-400">{fmtNum(kpis.reworkM2, 1)} m²</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Total Realizado</span>
                  <strong className="text-base text-white">
                    {fmtNum(kpis.weekExecM2 + kpis.unschedExecM2 + kpis.reworkM2, 1)} m²
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Aderência Semanal</span>
                  <strong className="text-base text-orange-400">{fmtNum(kpis.weekAdherence, 1)}%</strong>
                </div>
              </div>
              </div>
</div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-extrabold">
                  <button
                    onClick={() => setSchedSubView('PROGRAMADAS')}
                    className={`px-3 py-1.5 rounded-lg ${schedSubView === 'PROGRAMADAS' ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}
                  >
                    Programadas ({kpis.weekCount})
                  </button>
                  <button
  onClick={() => setSchedSubView('FORA_PROG')}
  className={`px-3 py-1.5 rounded-lg ${schedSubView === 'FORA_PROG' ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}
>
  Fora da Prog. ({kpis.unschedCount})
</button>
                  <button
                    onClick={() => setSchedSubView('RESUMO')}
                    className={`px-3 py-1.5 rounded-lg ${schedSubView === 'RESUMO' ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}
                  >
                    Resumo Frentes
                  </button>
                  <button
                    onClick={() => setSchedSubView('ADICIONAR')}
                    className={`px-3 py-1.5 rounded-lg ${schedSubView === 'ADICIONAR' ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}
                  >
                    + Incluir da Base
                  </button>
                </div>

               <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => (user?.canSchedule ? handleCarryOverPrevWeek() : showToast('Sem permissão para programar.'))}
                  className="bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/40 font-bold text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 transition"
                >
                  ↻ Puxar Pendências (Sem. {Number(activeWeek) - 1})
                </button>

                <button
                  onClick={() => (user?.canSchedule ? setShowBatchProgModal(true) : showToast('Sem permissão para programar.'))}
                  className="bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-xs px-4 py-2 rounded-xl flex items-center gap-1.5"
                >
                  <ClipboardList className="w-4 h-4" /> Colar Lista do Excel (Lote)
                </button>
              </div>
              </div>

              {schedSubView !== 'RESUMO' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    placeholder="Filtrar TAG..."
                    value={schedSearch}
                    onChange={(e) => setSchedSearch(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <select
                    value={schedArea}
                    onChange={(e) => setSchedArea(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white"
                  >
                    {uniqueAreas.map((a) => (
                      <option key={a} value={a}>{a === 'TODAS' ? 'Todas as Áreas' : a}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
{schedSubView === 'FORA_PROG' && (
  <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-x-auto">
    <table className="w-full text-xs text-left">
      <thead className="bg-slate-900 text-slate-400 uppercase text-[10px]">
        <tr>
          <th className="py-2.5 px-3">TAG</th>
          <th className="py-2.5 px-3">Área</th>
          <th className="py-2.5 px-3 text-right">Lançado na Sem. {activeWeek}</th>
          <th className="py-2.5 px-3">Último Lançamento</th>
          <th className="py-2.5 px-3">Perfil</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-800/70">
        {kpis.unschedTagList.length === 0 ? (
          <tr>
            <td colSpan={5} className="py-6 text-center text-slate-500">
              Nenhum lançamento fora da programação na Semana {activeWeek}.
            </td>
          </tr>
        ) : (
          kpis.unschedTagList
            .map((tagKey) => {
              const logsDaTag = (auditLogs || []).filter((log) => {
                const datePart = String(log.fieldTime || '').split(' ')[0];
                const [dd, mm, yyyy] = datePart.split('/').map(Number);
                if (!dd || !mm || !yyyy) return false;
                const diffDays = Math.floor((new Date(yyyy, mm - 1, dd) - new Date(2024, 2, 4)) / 86400000);
                const logWeek = diffDays >= 0 ? String(Math.floor(diffDays / 7) + 1) : null;
                return (
                  String(logWeek) === String(activeWeek) &&
                  log.type !== 'RETRABALHO' &&
                  String(log.tag || '').trim().toUpperCase() === tagKey
                );
              });
              const m2Sem = logsDaTag.reduce((acc, l) => acc + (Number(l.execM2) || 0), 0);
              const itemBase = items.find((it) => String(it.tag || '').trim().toUpperCase() === tagKey);
              const lastLog = logsDaTag[0];
              return { tagKey, area: itemBase?.area || '-', m2Sem, lastLog };
            })
            .filter(
              (row) =>
                (schedArea === 'TODAS' || row.area === schedArea) &&
                (!schedSearch || `${row.tagKey} ${row.area}`.toLowerCase().includes(schedSearch.toLowerCase()))
            )
            .map((row) => (
              <tr key={row.tagKey} className="hover:bg-slate-900/60">
                <td className="py-2 px-3 font-mono font-bold text-white">{row.tagKey}</td>
                <td className="py-2 px-3 text-slate-300">{row.area}</td>
                <td className="py-2 px-3 text-right font-bold text-emerald-400">{fmtNum(row.m2Sem, 2)} m²</td>
                <td className="py-2 px-3 text-slate-400 font-mono">{row.lastLog?.fieldTime || '-'}</td>
                <td className="py-2 px-3 text-sky-300">{row.lastLog?.user || '-'}</td>
              </tr>
            ))
        )}
      </tbody>
    </table>
  </div>
)}
            {schedSubView === 'PROGRAMADAS' &&
              items
                .filter(
                  (it) =>
                    String(it.semProg) === String(activeWeek) &&
                    (schedArea === 'TODAS' || it.area === schedArea) &&
                    (!schedSearch || `${it.tag} ${it.area}`.toLowerCase().includes(schedSearch.toLowerCase()))
                )
                .map((it) => (
                  <div
                    key={it.id}
                    onClick={() => openFieldModal(it)}
                    className="bg-slate-900 p-3.5 rounded-2xl border border-orange-500/40 flex items-center justify-between gap-2 cursor-pointer hover:border-orange-400"
                  >
                    <div className="min-w-0">
                      <h4 className="font-mono font-bold text-xs text-white break-all">{it.tag}</h4>
                      <p className="text-[11px] text-slate-400">
                        {it.area} • {fmtNum(it.areaM2, 2)} m² {it.team ? `• ${it.team}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-black px-2.5 py-1 rounded-lg bg-orange-500/20 text-orange-300">
                        {fmtNum(it.pct, 1)}%
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleWeeklyItem(it);
                        }}
                        className="text-[11px] font-bold text-rose-400 bg-rose-950/60 border border-rose-500/30 px-2.5 py-1 rounded-lg"
                      >
                        Remover
                      </button>
                    </div>
                  </div>
                ))}

            {schedSubView === 'RESUMO' && (
              <div className="bg-slate-900 p-5 rounded-2xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-white">Consolidado por Frente (Sem-{activeWeek})</h3>
                  <button
                    onClick={() => {
                      const txt =
                        `*PROG. ISOLAMENTO UTE — SEM-${activeWeek}*\nTotal: ${kpis.weekCount} itens (${fmtNum(kpis.weekProgM2, 1)} m²)\n` +
                        weeklySummary.byTeam.map((t) => `- ${t.name}: ${t.count} itens | ${fmtNum(t.execM2, 1)}/${fmtNum(t.progM2, 1)} m²`).join('\n');
                      navigator.clipboard?.writeText(txt);
                      showToast('Resumo copiado para WhatsApp!');
                    }}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3 py-1.5 rounded-xl flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar WhatsApp
                  </button>
                </div>
              {weeklySummary.byTeam.map((t) => {
  const isOpen = expandedTeam === t.name;

  // Calcula o total de m² do dia vigente (Hoje)
  const _d = new Date();
  const _iso = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, '0')}-${String(_d.getDate()).padStart(2, '0')}`;
  const _br = `${String(_d.getDate()).padStart(2, '0')}/${String(_d.getMonth() + 1).padStart(2, '0')}/${_d.getFullYear()}`;
  const _todayObj = (t.daily || []).find((dy) => {
    const dt = String(dy?.date || dy?.day || '');
    return dt === _iso || dt === _br || dt.startsWith(_iso);
  });
  const todayM2 = _todayObj
    ? (Array.isArray(_todayObj.logs)
        ? _todayObj.logs.reduce((s, lg) => s + Number(lg.m2 || 0), 0)
        : Number(_todayObj.m2 ?? _todayObj.totalM2 ?? 0))
    : 0;

  return (
    <div key={t.name} className="rounded-xl bg-slate-950 border border-slate-800 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setExpandedTeam(isOpen ? null : t.name)}
        className="w-full p-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-slate-900/60 transition"
      >
        <div className="flex items-center gap-2">
          <span className="text-slate-500 text-[10px]">{isOpen ? '▼' : '▶'}</span>
          <span className="font-bold text-slate-200">
            {t.name}{' '}
            <span className="text-slate-500 font-normal">
              ({t.count} {t.count === 1 ? 'item' : 'itens'} prog.
              {t.unschedCount > 0 ? ` + ${t.unschedCount} fora` : ''})
            </span>
          </span>
        </div>
        <div className="flex items-center gap-3 font-black">
          <span className="text-amber-400">
            Hoje: {fmtNum(todayM2, 1)} m²
          </span>
          <span className="text-emerald-400">
            Prog: {fmtNum(t.execM2, 1)} / {fmtNum(t.progM2, 1)} m²
          </span>
          {t.unschedM2 > 0 && (
            <span className="text-sky-400">Fora: +{fmtNum(t.unschedM2, 1)} m²</span>
          )}
          <span className="text-white">Total: {fmtNum(t.totalExecM2, 1)} m²</span>
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-slate-800 bg-slate-900/40 p-3 space-y-2">
          {t.daily.length === 0 ? (
            <p className="text-slate-500 text-center py-2">
              Nenhum lançamento diário registrado na Semana {activeWeek}.
            </p>
          ) : (
            t.daily.map((day) => (
              <div key={day.date} className="bg-slate-950/80 border border-slate-800/80 rounded-lg p-2.5">
                <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-slate-800/70">
                  <span className="font-mono font-bold text-orange-400">{day.date}</span>
                  <span className="font-bold text-white">{fmtNum(day.totalM2, 2)} m² no dia</span>
                </div>
                <div className="space-y-1">
                  {day.logs.map((lg, idx) => (
                    <div key={`${lg.tag}-${idx}`} className="flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-slate-200">{lg.tag}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            lg.isRework
                              ? 'bg-rose-500/20 text-rose-400'
                              : lg.isProg
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-sky-500/20 text-sky-400'
                          }`}
                        >
                          {lg.isRework ? 'RETRABALHO' : lg.isProg ? 'PROG' : 'FORA PROG'}
                        </span>
                      </div>
                      <span className="font-mono text-slate-300">{fmtNum(lg.m2, 2)} m²</span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
})}
               </div>
            )}

            {schedSubView === 'ADICIONAR' &&
              items
                .filter(
                  (it) =>
                    String(it.semProg) !== String(activeWeek) &&
                    it.pct < 100 &&
                    (schedArea === 'TODAS' || it.area === schedArea) &&
                    (!schedSearch || `${it.tag} ${it.area}`.toLowerCase().includes(schedSearch.toLowerCase()))
                )
                .slice(0, 50)
                .map((it) => (
                  <div key={it.id} className="bg-slate-900 p-3.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-xs text-white truncate">{it.tag}</div>
                      <div className="text-[11px] text-slate-400">
                        {it.area} • {fmtNum(it.areaM2, 2)} m²
                      </div>
                    </div>
                    <button
                      onClick={() => toggleWeeklyItem(it)}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
                    >
                      + Programar
                    </button>
                  </div>
                ))}
          </div>
        )}

        {/* ===================================================================== */}
        {/* ABA 4: PAINEL / PCP — VISÃO GERAL & KPIS (ESTILO PAINTTRACK FIELD)    */}
        {/* ===================================================================== */}
        {activeTab === 'painel' && (
          <div className="space-y-6">
            {/* 4 CARDS DE KPI PRINCIPAIS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                  <span>ESCOPO TOTAL ISOLAMENTO UTE</span>
                  <Layers className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-black text-white">{fmtNum(kpis.totalM2, 2)} m²</div>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="text-emerald-400 font-bold">
                    Real: {fmtNum(kpis.execM2, 1)} m² ({fmtNum(kpis.pctGlobal, 1)}%)
                  </span>
                  <span className="text-orange-400 font-semibold">Saldo: {fmtNum(kpis.saldoM2, 1)} m²</span>
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full mt-2 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-orange-500"
                    style={{ width: `${Math.min(100, kpis.pctGlobal)}%` }}
                  />
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                  <span>ISOL. LÃ (60%) vs FUNILARIA (40%)</span>
                  <Paintbrush className="w-4 h-4 text-sky-400" />
                </div>
                <div className="text-2xl font-black text-sky-400">{fmtNum(kpis.pctGlobal, 1)}%</div>
                <div className="mt-2 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-emerald-400 font-semibold">1. Isolamento Lã:</span>
                    <strong className="text-white">
                      {fmtNum(kpis.isolEqM2, 1)} m² ({fmtNum(kpis.isolGlobalPct, 1)}%)
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sky-400 font-semibold">2. Funilaria Campo:</span>
                    <strong className="text-white">
                      {fmtNum(kpis.montEqM2, 1)} m² ({fmtNum(kpis.montGlobalPct, 1)}%)
                    </strong>
                  </div>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                  <span>TUBULAÇÃO vs EQUIPAMENTOS</span>
                  <HardHat className="w-4 h-4 text-orange-400" />
                </div>
                <div className="text-2xl font-black text-white">{items.length} itens</div>
                <div className="mt-2 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-300">Tubulação ({kpis.tubCount}):</span>
                    <strong className="text-emerald-400">
                      {fmtNum(kpis.tubExecM2, 0)} / {fmtNum(kpis.tubM2, 0)} m² ({fmtNum(kpis.tubPct, 1)}%)
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300">Equipamentos ({kpis.eqpCount}):</span>
                    <strong className="text-sky-400">
                      {fmtNum(kpis.eqpExecM2, 0)} / {fmtNum(kpis.eqpM2, 0)} m² ({fmtNum(kpis.eqpPct, 1)}%)
                    </strong>
                  </div>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                  <span>STATUS DE CONCLUSÃO (UTE)</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-black text-orange-400">
                  {kpis.doneCount} <span className="text-sm font-normal text-slate-400">/ {items.length}</span>
                </div>
                <div className="mt-2 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-emerald-400">100% Concluídos:</span>
                    <strong className="text-white">{kpis.doneCount} itens</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sky-400">Em Andamento:</span>
                    <strong className="text-white">{kpis.inProgressCount} itens</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* BARRA DE EXPORTAÇÃO EXCEL (.XLSX) CLARA E ESTRUTURADA */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                    Exportação Excel Estruturada (.xlsx) — RDO Diário, Semanal e Base Geral PCP
                  </h3>
                  <p className="text-xs text-slate-400">
                    Gera planilhas multi-abas prontas para fechamento de medição, RDO e curva S (com Isolamento Lã 60%, Funilaria 40% e Histórico Multi-Dia).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Data RDO:</span>
                  <input
                    type="date"
                    value={exportDate}
                    onChange={(e) => setExportDate(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs font-bold text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  onClick={handleExportDailyExcel}
                  className="bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-xs py-3 px-4 rounded-xl flex items-center justify-center gap-2 shadow"
                >
                  <Download className="w-4 h-4" /> Exportar RDO do Dia (.xlsx)
                </button>
                <button
                  onClick={handleExportWeeklyExcel}
                  className="bg-sky-600 hover:bg-sky-500 text-white font-extrabold text-xs py-3 px-4 rounded-xl flex items-center justify-center gap-2 shadow"
                >
                  <Download className="w-4 h-4" /> Exportar Sem-{activeWeek} (.xlsx)
                </button>
                <button
                  onClick={handleExportFullExcel}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs py-3 px-4 rounded-xl flex items-center justify-center gap-2 shadow"
                >
                  <Download className="w-4 h-4" /> Exportar Base Geral PCP (.xlsx)
                </button>
              </div>
              <label className="mt-2 bg-slate-800 hover:bg-slate-700 border border-dashed border-emerald-500/60 text-emerald-300 font-extrabold text-xs py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer">
                <FileSpreadsheet className="w-4 h-4" />
                Importar Avanços do Planejador (.xlsx) — Tubulação ou Mecânica
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleSelectPlannerExcel}
                  className="hidden"
                />
              </label>
            </div>

            {/* GRÁFICOS VISÃO GERAL: PACOTES EAP + TOP 10 ÁREAS */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* AVANÇO POR PACOTE EAP (2/3) */}
              <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Avanço Físico por Pacote EAP (Tubulação + Equipamentos)</h3>
                  <p className="text-xs text-slate-400">Consolidado em tempo real conforme apontamentos de campo</p>
                </div>

                <div className="space-y-3.5">
                  {eapBreakdown.map((pkg) => (
                    <div key={pkg.cod} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between text-xs gap-1">
                        <span className="font-bold text-slate-200">
                          {pkg.cod} {pkg.nome} <span className="text-slate-500 font-normal">({pkg.count} itens)</span>
                        </span>
                        <span className="font-mono text-slate-300">
                          <strong className="text-emerald-400">{fmtNum(pkg.areaExec, 1)}</strong> / {fmtNum(pkg.areaScope, 1)} m² (
                          <strong className="text-orange-400">{fmtNum(pkg.pct, 1)}%</strong>)
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-sky-500 transition-all duration-500"
                          style={{ width: `${Math.min(100, pkg.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* DONUT SVG DISTRIBUIÇÃO DE ESCOPO POR PACOTE (1/3) */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Distribuição de Escopo por Pacote</h3>
                  <p className="text-xs text-slate-400 mb-3">Participação no escopo total ({fmtNum(kpis.totalM2, 0)} m²)</p>
                  {(() => {
                    const total = eapBreakdown.reduce((s, x) => s + x.areaScope, 0) || 1;
                    let acc = 0;
                    const r = 56;
                    const c = 2 * Math.PI * r;
                    return (
                      <div className="flex items-center justify-center my-2">
                        <svg width="156" height="156" viewBox="0 0 156 156">
                          {eapBreakdown.map((p, idx) => {
                            const frac = p.areaScope / total;
                            const dash = `${frac * c} ${c}`;
                            const offset = -acc * c;
                            acc += frac;
                            return (
                              <circle
                                key={p.cod}
                                cx="78"
                                cy="78"
                                r={r}
                                fill="transparent"
                                stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                                strokeWidth="22"
                                strokeDasharray={dash}
                                strokeDashoffset={offset}
                                transform="rotate(-90 78 78)"
                              />
                            );
                          })}
                          <text x="78" y="74" textAnchor="middle" fill="#ffffff" fontSize="14" fontWeight="bold">
                            {fmtNum(kpis.pctGlobal, 1)}%
                          </text>
                          <text x="78" y="91" textAnchor="middle" fill="#94a3b8" fontSize="10">
                            Avanço UTE
                          </text>
                        </svg>
                      </div>
                    );
                  })()}
                </div>

                <div className="space-y-1.5 mt-2">
                  {eapBreakdown.map((p, idx) => (
                    <div key={p.cod} className="flex items-center justify-between text-xs bg-slate-950 px-2.5 py-1.5 rounded-lg border border-slate-800/80">
                      <div className="flex items-center gap-2 truncate">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }} />
                        <span className="text-slate-300 truncate">{p.short}</span>
                      </div>
                      <span className="font-mono font-bold text-white shrink-0">{fmtNum(p.areaScope, 0)} m²</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* TOP 10 ÁREAS EM VOLUME DE ISOLAMENTO */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">Top 10 Áreas da Planta — Previsto vs. Executado (m²)</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
                {topAreasChart.map((a) => (
                  <div key={a.area} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-slate-200 truncate max-w-[55%]">{a.area}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        <strong className="text-emerald-400">{fmtNum(a.executado, 1)}</strong> / {fmtNum(a.previsto, 1)} m² ({fmtNum(a.pct, 1)}%)
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, a.pct)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================== */}
        {/* ABA 5: RETRABALHO                                                     */}
        {/* ===================================================================== */}
        {activeTab === 'retrabalho' && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div>
              <h2 className="text-base font-extrabold text-white">Reabertura de Itens / Retrabalho de Isolamento</h2>
              <p className="text-xs text-slate-400">Selecione um item já avançado para estornar percentual devido a dano mecânico, teste ou interferência.</p>
            </div>
            <div className="space-y-2">
              {items
                .filter((it) => it.pct > 0)
                .slice(0, 50)
                .map((it) => (
                  <div key={it.id} className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-mono font-bold text-xs text-white truncate">{it.tag}</h4>
                      <span className="text-[11px] text-slate-400">
                        {it.area} • Atual: <strong className="text-orange-400">{fmtNum(it.pct, 1)}%</strong>
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        if (!user?.canRework) return showToast('Sem permissão para retrabalho.');
                        setReworkItem(it);
                        setReworkPct(Math.max(0, it.pct - 20));
                      }}
                      className="px-3 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-500/40 text-xs font-extrabold shrink-0"
                    >
                      Reabrir Item
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* ===================================================================== */}
        {/* ABA 6: EQUIPES & ENCARREGADOS                                         */}
        {/* ===================================================================== */}
        {activeTab === 'app' && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <h3 className="font-extrabold text-base text-white">Cadastro de Equipes & Encarregados de Isolamento</h3>
              <p className="text-xs text-slate-400">Frentes disponíveis na seleção de perfil e nos apontamentos de campo.</p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Nome do Encarregado / Frente (Ex: Encarregado 05 — HRSG Noturno)"
                value={newForemanName}
                onChange={(e) => setNewForemanName(e.target.value)}
                className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white"
              />
              <button
                onClick={() => {
                  if (!newForemanName.trim()) return;
                  const u = [...foremenList, newForemanName.trim()];
                  setForemenList(u);
                  localStorage.setItem('isotrack_foremen', JSON.stringify(u));
                  setNewForemanName('');
                  showToast('Equipe adicionada!');
                }}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl"
              >
                + Adicionar
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {foremenList.map((f, i) => (
                <div key={i} className="text-xs bg-slate-950 px-3.5 py-3 rounded-xl border border-slate-800 font-semibold text-slate-200">
                  {f}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* ======================================================================= */}
      {/* MODAL DE LANÇAMENTO EM CAMPO (METROS `m` <-> PORCENTAGEM `%` MANUAL)    */}
      {/* ======================================================================= */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-xl rounded-2xl p-5 shadow-2xl space-y-4 my-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                    selectedItem.tipoItem === 'EQP'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  }`}
                >
                  {selectedItem.tipoItem === 'EQP' ? 'EQUIPAMENTO' : `TUBULAÇÃO • ${selectedItem.dn}`}
                </span>
                <h3 className="font-mono font-black text-base text-white mt-1 break-all">{selectedItem.tag}</h3>
                <p className="text-xs text-slate-400">
                  {selectedItem.area} • Área Total: <strong className="text-white">{fmtNum(selectedItem.areaM2, 2)} m²</strong>
                  {modalCalc.hasBaseLen && (
                    <>
                      {' '}• Base Linear: <strong className="text-white">{fmtNum(modalCalc.baseLen, 2)} {selectedItem.tipoItem === 'EQP' ? 'm (equiv.)' : 'm'}</strong>
                    </>
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  handleIsolPctChange('100');
                  handleMontPctChange('100');
                }}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs px-3 py-2 rounded-xl shrink-0"
              >
                Concluir 100%
              </button>
            </div>

            {/* ETAPA 1: ISOLAMENTO DE LÃ (60%) — METRO + % MANUAL SINCRONIZADOS */}
            <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex justify-between items-center text-xs font-extrabold">
                <span className="text-emerald-400">1. Isolamento de Lã (Isotubo / Manta / Painel)</span>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded">Peso 60%</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                {modalCalc.hasBaseLen && (
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Digitar em Metros ({selectedItem.tipoItem === 'EQP' ? 'm equiv.' : 'm'}):
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={modalCalc.baseLen}
                        value={isolMetersInput}
                        onChange={(e) => handleIsolMetersChange(e.target.value)}
                        className="w-full bg-slate-900 border border-emerald-500/50 rounded-lg px-3 py-2 text-sm font-black text-white focus:outline-none"
                      />
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">/{fmtNum(modalCalc.baseLen, 1)}m</span>
                    </div>
                  </div>
                )}

                <div className={modalCalc.hasBaseLen ? '' : 'sm:col-span-2'}>
                  <label className="block text-[10px] text-orange-300 font-bold mb-1">
                    OU Digitar Porcentagem (%) Manual:
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={isolPctInput}
                      onChange={(e) => handleIsolPctChange(e.target.value)}
                      className="w-full bg-slate-900 border border-orange-500/50 rounded-lg px-3 py-2 text-sm font-black text-orange-300 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-orange-400">%</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-1.5 pt-0.5">
                {[0, 25, 50, 75, 100].map((v) => (
                  <button
                    type="button"
                    key={v}
                    onClick={() => handleSetStageQuickPct('isol', v)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold border transition ${
                      Math.round(modalCalc.isolPct) === v
                        ? 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {v}%
                  </button>
                ))}
              </div>
            </div>

            {/* ETAPA 2: MONTAGEM DE FUNILARIA EM CAMPO (40%) — METRO + % MANUAL SINCRONIZADOS */}
            <div className="bg-slate-950 border border-sky-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex justify-between items-center text-xs font-extrabold">
                <span className="text-sky-400">2. Montagem de Funilaria em Campo (Alumínio)</span>
                <span className="text-[10px] bg-sky-500/20 text-sky-300 px-2 py-0.5 rounded">Peso 40%</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                {modalCalc.hasBaseLen && (
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Digitar em Metros ({selectedItem.tipoItem === 'EQP' ? 'm equiv.' : 'm'}):
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={modalCalc.baseLen}
                        value={montMetersInput}
                        onChange={(e) => handleMontMetersChange(e.target.value)}
                        className="w-full bg-slate-900 border border-sky-500/50 rounded-lg px-3 py-2 text-sm font-black text-white focus:outline-none"
                      />
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">/{fmtNum(modalCalc.baseLen, 1)}m</span>
                    </div>
                  </div>
                )}

                <div className={modalCalc.hasBaseLen ? '' : 'sm:col-span-2'}>
                  <label className="block text-[10px] text-orange-300 font-bold mb-1">
                    OU Digitar Porcentagem (%) Manual:
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={montPctInput}
                      onChange={(e) => handleMontPctChange(e.target.value)}
                      className="w-full bg-slate-900 border border-orange-500/50 rounded-lg px-3 py-2 text-sm font-black text-orange-300 focus:outline-none"
                    />
                    <span className="text-xs font-bold text-orange-400">%</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-1.5 pt-0.5">
                {[0, 25, 50, 75, 100].map((v) => (
                  <button
                    type="button"
                    key={v}
                    onClick={() => handleSetStageQuickPct('mont', v)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold border transition ${
                      Math.round(modalCalc.montPct) === v
                        ? 'bg-sky-600 border-sky-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {v}%
                  </button>
                ))}
              </div>
            </div>

            {/* MOSTRADORES EM TEMPO REAL: %, METROS EQUIVALENTES E ÁREA EXECUTADA M² */}
            <div className="bg-slate-950 border border-orange-500/40 rounded-xl p-3 grid grid-cols-3 gap-2 text-center">
              <div>
                <span className="text-[10px] text-slate-400 block font-bold">AVANÇO PONDERADO</span>
                <span className="text-lg font-black text-orange-400">{fmtNum(modalCalc.weightedPct, 1)}%</span>
              </div>
              <div className="border-x border-slate-800">
                <span className="text-[10px] text-slate-400 block font-bold">METROS EQUIV.</span>
                <span className="text-sm font-black text-sky-300">
                  {modalCalc.hasBaseLen ? `${fmtNum(modalCalc.equivMeters, 1)} / ${fmtNum(modalCalc.baseLen, 1)} m` : '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-bold">ÁREA EXECUTADA</span>
                <span className="text-base font-black text-emerald-400">{fmtNum(modalCalc.execM2, 2)} m²</span>
              </div>
            </div>

            {/* HISTÓRICO MULTI-DIA ANTERIOR DESTE ITEM */}
            {(() => {
              const itemLogs = auditLogs.filter((l) => l.tag === selectedItem.tag);
              if (itemLogs.length === 0) return null;
              return (
                <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-1.5 max-h-28 overflow-y-auto">
                  <div className="text-[11px] font-bold text-orange-300">
                    Histórico anterior neste item ({itemLogs.length} lançamento(s)):
                  </div>
                  {itemLogs.map((h) => (
                    <div key={h.id} className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
                      <span>
                        <strong className="text-emerald-400">{h.dayNum > 0 ? `Dia ${h.dayNum}` : 'Retrab.'}</strong> ({h.fieldTime}) — {h.user}
                      </span>
                      <span className="font-mono text-slate-200">
                        Isol: {fmtNum(h.isolTotalM, 1)}m | Funil: {fmtNum(h.montTotalM, 1)}m ({fmtNum(h.newPct, 1)}%)
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* CAMPOS DE EQUIPE E OBSERVAÇÃO */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] text-slate-400 font-bold mb-1">Equipe / Encarregado</label>
                <input
                  type="text"
                  placeholder="Encarregado"
                  value={teamInput}
                  onChange={(e) => setTeamInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 font-bold mb-1">Observação de Campo</label>
                <input
                  type="text"
                  placeholder="Ex: Trecho reto concluído, falta curva..."
                  value={obsInput}
                  onChange={(e) => setObsInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmFieldUpdate}
                className="w-2/3 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold text-xs shadow-lg"
              >
                Confirmar Avanço ({fmtNum(modalCalc.weightedPct, 1)}% • {fmtNum(modalCalc.execM2, 2)} m²)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE RETRABALHO */}
      {reworkItem && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-md rounded-2xl p-5 space-y-3">
            <h3 className="font-mono font-black text-sm text-white break-all">Retrabalho: {reworkItem.tag}</h3>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Novo Percentual Válido (%)</label>
              <input
                type="number"
                min="0"
                max="99"
                value={reworkPct}
                onChange={(e) => setReworkPct(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-black text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Motivo Técnico Obrigatório</label>
              <input
                type="text"
                placeholder="Descreva o motivo do retrabalho..."
                value={reworkReason}
                onChange={(e) => setReworkReason(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setReworkItem(null)} className="flex-1 py-2.5 rounded-xl bg-slate-800 text-xs font-bold text-slate-300">
                Cancelar
              </button>
              <button onClick={handleConfirmRework} className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs">
                Confirmar Estorno
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL COLAR PROGRAMAÇÃO DO EXCEL */}
      {showBatchProgModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-lg rounded-2xl p-5 space-y-3">
            <h3 className="font-extrabold text-base text-white">Colar Lista de TAGs do Excel (Sem-{activeWeek})</h3>
            <textarea
              rows={5}
              placeholder="Cole a coluna de TAGs do Excel aqui..."
              value={batchPasteText}
              onChange={(e) => setBatchPasteText(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs font-mono text-white"
            />
            <input
              type="text"
              placeholder="Encarregado padrão (Opcional)"
              value={batchDefaultTeam}
              onChange={(e) => setBatchDefaultTeam(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            {batchPasteText.trim() && (
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs space-y-1">
                <div className="font-extrabold text-emerald-400">
                  {batchParsedPreview.matched.length} item(ns) localizado(s) na base (+{fmtNum(batchParsedPreview.totalAreaM2, 1)} m²)
                </div>
                {batchParsedPreview.newItems.length > 0 && (
                  <label className="flex items-center gap-2 font-bold text-sky-300">
                    <input type="checkbox" checked={includeNewInBatch} onChange={(e) => setIncludeNewInBatch(e.target.checked)} />
                    Incluir {batchParsedPreview.newItems.length} linha(s) extra(s) não listadas
                  </label>
                )}
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={() => setShowBatchProgModal(false)} className="flex-1 py-2.5 rounded-xl bg-slate-800 text-xs font-bold text-slate-300">
                Cancelar
              </button>
              <button onClick={handleConfirmBatchSchedule} className="w-2/3 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-xs">
                Programar na Sem-{activeWeek}
              </button>
            </div>
          </div>
        </div>
      )}
   {showImportModal && importPreview && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-lg rounded-2xl p-5 space-y-4">
            <div>
              <h3 className="font-extrabold text-base text-white">Prévia da Importação de Avanços</h3>
              <p className="text-xs text-slate-400">
                Arquivo: <strong className="text-slate-200">{importPreview.fileName}</strong> • Aba:{' '}
                <strong className="text-sky-400">{importPreview.sheetName}</strong> • Colunas:{' '}
                <strong className="text-emerald-400">{importPreview.tagCol}</strong> e{' '}
                <strong className="text-orange-400">{importPreview.pctCol}</strong>
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-xl p-3">
                <div className="text-lg font-black text-emerald-400">{importPreview.toUpdate.length}</div>
                <div className="text-slate-300">Serão atualizados</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-lg font-black text-sky-400">{importPreview.skippedHigherField.length}</div>
                <div className="text-slate-400">Mantidos (campo ≥ planilha)</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-lg font-black text-orange-400">{importPreview.notFound.length}</div>
                <div className="text-slate-400">Não encontrados</div>
              </div>
            </div>

            {importPreview.toUpdate.length > 0 && (
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 max-h-40 overflow-y-auto space-y-1 text-xs">
                {importPreview.toUpdate.slice(0, 30).map((u) => (
                  <div key={u.item.id} className="flex justify-between gap-2">
                    <span className="font-mono text-white truncate">{u.item.tag}</span>
                    <span className="text-emerald-400 font-bold shrink-0">
                      {u.oldPct}% → {u.newPct}%
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => {
                  setShowImportModal(false);
                  setImportPreview(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-xs font-bold text-slate-300"
              >
                Cancelar
              </button>
              <button
                disabled={importPreview.toUpdate.length === 0}
                onClick={handleConfirmPlannerImport}
                className="w-2/3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-extrabold text-xs"
              >
                Confirmar e Atualizar ({importPreview.toUpdate.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
