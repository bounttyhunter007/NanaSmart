const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

function fixture(handler = () => ({ results: [] }), user = { id: 1, tipo_usuario: 'gestor', empresa: 2 }) {
  let app;
  const requests = [];
  const context = {
    Vue: {
      ref: value => ({ value }),
      reactive: value => value,
      computed: getter => ({ get value() { return typeof getter === 'function' ? getter() : getter.get(); } }),
      watch() {},
      onMounted() {},
      onUnmounted() {},
      nextTick: callback => callback?.(),
      createApp: options => ({ mount() { app = options.setup(); } }),
    },
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    document: { hidden: false, documentElement: { classList: { add() {}, remove() {} } }, getElementById() {} },
    window: { clearTimeout() {} },
    console,
    URLSearchParams,
    Date,
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      const data = await handler(url, options);
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify(data),
        json: async () => data,
      };
    },
  };
  vm.runInNewContext(source, context);
  app.me.value = user;
  return { app, requests };
}

test('dashboard do administrador filtra empresas críticas e mantém a origem dos dados intacta', () => {
  const { app } = fixture(undefined, { id: 1, tipo_usuario: 'admin' });
  app.dashboardSummary.value = { total_empresas: 3, empresas_com_alertas_criticos: 1, os_abertas: 8, ordens_sem_tecnico: 2,
    empresas: [{ id: 1, nome: 'Alfa', alertas_criticos: 0, sem_responsavel: 0 },
      { id: 2, nome: 'Beta', alertas_criticos: 2, sem_responsavel: 0 },
      { id: 3, nome: 'Gama', alertas_criticos: 0, sem_responsavel: 2 }] };
  assert.equal(app.dashboardCards.value.length, 4);
  assert.ok(app.dashboardCards.value.every(card => card.action));
  assert.deepEqual(Array.from(app.dashboardCompanies.value, row => row.id), [2, 3, 1]);
  app.dashboardAction('empresas_criticas');
  assert.equal(app.dashboardCompanyFocus.value, 'critical');
  assert.deepEqual(Array.from(app.dashboardCompanies.value, row => row.id), [2]);
  app.dashboardCompanyFocus.value = '';
  assert.equal(app.dashboardCompanies.value.length, 3);
  assert.deepEqual(Array.from(app.dashboardSummary.value.empresas, row => row.id), [1, 2, 3]);
  app.logout();
  assert.equal(app.dashboardCompanyFocus.value, '');
});

test('cards do técnico mantêm seus escopos e ações globais do admin preservam filtro de consulta', () => {
  const { app } = fixture(undefined, { id: 7, tipo_usuario: 'tecnico', empresa: 2 });
  app.dashboardSummary.value = { minhas_pendentes: 2, ordens_sem_tecnico: 3, os_abertas: 8 };
  assert.equal(app.dashboardCards.value.length, 3);
  app.dashboardAction(app.dashboardCards.value[0].action);
  assert.equal(app.filters.ordens.status, 'pendente');
  assert.equal(app.filters.ordens.responsavel_escopo, 'minhas');
  app.dashboardAction(app.dashboardCards.value[1].action);
  assert.equal(app.filters.ordens.status, 'aberta');
  assert.equal(app.filters.ordens.responsavel_escopo, '');
  const admin = fixture(undefined, { id: 1, tipo_usuario: 'admin' }).app;
  admin.dashboardAction('livres');
  assert.equal(admin.filters.ordens.responsavel_escopo, 'livres');
  assert.equal(admin.filters.ordens.status, 'em_aberto');
});

test('operador continua fora do dashboard e atualização tem fallback para datas ausentes', () => {
  const { app, requests } = fixture(undefined, { id: 1, tipo_usuario: 'operador', empresa: 2 });
  app.view.value = 'equipamentos';
  app.dashboardAction('abertas');
  assert.equal(app.view.value, 'equipamentos');
  assert.equal(requests.length, 0);
  assert.equal(app.dashboardSyncLabel.value, 'Aguardando atualização');
  app.dashboardUpdatedAt.value = 'data inválida';
  assert.equal(app.dashboardSyncLabel.value, 'Aguardando atualização');
  app.dashboardUpdatedAt.value = '2026-11-16T12:36:00Z';
  assert.match(app.dashboardSyncLabel.value, /^Atualizado /);
});

test('cadastro de equipamento simples sem setor nem sensores faz apenas um POST em equipamentos', async () => {
  const { app, requests } = fixture((url, options) => {
    if (options.method === 'POST' && url.includes('/equipamentos/')) return { id: 10, nome: 'Bomba 1' };
    return { results: [] };
  });
  app.view.value = 'equipamentos';
  await app.openModal('equipamento');
  app.fd.nome = 'Bomba 1';
  app.fd.numero_serie = 'SN-100';
  await app.saveItem();

  const writes = requests.filter(r => r.options.method === 'POST');
  assert.equal(writes.length, 1);
  assert.match(writes[0].url, /\/api\/equipamentos\/$/);
  const body = JSON.parse(writes[0].options.body);
  assert.equal('_setor' in body, false);
  assert.equal('_localizacaoId' in body, false);
});

test('cadastro de equipamento com setor e sensores inline valida antes de salvar e cria vinculados', async () => {
  const { app, requests } = fixture((url, options) => {
    if (options.method === 'POST' && url.includes('/equipamentos/')) return { id: 25, nome: 'Compressor C2' };
    if (options.method === 'POST' && url.includes('/localizacao/')) return { id: 8, equipamento: 25, setor: 'Utilidades' };
    if (options.method === 'POST' && url.includes('/telemetria/sensores/')) return { id: 99 };
    return { results: [] };
  });
  app.view.value = 'equipamentos';
  await app.openModal('equipamento');
  app.fd.nome = 'Compressor C2';
  app.fd.numero_serie = 'SN-250';
  app.fd._setor = 'Utilidades';
  app.addInlineSensorRow();
  // Falta nome e limite_alerta -> deve bloquear antes de qualquer POST
  await app.saveItem();
  assert.equal(requests.some(r => r.options.method === 'POST'), false);
  assert.ok(app.formErrors.value._global);

  Object.assign(app.equipInlineSensors.items[0], { nome: 'Temp. Mancal', tipo: 'vibracao', limite_alerta: 12 });
  app.onInlineSensorTypeChange(app.equipInlineSensors.items[0]);
  assert.equal(app.equipInlineSensors.items[0].unidade_medida, 'mm/s');

  await app.saveItem();
  const posts = requests.filter(r => r.options.method === 'POST');
  assert.equal(posts.length, 3);
  assert.match(posts[0].url, /\/api\/equipamentos\/$/);
  assert.match(posts[1].url, /\/api\/localizacao\/$/);
  assert.deepEqual(JSON.parse(posts[1].options.body), { equipamento: 25, setor: 'Utilidades' });
  assert.match(posts[2].url, /\/api\/telemetria\/sensores\/$/);
  assert.equal(JSON.parse(posts[2].options.body).equipamento, 25);
});

test('modal de sensor auto-preenche unidade, não envia empresa e permite salvar e adicionar outro', async () => {
  const { app, requests } = fixture((url, options) => {
    if (options.method === 'POST' && url.includes('/telemetria/sensores/')) return { id: 50, nome: 'Temp 1' };
    return { results: [{ id: 7, nome: 'Motor A', empresa: 2 }] };
  });
  app.view.value = 'telemetria';
  await app.openModal('sensor', { equipamento: 7 });
  assert.equal(app.fd.equipamento, 7);
  app.fd.tipo = 'temperatura';
  app.onSensorTypeChange();
  assert.equal(app.fd.unidade_medida, '°C');
  app.fd.nome = 'Temp 1';
  app.fd.limite_alerta = 95;

  await app.saveItem({ addAnother: true });
  const post = requests.find(r => r.options.method === 'POST');
  const sent = JSON.parse(post.options.body);
  assert.equal('empresa' in sent, false);
  assert.equal(sent.equipamento, 7);
  assert.equal(app.modal.open, true);
  assert.equal(app.fd.equipamento, 7);
  assert.equal(app.fd.nome, '');
  assert.equal(app.fd.limite_alerta, null);
});

test('histórico de alertas: chips rápidos, resumo de gatilho e duração', async () => {
  const { app, requests } = fixture(() => ({ count: 2, results: [] }));
  const now = new Date('2026-11-28T12:00:00Z');
  const started = new Date(now.getTime() - 45 * 60000).toISOString();

  const limiteAlert = {
    id: 10, origem: 'limite', status: 'resolvido',
    data_alerta: started, data_normalizacao: now.toISOString(),
    dados_deteccao: { unidade_medida: '°C', limite_operacional: 100, analise: { ultimo_valor: 105 } },
  };
  const trg = app.alertTriggerSummary(limiteAlert);
  assert.equal(trg.isTelemetry, true);
  assert.equal(trg.tone, 'danger');
  assert.match(trg.headline, /105 °C \/ 100 °C/);
  assert.equal(app.alertDurationLabel(limiteAlert), '45 min');

  const trendAlert = {
    id: 11, origem: 'tendencia', status: 'ativo', data_alerta: started,
    dados_deteccao: { unidade_medida: 'bar', analise: { slope_per_hour: 2.5, projected_breach_hours: 1.5, direction: 'increasing' } },
  };
  const trgTrend = app.alertTriggerSummary(trendAlert);
  assert.match(trgTrend.headline, /2,5 bar\/h/);
  assert.equal(app.alertDurationLabel(trendAlert), 'Em aberto');

  await app.applyAlertQuickFilter('ativo');
  assert.equal(app.alertQuickFilterActive('ativo'), true);
  assert.equal(new URL(requests[0].url).searchParams.get('status'), 'ativo');
});

test('visão de equipe respeita perfil, filtra colaboradores e descarta resposta atrasada', async () => {
  const { app: techApp, requests: techReqs } = fixture(() => ({}), { id: 5, tipo_usuario: 'tecnico', empresa: 2 });
  techApp.navigate('equipe');
  assert.notEqual(techApp.view.value, 'equipe');
  assert.equal(techReqs.length, 0);

  let release;
  let calls = 0;
  const payloadEmpresa3 = {
    atualizado_em: '2026-11-28T12:00:00Z',
    resumo: { total_colaboradores: 1, com_os_aberta: 1, total_em_andamento: 2, total_concluidas: 4, sem_responsavel: 0 },
    colaboradores: [{
      id: 20, nome: 'Maria Técnica', username: 'maria', cargo: 'Mecânica', tipo_usuario: 'tecnico',
      em_andamento_count: 2, concluidas_count: 4, ordens_em_andamento: [{ id: 77 }], ordens_concluidas: [],
    }],
  };
  const { app } = fixture(url => {
    if (url.includes('empresa_id=3')) return payloadEmpresa3;
    if (++calls === 1) return new Promise(resolve => { release = resolve; });
    return payloadEmpresa3;
  }, { id: 1, tipo_usuario: 'admin' });

  app.globalEmpresa.value = '2';
  const oldReq = app.fetchEquipe();
  app.globalEmpresa.value = '3';
  await app.fetchEquipe();
  release({ colaboradores: [{ id: 99, nome: 'Antigo' }] });
  await oldReq;

  assert.equal(app.teamState.colaboradores.length, 1);
  assert.equal(app.selectedTeamMember.value.id, 20);
  app.teamState.search = 'inexistente';
  assert.equal(app.filteredTeamMembers.value.length, 0);
  app.teamState.search = 'maria';
  assert.equal(app.filteredTeamMembers.value.length, 1);

  app.openCollaboratorOrders(app.selectedTeamMember.value);
  assert.equal(app.view.value, 'ordens');
  assert.equal(app.filters.ordens.responsavel, '20');
});

test('tendências: chips de triagem e KPIs de limite/previsão sem quebrar modo ao vivo', async () => {
  const rows = [
    {
      sensor_id: 1,
      sensor_info: { id: 1, nome: 'Temp', equipamento_id: 10, equipamento_nome: 'Motor A', tipo_display: 'Temperatura', unidade_medida: '°C', limite_alerta: 100 },
      analysis_enabled: true, insufficient_data: false, is_anomalous: true, direction: 'increasing',
      slope_per_hour: 5, projected_breach_minutes: 90, projected_breach_at: '2026-11-28T15:00:00Z',
      intervention_recommended: true, intervention_reason: 'within_horizon',
      latest_reading: { id: 1, valor: 85, timestamp: '2026-11-28T12:00:00Z' },
      predictive_orders_summary: { total: 1, open_count: 1, primary_order: { id: 50, status: 'aberta' } },
    },
    {
      sensor_id: 2,
      sensor_info: { id: 2, nome: 'Vibra', equipamento_id: 11, equipamento_nome: 'Bomba B', tipo_display: 'Vibração', unidade_medida: 'mm/s', limite_alerta: 10 },
      analysis_enabled: true, insufficient_data: false, is_anomalous: false, direction: 'stable',
      predictive_orders_summary: { total: 0, open_count: 0, primary_order: null },
    },
  ];
  const { app } = fixture(url => url.includes('/tendencias/') ? rows : { count: 1, results: [{ id: 50, status: 'aberta' }] });
  await app.fetchTrends();

  assert.equal(app.trendAllSummary.value.anomalous, 1);
  assert.equal(app.trendAllSummary.value.withOpenOrder, 1);
  assert.equal(app.trendReadingLimitPct.value.pct, 85);
  assert.equal(app.trendReadingLimitPct.value.tone, 'warn');
  assert.match(app.trendKpiPrediction.value.label, /1 h 30 min/);

  app.applyTrendQuickFilter('open_os');
  assert.equal(app.trendQuickFilterActive('open_os'), true);
  assert.equal(app.trendCount.value, 1);
  assert.equal(app.selectedTrend.value.sensor_id, 1);

  app.applyTrendQuickFilter('todos');
  assert.equal(app.trendQuickFilterActive('todos'), true);
  assert.equal(app.trendAllSummary.value.total, 2);
  assert.equal(app.trendEquipments.value.length, 2);
  assert.equal(app.trendCount.value, 1);
});
