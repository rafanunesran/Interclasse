// POST /api/assinatura — assinatura do sistema e compra de créditos de IA,
// pelo Mercado Pago, para a equipe de uma empresa (orgs/{org}).
// Corpo: { org, acao, ... }
//   "planos"           → { planos, pacotes, diasTeste }           (sem login)
//   "assinar"          { plano, retornoUrl, emailPagador? } → { url }  (dono)
//   "cancelar"         → { ok }                                   (dono)
//   "comprarCreditos"  { pacote, retornoUrl } → { url }           (dono/admin)
// O resultado chega pelo webhook (api/webhook-mp.js): a assinatura fica em
// assinaturas/{org} e os créditos em creditosIa/{org}.saldo. O site só lê.
const { admin, db, orgValida } = require("../lib/firebase");
const { setCors } = require("../lib/http");
const { membroDaEquipe } = require("../lib/equipe");
const { DIAS_TESTE, PLANOS, PACOTES_CREDITOS } = require("../lib/planos");

const MP = "https://api.mercadopago.com";

async function mp(caminho, metodo, corpo) {
  const resp = await fetch(MP + caminho, {
    method: metodo,
    headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    console.error("Mercado Pago", metodo, caminho, dados);
    const e = new Error((dados && dados.message) || "Falha no Mercado Pago.");
    e.status = 502;
    throw e;
  }
  return dados;
}

function retornoValido(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : "";
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ erro: "Método não permitido" });
  try {
    const corpo = req.body || {};
    const acao = corpo.acao;
    if (acao === "planos") {
      return res.status(200).json({ planos: PLANOS, pacotes: PACOTES_CREDITOS, diasTeste: DIAS_TESTE });
    }

    const org = orgValida(corpo.org);
    if (!org) return res.status(400).json({ erro: "A assinatura é por empresa: falta a empresa." });
    const quem = await membroDaEquipe(req, org);
    if (quem.erro) return res.status(quem.status).json({ erro: quem.erro });
    if (!process.env.MP_ACCESS_TOKEN) return res.status(500).json({ erro: "Backend sem MP_ACCESS_TOKEN configurado." });

    const refAssinatura = db.collection("assinaturas").doc(org);
    const baseUrl = `https://${req.headers.host}`;

    if (acao === "assinar") {
      if (quem.papel !== "dono") return res.status(403).json({ erro: "Só o dono da empresa assina o plano." });
      const plano = PLANOS[corpo.plano];
      if (!plano) return res.status(400).json({ erro: "Plano desconhecido." });
      const email = String(corpo.emailPagador || quem.email || "").trim();
      if (!email) return res.status(400).json({ erro: "Informe o e-mail da conta do Mercado Pago que vai pagar." });
      const atual = await refAssinatura.get();
      const anterior = atual.exists ? atual.data() : {};
      const pre = await mp("/preapproval", "POST", {
        reason: `Interkicks - plano ${plano.nome}`,
        external_reference: `assinatura:${org}:${corpo.plano}`,
        payer_email: email,
        back_url: retornoValido(corpo.retornoUrl) || "https://www.mercadopago.com.br",
        auto_recurring: {
          frequency: 1,
          frequency_type: "months",
          transaction_amount: plano.preco,
          currency_id: "BRL"
        },
        status: "pending"
      });
      await refAssinatura.set({
        planoPedido: corpo.plano,
        preapprovalPendente: String(pre.id || ""),
        pedidaEm: admin.firestore.FieldValue.serverTimestamp(),
        ...(anterior.status ? {} : { status: "pendente" })
      }, { merge: true });
      return res.status(200).json({ url: pre.init_point });
    }

    if (acao === "cancelar") {
      if (quem.papel !== "dono") return res.status(403).json({ erro: "Só o dono da empresa cancela o plano." });
      const atual = await refAssinatura.get();
      const id = atual.exists ? atual.data().preapprovalId : "";
      if (!id) return res.status(400).json({ erro: "Não há assinatura ativa para cancelar." });
      await mp(`/preapproval/${encodeURIComponent(id)}`, "PUT", { status: "cancelled" });
      await refAssinatura.set({ status: "cancelada", canceladaEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      return res.status(200).json({ ok: true });
    }

    if (acao === "comprarCreditos") {
      if (!["dono", "admin"].includes(quem.papel)) return res.status(403).json({ erro: "Só dono ou administrador compra créditos." });
      const pacote = PACOTES_CREDITOS[corpo.pacote];
      if (!pacote) return res.status(400).json({ erro: "Pacote desconhecido." });
      const retorno = retornoValido(corpo.retornoUrl);
      const pref = await mp("/checkout/preferences", "POST", {
        items: [{ title: `${pacote.creditos} créditos de IA - Interkicks`, quantity: 1, unit_price: pacote.preco, currency_id: "BRL" }],
        external_reference: `creditos:${org}:${corpo.pacote}`,
        notification_url: `${baseUrl}/api/webhook-mp`,
        ...(retorno ? { back_urls: { success: retorno, pending: retorno, failure: retorno }, auto_return: "approved" } : {})
      });
      return res.status(200).json({ url: pref.init_point });
    }

    return res.status(400).json({ erro: "Ação desconhecida." });
  } catch (erro) {
    console.error("Erro em /api/assinatura:", erro);
    return res.status(erro.status || 500).json({ erro: erro.message || "Erro interno." });
  }
};
