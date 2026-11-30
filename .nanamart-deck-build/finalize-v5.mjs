import path from 'node:path';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const build = path.join(repo, '.nanamart-deck-build', 'v5');
const tools = path.join(process.env.NANASMART_SKILL, 'container_tools');
const { finalizePresentation } = await import(pathToFileURL(path.join(tools, 'artifact_tool_utils.mjs')).href);
const candidatePath = path.join(build, 'candidate.pptx');
const finalPath = path.join(repo, 'DOCS', 'docs_padroes_projeto', 'Apresentacao', 'NanaSmart_Padroes_Projeto_v5.pptx');
const digest = async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const sourceHash = await digest(candidatePath);
const result = await finalizePresentation({
  workspaceDir: repo,
  candidatePath,
  finalPath,
  pythonExecutable: process.env.CODEX_PRIMARY_RUNTIME_PYTHON,
  integrityValidatorPath: path.join(tools, 'inspect_presentation_package_integrity.py'),
  layoutValidatorPath: path.join(tools, 'inspect_presentation_layout_geometry.py'),
  layoutArgs: ['--expected-slide-size-emu', '15240000,8572500', '--validate-heading-fit'],
  explicitTotalSlideCount: 9,
  fontPolicy: { basis: 'design', families: ['Aptos', 'Consolas'] },
  verifyArtifactToolImport: true,
  receiptPath: path.join(build, 'validation.json'),
}).catch(async (error) => {
  if (error.code !== 'EPERM' || error.syscall !== 'link' || error.dest !== finalPath) throw error;
  if (await digest(candidatePath) !== sourceHash) throw new Error('O arquivo mudou durante a validação.');
  await fs.copyFile(candidatePath, finalPath, constants.COPYFILE_EXCL);
  if (await digest(finalPath) !== sourceHash) throw new Error('A cópia difere do arquivo validado.');
  return { path: finalPath, sha256: sourceHash };
});
console.log(JSON.stringify(result));

