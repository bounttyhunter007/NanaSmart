import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = process.cwd();
const work = path.join(base, '.nanamart-deck-build');
const runtime = process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES;
const { Presentation, PresentationFile } = await import(pathToFileURL(path.join(runtime, '@oai', 'artifact-tool', 'dist', 'artifact_tool.mjs')).href);
const data = JSON.parse((await fs.readFile(path.join(work, 'content.json'), 'utf8')).replace(/^\uFEFF/, ''));
const C = {
  paper:'#FAFCFC', white:'#FFFFFF', ink:'#17333D', body:'#294B54', mute:'#4D6971',
  teal:'#006C69', pale:'#E7F3F1', rule:'#CFDFDF', accent:'#B6782B',
  blue:'#22528D', green:'#246655', faint:'#F2F7F7', slate:'#71878B'
};
const deck = Presentation.create({slideSize:{width:1600,height:900}});
const bodyFont = 'Aptos';
const codeFont = 'Consolas';
const absentLine = {fill:'none',width:0};
const sequences = ['builder','factory','adapter','observer','singleton','composite','iterator','facade','strategy','template'];
const noteCommit = process.env.NANASMART_SOURCE_SHA;
const codeAudit = {};

function rect(slide,x,y,w,h,color,name) {
  return slide.shapes.add({name, geometry:'rect',position:{left:x,top:y,width:w,height:h},fill:color,line:absentLine});
}
function words(slide, name, value, x, y, w, h, options={}) {
  const shape = slide.shapes.add({name,geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:absentLine});
  shape.text = value;
  shape.text.style = {typeface:options.font ?? bodyFont, fontFamily:options.font ?? bodyFont,
    fontSize:options.size ?? 25, color:options.color ?? C.ink, bold:options.bold ?? false,
    alignment:options.align ?? 'left', verticalAlignment:options.vertical ?? 'middle', autoFit:'none', wrap:options.wrap ?? 'none',
    insets:{top:0,bottom:0,left:0,right:0}};
  return shape;
}
function addImage(slide, file, x,y,w,h,alt) {
  return fs.readFile(file).then(buffer=>slide.images.add({blob:new Uint8Array(buffer),contentType:'image/png',
    alt,fit:'contain',position:{left:x,top:y,width:w,height:h}}));
}
function footer(slide,num) {
  rect(slide,72,828,1456,1,C.rule,'Filete inferior');
  words(slide,'Projeto','NANASMART   /   PROJETO INTERDISCIPLINAR',72,846,900,23,{size:17,bold:true,color:C.mute});
  words(slide,'Página',String(num).padStart(2,'0'),1450,846,78,23,{size:18,color:C.mute,align:'right'});
}
function frame(eyebrow,title,subtitle,num) {
  const slide=deck.slides.add();
  slide.background.fill=C.paper;
  rect(slide,72,39,43,5,C.teal,'Filete superior');
  words(slide,'Origem',eyebrow.toLocaleUpperCase('pt-BR'),72,58,1456,24,{size:19,bold:true,color:C.teal});
  words(slide,'Título',title,72,96,1456,66,{size:62,bold:true});
  words(slide,'Resumo',subtitle,72,172,1456,44,{size:33,color:C.body});
  footer(slide,num);
  return slide;
}
function note(slide,value) {
  slide.speakerNotes.text=value;
}
function codeRangeLabel(ranges) {
  return ranges.map(([first,last])=>first===last?String(first):first+'–'+last).join(', ');
}
async function sourcePart(file, ranges, picked) {
  const original=(await fs.readFile(path.join(base,file),'utf8')).split(/\r?\n/);
  const flat=[];
  for (const [idx,[first,last]] of ranges.entries()) {
    if (idx>0 && first!==ranges[idx-1][1]+1) flat.push({mark:'⋯',highlight:false,text:''});
    for(let num=first;num<=last;num++) {
      if(original[num-1]===undefined) throw new Error(file+' '+num+' outside source');
      flat.push({mark:String(num),highlight:picked.includes(num),text:original[num-1].trimEnd()});
    }
  }
  const minIndent=Math.min(...flat.filter(row=>row.text.trim()).map(row=>row.text.match(/^ */)[0].length));
  for(const row of flat) if(row.text) row.text=row.text.slice(minIndent);
  return {file,ranges,flat};
}
function pythonRuns(line) {
  const bits=[];
  const syntax=/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|\b(?:class|def|return|if|not|or|and|import|from|except|raise|continue|break|True|False|None)\b|@[A-Za-z_]\w*|\b\d+\b)/g;
  let at=0;
  for(const match of line.matchAll(syntax)) {
    if(match.index>at) bits.push({run:line.slice(at,match.index)});
    const t=match[0];
    const color=t[0]==="'"||t[0]==='"'?C.green:t[0]==='#'?C.mute:/^\d/.test(t)?'#825312':C.blue;
    bits.push({run:t,textStyle:{color,bold:t[0]==='@'}});
    at=match.index+t.length;
  }
  if(at<line.length) bits.push({run:line.slice(at)});
  return bits;
}
async function codeShot(part, id) {
  const width=948;
  const rowHeight=27;
  const visualRows=part.flat.flatMap(row=>{
    if(row.text.length<=82) return [row];
    const comma=row.text.lastIndexOf(', ',69);
    const cut=comma>=45?comma+1:row.text.lastIndexOf(' ',69);
    if(cut<40) return [row];
    const indent=row.text.match(/^ */)[0]+'    ';
    return [{...row,text:row.text.slice(0,cut)},{...row,mark:'↳',text:indent+row.text.slice(cut).trimStart()}];
  });
  const height=43+visualRows.length*rowHeight+12;
  const scratch=Presentation.create({slideSize:{width,height}});
  const slide=scratch.slides.add();
  slide.background.fill=C.white;
  rect(slide,0,0,width,41,C.pale,'Cabeçalho do arquivo');
  rect(slide,0,41,width,1,C.rule,'Linha de separação');
  rect(slide,0,42,1,height-42,C.rule,'Contorno esquerdo');
  rect(slide,width-1,42,1,height-42,C.rule,'Contorno direito');
  rect(slide,0,height-1,width,1,C.rule,'Contorno inferior');
  words(slide,'Arquivo',part.file+'  ·  '+codeRangeLabel(part.ranges),19,3,width-38,35,
    {font:codeFont,size:21,bold:true,color:C.teal});
  let top=46;
  for (const row of visualRows) {
    if(row.highlight) {
      rect(slide,1,top,width-2,rowHeight,C.faint,'Realce '+row.mark);
      rect(slide,1,top,4,rowHeight,C.teal,'Marca '+row.mark);
    }
    words(slide,'Linha '+row.mark,row.mark,15,top,42,rowHeight,{font:codeFont,size:18,color:C.mute,align:'right'});
    if(row.text) {
      const runSize=Math.min(24,Math.floor((width-91)/(row.text.length*0.557)));
      if(runSize<19) throw new Error('Linha extensa: '+part.file+' '+row.mark+' '+row.text.length);
      const shape=words(slide,'Código '+row.mark,[[...pythonRuns(row.text)]],73,top,width-86,rowHeight,
       {font:codeFont,size:runSize,color:C.ink});
    }
    top+=rowHeight;
  }
  const png=await scratch.export({slide,format:'png',scale:1.5});
  const out=path.join(work,'code-'+id+'.png');
  await fs.writeFile(out,new Uint8Array(await png.arrayBuffer()));
  return {out,width,height,alt:part.file+' linhas '+codeRangeLabel(part.ranges)+'\n'+part.flat.map(l=>l.mark+' '+l.text).join('\n')};
}
async function codeProof(slide,spec,id) {
  let y=243;
  const parts=[];
  for(const [index,[file,ranges,picked]] of spec.proof.entries()) {
    const part=await sourcePart(file,ranges,picked);
    const graphic=await codeShot(part,id+'-'+index);
    await addImage(slide,graphic.out,72,y,graphic.width,graphic.height,graphic.alt);
    y+=graphic.height+12;
    parts.push(part);
  }
  if(y>695) throw new Error('Código ultrapassou o espaço reservado: '+id+' '+y);
  codeAudit[id]=parts;
  return y;
}
function block(slide,n,heading,description,y) {
  words(slide,'Passo '+n,String(n).padStart(2,'0'),1067,y,42,29,{size:20,bold:true,color:C.teal});
  words(slide,'Título do passo '+n,heading,1119,y,409,33,{size:27,bold:true,wrap:'none'});
  words(slide,'Explicação do passo '+n,description,1119,y+39,409,77,{size:23,color:C.body,wrap:'square',vertical:'top'});
}
function supportingFiles(slide, spec, y) {
  words(slide,'Como localizar no repositório','ARQUIVOS RELACIONADOS',72,y,948,22,{size:17,bold:true,color:C.teal});
  for(const [index,[file,detail]] of spec.paths.entries()) {
    words(slide,'Arquivo relacionado '+(index+1),file+'  ·  '+detail,72,y+27+index*29,948,28,{size:20,color:C.body});
  }
}
async function pattern(key,n) {
 const spec=data[key];
 const slide=frame(spec.origin,spec.title,spec.lead,n);
 const endProof=await codeProof(slide,spec,key);
 supportingFiles(slide,spec,Math.max(530,endProof+17));
 rect(slide,1045,243,1,555,C.rule,'Divisão entre código e explicação');
 for(const [i,[heading,explanation]] of spec.steps.entries()) block(slide,i+1,heading,explanation,244+i*122);
 rect(slide,1067,616,461,1,C.rule,'Separação da demonstração');
 words(slide,'Contexto de demonstração','NA TELA',1067,639,461,25,{size:18,bold:true,color:C.teal});
 words(slide,'Ação na interface',spec.demo,1067,676,461,104,{size:23,color:C.body,wrap:'square',vertical:'top'});
 const codeNotes=codeAudit[key].map(part=>part.file+' · '+codeRangeLabel(part.ranges)+'\n'+part.flat.map(l=>l.mark+' '+l.text).join('\n')).join('\n\n');
 const files=spec.paths.map(([file,detail])=>file+' · '+detail).join('\n');
 note(slide,spec.notes+'\n\nArquivos para abrir na demonstração\n'+files+'\n\nTrechos de código do slide\n'+codeNotes+'\n\nRevisão do repositório: '+noteCommit+'.');
}

const intro=frame('NanaSmart · arquitetura do backend','Padrões de projeto no NanaSmart',
 '10 usos identificados entre 12 padrões avaliados. Sete exemplos no roteiro principal.',1);
rect(intro,72,260,1456,1,C.rule,'Início do resumo');
const groups=[
 ['4','Com código do NanaSmart','Builder, Factory Method, Adapter e Observer','Observer usa os sinais do Django e o receptor do projeto.'],
 ['3','Com recursos do Python e do Django','Singleton por nome, Composite e Iterator','O NanaSmart usa os recursos oferecidos pela linguagem e pelo ORM.'],
 ['3','Para perguntas da banca','Facade, Strategy e Template Method','Os três têm exemplos de código no apêndice.']
];
for(const [i,[count,heading,list,context]] of groups.entries()){
 const y=279+i*162;
 words(intro,'Quantidade '+i,count,72,y,105,101,{size:88,bold:true,color:C.teal});
 words(intro,'Grupo '+i,heading,195,y+1,1250,37,{size:31,bold:true});
 words(intro,'Padrões '+i,list,195,y+46,1290,43,{size:36,color:C.ink});
 words(intro,'Escopo '+i,context,195,y+100,1280,29,{size:23,color:C.mute});
 rect(intro,72,y+142,1456,1,C.rule,'Separador do grupo '+i);
}
note(intro,'Abertura (25 s). “Revisamos 12 padrões. Encontramos dez exemplos de uso no backend, sete com participação do nosso código e três aproveitando Python e Django. Vou mostrar quatro exemplos ligados a ações do NanaSmart e depois três recursos que o projeto reaproveita. Os demais ficam no apêndice para perguntas.” Os dez são Builder, Factory Method, Adapter, Facade, Observer, Strategy, Template Method, Singleton por nome, Composite e Iterator. Abstract Factory e Decorator GoF foram avaliados. A contagem usa Singleton no sentido de instância compartilhada por nome dentro do processo. O roteiro principal pode ser apresentado em cerca de cinco minutos, sem contar demonstração ao vivo.\n\nReferência do levantamento: DOCS/docs_padroes_projeto/Verificacao_Padroes.md. Evidências conferidas no código da revisão '+noteCommit+'.');

for(const [i,key] of sequences.slice(0,7).entries()) await pattern(key,i+2);

const decision=frame('Conclusão','Onde o projeto pode ser simplificado',
 'A complexidade se justifica quando a camada resolve um problema concreto.',9);
rect(decision,72,244,1456,1,C.rule,'Início dos critérios');
const outcomes=[
 ['Manter onde há benefício','Adapter isola o SDK. Template Method reaproveita o fluxo da IA. Builder separa receitas e formatação. Observer centraliza a reação às leituras.'],
 ['Enxugar camadas com pouca lógica','Facade pode virar uma função. Strategy pode usar permissões mais diretas. O mapa de exportadores pode dispensar os criadores se eles só instanciarem classes.'],
 ['Reaproveitar Python e Django','Singleton por nome, Composite e Iterator vêm da infraestrutura já usada pelo NanaSmart.'],
 ['Dispensar dois padrões avaliados','Abstract Factory exige famílias de produtos. Decorator GoF envolve objetos encadeados. A exportação cria um gerador por vez e @receiver registra uma função.']
];
for(const [i,[heading,description]] of outcomes.entries()){
 const y=252+i*133;
 words(decision,'Decisão '+i,heading,72,y+11,505,83,{size:31,bold:true,wrap:'square'});
 words(decision,'Motivo '+i,description,593,y+9,915,90,{size:28,color:C.body,wrap:'square'});
 rect(decision,72,y+120,1456,1,C.rule,'Separador da decisão '+i);
}
note(decision,'Fechamento (40 s). “Usamos os padrões onde eles ajudam a localizar uma responsabilidade. Por exemplo, o Adapter concentra as particularidades do Gemini. Se quisermos reduzir camadas, a fachada e as políticas fixas são candidatas. Na exportação, já temos um mapa de formatos. Podemos dispensar os criadores se eles só chamarem os construtores.” Termine aqui a apresentação principal. Os próximos três slides respondem perguntas sobre os padrões menos centrais no roteiro. Todas as propostas de simplificação são possibilidades de refatoração. A análise considerou o backend como existe nesta revisão.\n\nEvidências dos padrões dispensados. exportacao/utils/exporter_factory.py:15–20 mostra a criação de um exportador por chamada. telemetria/signals.py:9 mostra o decorador Python que registra a função receptora.');

for(const [i,key] of sequences.slice(7).entries()) await pattern(key,i+10);

await fs.writeFile(path.join(work,'code-audit.json'),JSON.stringify(codeAudit,null,2));
await (await PresentationFile.exportPptx(deck)).save(path.join(work,'candidate.pptx'));



