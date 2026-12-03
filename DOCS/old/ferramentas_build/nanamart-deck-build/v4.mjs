import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const work = path.join(repo, '.nanamart-deck-build', 'v4');
const runtime = process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES;
const { Presentation, PresentationFile } = await import(
  pathToFileURL(path.join(runtime, '@oai', 'artifact-tool', 'dist', 'artifact_tool.mjs')).href
);

const creation = { title: 'Criacionais', singular: 'Criacional', color: '#24538C' };
const structure = { title: 'Estruturais', singular: 'Estrutural', color: '#06665A' };
const behavior = { title: 'Comportamentais', singular: 'Comportamental', color: '#69447C' };

const patterns = [
  {
    name: 'Builder', group: creation,
    purpose: 'Monta o texto enviado à IA em etapas. Cada etapa adiciona uma parte do prompt.',
    feature: 'Chat Geral. Ao enviar uma pergunta, o backend junta contexto, alertas, ordens e telemetria antes de incluir a própria pergunta.',
    code: [
      ['gemini_api/prompt_director.py', [[7, 10], [16, 18]], [8, 17, 18]],
      ['gemini_api/prompt_builder_pattern.py', [[98, 100]], [99, 100]],
    ],
    files: [
      ['gemini_api/views.py', '265–268 · GeminiChatView escolhe a montagem do chat.'],
      ['gemini_api/prompt_builder.py', '142–144 · Cria o builder e chama o diretor.'],
    ],
    note: 'O diretor define a ordem das etapas. O builder concreto guarda e formata cada bloco. build() junta os blocos no objeto Prompt. A ação do Chat Geral envia POST /api/gemini/chat/.',
  },
  {
    name: 'Factory Method', group: creation,
    purpose: 'Cada criador implementa o método que instancia seu exportador. A view gera o arquivo pela mesma interface.',
    feature: 'Equipamentos > Exportar. Ao escolher PDF, o criador de PDF entrega um ExportadorPDF. CSV e Excel seguem o mesmo fluxo.',
    code: [
      ['exportacao/utils/creators.py', [[9, 9], [12, 13], [28, 30]], [13, 29, 30]],
      ['exportacao/views.py', [[50, 51]], [50]],
    ],
    files: [
      ['exportacao/utils/__init__.py', '8–10 · Registra os criadores por formato.'],
      ['exportacao/utils/exporter_factory.py', '15–20 · Seleciona o criador e chama seu método.'],
    ],
    note: 'A evidência está em criar_exportador(), declarado no criador base e implementado em cada subclasse. O registro seleciona o criador. A exportação de equipamentos usa GET /api/exportar/equipamentos/pdf/.',
  },
  {
    name: 'Singleton', group: creation, origin: 'logging do Python',
    purpose: 'O logging do Python devolve o mesmo logger quando o código pede o mesmo nome dentro de um processo.',
    feature: 'Ordens de serviço > Analisar OS. Se a chamada da IA falha, o logger registra a exceção e o ID da ordem no backend.',
    code: [['manutencao/views.py', [[20, 20], [23, 23], [76, 77]], [23, 77]]],
    files: [
      ['manutencao/views.py', '23 e 59–81 · Obtém o logger do módulo e o usa na análise da OS.'],
    ],
    note: 'Diga “instância compartilhada por nome”. __name__ é manutencao.views aqui. Nomes diferentes e processos diferentes podem ter objetos distintos. A instância é fornecida pelo mecanismo de logging do Python.',
  },
  {
    name: 'Adapter', group: structure,
    purpose: 'Converte o texto da aplicação nos tipos Content e Part do SDK do Gemini. Devolve o texto da resposta e o nome do modelo.',
    feature: 'Chat Geral. A view pede a geração de uma resposta, e o adaptador traduz essa chamada para o serviço do Gemini.',
    code: [['gemini_api/adapters.py', [[73, 78], [87, 92]], [74, 76, 87, 92]]],
    files: [
      ['gemini_api/views.py', '225–231 · Envia instruções, pergunta e histórico.'],
      ['gemini_api/cliente.py', '18–31 · Encaminha a geração ao adaptador.'],
    ],
    note: 'A interface interna permite passar texto e parâmetros usuais da aplicação. O GeminiAdapter se encarrega dos tipos e da chamada do SDK. O trecho mostra a mensagem atual e parte da chamada.',
  },
  {
    name: 'Composite', group: structure, origin: 'ORM do Django',
    purpose: 'Os objetos Q do Django permitem combinar condições simples em uma árvore de filtros.',
    feature: 'Ordens de serviço, na lista do técnico. Dentro da sua empresa, ele vê as ordens atribuídas a ele ou sem responsável.',
    code: [['manutencao/visibility.py', [[2, 2], [13, 18]], [15, 17]]],
    files: [
      ['manutencao/views.py', '149 · Aplica o filtro de visibilidade na consulta de ordens.'],
    ],
    note: 'Cada Q representa uma condição. O operador | cria o grupo OU. A consulta preserva a condição de empresa. Na dependência local, Q herda de tree.Node em .deps/django/db/models/query_utils.py:39.',
  },
  {
    name: 'Iterator', group: behavior, origin: 'Python e Django',
    purpose: 'Usa iterator() do Django com um laço do Python para percorrer as leituras uma a uma, sem preencher o cache da consulta.',
    feature: 'Tela Tendências. O backend percorre as leituras recentes de um sensor e pode parar ao atingir a quantidade e a duração exigidas.',
    code: [['telemetria/trend_analysis.py', [[45, 48], [69, 70]], [45, 46, 69, 70]]],
    files: [
      ['telemetria/trend_analysis.py', '132–138 · Ordena as leituras e chama a seleção.'],
      ['telemetria/views.py', '115 e 156 · A API de tendências chama a análise.'],
    ],
    note: 'O código passa chunk_size=500 ao iterador. A leitura por lotes depende do banco e do driver. O laço ignora valores inválidos e timestamps repetidos. Pode encerrar antes do fim da consulta. Rota GET /api/telemetria/tendencias/.',
  },
  {
    name: 'Observer', group: behavior, origin: 'sinais do Django',
    purpose: 'O sinal post_save aciona o receptor do NanaSmart. Ele verifica tendências e limites para novas leituras de sensores ativos.',
    feature: 'Telemetria > Registrar leitura. Uma leitura fora do limite pode gerar um alerta.',
    code: [['telemetria/signals.py', [[9, 14]], [9, 13, 14]]],
    files: [
      ['telemetria/apps.py', '8–9 · Carrega os receptores ao iniciar o app.'],
      ['telemetria/predictive_service.py', '21 · Executa a verificação de tendências.'],
      ['telemetria/limit_service.py', '19 · Executa a verificação de limites.'],
    ],
    note: 'O sinal é fornecido pelo Django. O receptor é do projeto e faz as duas chamadas de forma síncrona. O exemplo começa com POST /api/telemetria/leituras/.',
  },
  {
    name: 'Strategy', group: behavior,
    purpose: 'A classe de permissão escolhe uma política e delega a decisão ao método can_access.',
    feature: 'Equipamentos > Consultar critérios da empresa. Técnicos consultam. Gestores e administradores podem publicar uma revisão.',
    code: [
      ['accounts/permissions.py', [[62, 64]], [63, 64]],
      ['accounts/permission_policies.py', [[26, 27], [34, 37]], [34, 37]],
    ],
    files: [
      ['accounts/permission_policies.py', '57–70 · Registra as políticas por nome.'],
      ['ativos/views.py', '79–81 · Aplica a permissão na API de critérios.'],
    ],
    note: 'Mostre a classe IsGestorOrReadOnly e a política GestorOrReadOnlyPolicy. Outras permissões escolhem regras diferentes com o mesmo contrato. A política mostrada também exige autenticação e perfil permitido. Rota /api/criterios-criticidade/.',
  },
];

const colors = {
  paper: '#F8FAFC', ink: '#16263B', body: '#314358', muted: '#52647B',
  rule: '#D7E0E8', code: '#162337', codeHeader: '#233449',
  codeText: '#F2F5FA', codeMuted: '#ADBDD1', highlight: '#263B54',
};
const deck = Presentation.create({ slideSize: { width: 1600, height: 900 } });
const noLine = { fill: 'none', width: 0 };

function box(slide, name, x, y, w, h, fill) {
  return slide.shapes.add({
    name, geometry: 'rect', position: { left: x, top: y, width: w, height: h }, fill, line: noLine,
  });
}

function text(slide, name, value, x, y, w, h, options = {}) {
  const shape = slide.shapes.add({
    name, geometry: 'textbox', position: { left: x, top: y, width: w, height: h },
    fill: 'none', line: noLine,
  });
  shape.text = value;
  shape.text.style = {
    typeface: options.font ?? 'Aptos',
    fontSize: options.size ?? 26, bold: options.bold ?? false,
    color: options.color ?? colors.ink,
    alignment: options.align ?? 'left',
    verticalAlignment: options.vertical ?? 'middle',
    wrap: options.wrap ?? 'none', autoFit: 'none',
    insets: { left: 0, right: 0, top: 0, bottom: 0 },
  };
  return shape;
}

function frame(index) {
  const slide = deck.slides.add();
  slide.background.fill = colors.paper;
  box(slide, 'Linha de rodapé', 76, 821, 1448, 2, colors.rule);
  text(slide, 'Projeto', 'NanaSmart', 76, 838, 230, 28, { size: 20, bold: true, color: colors.muted });
  text(slide, 'Página', String(index).padStart(2, '0'), 1464, 838, 60, 28, {
    size: 19, color: colors.muted, align: 'right',
  });
  return slide;
}

function overview() {
  const slide = frame(1);
  text(slide, 'Título', 'Padrões de projeto no NanaSmart', 76, 95, 1448, 99, { size: 75, bold: true });
  const groups = [creation, structure, behavior];
  groups.forEach((group, i) => {
    const x = 76 + i * 495;
    if (i > 0) box(slide, 'Divisão de categoria', x - 25, 302, 2, 325, colors.rule);
    box(slide, 'Linha de categoria', x, 302, 445, 4, group.color);
    text(slide, 'Categoria', group.title, x, 329, 445, 49, {
      size: 35, bold: true, color: group.color,
    });
    patterns.filter(spec => spec.group === group).forEach((spec, j) => {
      const y = 405 + j * 82;
      const originStart = { Singleton: 151, Composite: 168, Iterator: 121, Observer: 146 }[spec.name];
      text(slide, spec.name, spec.name, x, y, spec.origin ? originStart : 445, 50, {
        size: 34, bold: true,
      });
      if (spec.origin) {
        text(slide, 'Recurso de ' + spec.name, '· ' + spec.origin, x + originStart, y + 3,
          445 - originStart, 46, { size: 24, color: colors.muted });
      }
    });
  });
}

function pythonRuns(line) {
  const runs = [];
  const syntax = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|\b(?:class|def|return|if|not|or|and|import|from|except|None|True|False|continue|break|for|in)\b|@[A-Za-z_]\w*|\b\d+\b)/g;
  let last = 0;
  for (const match of line.matchAll(syntax)) {
    if (match.index > last) runs.push({ run: line.slice(last, match.index) });
    const token = match[0];
    const color = /^['"]/.test(token) ? '#B9E6AD' : /^\d/.test(token) ? '#F3C58D' :
      /^#/.test(token) ? colors.codeMuted : '#AFCFFF';
    runs.push({ run: token, textStyle: { color } });
    last = match.index + token.length;
  }
  if (last < line.length) runs.push({ run: line.slice(last) });
  return [[...runs]];
}

function visibleRows(rows) {
  const columns = 75;
  return rows.flatMap(row => {
    if (row.code.length <= columns) return [row];
    const comma = row.code.lastIndexOf(', ', columns - 1);
    const boundary = comma >= 48 ? comma + 1 : row.code.lastIndexOf(' ', columns);
    if (boundary < 48) throw new Error('Linha de código sem quebra: ' + row.number);
    const indent = row.code.match(/^ */)[0];
    return [
      { ...row, code: row.code.slice(0, boundary) },
      { ...row, number: '↳', code: indent + '    ' + row.code.slice(boundary + 1) },
    ];
  });
}

async function addCode(destination, [file, ranges, emphasis], y, outputName) {
  const lines = (await fs.readFile(path.join(repo, file), 'utf8')).split(/\r?\n/);
  const rows = ranges.flatMap(([first, last], index) => {
    const segment = [];
    if (index > 0 && first !== ranges[index - 1][1] + 1) {
      segment.push({ number: '⋯', code: '', emphasis: false });
    }
    for (let number = first; number <= last; number++) {
      if (lines[number - 1] === undefined) throw new Error(file + ' sem a linha ' + number);
      segment.push({ number, code: lines[number - 1].trimEnd(), emphasis: emphasis.includes(number) });
    }
    return segment;
  });
  const sharedIndent = Math.min(...rows.filter(row => row.code).map(row => row.code.match(/^ */)[0].length));
  const visual = visibleRows(rows.map(row => ({ ...row, code: row.code.slice(sharedIndent) })));
  const width = 916;
  const longestLine = Math.max(...visual.map(row => row.code.length));
  const fontSize = longestLine <= 64 ? 23 : 20;
  const rowHeight = specRowHeight(visual.length, fontSize);
  const height = 58 + visual.length * rowHeight;
  const imageDeck = Presentation.create({ slideSize: { width, height } });
  const slide = imageDeck.slides.add();
  slide.background.fill = colors.code;
  box(slide, 'Fundo do caminho', 0, 0, width, 42, colors.codeHeader);
  const label = ranges.map(([first, last]) => first === last ? first : first + '–' + last).join(', ');
  text(slide, 'Arquivo de código', file + '   ·   ' + label, 21, 0, width - 42, 42,
    { size: 21, color: colors.codeText, font: 'Consolas', bold: true });
  visual.forEach((row, index) => {
    const top = 47 + index * rowHeight;
    if (row.emphasis) box(slide, 'Realce da linha', 1, top, width - 2, rowHeight, colors.highlight);
    text(slide, 'Número da linha', String(row.number), 14, top, 40, rowHeight, {
      size: 18, color: colors.codeMuted, font: 'Consolas', align: 'right',
    });
    if (row.code) {
      text(slide, 'Código da linha', pythonRuns(row.code), 70, top, width - 81, rowHeight,
        { size: fontSize, color: colors.codeText, font: 'Consolas' });
    }
  });
  const png = await imageDeck.export({ slide, format: 'png', scale: 2 });
  const bytes = new Uint8Array(await png.arrayBuffer());
  await fs.writeFile(path.join(work, outputName + '.png'), bytes);
  const alt = file + '\n' + rows.map(row => row.number + ' ' + row.code).join('\n');
  destination.images.add({
    name: file, blob: bytes, contentType: 'image/png', alt, fit: 'contain',
    position: { left: 76, top: y, width, height },
  });
  return y + height;
}

function specRowHeight(rowCount, fontSize) {
  return rowCount <= 6 && fontSize === 23 ? 31 : 28;
}

function paragraph(slide, title, body, y, color) {
  text(slide, title, title, 1040, y, 484, 30, { size: 24, color, bold: true });
  text(slide, 'Explicação de ' + title, body, 1040, y + 36, 484, 105, {
    size: 25, color: colors.body, vertical: 'top', wrap: 'square',
  });
}

async function patternSlide(spec, index) {
  const slide = frame(index);
  box(slide, 'Linha da categoria', 76, 53, 54, 4, spec.group.color);
  text(slide, 'Categoria', spec.group.singular, 76, 67, 1448, 33, {
    size: 25, color: spec.group.color, bold: true,
  });
  text(slide, 'Padrão', spec.name, 76, 109, 1448, 93, { size: 79, bold: true });
  text(slide, 'Código do projeto', 'Código do projeto', 76, 226, 916, 30,
    { size: 24, bold: true, color: spec.group.color });
  let y = 270;
  for (const [i, block] of spec.code.entries()) {
    y = await addCode(slide, block, y, 'code-' + index + '-' + i) + 13;
  }
  if (y > 813) throw new Error('O código ultrapassou o espaço em ' + spec.name);
  box(slide, 'Divisão entre código e uso', 1017, 232, 2, 550, colors.rule);
  paragraph(slide, 'O que faz', spec.purpose, 226, spec.group.color);
  paragraph(slide, 'Onde é usado', spec.feature, 382, spec.group.color);
  box(slide, 'Separador dos arquivos', 1040, 532, 484, 2, colors.rule);
  text(slide, 'Arquivos relacionados', 'Arquivos relacionados', 1040, 551, 484, 30, {
    size: 24, bold: true, color: spec.group.color,
  });
  for (const [i, [file, role]] of spec.files.entries()) {
    const top = 593 + i * 70;
    text(slide, 'Arquivo ' + (i + 1), file, 1040, top, 484, 23,
      { size: 19, bold: true, font: 'Consolas' });
    text(slide, 'Uso do arquivo ' + (i + 1), role, 1040, top + 25, 484, 43,
      { size: 20, color: colors.body, vertical: 'top', wrap: 'square' });
  }
  slide.speakerNotes.text = spec.note;
}

await fs.mkdir(work, { recursive: true });
overview();
for (const [i, pattern] of patterns.entries()) await patternSlide(pattern, i + 2);
await (await PresentationFile.exportPptx(deck)).save(path.join(work, 'candidate.pptx'));
