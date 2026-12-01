// Teste de ponta a ponta das empresas (orgs) no emulador do Firebase.
// Antes: sirva a raiz do repositório em http://127.0.0.1:8123 (python3 -m http.server 8123)
// e copie ../../firestore.rules para esta pasta. Depois: npm run e2e
const { chromium } = require('playwright');
const P = 'interkicks-teste', SITE = 'http://127.0.0.1:8123/';
const FS = `http://127.0.0.1:8085/v1/projects/${P}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
const val = (v) => typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) };
async function put(path, obj) {
  const fields = {}; for (const k in obj) fields[k] = val(obj[k]);
  const r = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(path + ' ' + await r.text());
}
async function signUp(email, senha) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email, password: senha, returnSecureToken: true }) });
  return r.json();
}
async function verificar(email) {
  const r = await fetch(`${AUTH}/emulator/v1/projects/${P}/oobCodes`); const { oobCodes } = await r.json();
  const c = oobCodes.filter(o => o.email === email && o.requestType === 'VERIFY_EMAIL').pop();
  if (!c) throw new Error('sem código de verificação para ' + email);
  await fetch(c.oobLink);
}
const ok = (n, c) => console.log((c ? 'OK  ' : 'FAIL') + ' ' + n);
(async () => {
  await put('orgs/interkicks', { nome: 'Interkicks' });
  await put('orgs/interkicks/turmas/ti', { nome: 'Time Interkicks', fechado: false });
  await put('orgs/interkicks/turmas/ti/privado/acesso', { senha: 'senha-i', representanteTelefone: '11999990000' });
  await put('orgs/interkicks/turmas/ti/alunos/a1', { nome: 'Aluno Interkicks', tamanho: 'M', excluido: false });
  await signUp('rafaelnf93@gmail.com', 'master123');
  const b = await chromium.launch(); const ctx = await b.newContext(); const p = await ctx.newPage();
  const erros = []; p.on('pageerror', e => erros.push(e.message));
  // 1) Master entra e cria a empresa B com convite
  await p.goto(SITE + 'admin.html?ambiente=emulador');
  await p.fill('#emailAdmin', 'rafaelnf93@gmail.com'); await p.fill('#senhaAdmin', 'master123');
  await p.click('#formLogin button[type=submit]');
  await p.waitForURL(/superadmin/, { timeout: 20000 });
  await p.waitForTimeout(3000);
  ok('master vê o time da Interkicks', (await p.textContent('body')).includes('Time Interkicks'));
  await p.click('.aba[data-aba="config"]');
  ok('master vê o card Empresas', await p.isVisible('#cardEmpresas'));
  await p.fill('#nomeNovaEmpresa', 'Confecção B'); await p.fill('#emailDonoEmpresa', 'dono@b.com');
  await p.click('#formNovaEmpresa button[type=submit]'); await p.waitForTimeout(2000);
  ok('empresa criada: ' + (await p.textContent('#msgEmpresas')).slice(0, 60), (await p.textContent('#msgEmpresas')).includes('confeccao-b'));
  await p.click('.aba[data-aba="inicial"]');
  // senha migrou para o privado: o painel mostra o WhatsApp do representante
  await p.goto(SITE + 'superadmin.html#time=ti&aba=config'); await p.waitForTimeout(3000);
  ok('painel lê o privado do time (WhatsApp)', (await p.inputValue('[data-campo="representanteTelefone"]').catch(() => '')) === '11999990000');
  await p.click('#btnSairAdmin').catch(() => {}); await p.waitForTimeout(1000);
  // 2) Dono da B cria a conta, confirma e entra: vê só a B
  const p2 = await (await b.newContext()).newPage(); p2.on('pageerror', e => erros.push(e.message));
  await p2.goto(SITE + 'admin.html?ambiente=emulador');
  await p2.fill('#emailAdmin', 'dono@b.com'); await p2.fill('#senhaAdmin', 'donob1234');
  await p2.click('#btnCriarConta'); await p2.waitForTimeout(2500);
  ok('conta criada e pede confirmação', (await p2.textContent('#msgLogin')).includes('Confirme') || (await p2.textContent('#msgLogin')).includes('confirma'));
  await verificar('dono@b.com');
  await p2.fill('#emailAdmin', 'dono@b.com'); await p2.fill('#senhaAdmin', 'donob1234');
  await p2.click('#formLogin button[type=submit]');
  await p2.waitForURL(/superadmin/, { timeout: 20000 }); await p2.waitForTimeout(3000);
  const corpoB = await p2.textContent('body');
  ok('dono B NÃO vê o time da Interkicks', !corpoB.includes('Time Interkicks'));
  // cria um time na B
  await p2.click('#btnNovoTime');
  await p2.waitForTimeout(500);
  await p2.fill('#nomeNovoTime', 'Time da B'); await p2.fill('#senhaNovoTime', 'senha-b');
  await p2.click('#formCriarTime button[type=submit]'); await p2.waitForTimeout(3000);
  const r = await fetch(`${FS}/orgs/confeccao-b/turmas/time-da-b`, { headers: H }); const dadosTime = await r.json();
  ok('time da B gravado em orgs/confeccao-b sem senha pública', r.ok && !(dadosTime.fields || {}).senha);
  const r2 = await fetch(`${FS}/orgs/confeccao-b/turmas/time-da-b/privado/acesso`, { headers: H });
  ok('senha da B no privado', r2.ok && (await r2.json()).fields.senha.stringValue === 'senha-b');
  await p2.click('.aba[data-aba="config"]'); await p2.waitForTimeout(800);
  ok('dono B vê a Equipe', await p2.isVisible('#cardEquipe'));
  ok('dono B NÃO vê Empresas', !(await p2.isVisible('#cardEmpresas')));
  // 3) Página pública do time da B com ?org
  const p3 = await (await b.newContext()).newPage(); p3.on('pageerror', e => erros.push(e.message));
  await p3.goto(SITE + 'time.html?id=time-da-b&org=confeccao-b&ambiente=emulador'); await p3.waitForTimeout(3500);
  ok('página pública da B abre', (await p3.textContent('body')).includes('Time da B'));
  // senha do representante (engrenagem)
  await p3.click('#btnEngrenagem');
  await p3.waitForTimeout(500);
  await p3.fill('#senhaTime', 'errada'); await p3.click('#formSenhaForm button[type=submit]'); await p3.waitForTimeout(1500);
  ok('senha errada recusada', (await p3.textContent('#msgSenha')).includes('incorreta'));
  await p3.fill('#senhaTime', 'senha-b'); await p3.click('#formSenhaForm button[type=submit]'); await p3.waitForTimeout(1500);
  ok('senha certa aceita', await p3.evaluate(() => typeof desbloqueado !== 'undefined' ? desbloqueado : sessionStorage.getItem('desbloqueado-time-da-b') === '1'));
  // 4) Link antigo, sem org: abre a Interkicks
  await p3.goto(SITE + 'time.html?id=ti&ambiente=emulador'); await p3.waitForTimeout(3000);
  ok('link sem org abre o time da Interkicks', (await p3.textContent('body')).includes('Time Interkicks'));
  console.log('erros de página:', erros.length ? erros : 'nenhum');
  await b.close();
})().catch(e => { console.error('ERRO', e); process.exit(1); });
