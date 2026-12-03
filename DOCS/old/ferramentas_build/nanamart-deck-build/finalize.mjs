import path from 'node:path';
import { pathToFileURL } from 'node:url';
const cwd=process.cwd();
const tmp=path.join(cwd,'.nanamart-deck-build');
const dir=process.env.NANASMART_SKILL;
const guards=path.join(dir,'container_tools');
const {finalizePresentation}=await import(pathToFileURL(path.join(guards,'artifact_tool_utils.mjs')).href);
const result=await finalizePresentation({
 workspaceDir:cwd,
 candidatePath:path.join(tmp,'candidate.pptx'),
 finalPath:path.join(tmp,'out','NanaSmart_Padroes_Paginas_Funcoes_v3.pptx'),
 pythonExecutable:process.env.CODEX_PRIMARY_RUNTIME_PYTHON,
 integrityValidatorPath:path.join(guards,'inspect_presentation_package_integrity.py'),
 layoutValidatorPath:path.join(guards,'inspect_presentation_layout_geometry.py'),
 layoutArgs:['--expected-slide-size-emu','15240000,8572500','--validate-heading-fit'],
 explicitTotalSlideCount:12,
 fontPolicy:{basis:'design',families:['Aptos']},
 verifyArtifactToolImport:true,
 receiptPath:path.join(tmp,'validation.json')
});
console.log(JSON.stringify(result));


