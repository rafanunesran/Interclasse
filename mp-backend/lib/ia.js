// Chamadas à IA de imagem (Google Gemini). A chave fica só aqui no backend,
// na env var GEMINI_API_KEY da Vercel (https://aistudio.google.com/apikey).
// Modelos trocáveis por env var:
//   GEMINI_IMAGE_MODEL (padrão gemini-2.5-flash-image) — gerar e recriar imagens;
//   GEMINI_TEXT_MODEL  (padrão gemini-2.5-flash) — olhar a foto e listar os elementos;
//   GEMINI_IMAGE_SIZE  (opcional: "2K" ou "4K", só nos modelos que aceitam).
// O Gemini não devolve fundo transparente: a arte vem num fundo liso
// magenta (#FF00FF) e o site tira esse fundo depois (Tirar fundo).
const BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
const modeloImagem = () => process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const modeloTexto = () => process.env.GEMINI_TEXT_MODEL || "gemini-2.5-flash";

const PROPORCOES = { quadrado: "1:1", retrato: "2:3", paisagem: "3:2" };
const FUNDO_LISO = "Place it on a perfectly flat, solid pure magenta background (#FF00FF) with no gradient, no shadow and no texture; do not use magenta anywhere in the artwork itself.";

// Estilos do gerador: o texto que vai junto do pedido.
const ESTILOS = {
  livre: "",
  emblema: "sports team mascot emblem, bold clean outlines, strong flat colors, centered, crest style, suitable for a team jersey",
  vetor: "flat vector illustration, clean shapes, limited color palette, crisp edges",
  realista: "photorealistic, highly detailed, studio lighting",
  cartoon: "cartoon style, bold outlines, vibrant colors",
  anime: "anime style illustration, cel shading",
  aquarela: "watercolor painting style, soft washes",
  "3d": "3D render, soft lighting, glossy materials",
  cinematico: "cinematic, dramatic lighting, high contrast",
  grafismo: "abstract graphic pattern for sublimation printing, dynamic shapes, filling the whole canvas"
};

function chave() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) {
    const e = new Error("O servidor ainda não tem a chave da IA (GEMINI_API_KEY na Vercel).");
    e.status = 503;
    throw e;
  }
  return k;
}

async function chamar(modelo, corpo) {
  const r = await fetch(BASE + encodeURIComponent(modelo) + ":generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": chave(), "Content-Type": "application/json" },
    body: JSON.stringify(corpo)
  });
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch (e) { /* texto puro */ }
  if (!r.ok) {
    const msg = (j && j.error && j.error.message) || txt.slice(0, 300) || ("HTTP " + r.status);
    const e = new Error("IA: " + msg);
    e.status = r.status === 400 ? 400 : r.status === 429 ? 429 : 502;
    throw e;
  }
  const cand = j && j.candidates && j.candidates[0];
  if (!cand || !cand.content) {
    const motivo = (j && j.promptFeedback && j.promptFeedback.blockReason) || (cand && cand.finishReason) || "";
    const e = new Error(motivo ? "A IA recusou este pedido (" + motivo + "). Mude o texto ou a foto." : "A IA não devolveu nada. Tente de novo.");
    e.status = 400;
    throw e;
  }
  return cand.content.parts || [];
}

function configImagem(formato) {
  const imageConfig = { aspectRatio: PROPORCOES[formato] || PROPORCOES.quadrado };
  if (process.env.GEMINI_IMAGE_SIZE) imageConfig.imageSize = process.env.GEMINI_IMAGE_SIZE;
  return { responseModalities: ["IMAGE"], imageConfig };
}

function pegarImagem(partes) {
  const p = partes.find((x) => (x.inlineData || x.inline_data));
  if (!p) {
    const t = partes.map((x) => x.text || "").join(" ").trim();
    const e = new Error(t ? "A IA respondeu sem imagem: " + t.slice(0, 200) : "A IA não devolveu imagem. Tente de novo.");
    e.status = 502;
    throw e;
  }
  const d = p.inlineData || p.inline_data;
  return { b64: d.data, mime: d.mimeType || d.mime_type || "image/png" };
}

// Gera uma imagem a partir do texto. `semFundo`: no fundo liso (o site tira).
async function gerar({ prompt, estilo, formato, semFundo }) {
  const texto = [prompt, ESTILOS[estilo] || "", semFundo ? "A single isolated subject. " + FUNDO_LISO : ""].filter(Boolean).join(". ");
  return pegarImagem(await chamar(modeloImagem(), {
    contents: [{ role: "user", parts: [{ text: texto }] }],
    generationConfig: configImagem(formato)
  }));
}

// [ymin, xmin, ymax, xmax] de 0 a 1000, ou null.
function caixaValida(c) {
  if (!Array.isArray(c) || c.length !== 4) return null;
  const v = c.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n)))));
  if (v.some((n) => !Number.isFinite(n)) || v[2] - v[0] < 5 || v[3] - v[1] < 5) return null;
  return v;
}

// Olha a foto de uma peça pronta e lista os elementos da arte.
async function analisar({ imagem }) {
  const pedido = "Você recebe a foto de uma peça estampada (camiseta, uniforme, caneca, banner...). A foto pode mostrar a frente e as costas lado a lado. " +
    "Liste os elementos gráficos separáveis da arte, para recriar cada um como um arquivo de impressão: " +
    "fundo/padrão de cada lado (um fundo para a frente e outro para as costas, se forem lados diferentes), mascote ou figura, escudo/brasão, logos, textos, faixas e detalhes. " +
    "Não liste o tecido, dobras, sombras, nem o manequim. No máximo 12 elementos. " +
    "Todas as caixas são [ymin, xmin, ymax, xmax] de 0 a 1000 na foto (0,0 no canto de cima à esquerda). " +
    "Em \"lados\", dê a caixa do CORPO da camiseta (sem as mangas) de cada lado que aparece: frente e/ou costas; e de cada manga visível (mangaEsq = manga esquerda de quem veste, mangaDir = direita). " +
    "Em cada elemento, \"peca\" diz em que lado ele está: frente, costas, mangaEsq, mangaDir ou gola. " +
    "Responda só JSON: {\"peca\": \"descrição curta da peça\", \"lados\": {\"frente\": [..], \"costas\": [..], \"mangaEsq\": [..], \"mangaDir\": [..]}, " +
    "\"elementos\": [{\"nome\": \"nome curto em português\", \"tipo\": \"fundo|figura|logo|texto|outro\", \"peca\": \"frente|costas|mangaEsq|mangaDir|gola\", " +
    "\"descricao\": \"descrição visual detalhada em inglês, com cores e posição, para recriar o elemento\", \"caixa\": [ymin, xmin, ymax, xmax]}]}";
  const partes = await chamar(modeloTexto(), {
    contents: [{ role: "user", parts: [{ text: pedido }, { inline_data: { mime_type: "image/jpeg", data: imagem } }] }],
    generationConfig: { responseMimeType: "application/json" }
  });
  let dados = {};
  try { dados = JSON.parse(partes.map((p) => p.text || "").join("") || "{}"); } catch (e) { dados = {}; }
  const PECAS = ["frente", "costas", "mangaEsq", "mangaDir", "gola"];
  const lados = {};
  Object.entries(dados.lados && typeof dados.lados === "object" ? dados.lados : {}).forEach(([k, v]) => {
    const c = caixaValida(v);
    if (PECAS.includes(k) && c) lados[k] = c;
  });
  const elementos = (Array.isArray(dados.elementos) ? dados.elementos : []).slice(0, 12).map((e) => ({
    nome: String(e.nome || "Elemento").slice(0, 60),
    tipo: ["fundo", "figura", "logo", "texto", "outro"].includes(e.tipo) ? e.tipo : "outro",
    descricao: String(e.descricao || "").slice(0, 600),
    caixa: caixaValida(e.caixa || e.box_2d),
    peca: PECAS.includes(e.peca) ? e.peca : ""
  }));
  return { peca: String(dados.peca || "").slice(0, 200), lados, elementos };
}

// Recria um elemento da foto como arte plana de impressão.
async function extrair({ imagem, recorte, elemento, formato }) {
  const ehFundo = elemento.tipo === "fundo";
  const texto = (ehFundo
    ? "From this product photo, recreate ONLY the background artwork/pattern described below as a flat, front-facing, " +
      "print-ready design filling the whole canvas edge to edge: no garment shape, no folds, no wrinkles, no shadows, no lighting, no other elements on top."
    : "From this product photo, recreate ONLY the element described below as a flat, front-facing, print-ready artwork: " +
      "no garment, no fabric texture, no folds, no shadows, no perspective, nothing else around it. " + FUNDO_LISO) +
    " Keep the original colors, shapes and lettering as faithful as possible, with crisp clean edges. Element: " +
    elemento.nome + ". " + elemento.descricao +
    (elemento.caixa ? ` It is located in the first image at [ymin, xmin, ymax, xmax] = [${elemento.caixa.join(", ")}] (0-1000).` : "") +
    (recorte ? " The second image is a close-up crop of that area of the photo." : "");
  const partes = [{ inline_data: { mime_type: "image/jpeg", data: imagem } }];
  if (recorte) partes.push({ inline_data: { mime_type: "image/jpeg", data: recorte } });
  partes.push({ text: texto });
  return pegarImagem(await chamar(modeloImagem(), {
    contents: [{ role: "user", parts: partes }],
    generationConfig: configImagem(formato || (ehFundo ? "retrato" : "quadrado"))
  }));
}

module.exports = { gerar, analisar, extrair, caixaValida, ESTILOS, modeloImagem };
