// Teste da migração raiz → orgs/interkicks no emulador (como e2e-empresas.cjs).
const { chromium } = require('playwright');
const P = 'interkicks-teste', SITE = 'http://127.0.0.1:8123/';
const FS = `http://127.0.0.1:8085/v1/projects/${P}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
const val = (v) => typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) };
async function put(path, obj) { const fields = {}; for (const k in obj) fields[k] = val(obj[k]);
  const r = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields }) }); if (!r.ok) throw new Error(path + await r.text()); }
async function get(path) { const r = await fetch(`${FS}/${path}`, { headers: H }); return r.ok ? (await r.json()).fields : null; }
async function contar(path) { const r = await fetch(`${FS}/${path}?pageSize=300`, { headers: H }); return ((await r.json()).documents || []).length; }
const ok = (n, c) => console.log((c ? 'OK  ' : 'FAIL') + ' ' + n);
(async () => {
  await put('turmas/t1', { nome: 'Time Raiz', fechado: false });
  await put('turmas/t1/privado/acesso', { senha: 'raiz123', representanteTelefone: '11988887777' });
  for (let i = 0; i < 5; i++) await put(`turmas/t1/alunos/a${i}`, { nome: 'Aluno ' + i, tamanho: 'M', excluido: false });
  await put('turmas/t1/sessoes/xx', { senha: 'raiz123' });
  await put('turmas/t2', { nome: 'Time Dois', fechado: false });
  await put('clientes/c1', { nome: 'Colégio' });
  await put('config/geral', { tituloEvento: 'Interclasse' });
  await put('config/tamanhos', { x: 1 });
  await put('precos/time_t1', { temPreco: true });
  await put('producao/l1', { nome: 'Leva 1' });
  await put('producao/l1/itens/i1', { nome: 'Item' });
  await put('movimentacoes/m1', { valor: 10 });
  await put('membros/uidAdm', { email: 'adm@x.com', papel: 'admin' });
  await put('convites/novo@x.com', { papel: 'producao' });
  await put('creditosIa/raiz', { saldo: 42 });
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email: 'rafaelnf93@gmail.com', password: 'master123', returnSecureToken: true }) });
  const b = await chromium.launch(); const p = await b.newPage();
  const erros = []; p.on('pageerror', e => erros.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto(SITE + 'admin.html?ambiente=emulador&orgs=0');
  await p.fill('#emailAdmin', 'rafaelnf93@gmail.com'); await p.fill('#senhaAdmin', 'master123');
  await p.click('#formLogin button[type=submit]'); await p.waitForURL(/superadmin/, { timeout: 20000 });
  await p.goto(SITE + 'superadmin.html?ambiente=emulador&orgs=0'); await p.waitForTimeout(3000);
  ok('modo raiz: master vê Time Raiz', (await p.textContent('body')).includes('Time Raiz'));
  await p.click('.aba[data-aba="config"]');
  ok('card de migração visível', await p.isVisible('#cardMigracaoOrgs'));
  await p.click('#btnMigrarOrgs');
  await p.waitForFunction(() => /Pronto|falha/.test(document.querySelector('#relatorioMigracao').textContent), null, { timeout: 60000 });
  const rel = await p.textContent('#relatorioMigracao'); console.log(rel);
  ok('relatório diz Pronto', rel.includes('Pronto'));
  ok('alunos copiados (5)', await contar('orgs/interkicks/turmas/t1/alunos') === 5);
  ok('privado copiado', (await get('orgs/interkicks/turmas/t1/privado/acesso') || {}).senha?.stringValue === 'raiz123');
  ok('sessoes NÃO copiadas', await contar('orgs/interkicks/turmas/t1/sessoes') === 0);
  ok('itens da leva copiados', await contar('orgs/interkicks/producao/l1/itens') === 1);
  ok('membro na empresa', (await get('orgs/interkicks/membros/uidAdm') || {}).papel?.stringValue === 'admin');
  ok('usuario aponta para a empresa', (await get('usuarios/uidAdm') || {}).org?.stringValue === 'interkicks');
  ok('convite ganhou org', (await get('convites/novo@x.com') || {}).org?.stringValue === 'interkicks');
  ok('créditos copiados', (await get('creditosIa/interkicks') || {}).saldo?.integerValue === '42');
  ok('raiz intacta', (await get('turmas/t1')) && await contar('turmas/t1/alunos') === 5);
  // roda de novo (idempotente)
  await p.click('#btnMigrarOrgs');
  await p.waitForFunction(() => (document.querySelector('#relatorioMigracao').textContent.match(/Pronto/g) || []).length >= 1 && !document.querySelector('#btnMigrarOrgs').disabled, null, { timeout: 60000 });
  ok('segunda rodada também Pronto', (await p.textContent('#relatorioMigracao')).includes('Pronto'));
  // modo orgs ligado: painel e página pública leem a empresa
  await p.goto(SITE + 'superadmin.html?ambiente=emulador'); await p.waitForTimeout(3000);
  ok('modo orgs: master vê Time Raiz na empresa', (await p.textContent('body')).includes('Time Raiz'));
  await p.click('.aba[data-aba="config"]');
  ok('modo orgs: card de migração some', !(await p.isVisible('#cardMigracaoOrgs')));
  const p3 = await (await b.newContext()).newPage(); p3.on('pageerror', e => erros.push(e.message));
  await p3.goto(SITE + 'time.html?id=t1&ambiente=emulador'); await p3.waitForTimeout(3000);
  ok('link antigo abre o time migrado com alunos', (await p3.textContent('body')).includes('Aluno 3'));
  await p3.click('#btnEngrenagem'); await p3.waitForTimeout(300);
  await p3.fill('#senhaTime', 'raiz123'); await p3.click('#formSenhaForm button[type=submit]'); await p3.waitForTimeout(1500);
  ok('senha antiga funciona na empresa', await p3.evaluate(() => sessionStorage.getItem('desbloqueado-t1') === '1'));
  console.log('erros de página:', erros.length ? erros : 'nenhum');
  await b.close();
})().catch(e => { console.error('ERRO', e); process.exit(1); });
