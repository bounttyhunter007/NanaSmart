import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const work = path.join(repo, '.nanamart-deck-build', 'v5');
const runtime = process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES;
const { Presentation, PresentationFile } = await import(
  pathToFileURL(path.join(runtime, '@oai', 'artifact-tool', 'dist', 'artifact_tool.mjs')).href
);

import { creation, structure, behavior, patterns } from './v5-content.mjs';

const colors = {
  paper: '#F8FAFC', ink: '#16263B', body: '#314358', muted: '#52647B',
  rule: '#D7E0E8', code: '#162337', codeHeader: '#233449',
  codeText: '#F2F5FA', codeMuted: '#ADBDD1', highlight: '#263B54',
};
const deck = Presentation.create({ slideSize: { width: 1600, height: 900 } });
const noLine = { fill: 'none', width: 0 };
const pythonStdlib = execFileSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON,
  ['-c', 'import sysconfig; print(sysconfig.get_path("stdlib"))'], { encoding: 'utf8' }).trim();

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
  box(slide, 'Linha de rodapé', 76, 845, 1448, 2, colors.rule);
  text(slide, 'Projeto', 'NanaSmart', 76, 855, 230, 28, { size: 20, bold: true, color: colors.muted });
  text(slide, 'Página', String(index).padStart(2, '0'), 1464, 855, 60, 28, {
    size: 19, color: colors.muted, align: 'right',
  });
  return slide;
}

function overview() {
  const slide = frame(1);
  text(slide, 'Título', 'Padrões de projeto no NanaSmart', 76, 95, 1448, 99, { size: 75, bold: true });
  text(slide, 'Resumo do NanaSmart',
    'O NanaSmart acompanha sensores de equipamentos, gera alertas e organiza ordens de manutenção.',
    76, 204, 1448, 49, { size: 33, color: colors.body });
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

async function addCode(destination, [file, ranges, emphasis, source], y, outputName) {
  const filePath = source?.pythonStdlib ? path.join(pythonStdlib, source.pythonStdlib) : path.join(repo, file);
  const lines = (await fs.readFile(filePath, 'utf8')).split(/\r?\n/);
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
  const fontSize = longestLine <= 64 ? 21 : 19.5;
  const rowHeight = 23;
  const height = 43 + visual.length * rowHeight;
  const imageDeck = Presentation.create({ slideSize: { width, height } });
  const slide = imageDeck.slides.add();
  slide.background.fill = colors.code;
  box(slide, 'Fundo do caminho', 0, 0, width, 36, colors.codeHeader);
  const label = ranges.map(([first, last]) => first === last ? first : first + '–' + last).join(', ');
  text(slide, 'Arquivo de código', file + '   ·   ' + label, 21, 0, width - 42, 36,
    { size: 19, color: colors.codeText, font: 'Consolas', bold: true });
  visual.forEach((row, index) => {
    if (row.emphasis) {
      box(slide, 'Realce da linha', 1, 38 + index * rowHeight, width - 2, rowHeight, colors.highlight);
    }
  });
  visual.forEach((row, index) => {
    const top = 38 + index * rowHeight;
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

function paragraph(slide, title, body, y, color) {
  text(slide, title, title, 1030, y, 494, 29, { size: 24, color, bold: true });
  text(slide, 'Explicação de ' + title, body, 1030, y + 34, 494, 108, {
    size: 23, color: colors.body, vertical: 'top', wrap: 'square',
  });
}

async function patternSlide(spec, index) {
  const slide = frame(index);
  box(slide, 'Linha da categoria', 76, 36, 54, 4, spec.group.color);
  text(slide, 'Categoria', spec.group.singular, 76, 49, 1448, 32, {
    size: 25, color: spec.group.color, bold: true,
  });
  text(slide, 'Padrão', spec.name, 76, 85, 1448, 84, { size: 74, bold: true });
  box(slide, 'Fundo do caminho na tela', 76, 181, 1448, 75, '#ECF1F6');
  box(slide, 'Marca do caminho na tela', 76, 181, 4, 75, spec.group.color);
  text(slide, 'Onde é usado', spec.where, 95, 188, 1410, 31,
    { size: 25, bold: true, color: spec.group.color });
  text(slide, 'Exemplo de uso', spec.lead, 95, 222, 1410, 25,
    { size: 23, color: colors.body });
  text(slide, 'Código', 'Código', 76, 266, 916, 29, { size: 23, bold: true, color: spec.group.color });
  let y = 298;
  for (const [i, block] of spec.code.entries()) {
    y = await addCode(slide, block, y, 'code-' + index + '-' + i) + 8;
  }
  if (y > 748) throw new Error('O código ultrapassou o espaço em ' + spec.name + ': ' + y);
  box(slide, 'Divisão entre código e uso', 1009, 270, 2, 464, colors.rule);
  const stepOffset = spec.steps.length === 3 ? 141 : 164;
  spec.steps.forEach(([title, body], i) => {
    paragraph(slide, title, body, 301 + i * stepOffset, spec.group.color);
  });
  box(slide, 'Separador dos arquivos', 76, 746, 1448, 2, colors.rule);
  text(slide, 'Arquivos relacionados', 'Arquivos relacionados', 76, 754, 1448, 27, {
    size: 21, bold: true, color: spec.group.color,
  });
  for (const [i, [file, role]] of spec.files.entries()) {
    const left = 76 + i * 495;
    text(slide, 'Arquivo ' + (i + 1), file, left, 786, 460, 22,
      { size: 17.5, bold: true, font: 'Consolas' });
    text(slide, 'Uso do arquivo ' + (i + 1), role, left, 810, 460, 22,
      { size: 18.5, color: colors.body, vertical: 'top' });
  }
  slide.speakerNotes.text = spec.note;
}

await fs.mkdir(work, { recursive: true });
overview();
for (const [i, pattern] of patterns.entries()) await patternSlide(pattern, i + 2);
await (await PresentationFile.exportPptx(deck)).save(path.join(work, 'candidate.pptx'));

