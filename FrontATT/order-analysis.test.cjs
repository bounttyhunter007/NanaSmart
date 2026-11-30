const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

function fixture(handler) {
  let app;
  const requests = [];
  const context = {
    Vue: { ref: value => ({ value }), reactive: value => value,
      computed: getter => ({ get value() { return getter(); } }), watch() {}, onMounted() {}, onUnmounted() {},
      nextTick: callback => callback?.(), createApp: options => ({ mount() { app = options.setup(); } }) },
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    document: { hidden: false, documentElement: { classList: { add() {}, remove() {} } }, getElementById() {} },
    window: { clearTimeout() {} }, console, URLSearchParams, Date, confirm: () => true,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      const data = await handler(url, options);
      const status = data?.httpStatus || 200;
      return { ok: status < 400, status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(data), json: async () => data };
    },
  };
  vm.runInNewContext(source, context);
  app.me.value = { id: 1, tipo_usuario: 'gestor', empresa: 2 };
  return { app, requests };
}
const config = (company, text = 'Padrão') => ({ empresa: company, effective_text: text, original_text: 'Padrão', is_customized: text !== 'Padrão' });
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('abrir OS não gera análise; botão envia POST sem dados do navegador e evita clique duplicado', async () => {
  const pending = deferred();
  const { app, requests } = fixture(url => url.endsWith('/analise-ia/') ? pending.promise : { id: 10 });
  await app.openOrderDetails({ id: 10 });
  assert.equal(requests.length, 1);
  assert.equal(app.orderAnalysis.text, '');
  const running = app.analyzeOrder();
  await app.analyzeOrder();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.method, 'POST');
  assert.equal(requests[1].options.body, undefined);
  assert.equal(app.orderAnalysis.busy, true);
  pending.resolve({ response: 'Resumo da ocorrência\nVerificar vedação.', model_used: 'teste' });
  await running;
  assert.equal(app.orderAnalysis.busy, false);
  assert.match(app.orderAnalysis.text, /Verificar vedação/);
  app.closeOrderDetails();
  await app.openOrderDetails({ id: 10 });
  assert.equal(app.orderAnalysis.text, '');
});

test('respostas atrasadas são descartadas ao fechar, reabrir ou trocar a OS', async () => {
  for (const nextId of [null, 10, 20]) {
    const pending = deferred();
    const { app } = fixture(url => url.endsWith('/analise-ia/') ? pending.promise : { id: Number(url.split('/').at(-2)) });
    await app.openOrderDetails({ id: 10 });
    const running = app.analyzeOrder();
    app.closeOrderDetails();
    if (nextId) await app.openOrderDetails({ id: nextId });
    pending.resolve({ response: 'Resposta antiga' });
    await running;
    assert.equal(app.orderAnalysis.text, '');
    assert.equal(app.orderAnalysis.busy, false);
  }
});

test('resposta é descartada após mudança de empresa ou usuário', async () => {
  for (const change of [app => { app.globalEmpresa.value = 3; }, app => { app.me.value = { id: 7 }; }]) {
    const pending = deferred();
    const { app } = fixture(url => url.endsWith('/analise-ia/') ? pending.promise : { id: 10 });
    await app.openOrderDetails({ id: 10 });
    const running = app.analyzeOrder();
    change(app);
    pending.resolve({ response: 'Resposta de outro contexto' });
    await running;
    assert.equal(app.orderAnalysis.text, '');
  }
});

test('falha ou resposta vazia aparece como erro e permite tentar novamente', async () => {
  let attempts = 0;
  const { app } = fixture(url => {
    if (!url.endsWith('/analise-ia/')) return { id: 10 };
    if (++attempts === 1) throw new Error('Sem conexão');
    return attempts === 2 ? { response: '  ' } : { response: 'Análise válida' };
  });
  await app.openOrderDetails({ id: 10 });
  for (let index = 0; index < 2; index++) {
    await app.analyzeOrder();
    assert.ok(app.orderAnalysis.error);
    assert.equal(app.orderAnalysis.text, '');
    assert.equal(app.orderAnalysis.busy, false);
  }
  await app.analyzeOrder();
  assert.equal(app.orderAnalysis.error, '');
  assert.equal(app.orderAnalysis.text, 'Análise válida');
});

test('editor carrega prompts da empresa; salva e restaura corretamente', async () => {
  const { app, requests } = fixture((url, options) => {
    if (url.endsWith('analise-os/?empresa=2') || url.endsWith('analise-os/reset/?empresa=2')) {
      return config(2, options.method === 'PATCH' ? JSON.parse(options.body).custom_text : 'Padrão');
    }
    return [config(2, 'Padrão')];
  });
  await app.fetchPrompts();
  assert.ok(requests.length >= 1);
  assert.ok(requests.some(r => /analise-os\/\?empresa=2$/.test(r.url)));
  assert.equal(app.osPrompt.edit_text, 'Padrão');
  app.osPrompt.edit_text = 'Verifique vazamentos';
  await app.saveOsPrompt();
  assert.equal(app.osPrompt.edit_text, 'Verifique vazamentos');
  assert.equal(app.osPrompt.is_customized, true);
  await app.saveOsPrompt(true);
  assert.match(requests.at(-1).url, /analise-os\/reset\/\?empresa=2$/);
  assert.equal(app.osPrompt.edit_text, 'Padrão');
  assert.equal(app.osPrompt.is_customized, false);
});

test('erro HTTP do provedor aparece como mensagem sem preencher o resultado', async () => {
  const { app } = fixture(url => url.endsWith('/analise-ia/')
    ? { httpStatus: 503, detail: 'A análise por IA está indisponível.' } : { id: 10 });
  await app.openOrderDetails({ id: 10 });
  await app.analyzeOrder();
  assert.equal(app.orderAnalysis.error, 'A análise por IA está indisponível.');
  assert.equal(app.orderAnalysis.text, '');
  assert.equal(app.orderAnalysis.busy, false);
});

test('alterar uma OS aberta descarta a análise do estado anterior', async () => {
  const { app } = fixture(url => {
    if (url.endsWith('/analise-ia/')) return { response: 'Avaliação anterior' };
    if (url.endsWith('/10/')) return { id: 10, responsavel: null, status: 'aberta' };
    return { count: 0, results: [] };
  });
  await app.openOrderDetails({ id: 10 });
  await app.analyzeOrder();
  assert.equal(app.orderAnalysis.text, 'Avaliação anterior');
  await app.assumirOS(app.orderDetail.order);
  assert.equal(app.orderAnalysis.text, '');
});

test('técnico não acessa editor; administrador sem empresa carrega apenas prompts globais e gestor vê sua empresa', async () => {
  const { app, requests } = fixture(url => url.includes('analise-os') ? config(3) : [config(3)]);
  app.me.value.tipo_usuario = 'tecnico';
  app.navigate('prompts');
  assert.equal(app.view.value, 'dashboard');
  await app.fetchPrompts();
  await app.saveOsPrompt();
  assert.equal(requests.length, 0);
  app.me.value.tipo_usuario = 'admin';
  await app.fetchPrompts();
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/gemini\/prompts\/$/);
  app.globalEmpresa.value = 3;
  await app.fetchPrompts();
  assert.ok(requests.some(r => /empresa=3$/.test(r.url)));
});

test('editor descarta carregamento ou salvamento atrasado de outra empresa', async () => {
  for (const saving of [false, true]) {
    const pending = deferred();
    const { app } = fixture((url, options) => {
      if (url.includes('empresa=2') && url.includes('analise-os') && (!saving || options.method === 'PATCH')) {
        return pending.promise;
      }
      if (url.includes('analise-os')) return config(url.includes('empresa=3') ? 3 : 2);
      return [config(url.includes('empresa=3') ? 3 : 2)];
    });
    app.me.value.tipo_usuario = 'admin'; app.globalEmpresa.value = 2;
    let running;
    if (saving) {
      await app.fetchPrompts();
      app.osPrompt.edit_text = 'Personalização de A';
      running = app.saveOsPrompt();
    } else running = app.fetchPrompts();
    app.globalEmpresa.value = 3;
    await app.fetchPrompts();
    pending.resolve(config(2, 'Resposta antiga de A'));
    await running;
    assert.equal(app.osPrompt.edit_text, 'Padrão');
    assert.equal(app.osPrompt.busy, false);
    assert.equal(app.osPrompt.saving, false);
  }
});

test('salvar o texto padrão remove a personalização em vez de congelar uma cópia', async () => {
  const { app, requests } = fixture(url => url.includes('analise-os') ? config(2) : [config(2)]);
  await app.fetchPrompts();
  await app.saveOsPrompt();
  assert.equal(JSON.parse(requests.at(-1).options.body).custom_text, '');
});

test('análise estruturada em JSON popula cards, checklist interativo e limpa ao trocar OS', async () => {
  const structured = {
    resumo_executivo: 'Temperatura do mancal em elevação contínua.',
    nivel_urgencia_sugerido: 'alta',
    fatos_observados: ['Sensor atingiu 88 °C de 100 °C.'],
    hipoteses_causa: [{ hipotese: 'Falta de lubrificação', probabilidade: 'alta', justificativa: 'Subida gradual.' }],
    pontos_atencao: ['Aplicar LOTO antes da inspeção.'],
    plano_acao: [{ ordem: 1, acao: 'Medir temperatura com termômetro IR', tipo: 'inspecao' }],
    lacunas_informacao: ['Sem sensor de vibração.'],
    observacoes_empresa: [],
  };
  const { app } = fixture(url => url.endsWith('/analise-ia/')
    ? { response: 'Resumo textual', analysis: structured, schema_version: '1.0', model_used: 'gemini-2.5-flash' }
    : { id: 10 });
  await app.openOrderDetails({ id: 10 });
  await app.analyzeOrder();
  assert.equal(app.orderAnalysis.data.nivel_urgencia_sugerido, 'alta');
  assert.equal(app.orderAnalysis.data.plano_acao.length, 1);
  assert.equal(app.orderAnalysis.modelUsed, 'gemini-2.5-flash');
  app.toggleAnalysisStep(1);
  assert.equal(app.orderAnalysis.checkedSteps[1], true);
  app.closeOrderDetails();
  assert.equal(app.orderAnalysis.data, null);
  assert.equal(Object.keys(app.orderAnalysis.checkedSteps).length, 0);
});

test('triagem rápida da fila aplica filtros no servidor e preview estruturado resume o sensor', async () => {
  const { app, requests } = fixture(() => ({
    count: 1,
    total_escopo: 1,
    a_definir: 0,
    resumo_fila: { abertas: 3, sem_responsavel: 2, minhas: 1, risco_seguranca: 1, preditivas: 1, a_definir: 0 },
    results: [{
      id: 42,
      tipo_os: 'preditiva',
      diagnostico_abertura: {
        origem: 'preditiva',
        sensor_nome: 'Temp. Mancal',
        unidade_medida: '°C',
        valor_observado: 88,
        limite_operacional: 100,
        percentual_limite: 88,
        previsao_horas: 0.75,
      },
    }],
  }));
  await app.applyOrderQuickFilter('risco');
  const query = new URL(requests.at(-1).url).searchParams;
  assert.equal(query.get('risco_seguranca'), 'true');
  assert.equal(query.get('abertas'), 'true');
  assert.equal(app.orderState.summary.risco_seguranca, 1);
  const preview = app.orderProblemPreview(app.lists.ordens[0]);
  assert.equal(preview.sensor, true);
  assert.match(preview.text, /Temp\. Mancal/);
  assert.match(preview.text, /45 min/);
});

test('orderCauseSummary resume causas automáticas e manuais com limite único e filtro origem_abertura', () => {
  const { app } = fixture(() => ({}));
  const osLimite = {
    id: 1,
    tipo_os: 'corretiva',
    diagnostico_abertura: {
      origem: 'limite',
      origem_label: 'Alerta por limite operacional',
      modo_abertura: 'automatica',
      modo_abertura_label: 'Automática',
      causa_curta: 'Vibração atingiu o limite operacional (7 mm/s RMS)',
      motivo_abertura: 'Sensor de Vibracao registrou 7,20 mm/s RMS (102,9% do limite de 7 mm/s RMS).',
      sensor_nome: 'Sensor de Vibracao',
      unidade_medida: 'mm/s RMS',
      valor_observado: 7.2,
      limite_operacional: 7.0,
      percentual_limite: 102.9,
      total_ocorrencias: 1,
      alerta_ativo: false,
    },
  };
  const cLimite = app.orderCauseSummary(osLimite);
  assert.equal(cLimite.key, 'limite');
  assert.equal(cLimite.badgeLabel, 'Limite de sensor');
  assert.equal(cLimite.meter.tone, 'danger');
  assert.equal(cLimite.occurrences, 1);

  const osRecorrente = {
    id: 2,
    tipo_os: 'corretiva',
    diagnostico_abertura: {
      ...osLimite.diagnostico_abertura,
      total_ocorrencias: 23,
      alerta_ativo: true,
    },
  };
  const cRecorrente = app.orderCauseSummary(osRecorrente);
  assert.equal(cRecorrente.occurrences, 23);
  assert.equal(cRecorrente.meter.tone, 'danger');
  assert.equal(cRecorrente.activeAlert, true);

  const osPreditiva = {
    id: 3,
    tipo_os: 'preditiva',
    diagnostico_abertura: {
      origem: 'preditiva',
      modo_abertura_label: 'Automática',
      causa_curta: 'Tendência crescente: previsão de atingir 85 °C em 55 min',
      sensor_nome: 'Sensor de Temperatura',
      unidade_medida: '°C',
      valor_observado: 83.1,
      limite_operacional: 85,
      percentual_limite: 97.8,
      previsao_horas: 0.91,
      total_ocorrencias: 1,
      alerta_ativo: true,
    },
  };
  const cPred = app.orderCauseSummary(osPreditiva);
  assert.equal(cPred.key, 'preditiva');
  assert.match(cPred.detail, /55 min/);

  const osManual = { id: 5, tipo_os: 'corretiva', descricao: 'Ruído anormal no mancal.' };
  const cMan = app.orderCauseSummary(osManual);
  assert.equal(cMan.key, 'manual');
  assert.equal(cMan.badgeLabel, 'Abertura manual');

  app.filters.ordens.origem_abertura = 'limite';
  assert.equal(app.orderParams().get('origem_abertura'), 'limite');
});

test('cabeçalho do usuário, liberar O.S. para Aberta, rótulos de status e central de prompts por abas funcionam', async () => {
  let savedCustom = '';
  const { app, requests } = fixture((url, options) => {
    if (url.includes('ordens-servico/15/')) {
      const body = JSON.parse(options.body);
      return { id: 15, status: body.status || 'aberta', responsavel: body.responsavel ?? null, responsavel_nome: null, tipo_os: 'corretiva' };
    }
    if (url.endsWith('analise-os/?empresa=2')) return config(2, 'Padrão OS');
    if (url.includes('/gemini/prompts/101/') && options.method === 'PATCH') {
      savedCustom = JSON.parse(options.body).custom_text;
      return { id: 101, key: 'os_analysis', label: 'Análise de Ordens de Serviço', categoria: 'analise_os', original_text: 'Orig OS', custom_text: savedCustom, is_customized: Boolean(savedCustom) };
    }
    if (url.includes('/gemini/prompts/?empresa=2')) {
      return [
        { id: 101, key: 'os_analysis', label: 'Análise de Ordens de Serviço', categoria: 'analise_os', original_text: 'Orig OS', custom_text: savedCustom, is_customized: Boolean(savedCustom), variaveis: [{ token: '{empresa_nome}', label: 'Empresa' }], exemplos: [{ titulo: 'Curto', resumo: 'Objetivo', texto: 'Exemplo curto de análise' }] },
        { id: 102, key: 'chat_context', label: 'Chat geral', categoria: 'chat', original_text: 'Orig Chat', custom_text: 'Personalizado', is_customized: true, variaveis: [], exemplos: [] },
      ];
    }
    return { count: 0, results: [] };
  });

  app.me.value = { id: 7, first_name: 'Carlos', last_name: 'Silva', tipo_usuario: 'gestor', cargo: 'Coordenador de Manutenção', empresa: 2 };
  assert.equal(app.userDisplayName.value, 'Carlos Silva');
  assert.equal(app.userRoleLabel.value, 'Gestor');
  assert.equal(app.userRoleDetail.value, 'Coordenador de Manutenção');
  assert.equal(app.iniciarAtendimento, undefined);
  assert.equal(app.orderStatusLabel('aberta'), 'Aberta');
  assert.equal(app.orderStatusLabel('pendente'), 'Pendente');
  assert.equal(app.orderStatusLabel('concluida'), 'Concluída');

  await app.liberarOS({ id: 15, status: 'pendente', responsavel: 7 });
  const patchReq = requests.find(r => r.url.includes('ordens-servico/15/') && r.options.method === 'PATCH');
  assert.deepEqual(JSON.parse(patchReq.options.body), { responsavel: null, status: 'aberta' });

  await app.fetchPrompts();
  assert.equal(app.activePromptItem.value.key, 'os_analysis');
  app.applyPromptExample(app.activePromptItem.value, app.activePromptItem.value.exemplos[0].texto);
  assert.equal(app.activePromptItem.value.edit_text, 'Exemplo curto de análise');
  app.insertPromptVariable(app.activePromptItem.value, '{empresa_nome}');
  assert.ok(app.activePromptItem.value.edit_text.includes('{empresa_nome}'));
  await app.savePrompt(app.activePromptItem.value.id, app.activePromptItem.value.edit_text);
  assert.equal(app.activePromptItem.value.is_customized, true);
  app.selectPromptTab('chat');
  assert.equal(app.activePromptItem.value.key, 'chat_context');
});

test('orderCauseSummary expõe métricas estruturadas de sensor/valor, filtros rápidos e atribuição inline', async () => {
  let lastPatch = null;
  const { app, requests } = fixture((url, options) => {
    if (url.includes('/ordens-servico/99/') && options.method === 'PATCH') {
      lastPatch = JSON.parse(options.body);
      return {
        id: 99,
        status: lastPatch.status,
        responsavel: lastPatch.responsavel,
        responsavel_nome: lastPatch.responsavel ? 'João Técnico' : null,
      };
    }
    return { count: 0, total_escopo: 0, a_definir: 0, resumo_fila: { prioridade_a: 2, limite: 1 }, results: [] };
  });

  const osLimite = {
    id: 10,
    tipo_os: 'corretiva',
    diagnostico_abertura: {
      origem: 'limite',
      sensor_nome: 'Sensor Mancal Lado A',
      sensor_tipo: 'Vibração',
      sensor_tipo_codigo: 'vibracao',
      unidade_medida: 'mm/s',
      valor_observado: 8.4,
      limite_operacional: 7.0,
      percentual_limite: 120.0,
      total_ocorrencias: 2,
      alerta_ativo: false,
      normalizado_em: '2026-11-27T12:00:00Z',
    },
  };
  const cLim = app.orderCauseSummary(osLimite);
  assert.equal(cLim.isTelemetry, true);
  assert.equal(cLim.shortBadgeLabel, 'Limite');
  assert.equal(cLim.sensorName, 'Sensor Mancal Lado A');
  assert.equal(cLim.sensorTypeKey, 'vibracao');
  assert.equal(cLim.sensorTypeLabel, 'Vibração');
  assert.equal(cLim.sensorIcon, '〰');
  assert.equal(cLim.valueFormatted, '8,4');
  assert.equal(cLim.limitFormatted, '7');
  assert.equal(cLim.unit, 'mm/s');
  assert.equal(cLim.pctFormatted, '120%');
  assert.equal(cLim.normalized, true);
  assert.equal(cLim.tone, 'danger');

  const osPred = {
    id: 11,
    tipo_os: 'preditiva',
    diagnostico_abertura: {
      origem: 'preditiva',
      sensor_nome: 'Temp. Bobina',
      sensor_tipo: 'Temperatura',
      unidade_medida: '°C',
      valor_observado: 81.5,
      limite_operacional: 95,
      percentual_limite: 85.8,
      ritmo_por_hora: 2.5,
      direcao: 'increasing',
      previsao_horas: 0.75,
      total_ocorrencias: 1,
      alerta_ativo: true,
    },
  };
  const cPred = app.orderCauseSummary(osPred);
  assert.equal(cPred.isTelemetry, true);
  assert.equal(cPred.shortBadgeLabel, 'Tendência');
  assert.equal(cPred.sensorTypeKey, 'temperatura');
  assert.equal(cPred.sensorIcon, '🌡');
  assert.equal(cPred.directionIcon, '↗');
  assert.match(cPred.rateFormatted, /\+2,5 °C\/h/);
  assert.equal(cPred.etaFormatted, '45 min');
  assert.equal(cPred.tone, 'warn');

  const osMan = { id: 12, tipo_os: 'corretiva', descricao: 'Vazamento na gaxeta.' };
  const cMan = app.orderCauseSummary(osMan);
  assert.equal(cMan.isTelemetry, false);
  assert.equal(cMan.shortBadgeLabel, 'Manual');

  await app.applyOrderQuickFilter('prioridade_a');
  assert.equal(app.isOrderQuickFilterActive('prioridade_a'), true);
  assert.equal(new URL(requests.at(-1).url).searchParams.get('prioridade'), 'A');
  assert.equal(app.orderState.summary.prioridade_a, 2);

  await app.applyOrderQuickFilter('limite');
  assert.equal(app.isOrderQuickFilterActive('limite'), true);
  assert.equal(new URL(requests.at(-1).url).searchParams.get('origem_abertura'), 'limite');

  const now = Date.now();
  assert.equal(app.orderAgeTone(new Date(now - 2 * 3600000).toISOString(), 'aberta'), 'normal');
  assert.equal(app.orderAgeTone(new Date(now - 30 * 3600000).toISOString(), 'aberta'), 'warn');
  assert.equal(app.orderAgeTone(new Date(now - 80 * 3600000).toISOString(), 'pendente'), 'critical');
  assert.equal(app.orderAgeTone(new Date(now - 100 * 3600000).toISOString(), 'concluida'), 'normal');

  const ordem = { id: 99, status: 'aberta', responsavel: null, responsavel_nome: null };
  app.lists.ordens = [ordem];
  app.orderDetail.open = true;
  app.orderDetail.id = 99;
  app.orderDetail.order = { ...ordem };
  await app.assignOrderResponsible(app.orderDetail.order, '5');
  assert.deepEqual(lastPatch, { responsavel: 5, status: 'pendente' });
  assert.equal(app.orderDetail.order.status, 'pendente');
  assert.equal(app.orderDetail.order.responsavel, 5);
  assert.equal(app.lists.ordens[0].status, 'pendente');

  await app.assignOrderResponsible(app.orderDetail.order, '');
  assert.deepEqual(lastPatch, { responsavel: null, status: 'aberta' });
  assert.equal(app.orderDetail.order.status, 'aberta');
  assert.equal(app.orderDetail.order.responsavel, null);
});
