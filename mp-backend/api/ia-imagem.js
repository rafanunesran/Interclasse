// POST /api/ia-imagem — IA de imagem para a equipe do painel.
// Corpo: { org?, acao, ... }
//   acao "gerar":    { prompt, estilo, formato: quadrado|retrato|paisagem, semFundo }
//   acao "analisar": { imagem: JPEG em base64 } → { peca, elementos: [{ nome, tipo, descricao }] }
//   acao "extrair":  { imagem, elemento: { nome, tipo, descricao }, formato? }
// "gerar" e "extrair" devolvem { imagem: base64, mime, fundoLiso } — com
// fundoLiso, a arte vem num fundo magenta liso que o site tira. Cada imagem conta no uso do
// dia da empresa (usoIa), com teto em IA_LIMITE_DIARIO (padrão 100).
const { admin, orgValida, baseDaOrg } = require("../lib/firebase");
const { setCors } = require("../lib/http");
const { membroDaEquipe } = require("../lib/equipe");
const ia = require("../lib/ia");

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
    const conta = acao === "gerar" || acao === "extrair";
    if (conta) {
      const limite = Number(process.env.IA_LIMITE_DIARIO) || 100;
      if ((await usoDoDia(base)) >= limite) return res.status(429).json({ erro: `Limite de ${limite} imagens por dia da empresa atingido. Volta amanhã.` });
    }
    const imagem = typeof corpo.imagem === "string" ? corpo.imagem.replace(/^data:[^,]+,/, "") : "";
    let resposta;
    if (acao === "gerar") {
      const prompt = String(corpo.prompt || "").trim().slice(0, 2000);
      if (!prompt) return res.status(400).json({ erro: "Descreva a imagem." });
      const semFundo = !!corpo.semFundo;
      const r = await ia.gerar({ prompt, estilo: corpo.estilo, formato: corpo.formato, semFundo });
      resposta = { imagem: r.b64, mime: r.mime, fundoLiso: semFundo };
    } else if (acao === "analisar") {
      if (!imagem) return res.status(400).json({ erro: "Envie a foto." });
      resposta = await ia.analisar({ imagem });
    } else if (acao === "extrair") {
      const el = corpo.elemento || {};
      if (!imagem || !el.nome) return res.status(400).json({ erro: "Envie a foto e o elemento." });
      const elemento = { nome: String(el.nome), tipo: String(el.tipo || "outro"), descricao: String(el.descricao || "") };
      const r = await ia.extrair({ imagem, elemento, formato: corpo.formato });
      resposta = { imagem: r.b64, mime: r.mime, fundoLiso: elemento.tipo !== "fundo" };
    } else {
      return res.status(400).json({ erro: "Ação desconhecida." });
    }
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
