// Teste do webhook da assinatura e dos créditos contra o emulador do Firestore
// (Mercado Pago simulado). Rodar: firebase emulators:exec --only firestore --project interkicks-teste "node test/assinaturas.test.cjs"
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
process.env.FIREBASE_PROJECT_ID = 'interkicks-teste';
process.env.FIREBASE_CLIENT_EMAIL = 'x@interkicks-teste.iam.gserviceaccount.com';
process.env.FIREBASE_PRIVATE_KEY = require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.MP_ACCESS_TOKEN = 'TESTE';
const B = require('path').resolve(__dirname, '..');
const mpRespostas = {
  '/preapproval/pre1': { id: 'pre1', status: 'authorized', external_reference: 'assinatura:cc:profissional', auto_recurring: { transaction_amount: 349 }, next_payment_date: '2027-01-03T00:00:00Z' },
  '/authorized_payments/ap1': { id: 'ap1', preapproval_id: 'pre1', status: 'processed', transaction_amount: 349, payment: { id: 9001, status: 'approved' } },
  '/v1/payments/777': { id: 777, status: 'approved', external_reference: 'creditos:cc:c50', transaction_amount: 39 },
};
global.fetch = async (url) => { const u = new URL(url); const d = mpRespostas[u.pathname]; return { ok: !!d, status: d ? 200 : 404, json: async () => d || { message: 'nao achei' } }; };
const { tratarPreapproval, tratarPagamentoAutorizado, tratarCompraCreditos } = require(B + '/lib/assinaturas.js');
const { db } = require(B + '/lib/firebase.js');
const ok = (n, c) => console.log((c ? 'OK  ' : 'FAIL') + ' ' + n);
(async () => {
  await tratarPreapproval('pre1');
  let a = (await db.collection('assinaturas').doc('cc').get()).data();
  ok('preapproval autorizada → ativa/profissional', a.status === 'ativa' && a.plano === 'profissional' && a.preapprovalId === 'pre1');
  await tratarPagamentoAutorizado('ap1'); await tratarPagamentoAutorizado('ap1');
  let cr = (await db.collection('creditosIa').doc('cc').get()).data();
  ok('mensalidade dá 80 créditos uma vez só (repetido)', cr.saldo === 80);
  a = (await db.collection('assinaturas').doc('cc').get()).data();
  ok('pagoAte gravado', !!a.pagoAte && a.pagoAte.toDate() > new Date());
  await tratarCompraCreditos('creditos:cc:c50', 777); await tratarCompraCreditos('creditos:cc:c50', 777);
  cr = (await db.collection('creditosIa').doc('cc').get()).data();
  ok('pacote de 50 soma uma vez só', cr.saldo === 130);
  ok('referência inválida ignorada', (await tratarCompraCreditos('creditos:../x:c50', 1)) === false);
  // webhook inteiro: aviso de pagamento de créditos
  const webhook = require(B + '/api/webhook-mp.js');
  const res = { code: 0, status(c) { this.code = c; return this; }, end() {}, json() {} };
  process.env.MP_WEBHOOK_SECRET = '';
  mpRespostas['/v1/payments/778'] = { id: 778, status: 'approved', external_reference: 'creditos:cc:c50' };
  await webhook({ query: { type: 'payment', 'data.id': '778' }, headers: {}, body: {} }, res);
  cr = (await db.collection('creditosIa').doc('cc').get()).data();
  ok('webhook de pagamento de créditos soma 50 (status ' + res.code + ')', cr.saldo === 180);
  await webhook({ query: { type: 'subscription_preapproval', 'data.id': 'pre1' }, headers: {}, body: {} }, res);
  ok('webhook de preapproval responde 200', res.code === 200);
  process.exit(0);
})().catch(e => { console.error('ERRO', e); process.exit(1); });
