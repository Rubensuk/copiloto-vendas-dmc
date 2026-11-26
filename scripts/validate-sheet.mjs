// Validador de integridade: compara TODAS as linhas das planilhas de origem com o CSV gerado pela API.
// Uso (precisa de internet):  node scripts/validate-sheet.mjs
// Sai com código 1 se encontrar qualquer divergência.
import Papa from 'papaparse';
import handler from '../api/sheet.js';

const URL_PORTF = 'https://docs.google.com/spreadsheets/d/1IHbnIjofO3ozVBrywfb4bzGUsktE3Fu0/export?format=csv&gid=378465162';
const URL_EXEC = 'https://docs.google.com/spreadsheets/d/1xiDaCjqnlurP-YKXH3RYohyVL-bT1G3K/export?format=csv&gid=1748584987';

const HE = ['SPT 600','STL 600','STL PG 600','BUD 600','COR 600','ORI 600','OUTROS 600','COR LN','STL LN','STL PG LN','SPT LN','MIC LN','OUTROS LN','BUD LN','BUD LN ZERO','COR LN ZERO','OUTROS LN ZERO'];
const CORE = ['AP 600','BC 600','BUD 600','ORI 600','SK 600','SPT 600','STL 600','STL PG 600','OUTROS 600','AP 300','BC 300','BUD 300','ORI 300','SK 300','OUTROS 300','AP 1000','BC 1000','BUD 1000','ORI 1000','SK 1000','OUTROS 1000'];
const EXEC_FIELDS = ['PTs','COOLERS','MAT TRADE','DIG COUP','VISITAÇÃO','QTDE VISITAS','COMPR','CERV (TEND)','HE (TEND)','META TASK','REAL TASK','POSSUI TASK'];

const norm = v => String(v ?? '').trim().replace(/^["']|["']$/g, '').replace(/\.0+$/, '');
const parse = async url => Papa.parse(await (await fetch(url)).text(), { header: true, skipEmptyLines: true });

const [portf, exec] = await Promise.all([parse(URL_PORTF), parse(URL_EXEC)]);
let body = '';
const res = { setHeader() {}, status() { return this; }, send(b) { body = b; }, json(b) { body = JSON.stringify(b); } };
await handler({ query: {}, headers: {} }, res);
const api = Papa.parse(body, { header: true, skipEmptyLines: true });

// Oráculo independente: usa a renomeação nativa do Papa (nome duplicado => "_1" é o bloco CORE).
const pf = portf.meta.fields;
const coreHeader = n => (pf.includes(`${n}_1`) ? `${n}_1` : n);
const heHeader = n => n;

const errors = [];
const apiByKey = new Map(api.data.map(r => [norm(r['CHAVE PDV']), r]));
const execKeys = new Set(exec.data.map(r => norm(r['CHAVE PDV'])));

// 1) Todo PDV da planilha de Execução (base mestre) deve existir na API
for (const r of exec.data) {
  const k = norm(r['CHAVE PDV']);
  if (!k) continue;
  const a = apiByKey.get(k);
  if (!a) { errors.push(`PDV ausente na API: ${r['NOME PDV']} (${k})`); continue; }
  for (const f of EXEC_FIELDS) {
    const src = norm(r[f]);
    if (src !== '' && norm(a[f]) !== src) errors.push(`${r['NOME PDV']} | ${f}: planilha=${src} app=${norm(a[f])}`);
  }
}
// 2) Mix de portfólio: cada SKU da planilha deve estar na coluna certa da API
let checked = 0;
for (const r of portf.data) {
  const k = norm(r['CHAVE PDV']);
  const a = apiByKey.get(k);
  if (!a) { errors.push(`PDV do Portfólio ausente na API: ${r['NOME PDV']} (${k})`); continue; }
  checked++;
  for (const n of CORE) {
    const src = norm(r[coreHeader(n)]);
    if (norm(a[`CORE_${n}`]) !== src) errors.push(`${r['NOME PDV']} | CORE_${n}: planilha=${src || '(vazio)'} app=${norm(a[`CORE_${n}`]) || '(vazio)'}`);
  }
  for (const n of HE) {
    const src = norm(r[heHeader(n)]);
    if (norm(a[`HE_${n}`]) !== src) errors.push(`${r['NOME PDV']} | HE_${n}: planilha=${src || '(vazio)'} app=${norm(a[`HE_${n}`]) || '(vazio)'}`);
  }
}
// 3) PDVs só no Portfólio (sem Execução) — apenas aviso
const soPortf = portf.data.filter(r => !execKeys.has(norm(r['CHAVE PDV'])));

console.log(`Execução: ${exec.data.length} PDVs | Portfólio: ${portf.data.length} PDVs | API: ${api.data.length} PDVs | Mix conferidos: ${checked}`);
if (soPortf.length) console.log(`AVISO: ${soPortf.length} PDV(s) só no Portfólio: ${soPortf.map(r => r['NOME PDV']).join(', ')}`);
if (errors.length) {
  console.error(`\nFALHA: ${errors.length} divergência(s):`);
  errors.slice(0, 60).forEach(e => console.error(' - ' + e));
  process.exit(1);
}
console.log('OK: todos os PDVs batem com as planilhas.');
