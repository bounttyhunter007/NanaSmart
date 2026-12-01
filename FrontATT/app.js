const { createApp, ref, reactive, computed, onMounted, onUnmounted, watch, nextTick } = Vue;
const BASE = 'http://127.0.0.1:9000';

// Helper: ordena por nível de severidade (critica → alta → media → baixa)
const NIVEL_PRIORIDADE = { A: 0, B: 1, C: 2, critica: 0, alta: 1, media: 2, baixa: 3 };
function sortByNivel(items, campo = 'nivel') {
  return items.sort((a, b) => (NIVEL_PRIORIDADE[a[campo]] ?? 3) - (NIVEL_PRIORIDADE[b[campo]] ?? 3));
}

// Helper: ordena por tipo de usuário (admin → gestor → tecnico → operador)
const TIPO_USUARIO_PRIORIDADE = { admin: 0, gestor: 1, tecnico: 2, operador: 3 };
function sortByTipoUsuario(items, campo = 'tipo_usuario') {
  return items.sort((a, b) => (TIPO_USUARIO_PRIORIDADE[a[campo]] ?? 3) - (TIPO_USUARIO_PRIORIDADE[b[campo]] ?? 3));
}

createApp({
  components: { LiveChart: globalThis.NanaLiveChart?.component, MeasurementSample: globalThis.NanaLiveChart?.sampleComponent },
  setup() {
    const token = ref(localStorage.getItem('sentinel_token') || '');
    const refreshTk = ref(localStorage.getItem('sentinel_refresh') || '');
    const me = ref(null);
    const view = ref('dashboard');
    const loading = ref(false);
    const loginLoading = ref(false);
    const loginError = ref('');
    const loginForm = reactive({ username: '', password: '' });
    const kpis = ref(null);
    const dashAlerts = ref([]);
    const dashAlertsCollapsed = ref(false);
    const dashOrdensCollapsed = ref(false);
    const alertCount = ref(0);
    const toasts = ref([]);
    const globalEmpresa = ref('');  // Filtro global por empresa (admin)

    // ─ Theme (dark/light) ───────────────────────
    const darkMode = ref(localStorage.getItem('nanasmart_theme') !== 'light');
    function applyTheme() {
      if (darkMode.value) {
        document.documentElement.classList.remove('light-mode');
      } else {
        document.documentElement.classList.add('light-mode');
      }
    }
    function toggleTheme() {
      darkMode.value = !darkMode.value;
      localStorage.setItem('nanasmart_theme', darkMode.value ? 'dark' : 'light');
      applyTheme();
    }
    // Aplica o tema salvo imediatamente
    applyTheme();

    // ─ Dashboard chart filters ──────────────────────
    const dashTelemetriaEquip = ref('');
    const dashTelemetriaSensor = ref('');
    const dashCustoSetor = ref('');
    const dashSetor = ref('');
    const dashEquipamento = ref('');
    const explainerCollapsed = ref(true);
    const dashboardKpis = ref([]);
    const dashboardSummary = ref(null);
    const dashboardKpisLoading = ref(false);
    const dashboardKpisError = ref(null);
    let dashboardSummaryRequest = 0;

    const lists = reactive({
      equipamentos: [], alertas: [], ordens: [],
      sensores: [], leituras: [], historico: [], empresas: [],
      usuarios: [], localizacoes: [], prompts: []
    });
    const trendMonitor = reactive({ busy: false, updatedAt: null, error: '', newCount: 0 });
    let trendPollTimer = null;
    let trendMonitorRequest = 0;
    let knownTrendConditions = null;
    function resetTrendMonitoring() {
      ++trendMonitorRequest; knownTrendConditions = null; trendAlerts.value = [];
      Object.assign(trendMonitor, { busy: false, updatedAt: null, error: '', newCount: 0 });
    }
    function stopTrendPolling() {
      if (trendPollTimer !== null) clearInterval(trendPollTimer);
      trendPollTimer = null;
    }
    function startTrendPolling() {
      stopTrendPolling();
      if (!token.value || isOperador.value) return;
      trendPollTimer = setInterval(refreshTrendMonitoring, 30000);
    }
    const trendAlerts = ref([]); // Painel de tendências de risco
    const trendDataCache = reactive({}); // sensor_id -> dados de tendência + ai_analysis
    const trendAILoading = reactive({}); // sensor_id -> booleano
    const trendConfigModal = reactive({
      open: false, loading: false, saving: false,
      sensorId: '', equipamentoId: '',
      form: {},
      isGlobal: false, error: ''
    });
    const leiturasTodayCount = ref(0);
    const leiturasTotalCount = ref(0);
    const pages = reactive({
      equipamentos: { next: null, prev: null },
      alertas: { next: null, prev: null },
      ordens: { next: null, prev: null },
      historico: { next: null, prev: null },
      sensores: { next: null, prev: null },
      leituras: { next: null, prev: null },
      empresas: { next: null, prev: null },
      usuarios: { next: null, prev: null },
      localizacoes: { next: null, prev: null },
    });
    const filters = reactive({
      equipamentos: { search: '', status: '', empresa: '', setor: '', criticidade: '' },
      alertas: { search: '', nivel: '', origem: '', equipamento: '', sensor: '', from: '', to: '', status: '', setor: '' },
      ordens: { search: '', status: 'em_aberto', prioridade: '', tipo_os: '', origem_abertura: '', abertas: true, responsavel_escopo: '', responsavel: '', equipamento: '', setor: '', risco_seguranca: '' },
      historico: { search: '', data_de: '', data_ate: '', custo_min: '', custo_max: '' },
      empresas: { search: '' },
      usuarios: { search: '' },
      localizacoes: { search: '', setor: '' },
    });

    const locationState = reactive({ rows: [], busy: false, error: '', sectorPage: 1, equipmentPage: 1 });
    let locationRequest = 0;
    const locationText = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
    const locationGroups = computed(() => {
      const groups = new Map();
      for (const row of locationState.rows) {
        const sector = String(row.setor || '').trim().replace(/\s+/g, ' ') || 'Sem setor informado';
        const key = JSON.stringify([row.companyId, locationText(sector)]);
        if (!groups.has(key)) groups.set(key, { key, sector, company: row.company, items: [] });
        groups.get(key).items.push(row);
      }
      return [...groups.values()].map(group => ({ ...group,
        items: group.items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }) || a.id - b.id),
      })).sort((a, b) => a.sector.localeCompare(b.sector, 'pt-BR', { numeric: true }) || a.company.localeCompare(b.company, 'pt-BR'));
    });
    const filteredLocationGroups = computed(() => {
      const search = locationText(filters.localizacoes.search).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return locationGroups.value
        .map(group => ({ ...group, items: group.items.filter(row =>
          locationText(`${row.name} ${row.equipamento} ${row.numero_serie || ''} ${group.sector} ${group.company}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(search)) }))
        .filter(group => group.items.length);
    });
    const locationEquipmentCount = computed(() => filteredLocationGroups.value.reduce((total, group) => total + group.items.length, 0));
    const locationInactiveCount = computed(() => filteredLocationGroups.value.reduce((total, group) =>
      total + group.items.filter(row => row.status === 'inativo').length, 0));
    function locationGroupStats(group) {
      const items = group?.items || [];
      return {
        ativos: items.filter(row => row.status === 'ativo').length,
        inativos: items.filter(row => row.status === 'inativo').length,
      };
    }
    const locationSectorPageCount = computed(() => Math.max(1, Math.ceil(filteredLocationGroups.value.length / 5)));
    const locationSectorPage = computed(() => Math.max(1, Math.min(locationState.sectorPage, locationSectorPageCount.value)));
    const locationSectorRows = computed(() => filteredLocationGroups.value.slice((locationSectorPage.value - 1) * 5, locationSectorPage.value * 5));
    const selectedLocationGroup = computed(() => locationSectorRows.value.find(group => group.key === filters.localizacoes.setor) || locationSectorRows.value[0] || null);
    const locationEquipmentPageCount = computed(() => Math.max(1, Math.ceil((selectedLocationGroup.value?.items.length || 0) / 4)));
    const locationEquipmentPage = computed(() => Math.max(1, Math.min(locationState.equipmentPage, locationEquipmentPageCount.value)));
    const locationEquipmentRows = computed(() => selectedLocationGroup.value?.items.slice((locationEquipmentPage.value - 1) * 4, locationEquipmentPage.value * 4) || []);
    function selectLocationSector(key) {
      filters.localizacoes.setor = key;
      const index = filteredLocationGroups.value.findIndex(group => group.key === key);
      locationState.sectorPage = index < 0 ? 1 : Math.floor(index / 5) + 1;
      locationState.equipmentPage = 1;
    }
    function changeLocationSectorPage(page) {
      locationState.sectorPage = Math.max(1, Math.min(page, locationSectorPageCount.value));
      filters.localizacoes.setor = '';
      locationState.equipmentPage = 1;
    }
    function changeLocationEquipmentPage(page) {
      locationState.equipmentPage = Math.max(1, Math.min(page, locationEquipmentPageCount.value));
    }
    function applyLocationSearch() {
      filters.localizacoes.setor = '';
      locationState.sectorPage = 1;
      locationState.equipmentPage = 1;
    }
    function clearLocationFilters() {
      filters.localizacoes.search = '';
      applyLocationSearch();
    }
    function resetLocations() {
      ++locationRequest;
      Object.assign(locationState, { rows: [], busy: false, error: '', sectorPage: 1, equipmentPage: 1 });
      clearLocationFilters();
    }

    // ─ Modal ─────────────────────────────────────────
    const modal = reactive({ open: false, type: '', title: '', editId: null, saving: false, oldStatus: null });
    const fd = reactive({});
    const formErrors = ref({});
    const alertHistory = reactive({ busy: false, count: 0, error: '', url: '', detail: null, detailBusy: false, detailError: '' });
    let alertRequest = 0;
    let alertDetailRequest = 0;
    const alertSensors = computed(() => telemetry.sensors.filter(sensor =>
      !filters.alertas.equipamento || Number(sensor.equipamento) === Number(filters.alertas.equipamento)));
    const alertEvidence = computed(() => alertHistory.detail?.dados_deteccao || {});
    const alertReadings = computed(() => alertEvidence.value.leituras || []);
    const alertThresholds = computed(() => {
      const limit = Number(alertEvidence.value.limite_operacional);
      if (alertEvidence.value.limite_operacional == null || !Number.isFinite(limit) || limit <= 0) return [];
      return [{ label: 'Limite operacional', value: limit, color: nivelColor('critico') }];
    });
    const alertChart = computed(() => {
      const readings = alertReadings.value;
      const chart = makeLineChart([...readings].reverse(), 640, 180, readings.length,
        alertThresholds.value.map(row => row.value));
      if (!readings.length) return { ...chart, thresholds: [] };
      const times = readings.map(row => new Date(row.timestamp).getTime());
      const duration = times[times.length - 1] - times[0];
      if (duration > 0 && times.every(Number.isFinite)) {
        chart.dots = chart.dots.map((point, index) => ({ ...point, x: (times[index] - times[0]) / duration * 640 }));
        chart.path = chart.dots.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
      }
      const range = chart.highValue - chart.lowValue || 1;
      chart.thresholds = alertThresholds.value.map(row => ({ ...row, y: 162 - (row.value - chart.lowValue) / range * 144 }));
      return chart;
    });

    const equipModal = reactive({
      open: false,
      equipamento: null,
      sensors: [],
      selectedSensor: null,
      readings: [],
      loading: false,
      refreshing: false,
      error: '',
      lastRefresh: null,
      ordens: [],
      osFilter: 'todas',
    });
    let equipModalPollTimer = null;

    const selectedEquipSensor = computed(() => {
      return equipModal.sensors.find(s => s.id === equipModal.selectedSensor) || null;
    });

    const selectedSensorLabel = computed(() => {
      if (!selectedEquipSensor.value) return 'sensor';
      return `${selectedEquipSensor.value.nome}${selectedEquipSensor.value.tipo ? ` (${selectedEquipSensor.value.tipo})` : ''}`;
    });

    const equipModalChart = computed(() => {
      return makeLineChart(equipModal.readings, 360, 180);
    });

    const equipModalStats = computed(() => {
      const values = equipModal.readings.map(r => parseFloat(r.valor) || 0);
      if (!values.length) return { min: '—', max: '—', last: '—', count: 0 };
      const last = values[0];
      return {
        min: Math.min(...values).toFixed(2),
        max: Math.max(...values).toFixed(2),
        last: last.toFixed(2),
        count: values.length,
      };
    });

    const equipModalFilteredOrdens = computed(() => {
      if (equipModal.osFilter === 'automaticas') return equipModal.ordens.filter(o => o.alerta_origem);
      if (equipModal.osFilter === 'manuais') return equipModal.ordens.filter(o => !o.alerta_origem);
      return equipModal.ordens;
    });

    // ─ Computed básicos ──────────────────────────────
    const isAdmin = computed(() => me.value?.tipo_usuario === 'admin');
    const isAdminOrGestor = computed(() => ['admin', 'gestor'].includes(me.value?.tipo_usuario));
    const isOperador = computed(() => me.value?.tipo_usuario === 'operador');
    const isTecnico = computed(() => me.value?.tipo_usuario === 'tecnico');
    const osSemTecnicoCount = computed(() => lists.ordens.filter(o => !o.responsavel && o.status !== 'concluida').length);
    
    const ordensFilaPrioridade = computed(() => lists.ordens);

    const userInitial = computed(() => {
      const full = [me.value?.first_name, me.value?.last_name].filter(Boolean).join(' ').trim();
      return (full || me.value?.username || 'U')[0].toUpperCase();
    });
    const userDisplayName = computed(() => {
      const full = [me.value?.first_name, me.value?.last_name].filter(Boolean).join(' ').trim();
      return full || me.value?.username || '—';
    });
    const userRoleLabel = computed(() => ({
      admin: 'Administrador',
      gestor: 'Gestor',
      tecnico: 'Técnico',
      operador: 'Operador',
    }[me.value?.tipo_usuario] || 'Colaborador'));
    const userRoleDetail = computed(() => {
      const cargo = (me.value?.cargo || '').trim();
      if (!cargo) return '';
      return cargo.toLocaleLowerCase('pt-BR') === userRoleLabel.value.toLocaleLowerCase('pt-BR') ? '' : cargo;
    });
    const viewTitle = computed(() => ({
      dashboard: 'Dashboard', equipamentos: 'Equipamentos', alertas: 'Histórico de alertas',
      ordens: 'Ordens de Serviço', equipe: 'Equipe', telemetria: 'Telemetria', tendencias: 'Tendências',
      historico: 'Histórico de Manutenção', empresas: 'Empresas',
      usuarios: 'Usuários', localizacoes: 'Localizações',
      perfil: 'Meu Perfil', prompts: 'Central de Prompts da IA'
    }[view.value] || ''));

    // ═══════════════════════════════════════════════
    //  DASHBOARD CHARTS
    // ═══════════════════════════════════════════════

    const chartEquipStatus = computed(() => {
      if (!isTecnico.value && dashboardSummary.value?.resumo_status) {
        const counts = dashboardSummary.value.resumo_status;
        return [
          { label: 'Ativo', value: counts.ativo || 0, color: '#00d4aa' },
          { label: 'Inativo', value: counts.inativo || 0, color: '#ff3b3b' },
        ].filter(s => s.value > 0);
      }
      const eq = isTecnico.value ? dashboardEquipamentos.value : lists.equipamentos;
      if (!eq.length && kpis.value) {
        const op = kpis.value.equipamentos_operacionais ?? kpis.value.equipamentos_ativos ?? 0;
        const tot = kpis.value.total_equipamentos ?? 0;
        return [
          { label: 'Ativo', value: op, color: '#00d4aa' },
          { label: 'Inativo', value: Math.max(0, tot - op), color: '#ff3b3b' },
        ].filter(s => s.value > 0);
      }
      const counts = { ativo: 0, inativo: 0 };
      eq.forEach(e => { if (counts[e.status] !== undefined) counts[e.status]++; });
      return [
        { label: 'Ativo', value: counts.ativo, color: '#00d4aa' },
        { label: 'Inativo', value: counts.inativo, color: '#ff3b3b' },
      ].filter(s => s.value > 0);
    });

    const chartAlertNivel = computed(() => {
      const total = dashboardSummary.value?.alertas_24h?.total ?? dashAlerts.value.length;
      return [
        { label: 'Alertas', value: total, pct: total ? 100 : 0, color: '#ff3b3b' },
      ];
    });

    const chartOrdens = computed(() => {
      const counts = dashboardSummary.value?.resumo_ordens
        ? { ...dashboardSummary.value.resumo_ordens }
        : { aberta: 0, pendente: 0, concluida: 0 };
      if (!dashboardSummary.value) {
        lists.ordens.forEach(o => { if (counts[o.status] !== undefined) counts[o.status]++; });
      }
      const max = Math.max(counts.aberta || 0, counts.pendente || 0, counts.concluida || 0, 1);
      return [
        { label: 'Aberta', value: counts.aberta || 0, pct: ((counts.aberta || 0) / max) * 100, color: '#ffaa00' },
        { label: 'Pendente', value: counts.pendente || 0, pct: ((counts.pendente || 0) / max) * 100, color: '#4db8ff' },
        { label: 'Concluída', value: counts.concluida || 0, pct: ((counts.concluida || 0) / max) * 100, color: '#00d4aa' },
      ];
    });

    const performanceOpen = ref(false);
    const liveOpen = ref(false);
    const telemetryLiveOpen = ref(false);
    const dashboardTab = ref('minhas');
    const companySearch = ref('');
    const dashboardCompanyFocus = ref('');
    const dashboardUpdatedAt = ref(null);
    let dashboardRequest = 0, dashboardTimer = null;
    const dashboardAdminOverview = computed(() => isAdmin.value && !globalEmpresa.value);
    const dashboardEquipamentos = computed(() => dashboardSummary.value?.opcoes_equipamentos || []);
    const dashboardEquipmentOptions = computed(() => dashboardEquipamentos.value.filter(e => !dashSetor.value || e.setor === dashSetor.value));
    const availableDashboardSectors = computed(() => dashboardSummary.value?.setores || []);
    const dashboardCompanies = computed(() => (dashboardSummary.value?.empresas || [])
      .filter(c => c.nome.toLocaleLowerCase('pt-BR').includes(companySearch.value.trim().toLocaleLowerCase('pt-BR')))
      .filter(c => dashboardCompanyFocus.value !== 'critical' || c.alertas_criticos > 0)
      .sort((a, b) => (b.alertas_criticos || 0) - (a.alertas_criticos || 0) || (b.sem_responsavel || 0) - (a.sem_responsavel || 0) || a.nome.localeCompare(b.nome, 'pt-BR')));
    const dashboardSyncLabel = computed(() => {
      const date = new Date(dashboardUpdatedAt.value);
      if (!dashboardUpdatedAt.value || !Number.isFinite(date.getTime())) return 'Aguardando atualização';
      const today = date.toDateString() === new Date().toDateString();
      return 'Atualizado ' + (today ? 'às ' : 'em ') + date.toLocaleString('pt-BR', today
        ? { hour: '2-digit', minute: '2-digit' }
        : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    });
    const dashboardOrders = computed(() => {
      const d = dashboardSummary.value;
      return isTecnico.value ? (dashboardTab.value === 'minhas' ? d?.minhas_ordens_prioritarias : d?.ordens_disponiveis) || [] : d?.ordens_prioritarias || [];
    });
    const dashboardCards = computed(() => {
      const d = dashboardSummary.value;
      if (dashboardAdminOverview.value) return [
        { label: 'Empresas', value: d?.total_empresas, action: 'empresas' },
        { label: 'Empresas com alertas críticos', value: d?.empresas_com_alertas_criticos, critical: true, action: 'empresas_criticas' },
        { label: 'Ordens em aberto', value: d?.os_abertas, action: 'abertas' },
        { label: 'Sem responsável', value: d?.ordens_sem_tecnico, attention: true, action: 'livres' },
      ];
      if (isTecnico.value) return [
        { label: 'Minhas atribuídas', value: d?.minhas_pendentes ?? d?.minhas_ordens, primary: true, action: 'pendente' },
        { label: 'Sem responsável', value: d?.ordens_sem_tecnico, attention: true, action: 'aberta' },
        { label: 'Total em aberto', value: d?.os_abertas, action: 'em_aberto' },
      ];
      return [
        { label: 'Alertas críticos ativos', value: d?.alertas_ativos?.critico, critical: true, action: 'alertas' },
        { label: 'Equipamentos inativos', value: d?.resumo_status?.inativo, action: 'equipamentos' },
        { label: 'Ordens em aberto', value: d?.os_abertas, action: 'abertas' },
        { label: 'Sem responsável', value: d?.ordens_sem_tecnico, attention: true, action: 'livres' },
      ];
    });
    const dashboardMetrics = computed(() => dashboardSummary.value?.desempenho || {});
    const dashboardCostChart = computed(() => {
      const rows = (dashboardSummary.value?.custos_por_dia || []).map((d,i) => ({ id:i, valor:Number(d.pecas)+Number(d.mao_de_obra), timestamp:d.data_execucao+'T12:00:00' }));
      return globalThis.NanaLiveChart?.chart(rows, null) || { points:[], ticks:[], times:[] };
    });
    function metric(value, suffix = '') { return value == null ? 'Sem histórico suficiente' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value) + suffix; }
    function dashboardCompany(id = '') { globalEmpresa.value = id; onGlobalEmpresaChange(); }
    function applyDashboardFilters() {
      if (!dashboardEquipmentOptions.value.some(e => Number(e.id) === Number(dashEquipamento.value))) dashEquipamento.value = '';
      fetchDashboard();
    }
    function togglePerformance(event) { performanceOpen.value = event.target.open; if (performanceOpen.value) fetchDashboard({ silent: true }); }
    function openDashboardOrders(scope = '') {
      Object.assign(filters.ordens, {
        search: '',
        status: ['aberta', 'pendente'].includes(scope) ? scope : 'em_aberto',
        prioridade: '', tipo_os: '', origem_abertura: '', abertas: true,
        responsavel_escopo: scope === 'livres' ? 'livres' : (isTecnico.value && scope !== 'aberta' && scope !== 'em_aberto' ? 'minhas' : ''),
        responsavel: '',
        equipamento: dashEquipamento.value, setor: dashSetor.value, risco_seguranca: '',
      });
      return navigate('ordens');
    }
    async function openDashboardOrder(order) {
      return openOrderDetails(order);
    }
    function dashboardAction(action) {
      if (isOperador.value) return;
      if (action === 'empresas') {
        if (!isAdmin.value) return;
        filters.empresas.search = '';
        return navigate('empresas');
      }
      if (action === 'empresas_criticas') {
        if (!dashboardAdminOverview.value) return;
        dashboardCompanyFocus.value = 'critical';
        companySearch.value = '';
        nextTick(() => document.getElementById('dashboard-company-list')?.focus());
        return;
      }
      if (action === 'alertas') {
        Object.assign(filters.alertas, { search: '', nivel: 'critico', origem: '', equipamento: dashEquipamento.value, sensor: '', from: '', to: '', status: 'ativo', setor: dashSetor.value });
        return navigate('alertas');
      }
      if (action === 'equipamentos') {
        Object.assign(filters.equipamentos, { search: '', status: 'inativo', empresa: '', setor: dashSetor.value });
        return navigate('equipamentos');
      }
      if (action) return openDashboardOrders(action);
    }
    function dashboardAllAlerts() {
      Object.assign(filters.alertas, { search: '', nivel: '', origem: '', equipamento: dashEquipamento.value, sensor: '', from: '', to: '', status: 'ativo', setor: dashSetor.value });
      return navigate('alertas');
    }

    function getEquipamentoId(item) {
      if (item == null) return null;
      return typeof item === 'object' ? item.id : item;
    }

    function buildTelemetriaUrl({ limit = 50, allowedEqIds = null, sensorId = null, equipamentoId = null, timestampDe = null, timestampAte = null } = {}) {
      const params = new URLSearchParams();
      params.set('limit', String(limit));
      params.set('ordering', '-timestamp');
      if (sensorId) {
        params.set('sensor', sensorId);
      } else if (equipamentoId) {
        params.set('sensor__equipamento', equipamentoId);
      } else if (allowedEqIds && allowedEqIds.size) {
        params.set('sensor__equipamento__in', [...allowedEqIds].join(','));
      }
      if (timestampDe) params.set('timestamp_de', timestampDe);
      if (timestampAte) params.set('timestamp_ate', timestampAte);
      return '/api/telemetria/leituras/?' + params.toString();
    }

    const testerMode = ref(false);
    function toggleTesterMode() { testerMode.value = !testerMode.value; }

    function donutArcs(segments, r = 52, cx = 64, cy = 64) {
      const total = segments.reduce((s, g) => s + g.value, 0);
      if (!total) return [];
      let angle = -Math.PI / 2;
      return segments.map(seg => {
        const sweep = (seg.value / total) * 2 * Math.PI;
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(angle + sweep);
        const y2 = cy + r * Math.sin(angle + sweep);
        const large = sweep > Math.PI ? 1 : 0;
        const d = `M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large},1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`;
        angle += sweep;
        return { ...seg, d, pct: Math.round((seg.value / total) * 100) };
      });
    }

    const chartCustoEvolucao = computed(() => {
      const dailyCosts = {};
      let totalPecas = 0;
      let totalMaoDeObra = 0;
      let osCount = 0;
      let highestCost = 0;
      let highestCostDate = '';

      lists.historico.forEach(h => {
        if (dashCustoSetor.value) {
          const osId = typeof h.ordem_servico === 'object' ? h.ordem_servico?.id : h.ordem_servico;
          const os = lists.ordens.find(o => o.id === osId);
          if (os) {
            const loc = lists.localizacoes.find(l => l.equipamento === os.equipamento);
            if (!loc || loc.setor !== dashCustoSetor.value) return;
          } else {
            return;
          }
        }
        const date = h.data_execucao;
        if (!date) return;

        const pecas = parseFloat(h.custo_pecas) || 0;
        const mao = parseFloat(h.custo_mao_de_obra) || 0;
        const total = pecas + mao;

        totalPecas += pecas;
        totalMaoDeObra += mao;
        osCount += 1;

        dailyCosts[date] = (dailyCosts[date] || 0) + total;
      });

      const sortedDates = Object.keys(dailyCosts).sort();
      if (sortedDates.length < 2) {
        return { path: '', area: '', dots: [], min: 0, max: 0, total: 0, xLabels: [], yTicks: [], summary: null };
      }

      const vals = sortedDates.map(d => {
        if (dailyCosts[d] > highestCost) {
            highestCost = dailyCosts[d];
            highestCostDate = d;
        }
        return dailyCosts[d];
      });
      const max = Math.max(...vals, 1);
      const chartRange = max;
      
      const W = 320, H = 100;
      const padding = 16;
      const leftPad = 45;
      const chartW = W - leftPad;

      const points = sortedDates.map((date, i) => {
        const v = dailyCosts[date];
        return {
          x: leftPad + (i / (sortedDates.length - 1)) * chartW,
          y: padding + (1 - (v / chartRange)) * (H - padding * 2),
          v,
          label: date.split('-').reverse().join('/'),
        };
      });

      const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const area = path + ` L${W},${H} L${leftPad},${H} Z`;

      const yTicks = Array.from({ length: 4 }, (_, idx) => {
        const value = (max * idx) / 3;
        // Format to 1k if >= 1000 for better fit
        const label = value >= 1000 ? (value/1000).toFixed(1) + 'k' : value.toFixed(0);
        return { y: padding + (1 - (value / max)) * (H - padding * 2), label };
      });

      const xLabels = [
        { x: leftPad, label: points[0].label.substring(0, 5) },
        { x: leftPad + chartW / 2, label: points[Math.floor(points.length / 2)].label.substring(0, 5) },
        { x: W, label: points[points.length - 1].label.substring(0, 5) },
      ];

      const totalCost = vals.reduce((a, b) => a + b, 0);

      const summary = {
          totalPecas: totalPecas.toFixed(2),
          totalMaoDeObra: totalMaoDeObra.toFixed(2),
          osCount,
          avgCost: osCount ? (totalCost / osCount).toFixed(2) : '0.00',
          highestCost: highestCost.toFixed(2),
          highestCostDate: highestCostDate ? highestCostDate.split('-').reverse().join('/') : ''
      };

      return {
        path, area, dots: points,
        min: 0, max: max.toFixed(0),
        total: totalCost.toFixed(2),
        yTicks, xLabels, leftPad, summary
      };
    });

    const availableSectors = computed(() => {
      const sectors = lists.localizacoes.map(l => l.setor).filter(Boolean);
      return [...new Set(sectors)].sort();
    });

    // ─ Toast ─────────────────────────────────────────
    function toast(msg, type = 'success') {
      const id = Date.now() + Math.random();
      toasts.value.push({ id, msg, type });
      setTimeout(() => { toasts.value = toasts.value.filter(t => t.id !== id); }, 4500);
    }

    // ─ API ───────────────────────────────────────────
    let refreshingPromise = null;

    async function readApiResponse(res) {
      if (res.status === 204) return null;
      const text = await res.text();
      let body;
      try { body = text.trim() ? JSON.parse(text) : null; }
      catch {
        const message = res.status >= 500
          ? `Falha no servidor (HTTP ${res.status}). Verifique o backend e a conexão com o banco de dados.`
          : `A API retornou uma resposta inválida (HTTP ${res.status}). Verifique se o backend está disponível.`;
        const error = new Error(message); error.status = res.status;
        throw error;
      }
      if (!res.ok) {
        const detail = body && typeof body.detail === 'string' ? body.detail : '';
        const error = new Error(detail || (res.status >= 500
          ? `Falha no servidor (HTTP ${res.status}). Tente novamente quando o backend estiver disponível.`
          : `Não foi possível concluir a operação (HTTP ${res.status}).`));
        error.status = res.status;
        if (body && typeof body === 'object') error.fieldErrors = body;
        throw error;
      }
      return body;
    }

    async function doRefreshToken() {
      const refresh = refreshTk.value;
      if (!refresh) throw new Error('Sessão sem token de renovação. Entre novamente.');
      let res;
      try {
        res = await fetch(BASE + '/api/auth/refresh/', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh })
        });
      } catch {
        throw new Error('Não foi possível renovar a sessão agora. Verifique a conexão e tente novamente.');
      }
      const data = await readApiResponse(res);
      if (!data || typeof data.access !== 'string' || !data.access) {
        throw new Error('A renovação retornou uma resposta inválida. Tente novamente.');
      }
      if (refreshTk.value !== refresh) throw new Error('A sessão mudou durante a renovação.');
      token.value = data.access;
      localStorage.setItem('sentinel_token', data.access);
      if (data.refresh) {
        refreshTk.value = data.refresh;
        localStorage.setItem('sentinel_refresh', data.refresh);
      }
    }

    async function api(path, opts = {}) {
      const headers = { 'Content-Type': 'application/json' };
      if (token.value) headers['Authorization'] = `Bearer ${token.value}`;
      let res = await fetch(BASE + path, { headers, ...opts });
      if (res.status === 401 && refreshTk.value) {
        const refresh = refreshTk.value;
        if (!refreshingPromise) {
          refreshingPromise = doRefreshToken().finally(() => { refreshingPromise = null; });
        }
        try {
          await refreshingPromise;
        } catch (error) {
          // Falha de rede/servidor não invalida credenciais nem apaga o gráfico.
          if ([400, 401, 403].includes(error.status) && refreshTk.value === refresh) {
            logout(); return null;
          }
          throw error;
        }
        headers['Authorization'] = `Bearer ${token.value}`;
        res = await fetch(BASE + path, { headers, ...opts });
      }
      if (res.status === 401) { logout(); return null; }
      return readApiResponse(res);
    }

    function parseDjangoErrors(raw) {
      const out = {};
      if (!raw || typeof raw !== 'object') return out;
      for (const [key, val] of Object.entries(raw)) {
        const msg = Array.isArray(val) ? val[0] : String(val);
        if (key === 'non_field_errors' || key === 'detail') out._global = msg;
        else out[key] = msg;
      }
      return out;
    }

    const timers = {};
    function debouncedFetch(key, fn, ms = 350) {
      clearTimeout(timers[key]);
      timers[key] = setTimeout(fn, ms);
    }

    // ─ Auth ──────────────────────────────────────────
    async function doLogin() {
      loginLoading.value = true; loginError.value = '';
      try {
        const res = await fetch(BASE + '/api/auth/login/', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loginForm)
        });
        const data = await readApiResponse(res);
        if (!data?.access) throw new Error('Credenciais inválidas');
        token.value = data.access;
        localStorage.setItem('sentinel_token', data.access);
        if (data.refresh) {
          refreshTk.value = data.refresh;
          localStorage.setItem('sentinel_refresh', data.refresh);
        }
        await fetchMe();
        await fetchEmpresasAll();
        resetTrendMonitoring();
        navigate(isOperador.value ? 'equipamentos' : 'dashboard');
        startTrendPolling();
      } catch (e) { loginError.value = e.message; }
      finally { loginLoading.value = false; }
    }

    async function fetchMe() {
      try { me.value = await api('/api/auth/me/'); } catch { }
    }

    function logout() {
      dashboardCompanyFocus.value = ''; companySearch.value = '';
      resetLocations();
      resetTeamState();
      clearOsPrompt();
      closeABC(); closeEquipModal();
      ++dashboardRequest; dashboardKpisLoading.value = false; dashboardSummary.value = null; dashboardUpdatedAt.value = null; liveOpen.value = false; telemetryLiveOpen.value = false; performanceOpen.value = false;
      stopTrendPolling(); resetTrendMonitoring(); clearTrendDemo();
      ++dashboardSummaryRequest; dashboardSummary.value = null; dashAlerts.value = []; alertCount.value = 0;
      ++alertRequest; closeAlertaDetails(); lists.alertas = []; alertHistory.count = 0; alertHistory.url = ''; alertCount.value = 0;
      ++telemetryRequest; ++telemetryOptionsRequest; ++trendPageRequest;
      resetTrendOrders(); trendLiveReading.value = null;
      Object.assign(telemetry, { rows: [], equipments: [], sensors: [], count: 0, busy: false, updatedAt: null });
      Object.assign(trendPage, { equipment: '', sensor: '', search: '', equipmentSearch: '', sensorSearch: '', chartMode: 'live', filtersOpen: false, orderFilter: '', expanded: false, condition: '', rows: [], detail: null, offset: 0, busy: false, updatedAt: null, error: '' });
      token.value = ''; refreshTk.value = ''; me.value = null;
      globalEmpresa.value = ''; dashSetor.value = ''; dashEquipamento.value = ''; dashboardTab.value = 'minhas';
      for (const resource of Object.keys(lists)) lists[resource] = [];
      localStorage.removeItem('sentinel_token');
      localStorage.removeItem('sentinel_refresh');
    }

    // ─ Navigation ────────────────────────────────────
    const fetchers = {
      dashboard: () => fetchDashboard(),
      equipamentos: () => fetchEquipamentos(),
      alertas: () => enterAlertHistory(),
      ordens: () => fetchOrdens(),
      equipe: () => fetchEquipe(),
      telemetria: () => enterTelemetry(),
      tendencias: () => fetchTrends(),
      historico: () => fetchHistorico(),
      empresas: () => fetchEmpresas(),
      usuarios: () => fetchUsuarios(),
      localizacoes: () => fetchLocalizacoes(),
      prompts: () => fetchPrompts(),
    };
    function navigate(v) {
      if (isOperador.value && !['equipamentos', 'alertas', 'localizacoes', 'perfil'].includes(v)) return;
      if ((v === 'prompts' || v === 'equipe') && !isAdminOrGestor.value) return;
      if (v !== 'tendencias') { trendPage.filtersOpen = false; trendPage.expanded = false; }
      view.value = v; fetchers[v]?.();
    }

    // Navegação dos cards clicáveis do técnico no dashboard
    function navigateMinhasOrdens() { return openDashboardOrders(); }
    function navigateOsSemTecnico() { return openDashboardOrders('livres'); }

    // ─ Fetchers ──────────────────────────────────────
    async function withLoading(fn) {
      loading.value = true;
      try { await fn(); }
      finally { loading.value = false; }
    }

    function normList(d) {
      return Array.isArray(d) ? d : (d?.results ?? []);
    }
    function normPages(d) {
      return { next: d?.next ?? null, prev: d?.previous ?? null };
    }

    async function fetchDashboard({ silent = false } = {}) {
      if (isOperador.value || (silent && dashboardKpisLoading.value)) return;
      const request = ++dashboardRequest, company = globalEmpresa.value, userId = me.value?.id;
      dashboardKpisLoading.value = true; dashboardKpisError.value = '';
      const p = new URLSearchParams({ incluir_desempenho: String(performanceOpen.value && !dashboardAdminOverview.value && !isTecnico.value) });
      if (company) p.set('empresa_id', company);
      if (dashSetor.value) p.set('setor', dashSetor.value);
      if (dashEquipamento.value) p.set('equipamento_id', dashEquipamento.value);
      try {
        const data = await api('/api/dashboards/resumo/?' + p);
        if (request !== dashboardRequest || company !== globalEmpresa.value || userId !== me.value?.id || view.value !== 'dashboard' || !data) return;
        dashboardSummary.value = data; dashboardUpdatedAt.value = data.atualizado_em;
        if (!isAdmin.value && data.empresa_atual) lists.empresas = [data.empresa_atual];
        dashboardKpis.value = data.detalhes_equipamentos || [];
        dashAlerts.value = data.alertas_recentes || []; alertCount.value = data.alertas_24h?.total || 0;
        kpis.value = { total_equipamentos: data.resumo_status?.total, alertas_ativos: data.alertas_ativos?.total, alertas_24h: data.alertas_24h?.total, ordens_abertas: data.os_abertas };
        if (isAdmin.value && data.empresas) lists.empresas = data.empresas.map(c => ({ id: c.id, nome: c.nome }));
      } catch (_) {
        if (request === dashboardRequest) dashboardKpisError.value = 'Não foi possível atualizar o dashboard. Os dados anteriores, quando disponíveis, foram preservados.';
      } finally { if (request === dashboardRequest) dashboardKpisLoading.value = false; }
    }

    function acceptTrendSnapshot(data) {
      const anomalies = data.filter(trend => trend.is_anomalous && trend.analysis_enabled && !trend.insufficient_data);
      const current = new Map(anomalies.map(trend => [`${trend.sensor_id}:${trend.direction}`, trend.active_alert_id]));
      if (knownTrendConditions !== null) {
        for (const [key, alertId] of current) {
          const previous = knownTrendConditions.get(key);
          if (!knownTrendConditions.has(key) || (previous != null && alertId != null && previous !== alertId))
            trendMonitor.newCount++;
        }
      }
      knownTrendConditions = current;
      trendAlerts.value = anomalies;
      trendMonitor.updatedAt = new Date().toISOString();
      trendMonitor.error = '';
    }
    async function refreshTrendMonitoring() {
      if (isOperador.value || !token.value || document.hidden || trendMonitor.busy ||
          (view.value === 'tendencias' && trendPage.busy)) return;
      const request = ++trendMonitorRequest;
      const company = globalEmpresa.value, session = token.value;
      const showAll = view.value === 'tendencias';
      const pageVersion = trendPageRequest;
      trendMonitor.busy = true;
      try {
        const query = new URLSearchParams();
        if (showAll) query.set('all', 'true');
        if (company) query.set('empresa_id', company);
        const data = await api('/api/telemetria/tendencias/?' + query);
        if (request !== trendMonitorRequest || company !== globalEmpresa.value || !token.value || session !== token.value) return;
        if (!Array.isArray(data)) throw new Error('Resposta de tendências indisponível.');
        acceptTrendSnapshot(data);
        if (showAll && view.value === 'tendencias' &&
            pageVersion === trendPageRequest && !trendPage.busy) {
          trendPage.rows = data;
          ensureTrendSelection();
          refreshTrendAttendance();
          const total = filteredTrends.value.length;
          if (trendPage.offset >= total) trendPage.offset = total ? Math.floor((total - 1) / trendPage.size) * trendPage.size : 0;
          if (trendPage.detail) trendPage.detail = data.find(t => t.sensor_id === trendPage.detail.sensor_id) || null;
          trendPage.updatedAt = trendMonitor.updatedAt;
          trendPage.error = '';
        }
      } catch {
        if (request === trendMonitorRequest) trendMonitor.error = 'Não foi possível atualizar as tendências. Exibindo a última consulta disponível; nova tentativa em até 30 segundos.';
      } finally {
        if (request === trendMonitorRequest) trendMonitor.busy = false;
      }
    }
    async function fetchTrendAlerts() {
      await refreshTrendMonitoring();
    }
    function reviewNewTrends() {
      trendMonitor.newCount = 0;
      showTrends();
      trendPage.condition = 'anomalous';
    }

    async function analyzeSensorTrendAI(sensorId) {
      if (!sensorId) return;
      trendAILoading[sensorId] = true;
      try {
        const data = await api('/api/gemini/tendencia/', {
          method: 'POST',
          body: JSON.stringify({ 
            sensor_id: sensorId,
            message: "Gere um diagnóstico preditivo para a tendência atual deste sensor." 
          })
        });
        if (data && data.response) {
          if (!trendDataCache[sensorId]) trendDataCache[sensorId] = {};
          trendDataCache[sensorId].ai_analysis = data.response;
        }
      } catch (err) {
        toast('Erro ao analisar tendência com IA', 'error');
      } finally {
        trendAILoading[sensorId] = false;
      }
    }

    async function fetchTrendForSensor(sensorId) {
      if (!sensorId) return null;
      try {
        const data = await api(`/api/telemetria/tendencias/?sensor_id=${sensorId}`);
        if (data && !data.detail) {
          if (!trendDataCache[sensorId]) trendDataCache[sensorId] = {};
          // Preserve ai_analysis se existir
          trendDataCache[sensorId] = { ...data, ai_analysis: trendDataCache[sensorId].ai_analysis };
          return data;
        }
      } catch (err) {
        console.error('Erro ao buscar tendência do sensor', err);
      }
      return null;
    }

    let trendConfigRequest = 0;
    let trendConfigTrigger = null;
    async function openTrendConfig(sensorId, equipamentoId) {
      const request = ++trendConfigRequest;
      if (!trendConfigModal.open) trendConfigTrigger = document.activeElement;
      trendConfigModal.sensorId = sensorId;
      trendConfigModal.equipamentoId = equipamentoId;
      trendConfigModal.loading = true;
      trendConfigModal.open = true;
      nextTick(() => document.getElementById('trend-config-close')?.focus());
      trendConfigModal.isGlobal = false;
      trendConfigModal.error = '';
      
      try {
        // Fetch specific config
        const data = await api(sensorId ? `/api/telemetria/trend-config/?sensor=${sensorId}` : '/api/telemetria/trend-config/?sensor__isnull=true');
        if (request !== trendConfigRequest) return;
        const results = normList(data);
        if (results && results.length > 0) {
          const config = results[0];
          trendConfigModal.form = { ...config };
          trendConfigModal.isGlobal = false;
        } else if (!sensorId) {
          trendConfigModal.form = { ativo:true, periodo_horas:24, num_leituras:50, minimo_leituras:3, duracao_minima_minutos:120, antecedencia_os_minutos:120, persistencia_minima:0.7, r2_minimo:0.8, direcao_alerta:'crescente', sensibilidade:'media' };
        } else {
          // Usa a configuração efetiva, incluindo a global visível pelo backend.
          const trend = await api(`/api/telemetria/tendencias/?sensor_id=${sensorId}`);
          if (request !== trendConfigRequest) return;
          trendConfigModal.form = { ...trend.config_used };
          trendConfigModal.isGlobal = true;
        }
      } catch (err) {
        if (request !== trendConfigRequest) return;
        closeTrendConfig(true);
        toast('Erro ao carregar configuração de tendência', 'error');
      } finally {
        if (request === trendConfigRequest) trendConfigModal.loading = false;
      }
    }

    async function saveTrendConfig() {
      trendConfigModal.saving = true;
      trendConfigModal.error = '';
      try {
        const payload = {
          sensor: trendConfigModal.sensorId,
          periodo_horas: trendConfigModal.form.periodo_horas,
          num_leituras: trendConfigModal.form.num_leituras,
          minimo_leituras: trendConfigModal.form.minimo_leituras,
          duracao_minima_minutos: trendConfigModal.form.duracao_minima_minutos,
          antecedencia_os_minutos: trendConfigModal.form.antecedencia_os_minutos,
          persistencia_minima: trendConfigModal.form.persistencia_minima,
          r2_minimo: trendConfigModal.form.r2_minimo,
          direcao_alerta: trendConfigModal.form.direcao_alerta,
          sensibilidade: trendConfigModal.form.sensibilidade,
          ativo: trendConfigModal.form.ativo
        };
        
        let url = '/api/telemetria/trend-config/';
        let method = 'POST';
        
        if (trendConfigModal.form.id) {
          url += `${trendConfigModal.form.id}/`;
          method = 'PUT';
        }
        
        await api(url, { method, body: JSON.stringify(payload) });
        toast('Configuração de tendência salva', 'success');
        closeTrendConfig(true);
        
        if (view.value === 'tendencias') await fetchTrends();
        // Refresh trend data if open
        if (equipModal.open) {
          fetchTrendForSensor(trendConfigModal.sensorId);
        }
      } catch (err) {
        trendConfigModal.error = err.fieldErrors ? Object.entries(err.fieldErrors).map(([field, messages]) => `${field}: ${[].concat(messages).join(' ')}`).join(' · ') : 'Não foi possível salvar. Confira os critérios e tente novamente.';
        toast('Erro ao salvar configuração', 'error');
      } finally {
        trendConfigModal.saving = false;
      }
    }

    function closeTrendConfig(force = false) {
      if (trendConfigModal.saving && !force) return;
      ++trendConfigRequest;
      trendConfigModal.open = false;
      const trigger = trendConfigTrigger;
      trendConfigTrigger = null;
      nextTick(() => { if (trigger?.isConnected) trigger.focus(); });
    }
    function trendConfigKeydown(event) {
      if (event.key === 'Escape') { event.stopPropagation(); closeTrendConfig(); }
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [href]')]
        .filter(element => element.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }

    async function fetchEquipamentos() {
      await withLoading(async () => {
        const p = new URLSearchParams();
        if (filters.equipamentos.search) p.set('search', filters.equipamentos.search);
        if (filters.equipamentos.status) p.set('status', filters.equipamentos.status);
        if (filters.equipamentos.setor) p.set('localizacao__setor', filters.equipamentos.setor);
        if (filters.equipamentos.criticidade) p.set('criticidade', filters.equipamentos.criticidade);
        const empFilter = filters.equipamentos.empresa || globalEmpresa.value;
        if (empFilter) p.set('empresa', empFilter);
        const d = await api('/api/equipamentos/?' + p);
        lists.equipamentos = normList(d);
        Object.assign(pages.equipamentos, normPages(d));
        // Busca localizações para mostrar o setor ao lado de cada equipamento
        const locRes = await api('/api/localizacao/?limit=999');
        lists.localizacoes = normList(locRes);
        // Busca todos os sensores para exibir a contagem na tabela de equipamentos
        await fetchSensoresAll();
      });
    }

    const equipmentSummary = computed(() => {
      const items = lists.equipamentos || [];
      return {
        total: items.length,
        ativos: items.filter(e => e.status === 'ativo').length,
        inativos: items.filter(e => e.status === 'inativo').length,
        critA: items.filter(e => e.criticidade === 'A').length,
      };
    });
    const equipmentHasFilters = computed(() => Boolean(
      filters.equipamentos.search || filters.equipamentos.status || filters.equipamentos.setor ||
      filters.equipamentos.empresa || filters.equipamentos.criticidade
    ));
    function isEquipmentQuickFilterActive(kind) {
      if (kind === 'todos') return !filters.equipamentos.status && !filters.equipamentos.criticidade;
      if (kind === 'critA') return filters.equipamentos.criticidade === 'A' && !filters.equipamentos.status;
      return filters.equipamentos.status === kind && !filters.equipamentos.criticidade;
    }
    function applyEquipmentQuickFilter(kind) {
      if (kind === 'todos') {
        filters.equipamentos.status = '';
        filters.equipamentos.criticidade = '';
      } else if (kind === 'critA') {
        filters.equipamentos.status = '';
        filters.equipamentos.criticidade = 'A';
      } else {
        filters.equipamentos.status = kind;
        filters.equipamentos.criticidade = '';
      }
      return fetchEquipamentos();
    }
    function clearEquipamentosFilters() {
      Object.assign(filters.equipamentos, { search: '', status: '', setor: '', empresa: '', criticidade: '' });
      return fetchEquipamentos();
    }

    function alertParams() {
      const f = filters.alertas;
      const p = new URLSearchParams();
      for (const key of ['search', 'nivel', 'origem', 'equipamento', 'sensor', 'status', 'setor'])
        if (f[key] !== '') p.set(key, f[key]);
      if (f.from && f.to && new Date(f.from) > new Date(f.to))
        throw new Error('A data inicial deve ser anterior à data final.');
      if (f.from) p.set('data_de', new Date(f.from).toISOString());
      if (f.to) p.set('data_ate', new Date(f.to).toISOString());
      if (globalEmpresa.value) p.set('equipamento__empresa', globalEmpresa.value);
      return p;
    }
    async function enterAlertHistory() {
      return Promise.all([loadTelemetryOptions(), fetchAlertas()]);
    }
    async function fetchAlertas(url = null, { silent = false } = {}) {
      const request = ++alertRequest;
      if (!silent) alertHistory.busy = true;
      alertHistory.error = '';
      try {
        const path = typeof url === 'string' ? url.replace(/^https?:\/\/[^/]+/, '') : '/api/alertas/?' + alertParams();
        const data = await api(path);
        if (request !== alertRequest) return;
        if (!data) throw new Error('Não foi possível consultar o histórico. Entre novamente.');
        lists.alertas = normList(data);
        alertHistory.url = path;
        alertHistory.count = data.count ?? lists.alertas.length;
        Object.assign(pages.alertas, normPages(data));
      } catch (error) {
        if (request === alertRequest) alertHistory.error = error.message || 'Não foi possível carregar o histórico.';
      } finally {
        if (request === alertRequest) alertHistory.busy = false;
      }
    }
    async function openAlertaDetails(alerta) {
      const request = ++alertDetailRequest;
      alertHistory.detail = alerta;
      nextTick(() => document.getElementById('alert-detection-dialog')?.focus());
      alertHistory.detailBusy = true;
      alertHistory.detailError = '';
      closeEquipModal();
      try {
        const data = await api('/api/alertas/' + alerta.id + '/');
        if (request === alertDetailRequest && alertHistory.detail) {
          if (!data) throw new Error('Registro indisponível.');
          alertHistory.detail = data;
        }
      } catch {
        if (request === alertDetailRequest) alertHistory.detailError = 'Não foi possível atualizar este registro. Tente novamente.';
      } finally {
        if (request === alertDetailRequest) alertHistory.detailBusy = false;
      }
    }
    function closeAlertaDetails() {
      ++alertDetailRequest;
      alertHistory.detail = null; alertHistory.detailBusy = false; alertHistory.detailError = '';
    }
    async function openAlertaOS(alerta) {
      if (!alerta.ordem_servico_id) return;
      return openOrderDetails({ id: alerta.ordem_servico_id });
    }
    async function openAlertaSensor(alerta) {
      if (!alerta.sensor) return;
      closeAlertaDetails();
      Object.assign(telemetry, { tab: 'leituras', equipment: alerta.equipamento, sensor: alerta.sensor,
        from: '', to: '', min: '', max: '', search: '', offset: 0 });
      view.value = 'telemetria';
      return Promise.all([loadTelemetryOptions(), fetchTelemetria()]);
    }
    function showEquipmentAlerts(equipment) {
      closeEquipModal(); closeAlertaDetails();
      Object.assign(filters.alertas, { equipamento: equipment, sensor: '', nivel: '', origem: '', from: '', to: '', search: '', status: '', setor: '' });
      view.value = 'alertas'; return enterAlertHistory();
    }

    const alertPeriodFilterCount = computed(() => [filters.alertas.from, filters.alertas.to].filter(Boolean).length);
    const alertPageStats = computed(() => {
      const items = lists.alertas || [];
      return {
        total: items.length,
        ativos: items.filter(a => a.status === 'ativo').length,
        resolvidos: items.filter(a => a.status === 'resolvido').length,
        limite: items.filter(a => a.origem === 'limite').length,
        tendencia: items.filter(a => a.origem === 'tendencia').length,
      };
    });
    function alertQuickFilterActive(kind) {
      const f = filters.alertas;
      if (kind === 'todos') return !f.status && !f.origem;
      if (kind === 'ativo' || kind === 'resolvido') return f.status === kind && !f.origem;
      if (kind === 'limite' || kind === 'tendencia') return f.origem === kind && !f.status;
      return false;
    }
    function applyAlertQuickFilter(kind) {
      if (kind === 'todos') {
        filters.alertas.status = '';
        filters.alertas.origem = '';
      } else if (kind === 'ativo' || kind === 'resolvido') {
        filters.alertas.status = kind;
        filters.alertas.origem = '';
      } else if (kind === 'limite' || kind === 'tendencia') {
        filters.alertas.origem = kind;
        filters.alertas.status = '';
      }
      return fetchAlertas();
    }
    function alertDurationLabel(alerta) {
      if (!alerta) return '—';
      if (alerta.data_normalizacao && alerta.data_alerta) {
        const ms = Date.parse(alerta.data_normalizacao) - Date.parse(alerta.data_alerta);
        if (Number.isFinite(ms) && ms >= 0) {
          const mins = Math.max(1, Math.round(ms / 60000));
          if (mins < 60) return `${mins} min`;
          const h = Math.floor(mins / 60);
          const m = mins % 60;
          if (h < 24) return m ? `${h}h ${m}min` : `${h}h`;
          const d = Math.floor(h / 24);
          return `${d}d ${h % 24}h`;
        }
      }
      if (alerta.status === 'ativo') return 'Em aberto';
      return '—';
    }
    function alertTriggerSummary(alerta) {
      if (!alerta) return { headline: 'Ocorrência', metric: '', pct: null, tone: 'neutral', isTelemetry: false };
      const det = alerta.dados_deteccao || {};
      const analiseDet = det.analise || {};
      const analiseCur = alerta.dados_analise || {};
      const unit = det.unidade_medida || analiseCur.unidade_medida || '';
      const unitSuffix = unit ? ' ' + unit : '';
      const limit = det.limite_operacional ?? analiseCur.limite_operacional ?? null;
      let val = analiseDet.ultimo_valor ?? analiseDet.current_value ?? null;
      if (val == null && Array.isArray(det.leituras) && det.leituras.length) {
        val = det.leituras[det.leituras.length - 1]?.valor ?? null;
      }
      if (val == null) val = analiseCur.ultimo_valor ?? null;

      if (alerta.origem === 'limite' && val != null && limit != null && Number(limit) > 0) {
        const pct = Math.round((Number(val) / Number(limit)) * 1000) / 10;
        return {
          headline: `${formatNumber(val)}${unitSuffix} / ${formatNumber(limit)}${unitSuffix}`,
          metric: `${formatNumber(pct)}% do limite`,
          pct,
          tone: Number(val) >= Number(limit) ? 'danger' : 'warn',
          isTelemetry: true,
        };
      }
      if (alerta.origem === 'tendencia') {
        const slope = analiseDet.slope_per_hour ?? analiseCur.slope_per_hour ?? null;
        const hrs = analiseDet.projected_breach_hours ?? analiseCur.projected_breach_hours ?? null;
        const dir = analiseDet.direction ?? analiseCur.direction ?? null;
        const arrow = dir === 'decreasing' ? '↘' : dir === 'increasing' ? '↗' : '📈';
        if (slope != null) {
          const sign = Number(slope) > 0 ? '+' : '';
          return {
            headline: `${arrow} ${sign}${formatNumber(slope)}${unitSuffix}/h`,
            metric: hrs != null ? `Previsão em ${trendMinutes(Number(hrs) * 60)}` : (val != null ? `Leitura: ${formatNumber(val)}${unitSuffix}` : 'Tendência confirmada'),
            pct: null,
            tone: 'warn',
            isTelemetry: true,
          };
        }
      }
      const desc = String(det.descricao || alerta.descricao || '').replace(/\s+/g, ' ').trim();
      const shortDesc = desc.length > 90 ? desc.slice(0, 90).trimEnd() + '…' : (desc || 'Sem detalhes registrados');
      return {
        headline: det.tipo_alerta || alerta.tipo_alerta || 'Ocorrência',
        metric: shortDesc,
        pct: null,
        tone: alerta.status === 'ativo' ? 'danger' : 'neutral',
        isTelemetry: false,
      };
    }

    const orderState = reactive({
      busy: false, error: '', count: 0, total: 0, triage: 0,
      summary: {
        em_aberto: 0, abertas: 0, pendentes: 0, sem_responsavel: 0, minhas: 0,
        risco_seguranca: 0, preditivas: 0, prioridade_a: 0, limite: 0, a_definir: 0,
      },
    });
    const orderDetail = reactive({ open: false, id: null, order: null, busy: false, error: '' });
    const orderAnalysis = reactive({ busy: false, error: '', text: '', data: null, modelUsed: '', checkedSteps: {} });
    let orderAnalysisRequest = 0;
    function resetOrderAnalysis() {
      ++orderAnalysisRequest;
      Object.assign(orderAnalysis, { busy: false, error: '', text: '', data: null, modelUsed: '', checkedSteps: {} });
    }
    async function analyzeOrder() {
      if (!orderDetail.open || !orderDetail.order || orderDetail.busy || orderAnalysis.busy) return;
      const request = ++orderAnalysisRequest;
      const detailRequest = orderDetailRequest;
      const id = orderDetail.id, company = globalEmpresa.value, actor = me.value?.id;
      const current = () => request === orderAnalysisRequest && detailRequest === orderDetailRequest
        && orderDetail.open && orderDetail.id === id && company === globalEmpresa.value && actor === me.value?.id;
      Object.assign(orderAnalysis, { busy: true, error: '', text: '', data: null, modelUsed: '', checkedSteps: {} });
      try {
        const data = await api(`/api/ordens-servico/${id}/analise-ia/`, { method: 'POST' });
        if (!current()) return;
        const structured = data?.analysis && typeof data.analysis === 'object' && data.analysis.resumo_executivo ? data.analysis : null;
        const text = typeof data?.response === 'string' && data.response.trim()
          ? data.response.trim()
          : (structured?.resumo_executivo || '');
        if (!text && !structured) throw new Error('Resposta vazia');
        orderAnalysis.data = structured;
        orderAnalysis.text = text;
        orderAnalysis.modelUsed = data?.model_used || '';
      } catch (error) {
        if (current()) orderAnalysis.error = error.fieldErrors?.detail || 'Não foi possível gerar a análise. Tente novamente.';
      } finally { if (current()) orderAnalysis.busy = false; }
    }
    function toggleAnalysisStep(stepOrder) {
      orderAnalysis.checkedSteps[stepOrder] = !orderAnalysis.checkedSteps[stepOrder];
    }
    async function copyOrderAnalysis() {
      if (!orderAnalysis.text) return;
      try {
        await navigator.clipboard?.writeText(orderAnalysis.text);
        toast('Análise copiada para a área de transferência.', 'success');
      } catch {
        toast('Não foi possível copiar automaticamente.', 'error');
      }
    }
    const orderExtraFilters = computed(() => [
      filters.ordens.tipo_os,
      filters.ordens.responsavel_escopo,
      filters.ordens.risco_seguranca,
      filters.ordens.setor,
    ].filter(Boolean).length);
    const orderSectorOptions = computed(() => {
      const sectors = new Set(availableSectors.value);
      for (const order of lists.ordens || []) {
        if (order?.equipamento_setor) sectors.add(order.equipamento_setor);
      }
      return [...sectors].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    });
    let orderDetailRequest = 0;
    let orderDetailTrigger = null;
    const orderStatusLabel = status => ({ aberta: 'Aberta', pendente: 'Pendente', concluida: 'Concluída' }[status] || '—');
    const orderTypeLabel = type => ({ corretiva: 'Corretiva', preditiva: 'Preditiva' }[type] || '—');
    const alertLevelLabel = level => ({ critico: 'Crítico' }[level] || 'Crítico');
    const urgencyLabel = level => ({ imediata: 'Atenção imediata', alta: 'Urgência alta', moderada: 'Urgência moderada', monitoramento: 'Monitoramento' }[level] || 'Avaliação operacional');
    const urgencyBadge = level => ({ imediata: 'badge-red', alta: 'badge-yellow', moderada: 'badge-blue', monitoramento: 'badge-green' }[level] || 'badge-gray');
    const probabilityLabel = prob => ({ alta: 'Alta', media: 'Média', baixa: 'Baixa' }[prob] || 'Média');
    const probabilityBadge = prob => ({ alta: 'badge-red', media: 'badge-yellow', baixa: 'badge-gray' }[prob] || 'badge-gray');
    const actionTypeLabel = type => ({ seguranca: 'Segurança', inspecao: 'Inspeção', intervencao: 'Intervenção', monitoramento: 'Monitoramento' }[type] || 'Verificação');
    const actionTypeBadge = type => ({ seguranca: 'badge-red', inspecao: 'badge-blue', intervencao: 'badge-yellow', monitoramento: 'badge-green' }[type] || 'badge-gray');

    function orderDiagnosis(order) {
      if (!order) return null;
      if (order.diagnostico_abertura) return order.diagnostico_abertura;
      const ev = order.evidencia_preditiva;
      if (order.tipo_os === 'preditiva' && ev?.registrado_em) {
        const val = ev.analise?.current_value ?? null;
        const lim = ev.limite_operacional ?? null;
        const pct = val != null && lim > 0 ? Math.round((val / lim) * 1000) / 10 : null;
        const hrs = ev.analise?.projected_breach_hours ?? null;
        const dir = ev.analise?.direction === 'decreasing' ? 'decrescente' : ev.analise?.direction === 'increasing' ? 'crescente' : 'anômala';
        const unit = ev.unidade_medida || '';
        const unitS = unit ? ' ' + unit : '';
        const causaCurta = hrs != null && lim != null
          ? `Tendência ${dir}: previsão de atingir ${formatNumber(lim)}${unitS} em ${trendMinutes(hrs * 60)}`
          : `Tendência ${dir} confirmada em ${ev.sensor_nome || 'sensor monitorado'}`;
        return {
          origem: 'preditiva', origem_label: 'Tendência preditiva',
          modo_abertura: 'automatica', modo_abertura_label: 'Automática',
          causa_curta: causaCurta, motivo_abertura: ev.resumo || '',
          resumo: ev.resumo || '',
          sensor_id: ev.sensor_id || order.sensor_origem || null,
          sensor_nome: ev.sensor_nome || null, sensor_tipo: null,
          unidade_medida: unit, valor_observado: val, limite_operacional: lim,
          percentual_limite: pct, faixa_disparo_pct: null, limites_pct: null,
          ritmo_por_hora: ev.analise?.slope_per_hour ?? null, direcao: ev.analise?.direction || null,
          previsao_limite_em: ev.analise?.projected_breach_at || null,
          previsao_horas: hrs,
          nivel_inicial: null, nivel_maximo: null,
          total_ocorrencias: order.historico_alertas?.length || 0, alerta_ativo: false,
          normalizado_em: null, texto_limpo: null,
        };
      }
      const raw = String(order.descricao || '').split(/\n*---\s*Serviço realizado\s*\([^)]*\)\s*---\n*/i)[0].trim();
      const causaCurta = order.tipo_os === 'preditiva'
        ? 'Inspeção preditiva manual'
        : 'Solicitação corretiva manual';
      return {
        origem: 'manual',
        origem_label: order.tipo_os === 'preditiva' ? 'Inspeção preditiva' : 'Solicitação manual',
        modo_abertura: 'manual', modo_abertura_label: 'Manual',
        causa_curta: causaCurta, motivo_abertura: raw,
        resumo: raw, sensor_id: order.sensor_origem || null, sensor_nome: null, sensor_tipo: null,
        unidade_medida: '', valor_observado: null, limite_operacional: null, percentual_limite: null,
        ritmo_por_hora: null, direcao: null, previsao_limite_em: null, previsao_horas: null,
        nivel_inicial: null, nivel_maximo: null,
        total_ocorrencias: order.historico_alertas?.length || 0, alerta_ativo: false,
        normalizado_em: null, texto_limpo: raw,
      };
    }

    function orderMeter(diag) {
      if (!diag || diag.valor_observado == null || !diag.limite_operacional || diag.limite_operacional <= 0) return null;
      const pct = diag.percentual_limite != null ? Number(diag.percentual_limite) : Math.round((diag.valor_observado / diag.limite_operacional) * 1000) / 10;
      let tone = 'ok';
      if (pct >= 100 || diag.origem === 'limite') tone = 'danger';
      else if (diag.origem === 'preditiva') tone = 'warn';
      return { pct, width: Math.max(4, Math.min(100, pct)), tone };
    }

    function inferSensorTypeKey(diag, order) {
      const explicit = diag?.sensor_tipo_codigo || order?.sensor_origem_info?.tipo || '';
      if (explicit) return String(explicit).toLowerCase();
      const raw = String(diag?.sensor_tipo || order?.sensor_origem_info?.tipo_display || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      if (!raw) return '';
      if (raw.includes('temp')) return 'temperatura';
      if (raw.includes('vibr')) return 'vibracao';
      if (raw.includes('press')) return 'pressao';
      if (raw.includes('corrente')) return 'corrente';
      if (raw.includes('umidad')) return 'umidade';
      if (raw.includes('tens')) return 'tensao';
      if (raw.includes('flux')) return 'fluxo';
      return '';
    }

    function orderCauseSummary(order) {
      const diag = orderDiagnosis(order);
      if (!diag) return null;
      const meter = orderMeter(diag);
      const key = diag.origem === 'preditiva'
        ? 'preditiva'
        : diag.origem === 'limite'
          ? 'limite'
          : order.alerta_origem
            ? 'alerta_manual'
            : 'manual';
      const meta = {
        limite: { icon: '⚡', badgeLabel: 'Limite de sensor', shortBadgeLabel: 'Limite' },
        preditiva: { icon: '📈', badgeLabel: 'Tendência preditiva', shortBadgeLabel: 'Tendência' },
        alerta_manual: { icon: '🔔', badgeLabel: 'Alerta manual', shortBadgeLabel: 'Alerta manual' },
        manual: { icon: '✋', badgeLabel: 'Abertura manual', shortBadgeLabel: 'Manual' },
      }[key];
      const modeLabel = diag.modo_abertura_label || (['limite', 'preditiva'].includes(diag.origem) ? 'Automática' : 'Manual');
      const fallbackHeadline = {
        limite: 'Limite operacional atingido',
        preditiva: 'Tendência preditiva detectada',
        alerta_manual: 'Alerta manual registrado',
        manual: 'Solicitação corretiva manual',
      }[key];
      const headline = diag.causa_curta || fallbackHeadline;
      let fullDetail = '';
      if (diag.sensor_nome && diag.valor_observado != null && diag.limite_operacional != null) {
        const unit = diag.unidade_medida ? ' ' + diag.unidade_medida : '';
        const pctTxt = diag.percentual_limite != null ? ` (${formatNumber(diag.percentual_limite)}%)` : '';
        const base = `${diag.sensor_nome}: ${formatNumber(diag.valor_observado)} / ${formatNumber(diag.limite_operacional)}${unit}${pctTxt}`;
        fullDetail = diag.origem === 'preditiva' && diag.previsao_horas != null
          ? `${base} · previsão em ${trendMinutes(diag.previsao_horas * 60)}`
          : base;
      } else {
        fullDetail = (diag.motivo_abertura || diag.texto_limpo || diag.resumo || '').replace(/\s+/g, ' ').trim();
      }
      const detail = fullDetail.length > 110 ? fullDetail.slice(0, 110).trimEnd() + '…' : fullDetail;
      const occurrences = diag.total_ocorrencias ?? (order.historico_alertas?.length || 0);
      const isTelemetry = ['limite', 'preditiva'].includes(key) || diag.valor_observado != null;
      const sensorName = diag.sensor_nome || order.sensor_origem_info?.nome || '';
      const sensorTypeKey = inferSensorTypeKey(diag, order);
      const sensorTypeLabel = diag.sensor_tipo || order.sensor_origem_info?.tipo_display || (sensorTypeKey ? sensorTipoLabel(sensorTypeKey) : '');
      const sensorIcon = sensorTypeKey ? sensorTipoIcon(sensorTypeKey) : '⬡';
      const unit = diag.unidade_medida || order.sensor_origem_info?.unidade_medida || '';
      const valueFormatted = diag.valor_observado != null ? formatNumber(diag.valor_observado) : '';
      const limitFormatted = diag.limite_operacional != null ? formatNumber(diag.limite_operacional) : '';
      const pctFormatted = meter ? `${formatNumber(meter.pct)}%` : '';
      const rateFormatted = diag.ritmo_por_hora != null
        ? `${diag.ritmo_por_hora > 0 ? '+' : ''}${formatNumber(diag.ritmo_por_hora)}${unit ? ' ' + unit : ''}/h`
        : '';
      const etaFormatted = diag.previsao_horas != null ? trendMinutes(diag.previsao_horas * 60) : '';
      const directionIcon = diag.direcao === 'decreasing' ? '↘' : diag.direcao === 'increasing' ? '↗' : '';
      const normalized = Boolean(!diag.alerta_ativo && diag.normalizado_em);
      const tone = meter?.tone || (key === 'limite' ? 'danger' : key === 'preditiva' ? 'warn' : 'neutral');
      return {
        key,
        icon: meta.icon,
        badgeLabel: meta.badgeLabel,
        shortBadgeLabel: meta.shortBadgeLabel,
        modeLabel,
        headline,
        detail,
        fullDetail,
        meter,
        occurrences,
        peakLevel: diag.nivel_maximo || null,
        activeAlert: Boolean(diag.alerta_ativo),
        isTelemetry,
        sensorName,
        sensorTypeKey,
        sensorTypeLabel,
        sensorIcon,
        valueFormatted,
        limitFormatted,
        unit,
        pctFormatted,
        rateFormatted,
        etaFormatted,
        directionIcon,
        normalized,
        tone,
      };
    }

    function orderProblemPreview(order) {
      const diag = orderDiagnosis(order);
      if (!diag) return null;
      if (diag.sensor_nome && diag.valor_observado != null && diag.limite_operacional != null) {
        const unit = diag.unidade_medida ? ' ' + diag.unidade_medida : '';
        const base = `${diag.sensor_nome}: ${formatNumber(diag.valor_observado)} / ${formatNumber(diag.limite_operacional)}${unit}`;
        if (diag.origem === 'preditiva' && diag.previsao_horas != null) {
          return {
            sensor: true,
            tone: diag.percentual_limite >= 100 ? 'danger' : 'warn',
            text: `${base} · previsão em ${trendMinutes(diag.previsao_horas * 60)}`,
          };
        }
        const pct = diag.percentual_limite != null ? ` (${formatNumber(diag.percentual_limite)}%)` : '';
        return {
          sensor: true,
          tone: diag.nivel_maximo === 'critico' || (diag.percentual_limite ?? 0) >= 100 ? 'danger' : 'warn',
          text: `${base}${pct}`,
        };
      }
      const clean = (diag.texto_limpo || diag.resumo || '').replace(/\s+/g, ' ').trim();
      if (!clean) return null;
      return {
        sensor: false,
        tone: 'neutral',
        text: clean.length > 96 ? clean.slice(0, 96).trimEnd() + '…' : clean,
      };
    }

    function fmtRelativeAge(value) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '—';
      const diffMs = Date.now() - date.getTime();
      if (diffMs < 60000) return 'agora';
      const mins = Math.floor(diffMs / 60000);
      if (mins < 60) return `há ${mins} min`;
      const hours = Math.floor(mins / 60);
      if (hours < 24) {
        const remMins = mins % 60;
        return remMins >= 10 && hours < 6 ? `há ${hours}h ${remMins}m` : `há ${hours}h`;
      }
      const days = Math.floor(hours / 24);
      if (days < 30) return `há ${days} ${days === 1 ? 'dia' : 'dias'}`;
      const months = Math.floor(days / 30);
      return `há ${months} ${months === 1 ? 'mês' : 'meses'}`;
    }

    function fmtShortDate(value) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }

    function fmtCurrency(value) {
      if (value == null || value === '') return '—';
      const num = Number(value);
      if (!Number.isFinite(num)) return '—';
      return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function orderAgeTone(value, status) {
      if (status === 'concluida' || !value) return 'normal';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'normal';
      const hours = (Date.now() - date.getTime()) / 3600000;
      if (hours >= 72) return 'critical';
      if (hours >= 24) return 'warn';
      return 'normal';
    }

    function applyOrderQuickFilter(preset) {
      Object.assign(filters.ordens, {
        status: 'em_aberto', prioridade: '', tipo_os: '', origem_abertura: '', responsavel_escopo: '', risco_seguranca: '',
      });
      if (preset === 'abertas' || preset === 'livres') filters.ordens.status = 'aberta';
      else if (preset === 'pendentes') filters.ordens.status = 'pendente';
      else if (preset === 'minhas') filters.ordens.responsavel_escopo = 'minhas';
      else if (preset === 'prioridade_a') filters.ordens.prioridade = 'A';
      else if (preset === 'a_definir') filters.ordens.prioridade = 'a_definir';
      else if (preset === 'risco') filters.ordens.risco_seguranca = 'true';
      else if (preset === 'preditivas') filters.ordens.tipo_os = 'preditiva';
      else if (preset === 'limite') filters.ordens.origem_abertura = 'limite';
      return fetchOrdens();
    }

    function isOrderQuickFilterActive(preset) {
      const f = filters.ordens;
      if (preset === 'abertas' || preset === 'livres') return f.status === 'aberta' && !f.responsavel_escopo && !f.prioridade && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'pendentes') return f.status === 'pendente' && !f.responsavel_escopo && !f.prioridade && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (f.status !== 'em_aberto' && f.status !== 'abertas') return false;
      if (preset === 'em_aberto') return !f.responsavel_escopo && !f.prioridade && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'minhas') return f.responsavel_escopo === 'minhas' && !f.prioridade && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'prioridade_a') return f.prioridade === 'A' && !f.responsavel_escopo && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'a_definir') return f.prioridade === 'a_definir' && !f.responsavel_escopo && !f.tipo_os && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'risco') return f.risco_seguranca === 'true';
      if (preset === 'preditivas') return f.tipo_os === 'preditiva' && !f.risco_seguranca && !f.origem_abertura;
      if (preset === 'limite') return f.origem_abertura === 'limite' && !f.risco_seguranca && !f.tipo_os;
      return false;
    }
    function orderEscalations(order) {
      return (order.historico_alertas || []).flatMap(alert => (alert.historico_niveis || []).map(event => ({ ...event, alerta_id: alert.id })))
        .sort((a, b) => new Date(b.registrado_em || b.ocorrido_em) - new Date(a.registrado_em || a.ocorrido_em));
    }
    function orderLastEscalation(order) {
      return orderEscalations(order)[0] || null;
    }
    function fmtTimestamp(value) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString('pt-BR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    function focusOrderDetails() {
      nextTick(() => document.getElementById('order-detail-close')?.focus());
    }
    async function openOrderDetails(order) {
      resetOrderAnalysis();
      const request = ++orderDetailRequest;
      const company = globalEmpresa.value;
      const actor = me.value?.id;
      if (!orderDetail.open) orderDetailTrigger = document.activeElement;
      if (equipModal.open) closeEquipModal();
      if (alertHistory.detail) closeAlertaDetails();
      Object.assign(orderDetail, { open: true, id: order.id, order: null, busy: true, error: '' });
      focusOrderDetails();
      try {
        const current = await api('/api/ordens-servico/' + order.id + '/');
        if (request !== orderDetailRequest || company !== globalEmpresa.value || actor !== me.value?.id) return;
        if (!current?.id) throw new Error('Ordem indisponível');
        orderDetail.order = current;
      } catch {
        if (request === orderDetailRequest) orderDetail.error = 'Não foi possível carregar esta O.S. Tente novamente.';
      } finally { if (request === orderDetailRequest) orderDetail.busy = false; }
    }
    function closeOrderDetails() {
      resetOrderAnalysis();
      ++orderDetailRequest;
      Object.assign(orderDetail, { open: false, id: null, order: null, busy: false, error: '' });
      const trigger = orderDetailTrigger;
      orderDetailTrigger = null;
      nextTick(() => { if (trigger?.isConnected) trigger.focus(); });
    }
    function orderDetailKeydown(event) {
      if (event.key === 'Escape') { event.stopPropagation(); closeOrderDetails(); }
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), summary, [href], [tabindex="0"]')]
        .filter(element => element.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    function syncOrderDetails(saved) {
      if (!saved?.id) return;
      if (view.value === 'tendencias') { refreshTrendAttendance(true); fetchTrends(); }
      if (view.value === 'equipe') { fetchEquipe({ silent: true }); }
      if (orderDetail.order?.id === saved.id) {
        resetOrderAnalysis();
        orderDetail.order = { ...orderDetail.order, ...saved, _assumindo: false };
      }
      const listed = lists.ordens.find(order => order.id === saved.id);
      if (listed) Object.assign(listed, saved);
    }
    let orderRequest = 0;
    function orderParams() {
      const p = new URLSearchParams();
      for (const key of ['responsavel_escopo', 'responsavel', 'equipamento', 'setor', 'search', 'prioridade', 'tipo_os', 'origem_abertura', 'risco_seguranca']) {
        if (filters.ordens[key]) p.set(key, String(filters.ordens[key]));
      }
      if (filters.ordens.status === 'em_aberto' || filters.ordens.status === 'abertas') p.set('abertas', 'true');
      else if (filters.ordens.status) p.set('status', filters.ordens.status);
      if (globalEmpresa.value) p.set('equipamento__empresa', globalEmpresa.value);
      return p;
    }
    async function fetchOrdens(url = null) {
      const request = ++orderRequest;
      orderState.busy = true; orderState.error = '';
      try {
        const path = typeof url === 'string' ? url.replace(/^https?:\/\/[^/]+/, '') : '/api/ordens-servico/?' + orderParams();
        const data = await api(path);
        if (request !== orderRequest) return;
        lists.ordens = normList(data);
        Object.assign(pages.ordens, normPages(data));
        orderState.count = data?.count ?? lists.ordens.length;
        orderState.total = data?.total_escopo ?? orderState.count;
        orderState.triage = data?.a_definir ?? 0;
        if (data?.resumo_fila) {
          Object.assign(orderState.summary, data.resumo_fila);
        }
      } catch (error) {
        if (request === orderRequest) { lists.ordens = []; orderState.count = 0; orderState.triage = 0; orderState.error = 'Não foi possível carregar as OS. Tente novamente.'; }
      } finally { if (request === orderRequest) orderState.busy = false; }
    }
    function selectOrderPriority(value) { filters.ordens.prioridade = value; return fetchOrdens(); }
    function clearOrderFilters() {
      Object.assign(filters.ordens, { search: '', status: 'em_aberto', prioridade: '', tipo_os: '', origem_abertura: '', abertas: true,
        responsavel_escopo: '', responsavel: '', equipamento: '', setor: '', risco_seguranca: '' });
      return fetchOrdens();
    }

    // ─ Equipe por colaborador (Item 3) ──────────────
    const teamState = reactive({
      busy: false, error: '', dias: '30', search: '', filter: 'todos',
      selectedId: null, tab: 'em_andamento', atualizadoEm: null,
      resumo: { total_colaboradores: 0, com_os_aberta: 0, total_em_andamento: 0, total_concluidas: 0, sem_responsavel: 0 },
      colaboradores: [],
    });
    let teamRequest = 0;
    function resetTeamState() {
      ++teamRequest;
      Object.assign(teamState, {
        busy: false, error: '', search: '', filter: 'todos',
        selectedId: null, tab: 'em_andamento', atualizadoEm: null,
        resumo: { total_colaboradores: 0, com_os_aberta: 0, total_em_andamento: 0, total_concluidas: 0, sem_responsavel: 0 },
        colaboradores: [],
      });
    }
    async function fetchEquipe({ silent = false } = {}) {
      if (!isAdminOrGestor.value) return;
      const request = ++teamRequest;
      const company = globalEmpresa.value;
      const actor = me.value?.id;
      if (!silent) teamState.busy = true;
      teamState.error = '';
      try {
        const p = new URLSearchParams();
        if (company) p.set('empresa_id', company);
        if (teamState.dias) p.set('dias', teamState.dias);
        const query = p.toString();
        const data = await api('/api/dashboards/equipe/' + (query ? '?' + query : ''));
        if (request !== teamRequest || company !== globalEmpresa.value || actor !== me.value?.id) return;
        if (!data || !Array.isArray(data.colaboradores)) throw new Error('Resposta indisponível');
        teamState.colaboradores = data.colaboradores;
        teamState.resumo = data.resumo || { total_colaboradores: 0, com_os_aberta: 0, total_em_andamento: 0, total_concluidas: 0, sem_responsavel: 0 };
        teamState.atualizadoEm = data.atualizado_em || new Date().toISOString();
        if (!teamState.colaboradores.some(c => Number(c.id) === Number(teamState.selectedId))) {
          teamState.selectedId = teamState.colaboradores[0]?.id ?? null;
        }
      } catch (err) {
        if (request === teamRequest) teamState.error = err?.message || 'Não foi possível carregar a visão da equipe.';
      } finally {
        if (request === teamRequest) teamState.busy = false;
      }
    }
    const filteredTeamMembers = computed(() => {
      const q = searchKey(teamState.search);
      return (teamState.colaboradores || []).filter(c => {
        if (teamState.filter === 'com_os' && !(c.em_andamento_count > 0)) return false;
        if (teamState.filter === 'livres' && c.em_andamento_count > 0) return false;
        if (!q) return true;
        return searchKey([c.nome, c.username, c.cargo, c.empresa_nome, c.tipo_usuario].filter(Boolean).join(' ')).includes(q);
      });
    });
    const selectedTeamMember = computed(() => {
      const list = filteredTeamMembers.value;
      if (!list.length) return null;
      return list.find(c => Number(c.id) === Number(teamState.selectedId)) || list[0];
    });
    function openCollaboratorView(userId) {
      teamState.selectedId = Number(userId);
      teamState.tab = 'em_andamento';
      return navigate('equipe');
    }
    function openCollaboratorOrders(member) {
      if (!member?.id) return;
      Object.assign(filters.ordens, {
        search: '', status: '', prioridade: '', tipo_os: '', origem_abertura: '',
        abertas: false, responsavel_escopo: '', responsavel: String(member.id),
        equipamento: '', setor: '', risco_seguranca: '',
      });
      return navigate('ordens');
    }

    const equipmentGuide = reactive({ busy: false, error: '', current: null, types: [] });
    const criteriaModal = reactive({ open: false, busy: false, saving: false, error: '', company: '', data: {} });
    const equipmentAssessment = reactive({ busy: false, error: '', history: [] });
    const priorityModal = reactive({ open: false, busy: false, saving: false, error: '', order: null, history: [], choice: 'A', reason: '' });
    const orderEquipmentOptions = ref([]);
    let guideRequest = 0, criteriaRequest = 0, assessmentRequest = 0, priorityRequest = 0;
    function criticidadeLabel(value, legacy = false) { if (legacy && value) return value + ' — ' + ({A:'Crítica', B:'Alta', C:'Moderada', D:'Baixa'}[value] || value) + ' (legado)'; return { A: 'A — Alta criticidade', B: 'B — Média criticidade', C: 'C — Baixa criticidade', D: 'D — Baixa (legado)' }[value] || 'Não avaliada'; }
    function historicPriorityLabel(value) { return { alta: 'Alta (legado)', critica: 'Crítica (legado)', media: 'Média (legado)', baixa: 'Baixa (legado)' }[value] || prioridadeLabel(value); }
    function priorityOrigin(value) { return { herdada: 'Definição na abertura', ajustada: 'Ajuste de prioridade', ajuste: 'Ajuste de prioridade', restauracao: 'Prioridade da abertura restaurada', convertida: 'Conversão de registro antigo', migracao: 'Conversão de registro antigo' }[value] || 'Registro antigo'; }
    async function loadEquipmentGuide() {
      const request = ++guideRequest;
      equipmentGuide.current = null; equipmentGuide.types = []; equipmentGuide.error = '';
      const company = fd.empresa;
      if (!company) { equipmentGuide.busy = false; return; }
      equipmentGuide.busy = true;
      try {
        const [guide, types] = await Promise.all([
          api('/api/criterios-criticidade/atual/?empresa=' + company),
          telemetryAll('/api/tipos-equipamento/?empresa=' + company + '&limit=100'),
        ]);
        if (request === guideRequest) { equipmentGuide.current = guide; equipmentGuide.types = types; }
      } catch (error) { if (request === guideRequest) equipmentGuide.error = 'Não foi possível carregar os critérios da empresa.'; }
      finally { if (request === guideRequest) equipmentGuide.busy = false; }
    }
    function acceptEquipmentSuggestion() {
      const type = equipmentGuide.types.find(row => Number(row.id) === Number(fd.tipo_equipamento));
      if (type?.criticidade_padrao) { fd.criticidade = type.criticidade_padrao; fd.aceitar_sugestao = true; }
    }
    async function openCriteria(company = null) {
      criteriaModal.open = true; criteriaModal.error = ''; criteriaModal.data = {};
      criteriaModal.company = company || globalEmpresa.value || me.value?.empresa || '';
      await fetchEmpresasAll();
      return loadCriteria();
    }
    async function loadCriteria() {
      const request = ++criteriaRequest;
      criteriaModal.data = {}; criteriaModal.error = '';
      if (!criteriaModal.company) { criteriaModal.busy = false; return; }
      criteriaModal.busy = true;
      try {
        const data = await api('/api/criterios-criticidade/atual/?empresa=' + criteriaModal.company);
        if (request === criteriaRequest) criteriaModal.data = data || {};
      } catch (error) { if (request === criteriaRequest) criteriaModal.error = 'Não foi possível carregar os critérios.'; }
      finally { if (request === criteriaRequest) criteriaModal.busy = false; }
    }
    async function saveCriteria() {
      const request = criteriaRequest;
      const actor = me.value?.id;
      criteriaModal.saving = true; criteriaModal.error = '';
      try {
        const payload = { empresa: Number(criteriaModal.company) };
        for (const key of ['criterio_a', 'criterio_b', 'criterio_c', 'representante_manutencao', 'data_validacao']) payload[key] = criteriaModal.data[key];
        const saved = await api('/api/criterios-criticidade/', { method: 'POST', body: JSON.stringify(payload) });
        if (!saved || request !== criteriaRequest || actor !== me.value?.id || !criteriaModal.open) return;
        criteriaModal.open = false;
        if (modal.open && modal.type === 'equipamento' && Number(fd.empresa) === Number(saved.empresa)) await loadEquipmentGuide();
        toast('Nova revisão dos critérios registrada.', 'success');
      } catch (error) { criteriaModal.error = Object.values(parseDjangoErrors(error.fieldErrors || { detail: error.message })).join(' '); }
      finally { criteriaModal.saving = false; }
    }
    async function loadEquipmentAssessment(equipment) {
      const request = ++assessmentRequest;
      equipmentAssessment.busy = true; equipmentAssessment.error = ''; equipmentAssessment.history = [];
      try {
        const rows = await telemetryAll('/api/historico-criticidade/?equipamento=' + equipment.id + '&limit=100');
        if (request === assessmentRequest) equipmentAssessment.history = rows;
      } catch (error) { if (request === assessmentRequest) equipmentAssessment.error = 'Não foi possível carregar o histórico de criticidade.'; }
      finally { if (request === assessmentRequest) equipmentAssessment.busy = false; }
    }
    async function openPriority(order) {
      const request = ++priorityRequest;
      Object.assign(priorityModal, { open: true, busy: true, error: '', order: null, history: [], reason: '' });
      try {
        const [current, history] = await Promise.all([
          api('/api/ordens-servico/' + order.id + '/'),
          telemetryAll('/api/ordens-servico/' + order.id + '/historico_prioridade/?limit=100'),
        ]);
        if (request === priorityRequest) Object.assign(priorityModal, { order: current, history, choice: current?.prioridade || 'A' });
      } catch (error) { if (request === priorityRequest) priorityModal.error = 'Não foi possível carregar a prioridade e seu histórico.'; }
      finally { if (request === priorityRequest) priorityModal.busy = false; }
    }
    async function savePriority(restore = false) {
      if (!priorityModal.reason.trim()) { priorityModal.error = 'Informe a justificativa da alteração.'; return; }
      const request = priorityRequest;
      const actor = me.value?.id;
      priorityModal.saving = true; priorityModal.error = '';
      try {
        const payload = { justificativa: priorityModal.reason.trim() };
        if (!restore) payload.prioridade = priorityModal.choice;
        const saved = await api('/api/ordens-servico/' + priorityModal.order.id + '/' + (restore ? 'restaurar_prioridade' : 'ajustar_prioridade') + '/', { method: 'POST', body: JSON.stringify(payload) });
        if (!saved || request !== priorityRequest || actor !== me.value?.id || !priorityModal.open) return;
        syncOrderDetails(saved);
        if (equipModal.open) await fetchEquipamentoOrdens(equipModal.equipamento.id);
        await openPriority(saved);
        if (view.value === 'ordens') await fetchOrdens();
        else if (view.value === 'dashboard') await fetchDashboard();
        toast('Prioridade registrada com justificativa.', 'success');
      } catch (error) { priorityModal.error = Object.values(parseDjangoErrors(error.fieldErrors || { detail: error.message })).join(' '); }
      finally { priorityModal.saving = false; }
    }
    function closeABC() {
      closeOrderDetails();
      ++guideRequest; ++criteriaRequest; ++assessmentRequest; ++priorityRequest; ++orderRequest;
      criteriaModal.open = false; priorityModal.open = false; modal.open = false;
      equipmentGuide.current = null; equipmentGuide.types = []; equipmentGuide.busy = false;
      equipmentAssessment.history = []; equipmentAssessment.busy = false;
      priorityModal.order = null; priorityModal.history = []; criteriaModal.data = {};
      orderEquipmentOptions.value = []; lists.ordens = []; orderState.error = ''; orderState.count = 0; orderState.total = 0; orderState.triage = 0; orderState.busy = false;
    }

    const telemetry = reactive({
      tab: 'leituras', busy: false, error: '', updatedAt: null,
      equipment: '', sensor: '', search: '', tipo: '', ativo: '',
      min: '', max: '', from: '', to: '', size: 20, offset: 0,
      rows: [], count: 0, equipments: [], sensors: [], optionsError: '',
    });
    const trendPage = reactive({
      equipment: '', sensor: '', condition: '', size: 20, offset: 0,
      search: '', equipmentSearch: '', sensorSearch: '', chartMode: 'live', filtersOpen: false, orderFilter: '', expanded: false,
      rows: [], busy: false, error: '', updatedAt: null, detail: null,
    });
    let trendPageRequest = 0;
    const trendEquipments = computed(() => {
      const map = new Map();
      for (const trend of trendPage.rows) {
        const eqId = trend.sensor_info.equipamento_id;
        if (!map.has(eqId)) {
          map.set(eqId, {
            id: eqId,
            nome: trend.sensor_info.equipamento_nome,
            setor: trend.sensor_info.setor,
            anomalousCount: 0,
            openOrderCount: 0,
          });
        }
        const entry = map.get(eqId);
        if (trendCondition(trend) === 'anomalous') entry.anomalousCount += 1;
        if (trendOrderSummary(trend).open_count > 0) entry.openOrderCount += 1;
      }
      return [...map.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id);
    });
    const trendEquipmentOptions = computed(() => trendEquipments.value.filter(e =>
      searchKey(e.nome).includes(searchKey(trendPage.equipmentSearch))));
    function searchKey(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim(); }
    const trendSensors = computed(() => filteredTrends.value.map(trend => trend.sensor_info)
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id));
    const trendSensorOptions = computed(() => trendSensors.value.filter(sensor =>
      searchKey(sensor.nome + ' ' + sensor.tipo_display).includes(searchKey(trendPage.sensorSearch))));
    const trendFilterCount = computed(() => [trendPage.search, trendPage.condition, trendPage.orderFilter].filter(Boolean).length);
    let telemetryRequest = 0;
    let telemetryOptionsRequest = 0;
    const telemetrySensors = computed(() => telemetry.sensors.filter(sensor =>
      !telemetry.equipment || Number(sensor.equipamento) === Number(telemetry.equipment)));
    function trendCondition(trend) {
      if (!trend.analysis_enabled) return 'disabled';
      if (trend.insufficient_data) return 'insufficient';
      return trend.is_anomalous ? 'anomalous' : 'normal';
    }
    function trendConditionLabel(trend) {
      return { disabled: 'Análise desativada', insufficient: 'Aguardando dados',
        anomalous: 'Anomalia confirmada', normal: 'Sem tendência anormal' }[trendCondition(trend)];
    }
    function trendDirection(trend) {
      if (['disabled', 'insufficient'].includes(trendCondition(trend))) return '—';
      return { increasing: 'Crescente', decreasing: 'Decrescente', stable: 'Estável' }[trend.direction] || '—';
    }
    const scopedTrends = computed(() => trendPage.rows.filter(trend =>
      (!trendPage.equipment || Number(trend.sensor_info.equipamento_id) === Number(trendPage.equipment)) &&
      searchKey(trend.sensor_info.nome + ' ' + trend.sensor_info.equipamento_nome + ' ' + trend.sensor_info.tipo_display).includes(searchKey(trendPage.search))));
    function trendOrderSummary(trend) {
      return trend?.predictive_orders_summary || {total:0, open_count:0, primary_order:null};
    }
    function matchesTrendOrders(trend) {
      const summary = trendOrderSummary(trend);
      return !trendPage.orderFilter || (trendPage.orderFilter === 'open' ? summary.open_count > 0
        : trendPage.orderFilter === 'history' ? summary.total > 0 : summary.total === 0);
    }
    const orderScopedTrends = computed(() => scopedTrends.value.filter(matchesTrendOrders));
    const filteredTrends = computed(() => orderScopedTrends.value.filter(trend =>
      !trendPage.condition || trendCondition(trend) === trendPage.condition));
    const scopedTrendCount = computed(() => orderScopedTrends.value.length);
    const telemetryCount = computed(() => telemetry.count);
    const telemetryRows = computed(() => telemetry.rows);
    const trendCount = computed(() => filteredTrends.value.length);
    const trendRows = computed(() => filteredTrends.value.slice(trendPage.offset, trendPage.offset + trendPage.size));
    const trendSummary = computed(() => ({
      anomalous: orderScopedTrends.value.filter(t => trendCondition(t) === 'anomalous').length,
      normal: orderScopedTrends.value.filter(t => trendCondition(t) === 'normal').length,
      insufficient: orderScopedTrends.value.filter(t => trendCondition(t) === 'insufficient').length,
      disabled: orderScopedTrends.value.filter(t => trendCondition(t) === 'disabled').length,
    }));
    const selectedTrend = computed(() => trendPage.rows.find(trend => trend.sensor_id === Number(trendPage.sensor)) || null);
    const emptyTrendResource = () => ({rows:[], count:0, next:null, previous:null, url:null, busy:false, loaded:false, error:''});
    const trendOpenOrders = reactive(emptyTrendResource());
    const trendOrders = reactive(emptyTrendResource());
    const trendOccurrences = reactive(emptyTrendResource());
    const trendHistory = reactive({open:false, tab:'occurrences'});
    const trendResources = {open:trendOpenOrders, orders:trendOrders, occurrences:trendOccurrences};
    const trendResourceRequests = {open:0, orders:0, occurrences:0};
    let trendAttendanceSensor = null, trendAttendanceCompany = null, trendExpandTrigger = null;
    const trendLiveReading = ref(null);
    function newestTrendReading(first, second) {
      if (!first) return second || null;
      if (!second) return first;
      const time = Date.parse(second.timestamp) - Date.parse(first.timestamp);
      return time > 0 || (time === 0 && Number(second.id) > Number(first.id)) ? second : first;
    }
    const trendLatestReading = computed(() => {
      const current = selectedTrend.value;
      if (!current) return null;
      const live = trendLiveReading.value;
      return newestTrendReading(current.latest_reading, live && live.sensorId === current.sensor_id &&
        String(live.company) === String(globalEmpresa.value) ? live.reading : null);
    });
    function receiveTrendReading(payload) {
      if (!payload || Number(payload.sensorId) !== selectedTrend.value?.sensor_id ||
          String(payload.company) !== String(globalEmpresa.value) || !payload.reading) return;
      const reading = payload.reading;
      if (reading.valor == null || !Number.isFinite(Number(reading.valor)) || !Number.isFinite(Date.parse(reading.timestamp))) return;
      const previous = trendLiveReading.value;
      const current = previous?.sensorId === Number(payload.sensorId) && String(previous.company) === String(payload.company)
        ? previous.reading : null;
      trendLiveReading.value = {sensorId:Number(payload.sensorId), company:payload.company,
        reading:newestTrendReading(current, reading)};
    }
    function trendForecastState(trend) {
      return !trend.analysis_enabled ? 'Análise desativada' : trend.insufficient_data ? 'Em confirmação'
        : ['increasing','decreasing'].includes(trend.direction) ? 'Tendência confirmada' : 'Sem tendência confirmada';
    }
    function trendHistoryProgress(trend) {
      return 'Histórico observado: ' + trendMinutes(Math.floor(trend.source_duration_minutes ?? trend.sample_duration_minutes)) + ' de '
        + trendMinutes(trend.config_used.duracao_minima_minutos) + ' necessárias · '
        + trend.readings_count + ' leituras (mín. ' + trend.config_used.minimo_leituras + ')';
    }
    function focusTrendControl(id) { nextTick(() => document.getElementById(id)?.focus()); }
    function toggleTrendFilters() {
      trendPage.filtersOpen = !trendPage.filtersOpen;
      focusTrendControl(trendPage.filtersOpen ? 'trends-sensor-search' : 'trend-filter-toggle');
    }
    function closeTrendFilters() {
      trendPage.filtersOpen = false;
      focusTrendControl('trend-filter-toggle');
    }
    function expandTrendChart() {
      trendExpandTrigger = document.activeElement; trendPage.expanded = true;
      focusTrendControl('trend-chart-shrink');
    }
    function closeExpandedTrendChart() {
      trendPage.expanded = false;
      const trigger = trendExpandTrigger; trendExpandTrigger = null;
      nextTick(() => { if (trigger?.isConnected) trigger.focus(); else document.getElementById('trend-chart-expand')?.focus(); });
    }
    function trendDialogKeydown(event, close) {
      if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [href], [tabindex="0"]')]
        .filter(element => element.getClientRects().length);
      const first = controls[0], last = controls[controls.length-1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    function resetTrendOrders() {
      for (const [key, state] of Object.entries(trendResources)) {
        ++trendResourceRequests[key];
        Object.assign(state, emptyTrendResource());
      }
      Object.assign(trendHistory, {open:false, tab:'occurrences'});
      trendAttendanceSensor = null; trendAttendanceCompany = null;
    }
    function syncTrendAttendanceContext() {
      const sensor = selectedTrend.value?.sensor_id || null, company = String(globalEmpresa.value);
      if (sensor === trendAttendanceSensor && company === trendAttendanceCompany) return false;
      resetTrendOrders();
      trendAttendanceSensor = sensor; trendAttendanceCompany = company;
      return true;
    }
    async function loadTrendResource(key, url = null) {
      syncTrendAttendanceContext();
      const sensorId = trendAttendanceSensor, company = trendAttendanceCompany, state = trendResources[key];
      if (!sensorId || (state.busy && !url)) return;
      const request = ++trendResourceRequests[key];
      const defaults = key === 'occurrences'
        ? '/api/alertas/?' + new URLSearchParams({sensor:sensorId, ordenacao:'recentes', limit:10})
        : '/api/ordens-servico/?' + new URLSearchParams({sensor_origem:sensorId, limit:key === 'open' ? 3 : 10,
            ...(key === 'open' ? {abertas:'true'} : {})});
      const targetUrl = url || state.url || defaults;
      const current = () => request === trendResourceRequests[key] && sensorId === selectedTrend.value?.sensor_id && company === String(globalEmpresa.value);
      state.busy = true; state.error = '';
      try {
        const data = await api(targetUrl);
        if (!current()) return;
        if (!data || !Array.isArray(data.results) || !Number.isFinite(data.count)) throw new Error('Resposta indisponível');
        // Uma ação pode remover a última linha da página que estava aberta.
        if (data.count > 0 && !data.results.length && data.previous) {
          state.busy = false;
          return loadTrendResource(key, data.previous);
        }
        Object.assign(state, {rows:data.results, count:data.count, next:data.next, previous:data.previous, url:targetUrl, loaded:true});
      } catch {
        if (current()) state.error = key === 'occurrences'
          ? 'Não foi possível consultar as ocorrências. Tente novamente.'
          : 'Não foi possível consultar as O.S. Tente novamente.';
      } finally { if (current()) state.busy = false; }
    }
    const loadTrendOpenOrders = () => loadTrendResource('open');
    const loadTrendOrders = (url = null) => loadTrendResource('orders', url);
    const loadTrendOccurrences = (url = null) => loadTrendResource('occurrences', url);
    function refreshTrendAttendance(force = false) {
      syncTrendAttendanceContext();
      if (force) {
        for (const [key, state] of Object.entries(trendResources)) {
          ++trendResourceRequests[key]; state.busy = false;
        }
      }
      const requests = [loadTrendOpenOrders()];
      if (trendHistory.open) requests.push(trendHistory.tab === 'orders' ? loadTrendOrders() : loadTrendOccurrences());
      return Promise.all(requests);
    }
    function toggleTrendHistory(event) {
      if (event.target.isConnected === false) return;
      const wasOpen = trendHistory.open;
      trendHistory.open = event.target.open;
      if (trendHistory.open && !wasOpen) selectTrendHistoryTab(trendHistory.tab);
    }
    function selectTrendHistoryTab(tab) {
      trendHistory.tab = tab;
      return tab === 'orders' ? loadTrendOrders() : loadTrendOccurrences();
    }
    function showAllTrendOrders() {
      trendHistory.open = true; selectTrendHistoryTab('orders');
      nextTick(() => {
        const history = document.getElementById('trend-sensor-history');
        history?.scrollIntoView({behavior:'smooth', block:'start'});
        document.getElementById('trend-history-orders')?.focus();
      });
    }
    function showTrendCriteria() {
      const details = document.getElementById('trend-operational-criteria');
      if (details) {
        details.open = true; details.scrollIntoView({behavior:'smooth', block:'start'});
        details.querySelector('summary')?.focus();
      }
    }
    watch(() => [selectedTrend.value?.sensor_id, globalEmpresa.value], () => {
      if (syncTrendAttendanceContext()) refreshTrendAttendance();
    });
    function trendMinutes(value) {
      const minutes = Number(value);
      if (!Number.isFinite(minutes)) return '—';
      const rounded = Math.max(0, Math.round(minutes));
      return rounded >= 60 ? Math.floor(rounded / 60) + ' h' + (rounded % 60 ? ' ' + (rounded % 60) + ' min' : '') : rounded + ' min';
    }
    function trendInterventionLabel(trend) {
      return {disabled:'Análise desativada', insufficient_data:'Aguardando histórico e leituras suficientes',
        no_anomaly:'Sem tendência anormal confirmada', no_upper_limit_projection:'Sem projeção para o limite superior',
        expired_projection:'Estimativa vencida · aguardando novas leituras', limit_reached:'Limite atingido · consultar alerta por limite',
        outside_horizon:'Previsão além da antecedência · em acompanhamento', within_horizon:'Previsão dentro da antecedência da O.S.'}[trend?.intervention_reason] || 'Aguardando análise';
    }
    const trendOpenOrdersCount = computed(() =>
      (trendPage.rows || []).filter(t => trendOrderSummary(t).open_count > 0).length
    );
    const trendAllSummary = computed(() => {
      const rows = trendPage.rows || [];
      return {
        total: rows.length,
        anomalous: rows.filter(t => trendCondition(t) === 'anomalous').length,
        withOpenOrder: rows.filter(t => trendOrderSummary(t).open_count > 0).length,
        normal: rows.filter(t => trendCondition(t) === 'normal').length,
        insufficient: rows.filter(t => trendCondition(t) === 'insufficient').length,
        disabled: rows.filter(t => trendCondition(t) === 'disabled').length,
      };
    });
    function trendQuickFilterActive(kind) {
      if (kind === 'todos') return !trendPage.condition && !trendPage.orderFilter;
      if (kind === 'open_os') return trendPage.orderFilter === 'open' && !trendPage.condition;
      return trendPage.condition === kind && !trendPage.orderFilter;
    }
    function applyTrendQuickFilter(kind) {
      trendPage.equipment = '';
      if (kind === 'todos') {
        trendPage.condition = '';
        trendPage.orderFilter = '';
      } else if (kind === 'open_os') {
        trendPage.condition = '';
        trendPage.orderFilter = 'open';
      } else {
        trendPage.condition = kind;
        trendPage.orderFilter = '';
      }
      applyTrendFilters();
    }
    function trendSensorBadgeInfo(sensorId) {
      const row = (trendPage.rows || []).find(t => Number(t.sensor_id) === Number(sensorId));
      if (!row) return { anomalous: false, openOrders: 0 };
      return {
        anomalous: trendCondition(row) === 'anomalous',
        openOrders: trendOrderSummary(row).open_count || 0,
      };
    }
    const trendReadingLimitPct = computed(() => {
      const t = selectedTrend.value;
      const r = trendLatestReading.value;
      const limit = Number(t?.sensor_info?.limite_alerta);
      const val = Number(r?.valor);
      if (!t || !r || !Number.isFinite(limit) || limit <= 0 || !Number.isFinite(val)) return null;
      const pct = Math.round((val / limit) * 1000) / 10;
      return {
        pct,
        width: Math.min(100, Math.max(0, pct)),
        tone: val >= limit ? 'danger' : pct >= 80 ? 'warn' : 'ok',
      };
    });
    const trendKpiPrediction = computed(() => {
      const t = selectedTrend.value;
      if (!t) return { label: '—', sub: '', tone: 'neutral' };
      if (!t.analysis_enabled) return { label: 'Desativada', sub: 'Análise desligada para este sensor', tone: 'neutral' };
      if (t.insufficient_data) {
        return { label: 'Em coleta', sub: trendHistoryProgress(t), tone: 'neutral' };
      }
      if (t.intervention_reason === 'limit_reached') {
        return { label: 'Limite atingido', sub: 'Leitura já está na faixa crítica', tone: 'danger' };
      }
      if (t.projected_breach_at && t.intervention_reason !== 'expired_projection') {
        const mins = Number(t.projected_breach_minutes);
        return {
          label: Number.isFinite(mins) && mins > 0 ? 'Em ~' + trendMinutes(mins) : fmtTimestamp(t.projected_breach_at),
          sub: 'Estimado para ' + fmtShortDate(t.projected_breach_at),
          tone: t.intervention_recommended ? 'danger' : 'warn',
        };
      }
      if (t.direction === 'decreasing') return { label: 'Em queda', sub: 'Sem previsão de atingir limite superior', tone: 'ok' };
      return { label: 'Estável', sub: 'Sem previsão de atingir o limite', tone: 'ok' };
    });
    const trendPersistencePercent = computed({get:() => Math.round(trendConfigModal.form.persistencia_minima * 100), set:value => { trendConfigModal.form.persistencia_minima = Number(value) / 100; }});
    const trendR2Percent = computed({get:() => Math.round(trendConfigModal.form.r2_minimo * 100), set:value => { trendConfigModal.form.r2_minimo = Number(value) / 100; }});
    function buildTrendChart(trend) {
      const rows = trend?.readings_summary || [];
      if (!rows.length) return { points: '', min: 0, max: 0, from: '', to: '', ticks: [], limitY: null, limit: null };
      const limit = Number(trend.sensor_info.limite_alerta);
      const values = rows.map(row => row.valor);
      const min = Math.min(...values, ...(Number.isFinite(limit) ? [limit] : []));
      const max = Math.max(...values, ...(Number.isFinite(limit) ? [limit] : []));
      const range = max - min || 1;
      const y = value => 150 - (value - min) / range * 115;
      const first = Date.parse(rows[0].timestamp), last = Date.parse(rows[rows.length - 1].timestamp);
      return { min, max, from: rows[0].timestamp, to: rows[rows.length - 1].timestamp,
        limit: Number.isFinite(limit) ? limit : null, limitY: Number.isFinite(limit) ? y(limit) : null,
        ticks: [min, min + range / 2, max].map(value => ({ value: Number(value.toFixed(2)), y: y(value) })),
        points: rows.map(row => `${55 + (Date.parse(row.timestamp) - first) / (last - first || 1) * 600},${y(row.valor)}`).join(' ') };
    }
    const trendChart = computed(() => buildTrendChart(trendPage.detail));
    const selectedTrendChart = computed(() => buildTrendChart(selectedTrend.value));
    function setTrendTimePreset(minutes) {
      const form = trendConfigModal.form;
      form.duracao_minima_minutos = minutes;
      form.periodo_horas = Math.max(form.periodo_horas, Math.ceil(minutes / 60));
      if (minutes === 1) { form.minimo_leituras = 7; form.num_leituras = 500; }
    }
    const trendDemo = reactive({ busy: false, error: '', session: null, company: '', scenario: 'aumento' });
    let demoTimer = null;
    let demoRequest = 0;
    function stopDemoPolling() {
      if (demoTimer !== null) clearInterval(demoTimer);
      demoTimer = null;
    }
    function clearTrendDemo() {
      stopDemoPolling(); ++demoRequest;
      Object.assign(trendDemo, { session: null, busy: false, error: '', company: '' });
    }
    function acceptDemoSnapshot(data) {
      trendDemo.session = data;
      const analysis = data.analysis;
      if (analysis) {
        const index = trendPage.rows.findIndex(row => row.sensor_id === data.sensor_id);
        if (index === -1) trendPage.rows.push(analysis); else trendPage.rows[index] = analysis;
        if (trendPage.detail?.sensor_id === data.sensor_id) trendPage.detail = analysis;
        const others = trendAlerts.value.filter(row => row.sensor_id !== data.sensor_id);
        acceptTrendSnapshot([...others, analysis]);
        trendPage.updatedAt = analysis.analyzed_at;
      }
      if (data.status !== 'executando') stopDemoPolling();
    }
    function startDemoPolling() {
      stopDemoPolling();
      if (trendDemo.session?.status === 'executando') demoTimer = setInterval(() => {
        if (view.value === 'tendencias' && !document.hidden && testerMode.value && isAdmin.value && token.value)
          runTrendDemo('avancar');
      }, 2000);
    }
    async function runTrendDemo(action = 'criar', scenario = trendDemo.scenario) {
      if (!isAdmin.value || !testerMode.value || trendDemo.busy || !token.value) return;
      const company = globalEmpresa.value || trendDemo.company;
      if (action === 'criar' && !company) { trendDemo.error = 'Escolha a empresa que receberá o equipamento de demonstração.'; return; }
      if (action !== 'criar' && action !== 'retomar' && !trendDemo.session) return;
      const request = ++demoRequest, context = globalEmpresa.value, ownerId = me.value?.id;
      trendDemo.busy = true; trendDemo.error = '';
      try {
        const path = '/api/telemetria/tendencias/demo/' + (['criar', 'retomar'].includes(action) ? '' : trendDemo.session.id + '/');
        const data = action === 'retomar' ? await api(path) : await api(path, { method: 'POST', body: JSON.stringify(
          action === 'criar' ? { empresa: Number(company), cenario: scenario } : { acao: action, cenario: scenario }) });
        if (request !== demoRequest || context !== globalEmpresa.value || !token.value || ownerId !== me.value?.id) return;
        if (!data) throw new Error('Nenhuma demonstração encontrada. Inicie um teste.');
        if (context && Number(data.empresa_id) !== Number(context)) throw new Error('O último teste pertence a outra empresa. Selecione a empresa correspondente ou inicie um novo.');
        acceptDemoSnapshot(data);
        if (['criar', 'fase', 'retomar'].includes(action)) {
          Object.assign(trendPage, { equipment: data.equipamento_id, sensor: data.sensor_id, condition: '', offset: 0, detail: null });
          startDemoPolling();
          nextTick(() => document.getElementById('trend-live-monitor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        }
      } catch (error) {
        if (request === demoRequest) {
          trendDemo.error = error.fieldErrors ? Object.values(error.fieldErrors).flat().join(' ') : error.message;
          stopDemoPolling();
        }
      } finally {
        if (request === demoRequest) trendDemo.busy = false;
      }
    }
    async function toggleTrendTestMode() {
      toggleTesterMode();
      if (testerMode.value && !lists.empresas.length) {
        try { await fetchEmpresasAll(); } catch { trendDemo.error = 'Não foi possível carregar as empresas. Tente novamente.'; }
      }
      if (!testerMode.value) stopDemoPolling();
    }

    async function telemetryAll(path) {
      const result = [];
      while (path) {
        const data = await api(path.replace(/^https?:\/\/[^/]+/, ''));
        if (!data) throw new Error('Sessão indisponível. Entre novamente.');
        result.push(...normList(data));
        path = data.next;
      }
      return result;
    }
    async function loadTelemetryOptions() {
      if (isOperador.value) {
        telemetry.equipments = await telemetryAll('/api/equipamentos/?limit=100');
        telemetry.sensors = [];
        return;
      }
      const request = ++telemetryOptionsRequest;
      const company = globalEmpresa.value;
      telemetry.optionsError = '';
      try {
        const [equipments, sensors] = await Promise.all([
          telemetryAll('/api/equipamentos/?limit=100' + (company ? '&empresa=' + company : '')),
          telemetryAll('/api/telemetria/sensores/?limit=100' + (company ? '&equipamento__empresa=' + company : '')),
        ]);
        if (request !== telemetryOptionsRequest || company !== globalEmpresa.value) return;
        telemetry.equipments = equipments;
        telemetry.sensors = sensors;
      } catch {
        if (request === telemetryOptionsRequest) telemetry.optionsError = 'Não foi possível carregar os filtros de equipamentos e sensores.';
      }
    }
    async function fetchTelemetria() {
      const request = ++telemetryRequest;
      telemetry.busy = true;
      telemetry.error = '';
      const tab = telemetry.tab;
      try {
        if (tab === 'leituras') {
          if (telemetry.min !== '' && telemetry.max !== '' && Number(telemetry.min) > Number(telemetry.max))
            throw new Error('O valor mínimo deve ser menor ou igual ao máximo.');
          if (telemetry.from && telemetry.to && telemetry.from > telemetry.to)
            throw new Error('O início do período deve ser anterior ao fim.');
        }
        const query = new URLSearchParams({ limit: telemetry.size, offset: telemetry.offset });
        let endpoint;
        if (tab === 'sensores') {
          endpoint = '/api/telemetria/sensores/';
          if (globalEmpresa.value) query.set('equipamento__empresa', globalEmpresa.value);
          if (telemetry.equipment) query.set('equipamento', telemetry.equipment);
          if (telemetry.search.trim()) query.set('search', telemetry.search.trim());
          if (telemetry.tipo) query.set('tipo', telemetry.tipo);
          if (telemetry.ativo !== '') query.set('ativo', telemetry.ativo);
        } else {
          endpoint = '/api/telemetria/leituras/';
          if (globalEmpresa.value) query.set('sensor__equipamento__empresa', globalEmpresa.value);
          if (telemetry.equipment) query.set('sensor__equipamento', telemetry.equipment);
          if (telemetry.sensor) query.set('sensor', telemetry.sensor);
          if (telemetry.min !== '') query.set('valor_min', telemetry.min);
          if (telemetry.max !== '') query.set('valor_max', telemetry.max);
          if (telemetry.from) query.set('timestamp_de', new Date(telemetry.from).toISOString());
          if (telemetry.to) query.set('timestamp_ate', new Date(telemetry.to).toISOString());
        }
        const data = await api(endpoint + '?' + query);
        if (!data) throw new Error('Não foi possível carregar a telemetria. Entre novamente.');
        if (request !== telemetryRequest) return;
        telemetry.rows = normList(data);
        telemetry.count = data.count ?? telemetry.rows.length;
        if (telemetry.count > 0 && telemetry.offset >= telemetry.count) {
          telemetry.offset = Math.floor((telemetry.count - 1) / telemetry.size) * telemetry.size;
          await fetchTelemetria(); return;
        }
        telemetry.updatedAt = new Date().toISOString();
      } catch (err) {
        if (request === telemetryRequest) {
          telemetry.error = err.fieldErrors ? Object.values(err.fieldErrors).flat().join(' ') : err.message || 'Erro ao carregar telemetria.';
          telemetry.rows = []; telemetry.count = 0;
        }
      } finally {
        if (request === telemetryRequest) telemetry.busy = false;
      }
    }
    async function enterTelemetry() {
      await Promise.all([loadTelemetryOptions(), fetchTelemetria()]);
    }
    function setTelemetryTab(tab) {
      if (!['leituras', 'sensores'].includes(tab) || telemetry.tab === tab) return;
      telemetry.tab = tab; telemetry.offset = 0; telemetry.rows = []; telemetry.count = 0;
      fetchTelemetria();
    }
    function applyTelemetryFilters(equipmentChanged = false) {
      telemetry.offset = 0;
      if (equipmentChanged) telemetry.sensor = '';
      return fetchTelemetria();
    }
    function clearTelemetryFilters() {
      Object.assign(telemetry, { equipment: '', sensor: '', search: '', tipo: '', ativo: '',
        min: '', max: '', from: '', to: '', offset: 0 });
      fetchTelemetria();
    }
    function changeTelemetryPage(delta) {
      telemetry.offset = Math.max(0, telemetry.offset + delta * telemetry.size);
      return fetchTelemetria();
    }
    function sensorTipoLabel(tipo) { return {temperatura:'Temperatura', vibracao:'Vibração', pressao:'Pressão', corrente:'Corrente elétrica', umidade:'Umidade'}[tipo] || tipo; }
    function sensorTipoIcon(tipo) {
      return { temperatura: '🌡', vibracao: '〰', pressao: '◉', corrente: '⚡', umidade: '💧', tensao: '⚡', fluxo: '⇄' }[tipo] || '⬡';
    }
    const telemetrySensorMap = computed(() => new Map((telemetry.sensors || []).map(s => [Number(s.id), s])));
    const telemetryActiveSensorCount = computed(() => (telemetry.sensors || []).filter(s => s.ativo !== false).length);
    const telemetryAdvancedFilterCount = computed(() => [
      telemetry.min !== '', telemetry.max !== '', Boolean(telemetry.from), Boolean(telemetry.to),
    ].filter(Boolean).length);
    const telemetryActiveFilterCount = computed(() => [
      Boolean(telemetry.equipment), Boolean(telemetry.sensor), Boolean(telemetry.search?.trim()),
      Boolean(telemetry.tipo), telemetry.ativo !== '',
      telemetry.min !== '', telemetry.max !== '', Boolean(telemetry.from), Boolean(telemetry.to),
    ].filter(Boolean).length);
    function telemetrySensorThresholdsSummary(sensor) {
      if (!sensor || sensor.limite_alerta == null) return null;
      const limit = Number(sensor.limite_alerta);
      if (!Number.isFinite(limit) || limit <= 0) return null;
      return { limit, unit: sensor.unidade_medida || '' };
    }
    function telemetryReadingStatus(row) {
      const sensor = telemetrySensorMap.value.get(Number(row?.sensor));
      const limit = Number(sensor?.limite_alerta);
      const val = Number(row?.valor);
      if (!sensor || !Number.isFinite(limit) || limit <= 0 || row?.valor == null || !Number.isFinite(val)) return null;
      const pct = Math.round((val / limit) * 1000) / 10;
      const exceeded = val >= limit;
      return {
        pct,
        width: Math.min(100, Math.max(0, pct)),
        tone: exceeded ? 'danger' : 'ok',
        label: exceeded ? 'Acima do limite' : 'Normal',
        limit,
        sensorTipo: sensor.tipo,
      };
    }
    async function fetchTrends() {
      const request = ++trendPageRequest;
      const company = globalEmpresa.value;
      trendPage.busy = true; trendPage.error = '';
      try {
        const data = await api('/api/telemetria/tendencias/?all=true' + (company ? '&empresa_id=' + company : ''));
        if (request !== trendPageRequest || company !== globalEmpresa.value) return;
        if (!Array.isArray(data)) throw new Error('Não foi possível carregar as tendências. Tente atualizar.');
        ++trendMonitorRequest; trendMonitor.busy = false;
        acceptTrendSnapshot(data);
        trendPage.rows = data;
        ensureTrendSelection();
        refreshTrendAttendance();
        clampTrendPage();
        if (trendPage.detail) trendPage.detail = data.find(trend => trend.sensor_id === trendPage.detail.sensor_id) || null;
        trendPage.updatedAt = new Date().toISOString();
      } catch (error) {
        if (request === trendPageRequest) trendPage.error = error.message || 'Não foi possível carregar as tendências.';
      } finally {
        if (request === trendPageRequest) trendPage.busy = false;
      }
    }
    function clampTrendPage() {
      if (trendPage.offset >= trendCount.value) trendPage.offset = trendCount.value
        ? Math.floor((trendCount.value - 1) / trendPage.size) * trendPage.size : 0;
    }
    function applyTrendFilters() {
      trendPage.offset = 0; trendPage.detail = null;
      ensureTrendSelection();
    }
    function ensureTrendSelection() {
      if (trendPage.equipment && !trendEquipments.value.some(eq => Number(eq.id) === Number(trendPage.equipment))) {
        trendPage.equipment = '';
      }
      const candidates = [...filteredTrends.value].sort((a,b) =>
        a.sensor_info.equipamento_nome.localeCompare(b.sensor_info.equipamento_nome,'pt-BR') ||
        a.sensor_info.equipamento_id - b.sensor_info.equipamento_id ||
        a.sensor_info.nome.localeCompare(b.sensor_info.nome,'pt-BR') || a.sensor_id - b.sensor_id);
      const current = candidates.find(row => row.sensor_id === Number(trendPage.sensor));
      const next = current || candidates.find(row => row.latest_reading != null) || candidates[0];
      if (Number(trendPage.sensor) !== next?.sensor_id) {
        resetTrendOrders();
        trendLiveReading.value = null;
        trendPage.sensor = next?.sensor_id || '';
        trendPage.chartMode = 'live';
      }
      if (next) trendPage.equipment = next.sensor_info.equipamento_id;
      else if (!trendPage.equipment) trendPage.equipment = trendEquipments.value[0]?.id || '';
      if (syncTrendAttendanceContext()) refreshTrendAttendance();
    }
    function selectTrendEquipment(id, event) {
      trendPage.equipment = id; trendPage.equipmentSearch = ''; trendPage.sensorSearch = '';
      if (event) {
        const picker = event.target.closest('details');
        picker.open = false; picker.querySelector('summary')?.focus();
      }
      applyTrendFilters();
    }
    function clearTrendFilters() {
      Object.assign(trendPage, { search: '', equipmentSearch: '', sensorSearch: '', condition: '', orderFilter: '', offset: 0, detail: null });
      ensureTrendSelection();
    }
    function changeTrendPage(delta) {
      trendPage.offset = Math.max(0, trendPage.offset + delta * trendPage.size);
    }
    function openTrendDetail(trend) {
      if (Number(trendPage.sensor) !== trend.sensor_id) trendPage.chartMode = 'live';
      if (Number(trendPage.sensor) !== trend.sensor_id) { resetTrendOrders(); trendLiveReading.value = null; }
      trendPage.sensor = trend.sensor_id; trendPage.equipment = trend.sensor_info.equipamento_id;
      trendPage.sensorSearch = '';
      if (syncTrendAttendanceContext()) refreshTrendAttendance();
    }
    function selectTrendSensor(id, event) {
      const row = filteredTrends.value.find(trend => trend.sensor_id === Number(id));
      if (row) openTrendDetail(row);
      if (event) {
        const picker = event.target.closest('details');
        picker.open = false; picker.querySelector('summary')?.focus();
      }
    }
    function showTrends(equipment = '', sensor = '') {
      resetTrendOrders();
      Object.assign(trendPage, { equipment, sensor, search: '', equipmentSearch:'', sensorSearch:'', condition: '', chartMode: 'live', filtersOpen: false, orderFilter: '', expanded: false, offset: 0, detail: null });
      view.value = 'tendencias'; closeEquipModal(); return fetchTrends();
    }

    async function fetchHistorico() {
      await withLoading(async () => {
        const p = new URLSearchParams();
        if (filters.historico.search) p.set('search', filters.historico.search);
        if (filters.historico.data_de) p.set('data_execucao_depois', filters.historico.data_de);
        if (filters.historico.data_ate) p.set('data_execucao_antes', filters.historico.data_ate);
        if (globalEmpresa.value) p.set('ordem_servico__equipamento__empresa', globalEmpresa.value);
        const d = await api('/api/historico/?' + p);
        let items = normList(d);
        // Filtro local de custo (soma peças + mão de obra)
        if (filters.historico.custo_min) {
          const min = parseFloat(filters.historico.custo_min);
          items = items.filter(h => (parseFloat(h.custo_pecas) || 0) + (parseFloat(h.custo_mao_de_obra) || 0) >= min);
        }
        if (filters.historico.custo_max) {
          const max = parseFloat(filters.historico.custo_max);
          items = items.filter(h => (parseFloat(h.custo_pecas) || 0) + (parseFloat(h.custo_mao_de_obra) || 0) <= max);
        }
        lists.historico = items;
        Object.assign(pages.historico, normPages(d));
      });
    }

    async function fetchEmpresas() {
      await withLoading(async () => {
        const p = new URLSearchParams();
        if (filters.empresas.search) p.set('search', filters.empresas.search);
        const d = await api('/api/empresas/?' + p);
        lists.empresas = normList(d);
        Object.assign(pages.empresas, normPages(d));
      });
    }

    async function fetchUsuarios() {
      await withLoading(async () => {
        const p = new URLSearchParams();
        if (filters.usuarios.search) p.set('search', filters.usuarios.search);
        const d = await api('/api/usuarios/?' + p);
        const items = normList(d);
        sortByTipoUsuario(items);
        lists.usuarios = items;
        Object.assign(pages.usuarios, normPages(d));
      });
    }

    const osPrompt = reactive({ busy: false, saving: false, loaded: false, error: '', edit_text: '', saved_text: '', original_text: '', is_customized: false, updated_at: null });
    const promptCenter = reactive({ activeTab: 'analise_os', selectedKey: '', showOriginal: false, busy: false, saving: false, error: '' });
    const promptCompanyId = computed(() => isAdmin.value ? globalEmpresa.value : me.value?.empresa);
    const promptScopeLabel = computed(() => {
      if (promptCompanyId.value) return 'Empresa: ' + empresaNome(promptCompanyId.value);
      return isAdmin.value ? 'Escopo: Padrão Global' : 'Sem empresa vinculada';
    });
    let osPromptRequest = 0;
    let promptListRequest = 0;
    function clearOsPrompt() {
      ++osPromptRequest;
      ++promptListRequest;
      Object.assign(osPrompt, { busy: false, saving: false, loaded: false, error: '', edit_text: '', saved_text: '', original_text: '', is_customized: false, updated_at: null });
      Object.assign(promptCenter, { busy: false, saving: false, error: '' });
      lists.prompts = [];
    }
    const osPromptPresets = [
      { label: 'Segurança & LOTO', text: '- Sempre destaque procedimentos de bloqueio e etiquetagem (LOTO) e EPIs obrigatórios antes de qualquer inspeção física.' },
      { label: 'Lubrificação & Vibração', text: '- Para equipamentos rotativos, priorize verificação de lubrificação, temperatura de mancais, alinhamento e folga mecânica.' },
      { label: 'Elétrica / NR-10', text: '- Em anomalias de corrente ou motores, inclua checagem de reaperto de conexões, isolamento e conformidade com NR-10.' },
      { label: 'Peças & Estoque', text: '- Quando houver recorrência no histórico, sugira conferir disponibilidade de peças de reposição críticas antes da parada.' },
    ];
    function appendOsPromptTip(snippet) {
      if (!osPrompt.loaded || osPrompt.saving) return;
      const current = (osPrompt.edit_text || '').trim();
      if (current.includes(snippet)) return;
      osPrompt.edit_text = current ? `${current}\n${snippet}` : snippet;
    }
    const osPromptDirty = computed(() => osPrompt.loaded && osPrompt.edit_text.trim() !== (osPrompt.is_customized ? osPrompt.saved_text : osPrompt.original_text).trim());

    const promptTabs = computed(() => {
      const byCat = cat => (lists.prompts || []).filter(p => p.categoria === cat);
      const countCust = arr => arr.filter(p => p.is_customized).length;
      return [
        { id: 'analise_os', icon: '✦', label: 'Análise de O.S.', customized: osPrompt.is_customized ? 1 : 0 },
        { id: 'operacao', icon: '💬', label: 'Chat & Operação', customized: countCust(byCat('operacao')) },
        { id: 'preditiva_financeiro', icon: '📈', label: 'Preditiva & Custos', customized: countCust(byCat('preditiva_financeiro')) },
        { id: 'perfis', icon: '👤', label: 'Perfis da IA', customized: countCust(byCat('perfis')) },
      ];
    });
    const customizedPromptsCount = computed(() =>
      (osPrompt.is_customized ? 1 : 0) + (lists.prompts || []).filter(p => p.is_customized).length
    );
    const activeTabPrompts = computed(() =>
      (lists.prompts || []).filter(p => p.categoria === promptCenter.activeTab)
    );
    const activePromptItem = computed(() => {
      const items = activeTabPrompts.value;
      if (!items.length) return null;
      return items.find(p => p.key === promptCenter.selectedKey) || items[0];
    });
    function promptIsDirty(prompt) {
      if (!prompt) return false;
      const baseline = (prompt.is_customized ? prompt.custom_text : prompt.original_text) || '';
      return (prompt.edit_text || '').trim() !== baseline.trim();
    }
    function selectPromptTab(tabId) {
      promptCenter.activeTab = tabId;
      promptCenter.showOriginal = false;
      const items = (lists.prompts || []).filter(p => p.categoria === tabId);
      promptCenter.selectedKey = items[0]?.key || '';
    }
    function selectPromptItem(key) {
      promptCenter.selectedKey = key;
      promptCenter.showOriginal = false;
    }
    function applyPromptExample(prompt, exampleText) {
      if (!prompt || promptCenter.saving) return;
      prompt.edit_text = exampleText;
    }
    function insertPromptVariable(prompt, token) {
      if (!prompt || promptCenter.saving) return;
      const current = prompt.edit_text || '';
      if (current.includes(token)) return;
      prompt.edit_text = current ? `${current}\n${token}` : token;
    }

    function applyOsPrompt(data) {
      Object.assign(osPrompt, {
        loaded: true,
        edit_text: data.effective_text,
        saved_text: data.effective_text,
        original_text: data.original_text,
        is_customized: data.is_customized,
        updated_at: data.updated_at || null,
      });
    }
    async function fetchLegacyPrompts() {
      if (!isAdminOrGestor.value) return;
      if (!isAdmin.value && !promptCompanyId.value) return;
      const request = ++promptListRequest, company = promptCompanyId.value || '', actor = me.value?.id;
      const current = () => request === promptListRequest && (promptCompanyId.value || '') === company && actor === me.value?.id;
      promptCenter.busy = true; promptCenter.error = '';
      try {
        const suffix = company ? '?empresa=' + company : '';
        const data = await api('/api/gemini/prompts/' + suffix);
        if (current() && Array.isArray(data)) {
          lists.prompts = data.map(p => ({ ...p, edit_text: p.custom_text || p.original_text }));
          if (promptCenter.activeTab !== 'analise_os' && !activeTabPrompts.value.some(p => p.key === promptCenter.selectedKey)) {
            promptCenter.selectedKey = activeTabPrompts.value[0]?.key || '';
          }
        }
      } catch {
        if (current()) promptCenter.error = 'Não foi possível carregar os prompts da IA. Tente novamente.';
      } finally {
        if (current()) promptCenter.busy = false;
      }
    }
    async function fetchPrompts() {
      clearOsPrompt();
      if (!isAdminOrGestor.value) return;
      const tasks = [fetchLegacyPrompts()];
      if (promptCompanyId.value) {
        const request = osPromptRequest, company = promptCompanyId.value, actor = me.value?.id;
        const current = () => request === osPromptRequest && company === promptCompanyId.value && actor === me.value?.id;
        osPrompt.busy = true;
        tasks.push((async () => {
          try {
            const data = await api('/api/gemini/prompts/analise-os/?empresa=' + company);
            if (current() && data) applyOsPrompt(data);
          } catch {
            if (current()) osPrompt.error = 'Não foi possível carregar as instruções. Tente novamente.';
          } finally { if (current()) osPrompt.busy = false; }
        })());
      }
      await Promise.all(tasks);
    }
    async function saveOsPrompt(restore = false) {
      if (!isAdminOrGestor.value || !promptCompanyId.value || !osPrompt.loaded || osPrompt.busy || osPrompt.saving) return;
      const request = ++osPromptRequest, company = promptCompanyId.value, actor = me.value?.id;
      const current = () => request === osPromptRequest && company === promptCompanyId.value && actor === me.value?.id;
      osPrompt.saving = true; osPrompt.error = '';
      try {
        const text = osPrompt.edit_text.trim();
        const data = await api('/api/gemini/prompts/analise-os/' + (restore ? 'reset/' : '') + '?empresa=' + company, {
          method: restore ? 'POST' : 'PATCH',
          ...(restore ? {} : { body: JSON.stringify({ custom_text: text === osPrompt.original_text ? '' : text }) })
        });
        if (current() && data) { applyOsPrompt(data); toast(restore ? 'Instruções padrão restauradas.' : 'Instruções salvas.'); }
      } catch (error) {
        if (current()) osPrompt.error = parseDjangoErrors(error.fieldErrors).custom_text || error.fieldErrors?.detail || 'Não foi possível salvar as instruções. Tente novamente.';
      } finally { if (current()) osPrompt.saving = false; }
    }
    function loadOtherPrompts(event) { if (event?.target?.open) fetchLegacyPrompts(); }

    async function savePrompt(promptId, customText) {
      if (!isAdminOrGestor.value || promptCenter.saving) return;
      const item = (lists.prompts || []).find(p => p.id === promptId);
      const trimmed = (customText || '').trim();
      const payloadText = item && trimmed === (item.original_text || '').trim() ? '' : trimmed;
      promptCenter.saving = true;
      try {
        await api(`/api/gemini/prompts/${promptId}/`, {
          method: 'PATCH',
          body: JSON.stringify({ custom_text: payloadText })
        });
        toast('Prompt salvo com sucesso!', 'success');
        await fetchLegacyPrompts();
      } catch (e) {
        toast('Erro ao salvar prompt', 'error');
      } finally {
        promptCenter.saving = false;
      }
    }

    async function resetPrompt(promptId) {
      if (!isAdminOrGestor.value || promptCenter.saving) return;
      if (!confirm('Restaurar este prompt para o padrão de fábrica?')) return;
      promptCenter.saving = true;
      try {
        await api(`/api/gemini/prompts/${promptId}/reset/`, { method: 'POST' });
        toast('Prompt restaurado para o padrão!', 'success');
        await fetchLegacyPrompts();
      } catch (e) {
        toast('Erro ao restaurar prompt', 'error');
      } finally {
        promptCenter.saving = false;
      }
    }

    async function fetchLocalizacoes() {
      const request = ++locationRequest, company = globalEmpresa.value, actor = me.value?.id;
      const current = () => request === locationRequest && company === globalEmpresa.value && actor === me.value?.id;
      locationState.busy = true; locationState.error = '';
      try {
        // Carrega todas as páginas para manter cada setor completo.
        const [locations, equipments, companies] = await Promise.all([
          telemetryAll('/api/localizacao/?limit=200'),
          telemetryAll('/api/equipamentos/?limit=200' + (company ? '&empresa=' + company : '')),
          isAdmin.value ? telemetryAll('/api/empresas/?limit=200') : Promise.resolve([]),
        ]);
        if (!current()) return;
        const equipmentById = new Map(equipments.map(eq => [Number(eq.id), eq]));
        const companyById = new Map(companies.map(item => [Number(item.id), item.nome]));
        lists.localizacoes = locations;
        locationState.rows = locations.filter(loc => !company || equipmentById.has(Number(loc.equipamento))).map(loc => {
          const eq = equipmentById.get(Number(loc.equipamento));
          return { ...loc, name: eq?.nome || `Equipamento #${loc.equipamento}`, status: eq?.status || '',
            modelo: eq?.modelo || '', tipo: eq?.tipo || '', numero_serie: eq?.numero_serie || '', criticidade: eq?.criticidade || null,
            companyId: eq?.empresa ?? null, company: companyById.get(Number(eq?.empresa)) || (eq?.empresa ? `Empresa #${eq.empresa}` : 'Empresa não informada') };
        });
      } catch {
        if (current()) { locationState.rows = []; locationState.error = 'Não foi possível carregar as localizações. Tente novamente.'; }
      } finally { if (current()) locationState.busy = false; }
    }

    async function fetchEmpresasAll() {
      if (isOperador.value || isTecnico.value || lists.empresas.length) return;
      lists.empresas = await telemetryAll('/api/empresas/?limit=200');
    }
    async function fetchEquipamentosAll() {
      if (lists.equipamentos.length) return;
      const d = await api('/api/equipamentos/?limit=999');
      lists.equipamentos = normList(d);
    }
    async function fetchSensoresAll() {
      if (isOperador.value || lists.sensores.length) return;
      const d = await api('/api/telemetria/sensores/?limit=999');
      lists.sensores = normList(d);
    }
    async function fetchOrdensAll() {
      if (!lists.usuarios.length) await fetchUsuariosAll();
      if (lists.ordens.length) return;
      const d = await api('/api/ordens-servico/?limit=999');
      lists.ordens = normList(d);
    }
    async function fetchUsuariosAll() {
      if (isOperador.value || isTecnico.value || lists.usuarios.length) return;
      const d = await api('/api/usuarios/?limit=999');
      const items = normList(d);
      sortByTipoUsuario(items);
      lists.usuarios = items;
    }

    async function fetchPage(resource, url) {
      if (!url) return;
      if (resource === 'alertas') return fetchAlertas(url);
      if (resource === 'ordens') return fetchOrdens(url);
      await withLoading(async () => {
        const path = url.replace(/^https?:\/\/[^\/]+/, '');
        const d = await api(path);
        lists[resource] = normList(d);
        if (pages[resource]) Object.assign(pages[resource], normPages(d));
      });
    }

    // ─ Modal / CRUD ───────────────────────────────────
    const SENSOR_DEFAULT_UNITS = {
      temperatura: '°C',
      vibracao: 'mm/s',
      pressao: 'bar',
      corrente: 'A',
      umidade: '%',
    };
    const EQUIPMENT_TYPE_SUGGESTIONS = [
      'Motor Elétrico', 'Bomba Hidráulica', 'Compressor de Ar',
      'Gerador', 'Prensa', 'Esteira', 'Ventilador Industrial', 'Redutor',
    ];
    const equipInlineSensors = reactive({ enabled: false, items: [] });
    function addInlineSensorRow() {
      equipInlineSensors.enabled = true;
      equipInlineSensors.items.push({ nome: '', tipo: 'temperatura', unidade_medida: '°C', limite_alerta: null });
    }
    function removeInlineSensorRow(index) {
      equipInlineSensors.items.splice(index, 1);
      if (!equipInlineSensors.items.length) equipInlineSensors.enabled = false;
    }
    function onInlineSensorTypeChange(row) {
      if (!row) return;
      const defaultUnit = SENSOR_DEFAULT_UNITS[row.tipo] || '';
      const knownDefaults = Object.values(SENSOR_DEFAULT_UNITS);
      if (!row.unidade_medida || knownDefaults.includes(row.unidade_medida)) {
        row.unidade_medida = defaultUnit;
      }
    }
    function onSensorTypeChange() {
      const defaultUnit = SENSOR_DEFAULT_UNITS[fd.tipo] || '';
      const knownDefaults = Object.values(SENSOR_DEFAULT_UNITS);
      if (!fd.unidade_medida || knownDefaults.includes(fd.unidade_medida)) {
        fd.unidade_medida = defaultUnit;
      }
    }
    const sensorEquipmentOptions = computed(() => {
      const company = globalEmpresa.value ? Number(globalEmpresa.value) : (isAdmin.value ? null : me.value?.empresa);
      const list = (lists.equipamentos || []).filter(e => !company || Number(e.empresa) === Number(company));
      return [...list].sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
    });

    const modalConfig = {
      equipamento: {
        title: 'Equipamento', endpoint: '/api/equipamentos/',
        defaults: { nome: '', tipo: '', modelo: '', fabricante: '', numero_serie: '', status: 'ativo', criticidade: null, justificativa_criticidade: '', aceitar_sugestao: false, tipo_equipamento: null, empresa: null, data_instalacao: '', descricao: '' }
      },

      ordem: {
        title: 'Ordem de Serviço', endpoint: '/api/ordens-servico/',
        defaults: { titulo: '', tipo_os: 'corretiva', gravidade_condicao: 'ausente', risco_seguranca: false, status: 'aberta', equipamento: null, responsavel: null, descricao: '', custo_pecas: null, custo_mao_de_obra: null }
      },
      encerrar_os: {
        title: 'Encerrar O.S.', endpoint: '/api/ordens-servico/',
        defaults: { titulo: '', tipo_os: 'corretiva', status: 'concluida', equipamento: null, responsavel: null, descricao: '', custo_pecas: null, custo_mao_de_obra: null }
      },

      empresa: {
        title: 'Empresa', endpoint: '/api/empresas/',
        defaults: { nome: '', cnpj: '', telefone: '', email: '', cidade: '', estado: '', endereco: '' }
      },
      sensor: {
        title: 'Sensor', endpoint: '/api/telemetria/sensores/',
        defaults: {
          nome: '', tipo: '', unidade_medida: '', equipamento: null, empresa: null, ativo: true,
          limite_alerta: null,
        }
      },
      leitura: {
        title: 'Leitura de Telemetria', endpoint: '/api/telemetria/leituras/',
        defaults: { sensor: null, valor: '', timestamp: '' }
      },

      // AJUSTE: Campos alinhados com o Django (ordem_servico, custo_pecas, custo_mao_de_obra, etc)
      historico: {
        title: 'Histórico', endpoint: '/api/historico/',
        defaults: { ordem_servico: null, descricao_servico: '', custo_pecas: 0, custo_mao_de_obra: 0, data_execucao: '' }
      },

      usuario: {
        title: 'Usuário', endpoint: '/api/usuarios/',
        defaults: { username: '', email: '', first_name: '', last_name: '', tipo_usuario: 'operador', empresa: null, cargo: '', telefone: '' }
      },
      localizacao: {
        title: 'Localização', endpoint: '/api/localizacao/',
        defaults: { equipamento: null, setor: '' }
      },
      change_password: {
        title: 'Trocar Senha', endpoint: '/api/auth/change-password/',
        defaults: { senha_atual: '', nova_senha: '', confirmar_nova_senha: '' }
      },
    };

    function resetForm(defaults) {
      // Remove chaves que não existem nos novos defaults
      Object.keys(fd).forEach(k => { if (!(k in defaults)) delete fd[k]; });
      // Atribui individualmente para garantir reatividade correta no Vue 3
      const copy = JSON.parse(JSON.stringify(defaults));
      Object.keys(copy).forEach(k => { fd[k] = copy[k]; });
    }

    async function openModal(type, options = {}) {
      if (isOperador.value && !['ordem', 'change_password'].includes(type)) return;
      const cfg = modalConfig[type];
      modal.type = type; modal.title = 'Novo ' + cfg.title;
      modal.editId = null; modal.oldStatus = null; formErrors.value = {};
      resetForm(cfg.defaults);

      if (type === 'equipamento') {
        fd.empresa = globalEmpresa.value ? Number(globalEmpresa.value) : me.value?.empresa || null;
        fd._setor = '';
        fd._localizacaoId = null;
        equipInlineSensors.enabled = false;
        equipInlineSensors.items = [];
      }
      if (type === 'sensor' && options.equipamento) {
        fd.equipamento = Number(options.equipamento);
      }
      if (type === 'leitura') {
        const selectedSensorId = options.sensor || dashTelemetriaSensor.value;
        if (selectedSensorId) {
          fd.sensor = Number(selectedSensorId);
        }
      }

      modal.open = true;
      if (type === 'equipamento') await loadEquipmentGuide();
      if (['equipamento', 'ordem', 'sensor', 'localizacao', 'leitura'].includes(type)) {
        await fetchEquipamentosAll();
        await fetchEmpresasAll();
      }
      if (type === 'ordem') {
        await fetchUsuariosAll();
        const company = globalEmpresa.value || me.value?.empresa;
        orderEquipmentOptions.value = await telemetryAll('/api/equipamentos/?limit=100' + (company ? '&empresa=' + company : ''));
      }
      if (type === 'leitura') await fetchSensoresAll();
      if (type === 'usuario') await fetchEmpresasAll();
      if (type === 'historico') await fetchOrdensAll(); // Histórico precisa das ordens
    }

    async function editItem(type, item) {
      if (isOperador.value) return;
      const cfg = modalConfig[type];
      modal.type = type; modal.title = 'Editar ' + cfg.title;
      modal.editId = item.id; modal.oldStatus = item.status; formErrors.value = {};
      resetForm({ ...cfg.defaults, ...item });
      if (type === 'equipamento') {
        const loc = (lists.localizacoes || []).find(l => Number(l.equipamento) === Number(item.id));
        fd._setor = loc?.setor || '';
        fd._localizacaoId = loc?.id || null;
        equipInlineSensors.enabled = false;
        equipInlineSensors.items = [];
      }
      modal.open = true;
      if (type === 'equipamento') await loadEquipmentGuide();

      if (['equipamento', 'ordem', 'sensor', 'localizacao', 'leitura'].includes(type)) {
        await fetchEquipamentosAll();
        await fetchEmpresasAll();
      }
      if (type === 'ordem') {
        await fetchUsuariosAll();
        const company = globalEmpresa.value || me.value?.empresa;
        orderEquipmentOptions.value = await telemetryAll('/api/equipamentos/?limit=100' + (company ? '&empresa=' + company : ''));
      }
      if (type === 'leitura') await fetchSensoresAll();
      if (type === 'usuario') await fetchEmpresasAll();
      if (type === 'historico') await fetchOrdensAll();
    }

    async function saveItem(opts = {}) {
      const addAnother = Boolean(opts && opts.addAnother);
      const cfg = modalConfig[modal.type];
      modal.saving = true; formErrors.value = {};
      try {
        const payload = { ...fd };
        const setorText = modal.type === 'equipamento' ? String(payload._setor || '').trim() : '';
        const localizacaoId = modal.type === 'equipamento' ? (payload._localizacaoId || null) : null;
        delete payload._setor;
        delete payload._localizacaoId;

        if (modal.type === 'equipamento' && !modal.editId && equipInlineSensors.enabled && equipInlineSensors.items.length) {
          for (let idx = 0; idx < equipInlineSensors.items.length; idx++) {
            const s = equipInlineSensors.items[idx];
            const lim = Number(s.limite_alerta);
            if (!String(s.nome || '').trim() || !s.tipo || !String(s.unidade_medida || '').trim() || !Number.isFinite(lim) || lim <= 0) {
              formErrors.value._global = `Preencha nome, tipo, unidade e limite (> 0) do sensor #${idx + 1}.`;
              toast(formErrors.value._global, 'error');
              modal.saving = false;
              return;
            }
          }
        }

        if (modal.type === 'sensor') {
          delete payload.empresa;
        }

        if (isOperador.value && modal.type === 'ordem') {
          for (const key of Object.keys(payload)) {
            if (!['equipamento', 'titulo', 'descricao', 'risco_seguranca'].includes(key)) delete payload[key];
          }
        }

        // Limpa FKs vazias
        ['empresa', 'equipamento', 'sensor', 'ordem_servico', 'responsavel'].forEach(k => {
          if (payload[k] === '' || payload[k] === 0) payload[k] = null;
        });

        // Garante valores válidos para campos choice da OS
        if (!isOperador.value && (modal.type === 'ordem' || modal.type === 'encerrar_os')) {
          const statusValidos = ['aberta', 'pendente', 'concluida'];
          const tiposValidos = ['corretiva', 'preditiva'];
          for (const key of ['prioridade', 'prioridade_automatica', 'prioridade_manual', 'prioridade_origem', 'prioridade_herdada_conhecida', 'justificativa_prioridade', 'criticidade_na_abertura', 'justificativa_criticidade_na_abertura', 'criterios_criticidade_na_abertura']) delete payload[key];
          if (!statusValidos.includes(payload.status)) payload.status = payload.responsavel ? 'pendente' : 'aberta';
          if (payload.status === 'aberta') payload.responsavel = null;
          else if ((payload.status === 'pendente' || payload.status === 'concluida') && !payload.responsavel && me.value?.id) {
            payload.responsavel = me.value.id;
          }
          if (!tiposValidos.includes(payload.tipo_os)) payload.tipo_os = 'corretiva';
        }

        // Se for encerrar O.S., mesclar o relato do técnico na descrição
        if (modal.type === 'encerrar_os') {
          const relato = fd.descricao_servico_realizado?.trim();
          if (!relato) {
            toast('Por favor, preencha o campo de serviço realizado.', 'error');
            modal.saving = false;
            return;
          }
          // Concatena a descrição original + relato do técnico
          const original = fd._descricao_original || '';
          payload.descricao = original
            ? `${original}\n\n--- Serviço realizado (${new Date().toLocaleDateString('pt-BR')}) ---\n${relato}`
            : relato;
          // Remove campos internos
          delete payload._descricao_original;
          delete payload.descricao_servico_realizado;
        }

        let createdOsId = modal.editId;
        let savedRecord = null;
        if (modal.editId) {
          savedRecord = await api(cfg.endpoint + modal.editId + '/', {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          if (modal.type === 'ordem' || modal.type === 'encerrar_os') syncOrderDetails(savedRecord);
        } else {
          savedRecord = await api(cfg.endpoint, { method: 'POST', body: JSON.stringify(payload) });
          if ((modal.type === 'ordem' || modal.type === 'encerrar_os') && savedRecord) createdOsId = savedRecord.id;
        }

        let createdSensorsCount = 0;
        let failedSensorsCount = 0;
        if (modal.type === 'equipamento' && savedRecord?.id) {
          if (setorText) {
            try {
              if (localizacaoId) {
                await api(`/api/localizacao/${localizacaoId}/`, { method: 'PUT', body: JSON.stringify({ equipamento: savedRecord.id, setor: setorText }) });
              } else {
                await api('/api/localizacao/', { method: 'POST', body: JSON.stringify({ equipamento: savedRecord.id, setor: setorText }) });
              }
            } catch {
              toast('Equipamento salvo, mas não foi possível salvar o setor.', 'error');
            }
          }
          if (!modal.editId && equipInlineSensors.enabled && equipInlineSensors.items.length) {
            for (const s of equipInlineSensors.items) {
              try {
                await api('/api/telemetria/sensores/', {
                  method: 'POST',
                  body: JSON.stringify({
                    equipamento: savedRecord.id,
                    nome: String(s.nome).trim(),
                    tipo: s.tipo,
                    unidade_medida: String(s.unidade_medida).trim(),
                    limite_alerta: Number(s.limite_alerta),
                    ativo: true,
                  }),
                });
                createdSensorsCount++;
              } catch {
                failedSensorsCount++;
              }
            }
          }
        }

        if (modal.type === 'equipamento' && equipModal.open && equipModal.equipamento?.id === modal.editId) {
          equipModal.equipamento = await api('/api/equipamentos/' + modal.editId + '/');
          await loadEquipmentAssessment(equipModal.equipamento);
        }

        if (modal.type === 'sensor' && equipModal.open && Number(equipModal.equipamento?.id) === Number(payload.equipamento)) {
          await fetchEquipamentoSensors(equipModal.equipamento.id);
          if (!equipModal.selectedSensor && equipModal.sensors.length) {
            equipModal.selectedSensor = equipModal.sensors[0].id;
          }
        }

        if (modal.type === 'sensor' && addAnother && !modal.editId) {
          fd.nome = '';
          fd.limite_alerta = null;
          lists.sensores = [];
          await fetchSensoresAll();
          if (view.value === 'telemetria') await enterTelemetry();
          toast('Sensor salvo! Cadastre o próximo.', 'success');
          return;
        }

        modal.open = false;
        if (modal.type === 'equipamento') {
          lists.equipamentos = [];
          lists.sensores = [];
          if (createdSensorsCount > 0 && failedSensorsCount === 0) {
            toast(`Equipamento criado com ${createdSensorsCount} sensor(es)!`, 'success');
          } else if (failedSensorsCount > 0) {
            toast(`Equipamento criado (${createdSensorsCount} sensor(es) salvo(s), ${failedSensorsCount} falhou).`, 'error');
          } else {
            toast(modal.editId ? 'Atualizado com sucesso!' : 'Criado com sucesso!', 'success');
          }
        } else {
          toast(isOperador.value && modal.type === 'ordem' ? `O.S. #${createdOsId} aberta. Aguarde o atendimento da manutenção.` : modal.type === 'change_password' ? 'Senha alterada com sucesso!' : (modal.editId ? 'Atualizado com sucesso!' : 'Criado com sucesso!'), 'success');
        }
        if (modal.type === 'sensor') {
          lists.sensores = [];
        }
        if (modal.type === 'leitura') {
          await Promise.all([
            fetchDashboard(),
            fetchOrdens(),
          ]);
        }
        navigate(view.value);
      } catch (e) {
        if (e.fieldErrors) {
          formErrors.value = parseDjangoErrors(e.fieldErrors);
          const fields = Object.keys(formErrors.value).filter(k => k !== '_global');
          if (fields.length) toast('Preencha os campos obrigatórios: ' + fields.join(', '), 'error');
          else if (formErrors.value._global) toast(formErrors.value._global, 'error');
        } else { toast('Erro inesperado: ' + e.message, 'error'); }
      } finally { modal.saving = false; }
    }

    async function deleteItem(endpoint, id) {
      if (!confirm('Confirmar exclusão?')) return;
      try {
        await api('/api/' + endpoint + '/' + id + '/', { method: 'DELETE' });
        toast('Excluído com sucesso!', 'success');
        navigate(view.value);
      } catch { toast('Erro ao excluir', 'error'); }
    }

    function onOrderFormStatusChange() {
      if (fd.status === 'aberta') fd.responsavel = null;
      else if (fd.status === 'pendente' && !fd.responsavel && me.value?.id) fd.responsavel = me.value.id;
    }

    function onOrderFormResponsibleChange() {
      if (fd.status !== 'concluida') fd.status = fd.responsavel ? 'pendente' : 'aberta';
    }

    async function ensureAssignableUsers() {
      if (!isAdminOrGestor.value || lists.usuarios.length) return;
      try {
        await fetchUsuariosAll();
      } catch (err) {
        console.warn('Falha ao carregar usuários para atribuição:', err);
      }
    }

    async function assignOrderResponsible(order, rawUserId) {
      if (!order?.id || order._assumindo) return;
      const userId = rawUserId === '' || rawUserId === null || rawUserId === undefined ? null : Number(rawUserId);
      if (userId !== null && !Number.isFinite(userId)) return;
      order._assumindo = true;
      const payload = { responsavel: userId, status: userId ? 'pendente' : 'aberta' };
      try {
        const saved = await api('/api/ordens-servico/' + order.id + '/', { method: 'PATCH', body: JSON.stringify(payload) });
        const fallbackName = userId ? usuarioNome(userId) : null;
        const merged = {
          ...order,
          ...(saved || payload),
          responsavel_nome: saved?.responsavel_nome ?? fallbackName,
        };
        order.responsavel = merged.responsavel ?? null;
        order.status = merged.status;
        order.responsavel_nome = merged.responsavel_nome || null;
        syncOrderDetails(merged);
        if (view.value === 'ordens') fetchOrdens();
        toast(userId ? `O.S. #${order.id} atribuída para ${order.responsavel_nome || 'responsável selecionado'}.` : `O.S. #${order.id} liberada para Aberta.`, 'success');
      } catch (e) {
        toast(e?.fieldErrors?.responsavel || e?.message || 'Erro ao atualizar responsável da O.S.', 'error');
      } finally {
        order._assumindo = false;
      }
    }

    async function assumirOS(o) {
      if (!me.value?.id) return;
      if (o._assumindo) return;
      o._assumindo = true;
      const payload = { responsavel: me.value.id, status: 'pendente' };
      try {
        const saved = await api('/api/ordens-servico/' + o.id + '/', { method: 'PATCH', body: JSON.stringify(payload) });
        toast(`O.S. #${o.id} assumida (status: Pendente).`, 'success');
        o.responsavel = me.value.id;
        o.status = 'pendente';
        o.responsavel_nome = userDisplayName.value || me.value.username || 'Você';
        syncOrderDetails(saved || o);
        if (view.value === 'ordens') fetchOrdens();
      } catch(e) {
        toast('Erro ao assumir O.S.', 'error');
        return;
      } finally {
        o._assumindo = false;
      }

      if (!lists.usuarios.length) {
        try {
          await fetchUsuariosAll();
        } catch (err) {
          console.warn('Falha ao carregar usuários:', err);
        }
      }
    }

    async function liberarOS(o) {
      if (!me.value?.id) return;
      if (o._assumindo) return;
      o._assumindo = true;
      try {
        const saved = await api('/api/ordens-servico/' + o.id + '/', { method: 'PATCH', body: JSON.stringify({ responsavel: null, status: 'aberta' }) });
        toast(`O.S. #${o.id} liberada para Aberta (sem atribuição).`, 'success');
        o.responsavel = null;
        o.responsavel_nome = null;
        o.status = 'aberta';
        syncOrderDetails(saved || o);
        if (view.value === 'ordens') fetchOrdens();
      } catch(e) {
        toast('Erro ao liberar O.S. para Aberta.', 'error');
      } finally {
        o._assumindo = false;
      }
    }

    async function openEncerrarOS(item) {
      await editItem('ordem', item);
      modal.type = 'encerrar_os';
      modal.title = 'Encerrar Ordem de Serviço';
      fd.status = 'concluida';
      // Salva a descrição original como histórico read-only
      fd._descricao_original = item.descricao || '';
      // Campo separado para o relato do técnico (começa vazio)
      fd.descricao_servico_realizado = '';
      if (!fd.responsavel && me.value?.id) {
        fd.responsavel = me.value.id;
      }
    }

    // ─ Exportação (com fallback client-side) ─────────
    function getExportData(resource) {
      const now = new Date().toLocaleString('pt-BR');
      switch (resource) {
        case 'equipamentos':
          return {
            title: 'Equipamentos',
            subtitle: `Gerado em: ${now}`,
            columns: ['ID', 'Nome', 'Modelo', 'Fabricante', 'Nº Série', 'Setor', 'Status', 'Empresa'],
            rows: lists.equipamentos.map(e => [
              e.id, e.nome, e.modelo || '—', e.fabricante || '—',
              e.numero_serie || '—', locSetor(e.id), e.status || '—', empresaNome(e.empresa)
            ])
          };
        case 'alertas':
          return {
            title: 'Histórico de alertas',
            subtitle: `Gerado em: ${now}`,
            columns: ['ID', 'Tipo', 'Nível máximo', 'Motivo', 'Equipamento', 'Normalização', 'Data', 'Sensor', 'Origem', 'O.S.'],
            rows: lists.alertas.map(a => [
              a.id, a.tipo_alerta, a.nivel, a.dados_deteccao?.descricao || a.descricao || '—',
              a.equipamento_nome || eqNome(a.equipamento), fmtDate(a.data_normalizacao), fmtDate(a.data_alerta),
              a.sensor_nome || '—', a.origem, a.ordem_servico_id || '—'
            ])
          };
        case 'ordens-servico':
          return {
            title: 'Ordens de Serviço',
            subtitle: `Gerado em: ${now}`,
            columns: ['ID', 'Título', 'Tipo', 'Prioridade', 'Status', 'Equipamento', 'Data Abertura'],
            rows: lists.ordens.map(o => [
              o.id, o.titulo, o.tipo_os || '—', o.prioridade || '—',
              o.status || '—', eqNome(o.equipamento), fmtDate(o.data_abertura || o.criado_em)
            ])
          };
        case 'historico':
          return {
            title: 'Histórico de Manutenção',
            subtitle: `Gerado em: ${now}`,
            columns: ['ID', 'OS', 'Descrição', 'Custo Peças (R$)', 'Custo M.O. (R$)', 'Total (R$)', 'Data Execução'],
            rows: lists.historico.map(h => [
              h.id, `#${h.ordem_servico}`, h.descricao_servico || '—',
              h.custo_pecas != null ? Number(h.custo_pecas).toFixed(2) : '—',
              h.custo_mao_de_obra != null ? Number(h.custo_mao_de_obra).toFixed(2) : '—',
              custoTotal(h), h.data_execucao || '—'
            ])
          };
        case 'telemetria':
          return {
            title: 'Telemetria — Leituras de Sensores',
            subtitle: `Gerado em: ${now}`,
            columns: ['ID', 'Sensor', 'Valor', 'Data/Hora'],
            rows: lists.leituras.map(l => [
              l.id, sensorNome(l.sensor), l.valor, fmtDate(l.timestamp)
            ])
          };
        case 'dashboard': {
          const k = kpis.value;
          if (!k) return null;
          const rows = [
            ['Total de Equipamentos', k.total_equipamentos ?? '—'],
            ['Alertas nas últimas 24h', k.alertas_24h ?? '—'],
            ['Ordens Abertas', k.ordens_abertas ?? '—'],
            ['Leituras de Telemetria', k.leituras_hoje ?? '—'],
          ];
          if (chartEquipStatus.value.length) {
            rows.push(['', '']);
            rows.push(['── STATUS EQUIPAMENTOS ──', '']);
            chartEquipStatus.value.forEach(s => rows.push([s.label, s.value]));
          }
          if (chartAlertNivel.value.length) {
            rows.push(['', '']);
            rows.push(['── ALERTAS POR NÍVEL ──', '']);
            chartAlertNivel.value.forEach(a => rows.push([a.label, a.value]));
          }
          if (chartOrdens.value.length) {
            rows.push(['', '']);
            rows.push(['── ORDENS POR STATUS ──', '']);
            chartOrdens.value.forEach(o => rows.push([o.label, o.value]));
          }
          return {
            title: 'Dashboard — Resumo de KPIs',
            subtitle: `Gerado em: ${now}`,
            columns: ['Indicador', 'Valor'],
            rows
          };
        }
        default:
          return null;
      }
    }

    function triggerDownload(blob, filename) {
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    }

    function exportCSVClientSide(data, resource) {
      const bom = '\uFEFF';
      const csvContent = [data.columns, ...data.rows]
        .map(row => row.map(cell => {
          const str = String(cell == null ? '' : cell);
          if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return '"' + str.replace(/"/g, '""') + '"';
          }
          return str;
        }).join(','))
        .join('\n');
      const blob = new Blob([bom + csvContent], { type: 'text/csv;charset=utf-8;' });
      triggerDownload(blob, `${resource}.csv`);
    }

    function exportExcelClientSide(data, resource) {
      if (typeof XLSX === 'undefined') {
        toast('Biblioteca Excel não carregada. Recarregue a página e tente novamente.', 'error');
        return;
      }
      const wsData = [data.columns, ...data.rows];
      const ws = XLSX.utils.aoa_to_sheet(wsData);
      // Auto-width columns
      ws['!cols'] = data.columns.map((col, i) => {
        let maxLen = col.length;
        data.rows.forEach(row => {
          const cellLen = String(row[i] || '').length;
          if (cellLen > maxLen) maxLen = cellLen;
        });
        return { wch: Math.min(maxLen + 4, 50) };
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, data.title.substring(0, 31));
      XLSX.writeFile(wb, `${resource}.xlsx`);
    }

    function exportPDFClientSide(data, resource) {
      if (typeof window.jspdf === 'undefined') {
        toast('Biblioteca PDF não carregada. Recarregue a página e tente novamente.', 'error');
        return;
      }
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF('l', 'mm', 'a4');
      // Header
      doc.setFontSize(16);
      doc.setTextColor(46, 64, 87);
      doc.text(`NanaSmart \u2014 ${data.title}`, 14, 15);
      doc.setFontSize(9);
      doc.setTextColor(136, 136, 136);
      doc.text(data.subtitle, 14, 22);
      // Table
      doc.autoTable({
        head: [data.columns],
        body: data.rows.map(row => row.map(cell => String(cell ?? '—'))),
        startY: 28,
        theme: 'grid',
        headStyles: {
          fillColor: [46, 64, 87],
          textColor: 255,
          fontStyle: 'bold',
          fontSize: 7,
          cellPadding: 3,
        },
        bodyStyles: {
          fontSize: 7,
          cellPadding: 2,
        },
        alternateRowStyles: {
          fillColor: [242, 246, 250],
        },
        styles: {
          overflow: 'linebreak',
          lineColor: [204, 204, 204],
          lineWidth: 0.25,
        },
        margin: { left: 15, right: 15 },
      });
      // Footer
      const pageHeight = doc.internal.pageSize.height;
      doc.setFontSize(8);
      doc.setTextColor(153, 153, 153);
      doc.text(`Total de registros: ${data.rows.length}`, 15, pageHeight - 10);
      doc.save(`${resource}.pdf`);
    }

    async function exportData(resource, format) {
      toast(`Gerando exportação ${format.toUpperCase()}...`, 'success');

      // Build query params for backend API
      const p = new URLSearchParams();
      if (resource === 'equipamentos') {
        if (filters.equipamentos.status) p.set('status', filters.equipamentos.status);
        if (filters.equipamentos.empresa || globalEmpresa.value) p.set('empresa', filters.equipamentos.empresa || globalEmpresa.value);
      } else if (resource === 'alertas') {
        try { for (const [key, value] of alertParams()) p.set(key, value); }
        catch (error) { toast(error.message, 'error'); return; }
      } else if (resource === 'ordens-servico') {
        for (const [key, value] of orderParams()) p.set(key, value);
      } else if (resource === 'historico') {
        if (filters.historico.data_de) p.set('data_execucao_depois', filters.historico.data_de);
        if (filters.historico.data_ate) p.set('data_execucao_antes', filters.historico.data_ate);
        if (globalEmpresa.value) p.set('empresa', globalEmpresa.value);
      } else if (resource === 'telemetria') {
        if (globalEmpresa.value) p.set('empresa', globalEmpresa.value);
      } else if (resource === 'dashboard') {
        if (dashSetor.value) p.set('setor', dashSetor.value);
        if (dashEquipamento.value) p.set('equipamento_id', dashEquipamento.value);
        if (globalEmpresa.value) p.set('empresa_id', globalEmpresa.value);
      }

      // 1) Try backend API first
      try {
        const headers = {};
        if (token.value) headers['Authorization'] = `Bearer ${token.value}`;

        const res = await fetch(BASE + `/api/exportar/${resource}/${format}/?` + p.toString(), { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const blob = await res.blob();
        // Check if the response is actually a file, not a JSON error
        if (blob.size < 100 && blob.type && blob.type.includes('application/json')) {
          throw new Error('Backend returned error JSON');
        }

        let filename = `${resource}.${format === 'excel' ? 'xlsx' : format}`;
        const cd = res.headers.get('Content-Disposition');
        if (cd && cd.includes('filename=')) {
          filename = cd.split('filename=')[1].replace(/"/g, '').trim();
        }

        triggerDownload(blob, filename);
        return; // Backend export succeeded
      } catch (backendErr) {
        console.error('Exportação via backend falhou:', backendErr);
        toast('Não foi possível gerar a exportação. Tente novamente.', 'error');
      }
    }

    // ─ Helpers ───────────────────────────────────────
    function fmtDate(d) {
      if (!d) return '—';
      const date = new Date(d);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      
      const timeStr = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      
      if (date.toDateString() === today.toDateString()) {
        return `Hoje, às ${timeStr}`;
      } else if (date.toDateString() === yesterday.toDateString()) {
        return `Ontem, às ${timeStr}`;
      }
      return date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
    function formatNumber(value) {
      if (value == null || value === '') return '—';
      return Number(value).toLocaleString('pt-BR');
    }
    function nivelBadge(n) { return { critico: 'badge-red', medio: 'badge-yellow', baixo: 'badge-green' }[n] || 'badge-gray'; }
    function nivelColor(n) { return { critico: 'var(--signal)', medio: 'var(--warn)', baixo: 'var(--teal)' }[n] || 'var(--ink4)'; }
    function statusBadge(s) { return { ativo: 'badge-blue', resolvido: 'badge-green', ignorado: 'badge-gray' }[s] || 'badge-gray'; }
    function eqStatusBadge(s) { return { ativo: 'badge-green', inativo: 'badge-gray' }[s] || 'badge-gray'; }
    function eqStatusLabel(s) { return { ativo: 'Ativo', inativo: 'Inativo' }[s] || 'Sem status'; }
    function ordemStatusBadge(s) { return { aberta: 'badge-yellow', pendente: 'badge-blue', concluida: 'badge-green' }[s] || 'badge-gray'; }

    // AJUSTE: Classes baseadas nas novas prioridades do Django
    function prioridadeBadge(p) { return { A: 'badge-red', B: 'badge-yellow', C: 'badge-green', critica: 'badge-red', alta: 'badge-orange', media: 'badge-yellow', baixa: 'badge-green' }[p] || 'badge-gray'; }
    function prioridadeIcon(p) { return { A: '🔴', B: '🟡', C: '🟢', critica: '🔴', alta: '🟠', media: '🟡', baixa: '🟢' }[p] || '⚪'; }
    function prioridadeLabel(p) { return { A: 'A · Alta', B: 'B · Média', C: 'C · Baixa', critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' }[p] || 'A definir'; }

    function makeLineChart(readings, W = 360, H = 180, limit = 20, bounds = []) {
      const raw = Array.isArray(readings) ? readings.slice(0, limit).reverse() : [];
      if (!raw.length) return { path: '', area: '', dots: [], ticks: [], min: 0, max: 0 };
      const values = raw.map(l => parseFloat(l.valor) || 0);
      const min = Math.min(...values, ...bounds);
      const max = Math.max(...values, ...bounds);
      const range = max - min || 1;
      const points = values.map((v, i) => ({
        x: (i / (values.length - 1 || 1)) * W,
        y: H - ((v - min) / range) * H * 0.8 - H * 0.1,
        v,
        label: v.toFixed(2),
      }));
      const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const area = points.length ? `${path} L${W},${H} L0,${H} Z` : '';
      const ticks = [0, 1 / 3, 2 / 3, 1].map(f => {
        const y = H - f * H * 0.8 - H * 0.1;
        const value = (min + f * (max - min)).toFixed(2);
        return { y, label: value };
      });
      return { path, area, dots: points, ticks, min: min.toFixed(2), max: max.toFixed(2), lowValue: min, highValue: max };
    }

    async function fetchEquipamentoSensors(eqId) {
      equipModal.loading = true;
      equipModal.error = '';
      try {
        const res = await api(`/api/telemetria/sensores/?equipamento=${eqId}&limit=100`);
        equipModal.sensors = normList(res);
      } catch (err) {
        equipModal.sensors = [];
        equipModal.error = 'Falha ao carregar sensores do equipamento.';
        console.error('Erro fetchEquipamentoSensors:', err);
      } finally {
        equipModal.loading = false;
      }
    }

    async function fetchEquipamentoReadings(sensorId = equipModal.selectedSensor, options = { silent: false }) {
      if (!sensorId) {
        equipModal.readings = [];
        return;
      }
      const { silent } = options;
      if (!silent || !equipModal.readings.length) {
        equipModal.loading = true;
      } else {
        equipModal.refreshing = true;
      }
      equipModal.error = '';
      try {
        const res = await api(`/api/telemetria/leituras/?sensor=${sensorId}&limit=50&ordering=-timestamp`);
        if (res == null) {
          throw new Error('Resposta vazia da API de leituras.');
        }
        equipModal.readings = normList(res);
        equipModal.lastRefresh = new Date().toISOString();
      } catch (err) {
        if (!silent) {
          equipModal.readings = [];
        }
        equipModal.error = `Falha ao carregar leituras do sensor. ${err?.message || ''}`.trim();
        console.error('Erro fetchEquipamentoReadings:', err);
      } finally {
        equipModal.loading = false;
        equipModal.refreshing = false;
      }
    }

    async function fetchEquipamentoOrdens(eqId) {
      try {
        const res = await api(`/api/ordens-servico/?equipamento=${eqId}&limit=999`);
        equipModal.ordens = normList(res);

      } catch (err) {
        equipModal.ordens = [];
        console.error("Erro ao buscar ordens do equipamento", err);
      }
    }

    async function pollEquipamentoReadings() {
      if (!equipModal.open || !equipModal.selectedSensor) return;
      await Promise.all([fetchEquipamentoReadings(equipModal.selectedSensor, { silent: true }), fetchTrendForSensor(equipModal.selectedSensor)]);
      if (equipModal.open && equipModal.selectedSensor) {
        equipModalPollTimer = window.setTimeout(pollEquipamentoReadings, 5000);
      }
    }

    function stopEquipModalPolling() {
      if (equipModalPollTimer) {
        window.clearTimeout(equipModalPollTimer);
        equipModalPollTimer = null;
      }
    }

    async function openEquipamentoDetails(eq) {
      stopEquipModalPolling();
      equipModal.open = true;
      let equipment = (typeof eq === 'number' || typeof eq === 'string')
        ? lists.equipamentos.find(item => item.id === Number(eq)) || { id: Number(eq) }
        : eq;
      if (equipment && !equipment.nome) {
        try {
          equipment = await api(`/api/equipamentos/${equipment.id}/`);
        } catch (err) {
          console.warn('Não foi possível obter detalhes completos do equipamento:', err);
        }
      }
      equipModal.equipamento = equipment;
      if (!isOperador.value) loadEquipmentAssessment(equipment);
      equipModal.selectedSensor = null;
      equipModal.readings = [];
      equipModal.error = '';
      equipModal.refreshing = false;
      equipModal.ordens = [];
      equipModal.osFilter = 'todas';
      if (isOperador.value) return;
      await fetchEquipamentoSensors(equipment.id);
      fetchEquipamentoOrdens(equipment.id);
      if (equipModal.sensors.length) {
        equipModal.selectedSensor = equipModal.sensors[0].id;
      }
      pollEquipamentoReadings();
    }

    function closeEquipModal() {
      ++assessmentRequest; equipmentAssessment.history = []; equipmentAssessment.busy = false;
      equipModal.open = false;
      equipModal.equipamento = null;
      equipModal.sensors = [];
      equipModal.selectedSensor = null;
      equipModal.readings = [];
      equipModal.error = '';
      equipModal.lastRefresh = null;
      equipModal.loading = false;
      equipModal.refreshing = false;
      equipModal.ordens = [];
      stopEquipModalPolling();
    }

    watch(() => equipModal.selectedSensor, async (sensorId) => {
      if (sensorId && equipModal.open) {
        await Promise.all([fetchEquipamentoReadings(sensorId), fetchTrendForSensor(sensorId)]);
        stopEquipModalPolling();
        pollEquipamentoReadings();
      }
    });

    function eqNome(id) {
      if (id == null) return '—';
      const eq = lists.equipamentos.find(e => e.id === id) || dashboardEquipamentos.value.find(e => e.id === Number(id));
      return eq ? `${eq.nome} (#${eq.id})` : `#${id}`;
    }
    function getEquipamentoInfo(id) {
      if (id == null) return null;
      return lists.equipamentos.find(e => e.id === id) || null;
    }
    function osTitulo(id) {
      if (id == null) return '—';
      const os = lists.ordens.find(o => o.id === id);
      return os ? os.titulo : '—';
    }
    function osEquipNome(id) {
      if (id == null) return '—';
      const os = lists.ordens.find(o => o.id === id);
      return os ? eqNome(os.equipamento) : '—';
    }
    function empresaNome(id) {
      if (id == null) return '—';
      const e = lists.empresas.find(e => e.id === id);
      return e ? e.nome : Number(id) === Number(me.value?.empresa) ? me.value?.empresa_nome || `#${id}` : `#${id}`;
    }
    function sensorNome(id) {
      if (id == null) return '—';
      const s = lists.sensores.find(s => s.id === id);
      return s ? `${s.nome} (#${s.id})` : `#${id}`;
    }
    function locSetor(eqId) {
      if (eqId == null) return '—';
      const loc = lists.localizacoes.find(l => l.equipamento === eqId);
      return loc ? (loc.setor || '—') : '—';
    }
    function custoTotal(h) {
      return ((parseFloat(h.custo_pecas) || 0) + (parseFloat(h.custo_mao_de_obra) || 0)).toFixed(2);
    }
    function countSensores(eqId) {
      if (eqId == null) return 0;
      return lists.sensores.filter(s => getEquipamentoId(s.equipamento) === eqId).length;
    }
    function usuarioNome(id) {
      if (!id) return '';
      const userId = typeof id === 'object' ? id.id : id;
      const u = lists.usuarios.find(x => x.id === userId);
      if (u) return u.username;
      if (me.value?.id === userId) return me.value.username;
      return '';
    }
    function eqEmpresaNome(eqId) {
      if (!eqId) return '—';
      const eq = lists.equipamentos.find(e => e.id === eqId);
      if (!eq || !eq.empresa) return '—';
      return empresaNome(eq.empresa);
    }
    function empresaNomeSensor(s) {
      const equipamentoId = getEquipamentoId(s.equipamento);
      if (!equipamentoId) return '—';
      const eq = lists.equipamentos.find(e => e.id === equipamentoId);
      if (!eq || !eq.empresa) return '—';
      return empresaNome(eq.empresa);
    }
    function sensorEquipNome(sensorId) {
      if (!sensorId) return '—';
      const s = lists.sensores.find(x => x.id === sensorId);
      const equipamentoId = getEquipamentoId(s?.equipamento);
      if (!s || !equipamentoId) return '—';
      return eqNome(equipamentoId);
    }

    function computeSensorThresholds(sensor) {
      if (!sensor || sensor.limite_alerta == null) return null;
      const limit = parseFloat(sensor.limite_alerta);
      if (!Number.isFinite(limit) || limit <= 0) return null;
      return {
        limit,
        unit: sensor.unidade_medida || '',
      };
    }

    const selectedSensorThresholds = computed(() => {
      return computeSensorThresholds(selectedEquipSensor.value);
    });

    const sensorModalThresholds = computed(() => {
      if (modal.type !== 'sensor') return null;
      return computeSensorThresholds({
        limite_alerta: fd.limite_alerta,
        unidade_medida: fd.unidade_medida,
      });
    });

    function onGlobalEmpresaChange() {
      dashboardCompanyFocus.value = ''; companySearch.value = '';
      resetLocations();
      resetTeamState();
      closeABC(); closeEquipModal();
      filters.ordens.responsavel = '';
      ++dashboardRequest; dashboardKpisLoading.value = false; dashboardSummary.value = null; dashboardUpdatedAt.value = null; dashSetor.value = ''; dashEquipamento.value = ''; performanceOpen.value = false; liveOpen.value = false;
      clearTrendDemo(); resetTrendMonitoring();
      ++dashboardSummaryRequest; dashboardSummary.value = null; dashAlerts.value = []; alertCount.value = 0;
      ++alertRequest; closeAlertaDetails(); lists.alertas = []; alertHistory.url = ''; alertHistory.count = 0;
      Object.assign(filters.alertas, { search: '', nivel: '', origem: '', equipamento: '', sensor: '', from: '', to: '' });
      ++telemetryRequest; ++telemetryOptionsRequest; ++trendPageRequest;
      resetTrendOrders(); trendLiveReading.value = null;
      Object.assign(telemetry, { equipment: '', sensor: '', offset: 0, rows: [], equipments: [], sensors: [], busy: false });
      Object.assign(trendPage, { equipment: '', sensor: '', search: '', equipmentSearch: '', sensorSearch: '', chartMode: 'live', filtersOpen: false, orderFilter: '', expanded: false, condition: '', offset: 0, rows: [], detail: null, busy: false, updatedAt: null, error: '' });
      // Recarrega a aba atual ao mudar o filtro global
      // Também recarrega o dashboard se estiver nele
      const currentView = view.value;
      if (currentView === 'dashboard') {
        fetchDashboard();
      } else {
        fetchers[currentView]?.();
        if (currentView !== 'tendencias') fetchTrendAlerts();
      }
    }

    // ─── ATUALIZAÇÃO AUTOMÁTICA SILENCIOSA (OTIMIZADA) ───
    onMounted(async () => {
      // Adicionar listener para fechar janelas com ESC
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (trendPage.filtersOpen) { closeTrendFilters(); }
          else if (trendPage.expanded) { closeExpandedTrendChart(); }
          else if (priorityModal.open) { priorityModal.open = false; ++priorityRequest; }
          else if (criteriaModal.open) { criteriaModal.open = false; ++criteriaRequest; }
          else if (trendConfigModal.open) closeTrendConfig();
          else if (trendPage.detail && view.value === 'tendencias') trendPage.detail = null;
          else if (modal.open) modal.open = false;
          else if (equipModal.open) closeEquipModal();
          else if (chatOpen.value) chatOpen.value = false;
        }
      });

      if (token.value) {
        await fetchMe();
        // Carrega lista de empresas para o filtro global do admin
        await fetchEmpresasAll();
        navigate(isOperador.value ? 'equipamentos' : 'dashboard');
        startTrendPolling();
      }
      document.addEventListener('visibilitychange', onTrendVisibilityChange);

      dashboardTimer = setInterval(() => {
        if (token.value && !document.hidden && view.value === 'dashboard') fetchDashboard({ silent: true });
      }, 30000);
    });

    function onTrendVisibilityChange() {
      if (!document.hidden) { refreshTrendMonitoring(); if (token.value && view.value === 'dashboard') fetchDashboard({ silent: true }); }
    }
    onUnmounted(() => {
      closeOrderDetails();
      if (dashboardTimer !== null) clearInterval(dashboardTimer); ++dashboardRequest;
      stopTrendPolling(); stopDemoPolling(); ++demoRequest; ++trendMonitorRequest;
      document.removeEventListener('visibilitychange', onTrendVisibilityChange);
    });

    // As janelas de edição, prioridade e equipamento devolvem o foco à O.S.
    watch(() => [modal.open, priorityModal.open, equipModal.open, !!alertHistory.detail], (current, previous) => {
      if (orderDetail.open && previous?.some(Boolean) && !current.some(Boolean)) focusOrderDetails();
    });

    // ─ Chat AI (NanaSmart AI) ────────────────────────
    // Este widget usa o token JWT armazenado em localStorage e o usuário atual
    // carregado via /api/auth/me/. Assim o backend escolhe o contexto correto
    // e encaminha a requisição ao endpoint de Gemini apropriado para o papel.
    const chatOpen = ref(false);
    const chatExpanded = ref(false);
    const chatAtBottom = ref(true);
    const chatInput = ref('');
    const chatInputField = ref(null);
    const chatLoading = ref(false);
    const chatMessages = ref([
      {
        role: 'ai',
        text: 'Olá! Sou a **NanaSmart AI**, assistente virtual especializada em confiabilidade e engenharia de manutenção preditiva da planta. Posso te ajudar a analisar métricas como MTBF, MTTR, disponibilidade, sensores IoT e o status das ordens de serviço. Como posso auxiliar você hoje?'
      }
    ]);
    const chatScrollContainer = ref(null);

    const chatMode = computed(() => {
      if (!me.value || !me.value.tipo_usuario) return 'chat';
      if (me.value.tipo_usuario === 'tecnico') return 'os_analysis';
      if (me.value.tipo_usuario === 'gestor') return 'finance';
      if (me.value.tipo_usuario === 'admin') return 'chat';
      return 'chat';
    });

    const chatPlaceholder = computed(() => {
      if (chatMode.value === 'os_analysis') return 'Descreva a situação da ordem de serviço ou problema do equipamento...';
      if (chatMode.value === 'finance') return 'Peça orientação de gestão de manutenção e redução de custos...';
      return 'Pergunte sobre o parque, alertas ou desempenho da manutenção...';
    });

    function getChatEndpointPath() {
      if (chatMode.value === 'os_analysis') return '/api/gemini/ordens/analise/';
      if (chatMode.value === 'finance') return '/api/gemini/gestao/financeira/';
      return '/api/gemini/chat/';
    }

    function toggleChat() {
      chatOpen.value = !chatOpen.value;
      if (chatOpen.value) {
        scrollToBottom();
      }
    }

    function toggleChatExpand() {
      chatExpanded.value = !chatExpanded.value;
      nextTick(() => {
        scrollToBottom();
        resizeChatInput();
      });
    }

    function resizeChatInput() {
      nextTick(() => {
        if (!chatInputField.value) return;
        const el = chatInputField.value;
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 200) + 'px';
      });
    }

    function handleChatKeydown(event) {
      if (event.key !== 'Enter') return;
      if (event.shiftKey) return;
      event.preventDefault();
      sendChatMessage();
    }

    function setChatScrollState() {
      if (!chatScrollContainer.value) return;
      const el = chatScrollContainer.value;
      chatAtBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
    }

    function onChatScroll() {
      setChatScrollState();
    }

    function scrollToBottom() {
      nextTick(() => {
        if (chatScrollContainer.value) {
          const el = chatScrollContainer.value;
          el.scrollTop = el.scrollHeight;
          chatAtBottom.value = true;
        }
      });
    }

    async function sendChatMessage() {
      const msgText = chatInput.value.trim();
      if (!msgText || chatLoading.value) return;

      if (chatMode.value === 'finance' && me.value?.tipo_usuario === 'tecnico') {
        chatMessages.value.push({
          role: 'ai',
          text: 'O modo de gestão financeira está disponível apenas para gestores e administradores. Use o chat geral ou análise de ordens.'
        });
        chatInput.value = '';
        return;
      }

      // Adiciona mensagem do usuário
      chatMessages.value.push({ role: 'user', text: msgText });
      chatInput.value = '';
      chatLoading.value = true;
      scrollToBottom();

      const history = chatMessages.value.slice(0, -1).map(item => ({
        role: item.role === 'ai' ? 'model' : item.role,
        text: item.text
      }));

      try {
        const res = await api(getChatEndpointPath(), {
          method: 'POST',
          body: JSON.stringify({
            message: msgText,
            history
          })
        });

        if (res && res.response) {
          chatMessages.value.push({ role: 'ai', text: res.response });
        } else {
          chatMessages.value.push({ role: 'ai', text: 'Desculpe, não consegui obter uma resposta válida da inteligência artificial.' });
        }
      } catch (err) {
        console.error('Erro no chat da IA:', err);
        const backendMessage = err.fieldErrors?.response || err.rawText || err.message || 'Erro desconhecido';
        chatMessages.value.push({
          role: 'ai',
          text: `Desculpe, ocorreu um erro ao conectar com o serviço da IA. ${backendMessage}`
        });
      } finally {
        chatLoading.value = false;
        scrollToBottom();
      }
    }

    function sendSuggestion(type) {
      let promptText = '';

      // Técnico
      if (type === 'Como Consertar') {
        promptText = 'Analise as detecções críticas recentes e suas leituras. Quais verificações e atendimentos nas O.S. vinculadas são recomendados?';
      } else if (type === 'O Que Fazer') {
        promptText = 'O que devo fazer com as ordens de serviço pendentes e como priorizá-las em campo?';
      } else if (type === 'Inspeções Preditivas') {
        promptText = 'Com base nas tendências dos sensores de telemetria e ordens abertas, quais inspeções preditivas você sugere priorizar?';
      }
      // Gestor
      else if (type === 'Status Empresa') {
        promptText = 'Qual é o status geral de funcionamento dos equipamentos e o resumo de custos da minha empresa?';
      } else if (type === 'Gestão de Equipe') {
        promptText = 'Quais são as melhores ferramentas ou práticas para otimizar a alocação da minha equipe de manutenção?';
      } else if (type === 'Redução de Custos') {
        promptText = 'Com base no histórico e nos KPIs, onde há maior oportunidade para reduzir custos de manutenção?';
      }
      // Admin
      else if (type === 'Visão Global') {
        promptText = 'Qual o desempenho comparativo, MTBF e MTTR médio de todas as empresas e ativos cadastrados?';
      } else if (type === 'Estratégia Sistêmica') {
        promptText = 'Quais ferramentas de alta gestão e estratégias sistêmicas você sugere para melhorar a confiabilidade de toda a plataforma?';
      } else if (type === 'Alertas Críticos Globais') {
        promptText = 'Analise as ocorrências críticas recentes, a condição atual dos sensores e suas O.S. Quais atendimentos exigem escalonamento?';
      }

      if (promptText) {
        chatInput.value = promptText;
        nextTick(() => {
          resizeChatInput();
          if (chatInputField.value) {
            chatInputField.value.focus();
          }
        });
      }
    }

    function formatMarkdown(text) {
      if (!text) return '';
      const escapeHtml = (value) => String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
      let lines = text.split('\n');
      let insideList = false;
      let result = [];

      for (let line of lines) {
        let trimmed = escapeHtml(line.trim());
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          if (!insideList) {
            result.push('<ul>');
            insideList = true;
          }
          let liContent = trimmed.substring(2);
          liContent = liContent.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
          result.push(`<li>${liContent}</li>`);
        } else {
          if (insideList) {
            result.push('</ul>');
            insideList = false;
          }
          let formattedLine = trimmed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
          if (formattedLine === '') {
            result.push('<br>');
          } else {
            result.push(`<p>${formattedLine}</p>`);
          }
        }
      }
      if (insideList) {
        result.push('</ul>');
      }
      return result.join('');
    }

    async function uploadFotoPerfil(event) {
      const file = event.target.files[0];
      if (!file) return;

      const formData = new FormData();
      formData.append('foto_perfil', file);

      try {
        const res = await fetch(`${BASE}/api/auth/me/`, {
          method: 'PATCH',
          headers: { 'Authorization': `Bearer ${token.value}` },
          body: formData
        });
        const data = await readApiResponse(res);
        me.value = data;
        
        // Atualiza na lista de usuários também, se estiver carregada
        const uIndex = lists.usuarios.findIndex(u => u.id === data.id);
        if (uIndex !== -1) {
          lists.usuarios[uIndex] = { ...lists.usuarios[uIndex], foto_perfil: data.foto_perfil };
        }
        
        toasts.value.push({ msg: 'Foto de perfil atualizada!', type: 'success' });
        setTimeout(() => toasts.value.shift(), 3000);
      } catch (err) {
        console.error(err);
        toasts.value.push({ msg: 'Erro ao enviar foto.', type: 'error' });
        setTimeout(() => toasts.value.shift(), 3000);
      }
    }

    return {
      dashboardCompanyFocus, dashboardSyncLabel,
      locationState, locationGroups, filteredLocationGroups, locationEquipmentCount,
      locationInactiveCount, locationGroupStats,
      locationSectorPageCount, locationSectorPage, locationSectorRows, selectedLocationGroup,
      locationEquipmentPageCount, locationEquipmentPage, locationEquipmentRows,
      clearLocationFilters, selectLocationSector, changeLocationSectorPage, changeLocationEquipmentPage, applyLocationSearch,
      equipmentSummary, equipmentHasFilters, isEquipmentQuickFilterActive, applyEquipmentQuickFilter, clearEquipamentosFilters, eqStatusLabel,
      sensorTipoIcon, telemetrySensorMap, telemetryActiveSensorCount, telemetryAdvancedFilterCount, telemetryActiveFilterCount,
      telemetrySensorThresholdsSummary, telemetryReadingStatus,
      orderAnalysis, analyzeOrder, toggleAnalysisStep, copyOrderAnalysis,
      osPrompt, osPromptPresets, osPromptDirty, appendOsPromptTip, promptCompanyId, promptScopeLabel, saveOsPrompt, loadOtherPrompts,
      promptCenter, promptTabs, customizedPromptsCount, activeTabPrompts, activePromptItem, promptIsDirty,
      selectPromptTab, selectPromptItem, applyPromptExample, insertPromptVariable,
      orderDetail, openOrderDetails, closeOrderDetails, orderDetailKeydown, orderStatusLabel, orderTypeLabel, orderExtraFilters, orderSectorOptions,
      urgencyLabel, urgencyBadge, probabilityLabel, probabilityBadge, actionTypeLabel, actionTypeBadge,
      orderDiagnosis, orderMeter, orderCauseSummary, orderProblemPreview, orderAgeTone, fmtRelativeAge, fmtShortDate, fmtCurrency,
      applyOrderQuickFilter, isOrderQuickFilterActive, ensureAssignableUsers, assignOrderResponsible,
      onOrderFormStatusChange, onOrderFormResponsibleChange,
      alertLevelLabel, orderEscalations, orderLastEscalation, fmtTimestamp,
      orderState, orderParams, selectOrderPriority, clearOrderFilters, equipmentGuide, equipmentAssessment, criteriaModal,
      loadEquipmentGuide, acceptEquipmentSuggestion, openCriteria, loadCriteria, saveCriteria, criticidadeLabel, historicPriorityLabel, priorityOrigin,
      priorityModal, openPriority, savePriority, orderEquipmentOptions,
      api, dashboardCostChart, dashboardSummary, dashboardCards, dashboardCompanies, dashboardOrders, dashboardAdminOverview,
      companySearch, dashboardTab, performanceOpen, liveOpen, telemetryLiveOpen, dashboardUpdatedAt,
      dashboardCompany, applyDashboardFilters, togglePerformance, dashboardAction, dashboardAllAlerts, openDashboardOrders, openDashboardOrder, metric,
      token, me, view, loading, loginLoading, loginError, loginForm,
      kpis, dashAlerts, alertCount, toasts, lists, pages, filters,
      modal, fd, formErrors, globalEmpresa,
      alertHistory, alertSensors, alertEvidence, alertReadings, alertThresholds, alertChart, enterAlertHistory,
      openAlertaDetails, closeAlertaDetails, openAlertaOS, openAlertaSensor, showEquipmentAlerts,
      alertPeriodFilterCount, alertPageStats, alertQuickFilterActive, applyAlertQuickFilter, alertDurationLabel, alertTriggerSummary,
      teamState, fetchEquipe, filteredTeamMembers, selectedTeamMember, openCollaboratorView, openCollaboratorOrders,
      SENSOR_DEFAULT_UNITS, EQUIPMENT_TYPE_SUGGESTIONS, equipInlineSensors, addInlineSensorRow, removeInlineSensorRow, onInlineSensorTypeChange, onSensorTypeChange, sensorEquipmentOptions,
      trendOpenOrdersCount, trendAllSummary, trendQuickFilterActive, applyTrendQuickFilter, trendSensorBadgeInfo, trendReadingLimitPct, trendKpiPrediction,
      isAdmin, isAdminOrGestor, isTecnico, isOperador, userInitial, userDisplayName, userRoleLabel, userRoleDetail, viewTitle, osSemTecnicoCount,
      doLogin, logout, navigate, debouncedFetch,
      telemetry, telemetrySensors, telemetryCount, telemetryRows, trendSummary, trendChart, trendPage, trendCount, trendRows, trendEquipments, trendSensors,
      selectedTrend, selectedTrendChart, buildTrendChart, setTrendTimePreset,
      trendEquipmentOptions, trendSensorOptions, trendFilterCount, selectTrendEquipment, selectTrendSensor,
      trendLatestReading, receiveTrendReading, trendMinutes, trendInterventionLabel, trendPersistencePercent, trendR2Percent,
      scopedTrendCount,
      closeTrendConfig, trendConfigKeydown, trendOrders, trendOpenOrders, trendOccurrences, trendHistory, trendOrderSummary, trendForecastState, trendHistoryProgress,
      toggleTrendFilters, closeTrendFilters, expandTrendChart, closeExpandedTrendChart, trendDialogKeydown,
      loadTrendOrders, loadTrendOpenOrders, loadTrendOccurrences, toggleTrendHistory, selectTrendHistoryTab, showAllTrendOrders, showTrendCriteria, refreshTrendAttendance,
      trendDemo, runTrendDemo, toggleTrendTestMode,
      fetchTrends, applyTrendFilters, clearTrendFilters, changeTrendPage, openTrendDetail, showTrends,
      sensorTipoLabel, trendCondition, trendConditionLabel, trendDirection, setTelemetryTab, applyTelemetryFilters,
      clearTelemetryFilters, changeTelemetryPage, enterTelemetry,
      fetchEquipamentos, fetchAlertas, fetchOrdens, fetchTelemetria,
      fetchHistorico, fetchEmpresas, fetchUsuarios, fetchLocalizacoes, fetchPrompts, fetchPage, fetchDashboard,
      openModal, editItem, saveItem, deleteItem, exportData, assumirOS, liberarOS, openEncerrarOS,
      formatNumber, fmtDate, nivelBadge, nivelColor, statusBadge, eqStatusBadge,
      ordemStatusBadge, prioridadeBadge, prioridadeIcon, prioridadeLabel,
      eqNome, getEquipamentoInfo, osTitulo, osEquipNome, eqEmpresaNome, empresaNome, sensorNome, locSetor, custoTotal, countSensores, usuarioNome,
      empresaNomeSensor, sensorEquipNome,
      onGlobalEmpresaChange,
      chartEquipStatus, chartAlertNivel, chartOrdens, chartCustoEvolucao,
      dashboardEquipamentos,
      dashAlertsCollapsed, dashOrdensCollapsed, ordensFilaPrioridade,
      donutArcs,
      availableSectors,
      leiturasTodayCount, leiturasTotalCount, dashTelemetriaEquip, dashTelemetriaSensor,
      dashCustoSetor,
      dashSetor, dashEquipamento, explainerCollapsed, dashboardMetrics, dashboardEquipmentOptions, availableDashboardSectors, dashboardKpisLoading, dashboardKpisError,
      trendMonitor, refreshTrendMonitoring, reviewNewTrends, startTrendPolling,
      trendAlerts, trendDataCache, trendAILoading, trendConfigModal,
      analyzeSensorTrendAI, openTrendConfig, saveTrendConfig,
      equipModal, selectedSensorLabel, selectedSensorThresholds, sensorModalThresholds, equipModalChart, equipModalStats, equipModalFilteredOrdens,
      openEquipamentoDetails, closeEquipModal, fetchEquipamentoReadings,
      savePrompt, resetPrompt,
      chatOpen, chatExpanded, chatAtBottom, chatInput, chatLoading, chatMessages, chatScrollContainer,
      chatInputField, chatPlaceholder,
      darkMode, toggleTheme,
      toggleChat, toggleChatExpand, handleChatKeydown, resizeChatInput, sendChatMessage, sendSuggestion, onChatScroll, scrollToBottom, formatMarkdown,
      testerMode, toggleTesterMode,
      navigateMinhasOrdens, navigateOsSemTecnico,
      uploadFotoPerfil
    };
  }
}).mount('#app');
