// Avisos do Mercado Pago sobre a assinatura do sistema e a compra de créditos
// de IA (chamado por api/webhook-mp.js). Tudo idempotente: o MP repete avisos,
// e cada pagamento só conta uma vez (documento com o id do pagamento).
const { admin, db, orgValida } = require("./firebase");
const { PLANOS, PACOTES_CREDITOS } = require("./planos");

async function mpGet(caminho) {
  const resp = await fetch("https://api.mercadopago.com" + caminho, {
    headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` }
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`MP ${caminho}: ${(dados && dados.message) || resp.status}`);
  return dados;
}

// "assinatura:<org>:<plano>" → { org, plano }
function lerReferenciaAssinatura(ref) {
  const p = String(ref || "").split(":");
  if (p[0] !== "assinatura" || p.length !== 3) return null;
  const org = orgValida(p[1]);
  return org && PLANOS[p[2]] ? { org, plano: p[2] } : null;
}

const STATUS = { authorized: "ativa", paused: "pausada", cancelled: "cancelada", pending: "pendente" };

// Aviso "subscription_preapproval": a assinatura foi criada, autorizada,
// pausada ou cancelada.
async function tratarPreapproval(id) {
  const pre = await mpGet(`/preapproval/${encodeURIComponent(id)}`);
  const ref = lerReferenciaAssinatura(pre.external_reference);
  if (!ref) return false;
  const status = STATUS[pre.status] || String(pre.status || "");
  const doc = db.collection("assinaturas").doc(ref.org);
  const atual = await doc.get();
  const dados = atual.exists ? atual.data() : {};
  // Uma assinatura velha cancelada não derruba a nova que já está ativa.
  if (dados.preapprovalId && dados.preapprovalId !== String(pre.id) && dados.status === "ativa" && status !== "ativa") {
    return true;
  }
  await doc.set({
    plano: ref.plano,
    status,
    preapprovalId: String(pre.id),
    valor: pre.auto_recurring ? pre.auto_recurring.transaction_amount : null,
    proximaCobranca: pre.next_payment_date || null,
    atualizadaEm: admin.firestore.FieldValue.serverTimestamp()
  }, { merge: true });
  console.log(`Assinatura ${ref.org}: ${ref.plano} → ${status}`);
  return true;
}

// Soma créditos uma vez por pagamento.
async function somarCreditos(org, creditos, pagamentoId, origem) {
  const doc = db.collection("creditosIa").doc(org);
  const recibo = doc.collection("recebidos").doc(String(pagamentoId));
  return db.runTransaction(async (t) => {
    if ((await t.get(recibo)).exists) return false;
    const atual = await t.get(doc);
    const saldo = atual.exists && typeof atual.data().saldo === "number" ? atual.data().saldo : 0;
    t.set(doc, { saldo: saldo + creditos, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    t.set(recibo, { creditos, origem, em: admin.firestore.FieldValue.serverTimestamp() });
    return true;
  });
}

// Aviso "subscription_authorized_payment": uma mensalidade foi cobrada.
// Aprovada → a assinatura fica paga por mais um mês e ganha os créditos do plano.
async function tratarPagamentoAutorizado(id) {
  const ap = await mpGet(`/authorized_payments/${encodeURIComponent(id)}`);
  const aprovado = (ap.payment && ap.payment.status === "approved") || ap.status === "processed";
  if (!aprovado || !ap.preapproval_id) return true;
  const pre = await mpGet(`/preapproval/${encodeURIComponent(ap.preapproval_id)}`);
  const ref = lerReferenciaAssinatura(pre.external_reference);
  if (!ref) return false;
  const pagamentoId = (ap.payment && ap.payment.id) || ap.id;
  const novo = await somarCreditos(ref.org, PLANOS[ref.plano].creditosMes, "mensalidade-" + pagamentoId, "mensalidade " + ref.plano);
  const pagoAte = new Date(Date.now() + 33 * 864e5);
  await db.collection("assinaturas").doc(ref.org).set({
    plano: ref.plano,
    status: "ativa",
    preapprovalId: String(ap.preapproval_id),
    pagoAte: admin.firestore.Timestamp.fromDate(pagoAte),
    ultimoPagamento: { id: String(pagamentoId), valor: ap.transaction_amount || null, em: admin.firestore.FieldValue.serverTimestamp() }
  }, { merge: true });
  console.log(`Mensalidade ${ref.org} (${ref.plano}) paga${novo ? `; +${PLANOS[ref.plano].creditosMes} créditos` : " (repetida)"}.`);
  return true;
}

// Pagamento aprovado com referência "creditos:<org>:<pacote>".
async function tratarCompraCreditos(referencia, pagamentoId) {
  const p = String(referencia).split(":");
  const org = orgValida(p[1]);
  const pacote = PACOTES_CREDITOS[p[2]];
  if (!org || !pacote || !pagamentoId) return false;
  const novo = await somarCreditos(org, pacote.creditos, "compra-" + pagamentoId, "pacote " + p[2]);
  console.log(`Créditos ${org}: ${novo ? "+" + pacote.creditos : "pagamento repetido"} (pagamento ${pagamentoId}).`);
  return true;
}

module.exports = { tratarPreapproval, tratarPagamentoAutorizado, tratarCompraCreditos, lerReferenciaAssinatura };
