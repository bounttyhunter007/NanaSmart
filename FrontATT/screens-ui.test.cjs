const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

function fixture(handler = () => ({ results: [] })) {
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
      const data = await handler(new URL(url), options);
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
  app.me.value = { id: 1, tipo_usuario: 'admin' };
  return { app, requests };
}

test('eqStatusLabel traduz status e aplica fallback seguro', () => {
  const { app } = fixture();
  assert.equal(app.eqStatusLabel('ativo'), 'Ativo');
  assert.equal(app.eqStatusLabel('manutencao'), 'Em manutenção');
  assert.equal(app.eqStatusLabel('inativo'), 'Inativo');
  assert.equal(app.eqStatusLabel('desconhecido'), 'Sem status');
});

test('triagem de equipamentos calcula resumo, filtra por criticidade A e limpa filtros', async () => {
  const rows = [
    { id: 1, nome: 'Compressor', status: 'ativo', criticidade: 'A', empresa: 1 },
    { id: 2, nome: 'Bomba', status: 'manutencao', criticidade: 'B', empresa: 1 },
    { id: 3, nome: 'Exaustor', status: 'inativo', criticidade: 'A', empresa: 1 },
  ];
  const { app, requests } = fixture(url => {
    if (url.pathname.includes('/equipamentos/')) return { results: rows };
    return { results: [] };
  });

  await app.fetchEquipamentos();
  assert.deepEqual({ ...app.equipmentSummary.value }, { total: 3, ativos: 1, manutencao: 1, inativos: 1, critA: 2 });
  assert.equal(app.isEquipmentQuickFilterActive('todos'), true);
  assert.equal(app.equipmentHasFilters.value, false);

  await app.applyEquipmentQuickFilter('critA');
  assert.equal(app.isEquipmentQuickFilterActive('critA'), true);
  assert.equal(app.equipmentHasFilters.value, true);
  const eqReq = requests.filter(r => r.url.includes('/equipamentos/')).at(-1);
  assert.equal(new URL(eqReq.url).searchParams.get('criticidade'), 'A');
  assert.equal(new URL(eqReq.url).searchParams.get('status'), null);

  await app.applyEquipmentQuickFilter('manutencao');
  assert.equal(app.isEquipmentQuickFilterActive('manutencao'), true);
  assert.equal(app.filters.equipamentos.criticidade, '');

  await app.clearEquipamentosFilters();
  assert.equal(app.equipmentHasFilters.value, false);
  assert.equal(app.isEquipmentQuickFilterActive('todos'), true);
});

test('telemetria calcula faixa operacional, resumo de thresholds e sensores ativos', () => {
  const { app } = fixture();
  app.telemetry.sensors = [
    { id: 10, nome: 'Temp Mancal', tipo: 'temperatura', limite_alerta: 100, limite_alerta_baixo_pct: 60, limite_alerta_medio_pct: 80, limite_alerta_critico_pct: 95, ativo: true },
    { id: 11, nome: 'Vibração Eixo', tipo: 'vibracao', limite_alerta: 10, ativo: false },
  ];

  assert.equal(app.telemetryActiveSensorCount.value, 1);
  assert.equal(app.sensorTipoIcon('temperatura'), '🌡');
  assert.equal(app.sensorTipoIcon('desconhecido'), '⬡');

  const th = app.telemetrySensorThresholdsSummary(app.telemetry.sensors[0]);
  assert.deepEqual({ ...th }, { lowPct: 60, medPct: 80, critPct: 95, lowVal: 60, medVal: 80, critVal: 95 });
  assert.equal(app.telemetrySensorThresholdsSummary({ id: 99, limite_alerta: 0 }), null);

  assert.equal(app.telemetryReadingStatus({ sensor: 10, valor: 50 }).tone, 'ok');
  assert.equal(app.telemetryReadingStatus({ sensor: 10, valor: 65 }).tone, 'alert-low');
  assert.equal(app.telemetryReadingStatus({ sensor: 10, valor: 82 }).tone, 'warn');
  assert.equal(app.telemetryReadingStatus({ sensor: 10, valor: 96 }).tone, 'danger');
  assert.equal(app.telemetryReadingStatus({ sensor: 999, valor: 50 }), null);
});

test('localizações enriquece metadados dos equipamentos e calcula contagens por setor', async () => {
  const { app } = fixture(url => {
    if (url.pathname.includes('/empresas/')) return [{ id: 1, nome: 'Planta A' }];
    if (url.pathname.includes('/equipamentos/')) {
      return {
        results: [
          { id: 1, nome: 'Prensa 1', empresa: 1, status: 'ativo', modelo: 'PX-100', tipo: 'Prensa', numero_serie: 'SN-10', criticidade: 'A' },
          { id: 2, nome: 'Bomba 2', empresa: 1, status: 'manutencao', modelo: 'BH-50', tipo: 'Bomba', numero_serie: 'SN-20', criticidade: 'B' },
        ],
      };
    }
    return {
      results: [
        { id: 1, equipamento: 1, setor: 'Estamparia' },
        { id: 2, equipamento: 2, setor: 'Estamparia' },
      ],
    };
  });

  await app.fetchLocalizacoes();
  assert.equal(app.locationMaintenanceCount.value, 1);
  const group = app.locationGroups.value[0];
  assert.deepEqual({ ...app.locationGroupStats(group) }, { ativos: 1, manutencao: 1, inativos: 0 });
  assert.equal(group.items[0].numero_serie, 'SN-20');
  assert.equal(group.items[0].modelo, 'BH-50');
  assert.equal(group.items[1].criticidade, 'A');

  app.filters.localizacoes.search = 'SN-10';
  assert.equal(app.locationEquipmentCount.value, 1);
  assert.equal(app.filteredLocationGroups.value[0].items[0].equipamento, 1);
});
