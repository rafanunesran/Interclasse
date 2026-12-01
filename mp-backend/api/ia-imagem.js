// POST /api/ia-imagem — IA de imagem para a equipe do painel.
// Corpo: { org?, acao, ... }
//   acao "gerar":    { prompt, estilo, formato: quadrado|retrato|paisagem, semFundo }
//   acao "analisar": { imagem: JPEG em base64 } → { peca, elementos: [{ nome, tipo, descricao }] }
//   acao "extrair":  { imagem, recorte?, elemento: { nome, tipo, descricao, caixa? }, formato? }
// "gerar" e "extrair" devolvem { imagem: base64, mime, fundoLiso } — com
// fundoLiso, a arte vem num fundo magenta liso que o site tira. Cada imagem conta no uso do
// dia da empresa (usoIa), com teto em IA_LIMITE_DIARIO (padrão 100).
const { admin, db, orgValida, baseDaOrg } = require("../lib/firebase");
const { setCors } = require("../lib/http");
const { membroDaEquipe } = require("../lib/equipe");
const ia = require("../lib/ia");

// Créditos de IA da empresa: creditosIa/{org ou "raiz"}.saldo, dado pelo
// master no painel (Configurações → Empresas). Sem o documento (ou sem saldo
// numérico), não há cobrança — só o limite do dia. Cada imagem gasta 1
// crédito; se a IA falhar, o crédito volta.
async function gastarCredito(db, org) {
  const ref = db.collection("creditosIa").doc(org || "raiz");
  return db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const saldo = snap.exists ? snap.data().saldo : undefined;
    if (typeof saldo !== "number") return { ref, cobrado: false, saldo: null };
    if (saldo < 1) return { ref, semSaldo: true, saldo };
    t.update(ref, { saldo: saldo - 1, usadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return { ref, cobrado: true, saldo: saldo - 1 };
  });
}

const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // dia em Brasília

async function usoDoDia(base) {
  const snap = await base.collection("usoIa").where("dia", "==", hoje()).get();
  let n = 0;
  snap.forEach((d) => { n += Number(d.data().imagens) || 0; });
  return n;
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ erro: "Método não permitido" });
  try {
    const corpo = req.body || {};
    const org = orgValida(corpo.org);
    const base = baseDaOrg(org);
    const quem = await membroDaEquipe(req, org);
    if (quem.erro) return res.status(quem.status).json({ erro: quem.erro });

    const acao = corpo.acao;
    const imagem = typeof corpo.imagem === "string" ? corpo.imagem.replace(/^data:[^,]+,/, "") : "";
    const prompt = String(corpo.prompt || "").trim().slice(0, 2000);
    const el = corpo.elemento || {};
    // Confere o pedido antes de gastar crédito.
    if (acao === "gerar" && !prompt) return res.status(400).json({ erro: "Descreva a imagem." });
    if (acao === "analisar" && !imagem) return res.status(400).json({ erro: "Envie a foto." });
    if (acao === "extrair" && (!imagem || !el.nome)) return res.status(400).json({ erro: "Envie a foto e o elemento." });
    if (!["gerar", "analisar", "extrair"].includes(acao)) return res.status(400).json({ erro: "Ação desconhecida." });

    const conta = acao === "gerar" || acao === "extrair";
    let credito = null;
    if (conta) {
      const limite = Number(process.env.IA_LIMITE_DIARIO) || 100;
      if ((await usoDoDia(base)) >= limite) return res.status(429).json({ erro: `Limite de ${limite} imagens por dia da empresa atingido. Volta amanhã.` });
      credito = await gastarCredito(db, org);
      if (credito.semSaldo) return res.status(402).json({ erro: "Acabaram os créditos de IA da empresa. Peça mais ao administrador da plataforma.", saldo: credito.saldo });
    }

    let resposta;
    try {
      if (acao === "gerar") {
        const semFundo = !!corpo.semFundo;
        const r = await ia.gerar({ prompt, estilo: corpo.estilo, formato: corpo.formato, semFundo });
        resposta = { imagem: r.b64, mime: r.mime, fundoLiso: semFundo };
      } else if (acao === "analisar") {
        resposta = await ia.analisar({ imagem });
      } else {
        const elemento = { nome: String(el.nome), tipo: String(el.tipo || "outro"), descricao: String(el.descricao || ""), caixa: ia.caixaValida(el.caixa) };
        const recorte = typeof corpo.recorte === "string" ? corpo.recorte.replace(/^data:[^,]+,/, "") : "";
        const outros = (Array.isArray(corpo.outros) ? corpo.outros : []).slice(0, 15).map((x) => String(x).slice(0, 60));
        const r = await ia.extrair({ imagem, recorte, elemento, formato: corpo.formato, outros });
        resposta = { imagem: r.b64, mime: r.mime, fundoLiso: elemento.tipo !== "fundo" };
      }
    } catch (e) {
      // A IA falhou: o crédito volta.
      if (credito && credito.cobrado) {
        await credito.ref.update({ saldo: admin.firestore.FieldValue.increment(1) }).catch((x) => console.warn("devolver crédito", x.message));
      }
      throw e;
    }
    if (credito && credito.cobrado) resposta.saldo = credito.saldo;
    await base.collection("usoIa").add({
      dia: hoje(), acao, imagens: conta ? 1 : 0, modelo: ia.modeloImagem(),
      uid: quem.uid, email: quem.email, quando: admin.firestore.FieldValue.serverTimestamp()
    }).catch((e) => console.warn("usoIa", e.message));
    return res.status(200).json(resposta);
  } catch (e) {
    console.error(e);
    return res.status(e.status || 500).json({ erro: e.message || "Erro na IA." });
  }
};
