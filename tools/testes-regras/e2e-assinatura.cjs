// Teste da tela de assinatura no emulador (backend simulado pelo Playwright).
const { chromium } = require('playwright');
const P = 'interkicks-teste', SITE = 'http://127.0.0.1:8123/';
const FS = `http://127.0.0.1:8085/v1/projects/${P}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
const val = (v) => v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) };
async function put(path, obj) { const fields = {}; for (const k in obj) fields[k] = val(obj[k]);
  const r = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields }) }); if (!r.ok) throw new Error(path + await r.text()); }
async function conta(email, senha, uid) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email, password: senha, returnSecureToken: true }) });
  const j = await r.json();
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=x`, { method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer owner'}, body: JSON.stringify({ localId: j.localId, emailVerified: true }) });
  return j.localId;
}
const ok = (n, c) => console.log((c ? 'OK  ' : 'FAIL') + ' ' + n);
const PLANOS = { planos: { inicial: { nome:'Inicial', preco:199, descricao:'x', creditosMes:20 }, profissional: { nome:'Profissional', preco:349, descricao:'y', creditosMes:80 } }, pacotes: { c50: { creditos:50, preco:39 } }, diasTeste:14 };
(async () => {
  await put('config/geral', { mpBackendUrl: 'https://backend.teste' });
  const uid = await conta('dono@c.com', 'donoc123');
  await put('orgs/c', { nome: 'Empresa C', testeAte: new Date(Date.now() + 2 * 864e5) });
  await put(`orgs/c/membros/${uid}`, { email: 'dono@c.com', papel: 'dono' });
  await put(`usuarios/${uid}`, { org: 'c', email: 'dono@c.com' });
  const b = await chromium.launch(); const p = await b.newPage();
  const erros = []; p.on('pageerror', e => erros.push(e.message)); p.on('dialog', d => d.accept());
  const chamadas = [];
  await p.route('https://backend.teste/api/assinatura', async (route) => {
    const corpo = JSON.parse(route.request().postData()); chamadas.push({ corpo, auth: route.request().headers().authorization || '' });
    const resp = corpo.acao === 'planos' ? PLANOS : { url: 'https://mp.teste/checkout?acao=' + corpo.acao };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(resp) });
  });
  await p.route('https://mp.teste/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Mercado Pago (simulado)</h1>' }));
  await p.goto(SITE + 'admin.html?ambiente=emulador');
  await p.fill('#emailAdmin', 'dono@c.com'); await p.fill('#senhaAdmin', 'donoc123');
  await p.click('#formLogin button[type=submit]'); await p.waitForURL(/superadmin/, { timeout: 20000 }); await p.waitForTimeout(3000);
  ok('aviso de teste acabando no topo', ((await p.textContent('#avisoAssinatura').catch(() => '')) || '').includes('Teste grátis'));
  await p.click('.aba[data-aba="config"]'); await p.waitForTimeout(800);
  ok('card Assinatura visível', await p.isVisible('#cardAssinatura'));
  const txt = await p.textContent('#cardAssinatura');
  ok('mostra os planos com preço', txt.includes('Profissional') && txt.includes('349'));
  ok('mostra pacote de créditos', txt.includes('50 créditos'));
  await p.click('[data-assinar="profissional"]');
  await p.waitForURL(/mp\.teste/, { timeout: 10000 });
  const c = chamadas.find(x => x.corpo.acao === 'assinar');
  ok('assinar manda org, plano e token', c && c.corpo.org === 'c' && c.corpo.plano === 'profissional' && c.auth.startsWith('Bearer '));
  ok('foi para a página do Mercado Pago', p.url().includes('acao=assinar'));
  // empresa vencida: aviso e bloqueio de time novo
  await put('orgs/c', { nome: 'Empresa C', testeAte: new Date(Date.now() - 864e5) });
  await p.goto(SITE + 'superadmin.html?ambiente=emulador'); await p.waitForTimeout(3000);
  ok('vencida: aviso no topo', ((await p.textContent('#avisoAssinatura').catch(() => '')) || '').includes('encerrado'));
  await p.click('#btnNovoTime'); await p.fill('#nomeNovoTime', 'Novo'); await p.fill('#senhaNovoTime', 'x1');
  await p.click('#formCriarTime button[type=submit]'); await p.waitForTimeout(1500);
  ok('vencida: não cria time', (await p.textContent('#msgCriarTime')).includes('teste grátis acabou'));
  // assinatura ativa (gravada pelo webhook): libera
  await put('assinaturas/c', { plano: 'profissional', status: 'ativa', pagoAte: new Date(Date.now() + 20 * 864e5) });
  await p.waitForTimeout(1500);
  ok('ativa: aviso some', !(await p.isVisible('#avisoAssinatura').catch(() => false)));
  await p.click('.aba[data-aba="config"]'); await p.waitForTimeout(500);
  ok('ativa: mostra "Seu plano"', (await p.textContent('#cardAssinatura')).includes('Seu plano'));
  console.log('erros de página:', erros.length ? erros : 'nenhum');
  await b.close();
})().catch(e => { console.error('ERRO', e); process.exit(1); });
