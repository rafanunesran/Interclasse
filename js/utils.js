// ============================================================
// FUNÇÕES E DADOS COMPARTILHADOS
// ============================================================

// ---------------- Empresa (org) ----------------
// Cada empresa que usa o sistema é uma "org": os dados dela ficam em
// orgs/{ORG_ID}/turmas, /clientes, /config... (MODO_ORGS, em
// js/firebase-config.js). Sem MODO_ORGS (produção antes da migração), tudo
// continua na raiz do banco como sempre esteve.
//
// Qual org: o ?org= do endereço; sem ele, a org padrão (a empresa original,
// para os links já compartilhados continuarem funcionando). No painel, a org
// vem do cadastro da pessoa (ver carregarPapelDaConta em js/auth-admin.js).
const ORG_PADRAO = "interkicks";
let ORG_ID = (function () {
  try {
    const p = new URLSearchParams(window.location.search).get("org");
    if (p && /^[a-z0-9-]{2,40}$/.test(p)) return p;
  } catch (e) { /* segue a padrão */ }
  return ORG_PADRAO;
})();
const orgDoEndereco = ORG_ID !== ORG_PADRAO;

// Coleção de dados da empresa (turmas, clientes, config, precos, producao,
// movimentacoes, trabalhos, cobrancas).
function colOrg(nome) {
  return MODO_ORGS ? db.collection("orgs").doc(ORG_ID).collection(nome) : db.collection(nome);
}

// Acrescenta ?org= a um endereço do site quando a org não é a padrão (e
// ?ambiente= fora da produção, para o link mandado a alguém abrir no mesmo
// ambiente de teste).
function comOrg(url) {
  const levaOrg = MODO_ORGS && ORG_ID !== ORG_PADRAO;
  const levaAmbiente = typeof AMBIENTE !== "undefined" && AMBIENTE !== "producao";
  if (!levaOrg && !levaAmbiente) return url;
  try {
    const u = new URL(url, window.location.href);
    if (levaOrg) u.searchParams.set("org", ORG_ID);
    if (levaAmbiente) u.searchParams.set("ambiente", AMBIENTE);
    return /^https?:/.test(url) ? u.href : u.pathname.split("/").pop() + u.search + u.hash;
  } catch (e) {
    return url + (url.includes("?") ? "&" : "?") + (levaOrg ? "org=" + encodeURIComponent(ORG_ID) : "ambiente=" + AMBIENTE);
  }
}

// Links fixos das páginas (Início, Todos os times...) levam a org junto.
if (typeof document !== "undefined") {
  const levarOrgNosLinks = () => {
    if (!MODO_ORGS || ORG_ID === ORG_PADRAO) return; // o ambiente já fica guardado no navegador
    document.querySelectorAll('a[href^="index.html"], a[href^="time.html"]').forEach((a) => {
      a.setAttribute("href", comOrg(a.getAttribute("href")));
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", levarOrgNosLinks);
  else levarOrgNosLinks();
}

// Nome da coleção dos times no Firestore. O produto chama de "time" o que
// antes se chamava "turma"; a coleção continua com o nome antigo ("turmas")
// para não quebrar os dados já cadastrados — só o nome interno ficou para trás.
const COL_TIMES = "turmas";

// Coleção dos clientes: cada cliente tem os seus próprios times/pedidos.
const COL_CLIENTES = "clientes";

// Coleção das levas de produção ("mandar para produção"): cada documento é uma
// leva, e a subcoleção `itens` guarda as camisetas escolhidas para ela — de
// times diferentes, de clientes diferentes ou avulsas (professores, reposição).
const COL_PRODUCAO = "producao";
const SUB_ITENS_PRODUCAO = "itens";

// Peças da camiseta na produção (o "detalhe da manga" não é peça: é um
// elemento posicionado na manga, como o brasão). Cada time envia a arte
// (PNG 600 dpi) de cada peça — uma arte só serve para as duas mangas; na aba Tamanhos fica o molde de corte (EPS) de cada peça em cada
// tamanho; na aba Artes, o layout (brasão, nome e número) de cada peça.
const PECAS_PRODUCAO = [
  { id: "frente", nome: "Frente" },
  { id: "costas", nome: "Costas" },
  { id: "mangaEsq", nome: "Manga esquerda" },
  { id: "mangaDir", nome: "Manga direita" },
  { id: "gola", nome: "Gola" }
];

function nomePecaProducao(id) {
  const p = PECAS_PRODUCAO.find((x) => x.id === id);
  if (p) return p.nome;
  const v = typeof EPS !== "undefined" && EPS.PECAS_VIRTUAIS && EPS.PECAS_VIRTUAIS[id];
  return v || id;
}

// Tamanhos padrão (usados quando ainda não há nada salvo no Firestore
// ou para restaurar o padrão no painel administrativo). NÃO alterar em runtime.
const TAMANHOS_PADRAO = [
  { grupo: "Infantil", tamanhos: ["10", "12", "14", "16"] },
  { grupo: "Normal", tamanhos: ["P", "M", "G", "GG"] },
  { grupo: "Plus Size", tamanhos: ["G1", "G2", "G3", "G4"] }
];

// Tamanhos disponíveis, agrupados para o <select>. Começam com o padrão e
// podem ser substituídos pelo que estiver salvo em config/tamanhos.
let GRUPOS_TAMANHO = clonarGrupos(TAMANHOS_PADRAO);

// Lista simples de todos os tamanhos, na ordem de exibição do resumo.
let TODOS_TAMANHOS = GRUPOS_TAMANHO.flatMap((g) => g.tamanhos);

// Cópia profunda simples dos grupos de tamanho (preserva custos e a imagem
// de referência de medidas, quando houver).
function clonarGrupos(grupos) {
  return grupos.map((g) => {
    const copia = { grupo: g.grupo, tamanhos: [...g.tamanhos] };
    if (g.custoImpressao != null) copia.custoImpressao = g.custoImpressao;
    if (g.custoCostureira != null) copia.custoCostureira = g.custoCostureira;
    if (g.imagemUrl) copia.imagemUrl = g.imagemUrl;
    return copia;
  });
}

// Carrega os tamanhos salvos em config/tamanhos (se existirem) e atualiza
// GRUPOS_TAMANHO / TODOS_TAMANHOS. Em caso de erro, mantém o padrão.
async function carregarTamanhos() {
  try {
    const doc = await colOrg("config").doc("tamanhos").get();
    const grupos = doc.exists ? doc.data().grupos : null;
    if (Array.isArray(grupos) && grupos.length > 0) {
      GRUPOS_TAMANHO = clonarGrupos(grupos);
      TODOS_TAMANHOS = GRUPOS_TAMANHO.flatMap((g) => g.tamanhos);
    }
  } catch (erro) {
    console.warn("Não foi possível carregar os tamanhos do Firestore; usando o padrão.", erro);
  }
}

// Lê as configurações gerais (config/geral). Retorna {} se não existir.
async function carregarConfigGeral() {
  try {
    const doc = await colOrg("config").doc("geral").get();
    return doc.exists ? doc.data() : {};
  } catch (erro) {
    console.warn("Não foi possível carregar as configurações gerais.", erro);
    return {};
  }
}

// Aplica as configurações gerais à página atual (título e rodapé), quando definidas.
function aplicarConfigGeral(cfg) {
  if (!cfg) return;
  if (cfg.tituloEvento) {
    const h1 = document.querySelector("header.topo h1");
    if (h1) h1.innerHTML = (typeof icone === "function" ? icone("shirt") + " " : "") + escaparHtml(cfg.tituloEvento);
    document.title = cfg.tituloEvento;
  }
  if (cfg.rodape) {
    document.querySelectorAll(".rodape").forEach((el) => (el.textContent = cfg.rodape));
  }
}

function preencherSelectTamanhos(selectEl) {
  selectEl.innerHTML = '<option value="">Selecione...</option>';
  GRUPOS_TAMANHO.forEach(({ grupo, tamanhos }) => {
    const optgroup = document.createElement("optgroup");
    optgroup.label = grupo;
    tamanhos.forEach((t) => {
      const opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t;
      optgroup.appendChild(opt);
    });
    selectEl.appendChild(optgroup);
  });
}

// Escapa texto para inserir com segurança em HTML (evita quebrar o layout
// ou injetar marcação a partir de nomes de time digitados no admin).
function escaparHtml(texto) {
  const div = document.createElement("div");
  div.textContent = texto ?? "";
  return div.innerHTML;
}

function slugify(texto) {
  const marcasDiacriticas = new RegExp("[" + "̀" + "-" + "ͯ" + "]", "g");
  return texto
    .toString()
    .normalize("NFD")
    .replace(marcasDiacriticas, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

// Texto "achatado" para comparar/buscar: sem acentos, minúsculo e sem espaços
// sobrando. É o que faz "joao" encontrar "João" e "3o ano" encontrar "3º Ano"
// — os indicadores ordinais (º ª) e o sinal de grau viram letra, porque cada
// um digita o nome do time de um jeito.
function normalizarTexto(texto) {
  const marcasDiacriticas = new RegExp("[" + "\u0300" + "-" + "\u036f" + "]", "g");
  return String(texto ?? "")
    .normalize("NFD")
    .replace(marcasDiacriticas, "")
    .replace(/[\u00ba\u00b0]/g, "o") // º e °
    .replace(/\u00aa/g, "a")          // ª
    .toLowerCase()
    .trim();
}

function formatarData(timestamp) {
  if (!timestamp || !timestamp.toDate) return "";
  const d = timestamp.toDate();
  return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// Gera e baixa um CSV. `linhas` é um array de arrays (primeira linha = cabeçalho).
// Usa ";" como delimitador (padrão de configuração regional brasileira no Excel)
// e adiciona BOM UTF-8 para acentos aparecerem corretamente no Excel/CorelDraw.
// `opcoes`: { separador (padrão ";"), bom (padrão true) }. O BOM faz o Excel
// abrir os acentos certos, mas atrapalha quem lê o arquivo campo a campo — ele
// gruda no primeiro valor da primeira linha —, por isso o CSV de produção não usa.
function baixarCSV(nomeArquivo, linhas, opcoes) {
  const { separador, bom } = opcoes || {};
  const sep = separador || ";";
  const escapar = (valor) => {
    const texto = String(valor ?? "");
    // Aspas em volta quando o valor tem o separador, aspas ou quebra de linha.
    if (texto.includes(sep) || /["\n]/.test(texto)) {
      return '"' + texto.replace(/"/g, '""') + '"';
    }
    return texto;
  };

  const conteudo = linhas.map((linha) => linha.map(escapar).join(sep)).join("\r\n");
  const BOM = bom === false ? "" : "﻿";
  const blob = new Blob([BOM + conteudo], { type: "text/csv;charset=utf-8;" });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ============================================================
// CLIENTES — cada cliente tem os seus próprios times (pedidos)
// ============================================================

// Valor usado nos filtros para "times que ainda não têm cliente". Não pode
// colidir com um id de verdade: slugify() nunca gera "_".
const SEM_CLIENTE = "__sem_cliente__";

// Como os times sem cliente aparecem nas listas e nos relatórios.
const SEM_CLIENTE_NOME = "Sem cliente";

// Id do cliente de um time ("" quando o time ainda não foi atribuído).
function clienteIdDoTime(time) {
  const id = time && time.clienteId;
  return typeof id === "string" ? id : "";
}

// Lê a coleção de clientes e devolve [{ id, nome, ... }] ordenado por nome.
// Devolve [] se não houver nenhum (o site funciona sem clientes cadastrados).
async function carregarClientes() {
  try {
    const snap = await colOrg(COL_CLIENTES).get();
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR"));
  } catch (erro) {
    console.warn("Não foi possível carregar os clientes.", erro);
    return [];
  }
}

// Nome do cliente de um time, a partir de uma lista/mapa de clientes.
// Sem cliente (ou cliente já excluído) cai no rótulo padrão.
function nomeDoCliente(clientes, clienteId) {
  if (!clienteId) return SEM_CLIENTE_NOME;
  const lista = Array.isArray(clientes) ? clientes : Object.values(clientes || {});
  const c = lista.find((x) => x.id === clienteId);
  return (c && c.nome) || SEM_CLIENTE_NOME;
}

// Clientes e times podem ser ocultados pelo Super Admin (campo oculto = true):
// somem da loja (index.html), mas o link direto do time continua abrindo.
// Um time some também quando o cliente dele está oculto.
function timeOcultoNaLoja(time, clientes) {
  if (time && time.oculto === true) return true;
  const id = clienteIdDoTime(time);
  if (!id) return false;
  const lista = Array.isArray(clientes) ? clientes : Object.values(clientes || {});
  const c = lista.find((x) => x.id === id);
  return !!(c && c.oculto === true);
}

// Preço oculto (campo ocultarPreco = true, ligado no Super Admin): o pedido
// continua na loja, mas o preço não aparece no card, no topo da página do
// pedido nem na aba de tamanhos. O pagamento continua: o valor só aparece na
// hora de pagar (na tela do PIX).
function precoOculto(time) {
  return !!time && time.ocultarPreco === true;
}

// Um time pertence ao cliente escolhido no filtro? Filtro vazio = todos.
function timeDoCliente(time, filtro) {
  if (!filtro) return true;
  const id = clienteIdDoTime(time);
  return filtro === SEM_CLIENTE ? !id : id === filtro;
}

// ============================================================
// PIX — gera o "copia e cola" (BR Code / padrão EMV do Banco Central)
// ============================================================

// Monta um campo TLV: id + tamanho(2 dígitos) + valor.
function pixCampo(id, valor) {
  return id + String(valor.length).padStart(2, "0") + valor;
}

// Limpa texto para os campos de nome/cidade (sem acentos, só ASCII, maiúsculo).
function pixLimparTexto(txt, max) {
  return (txt || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .toUpperCase()
    .slice(0, max)
    .trim();
}

// CRC16-CCITT (polinômio 0x1021, início 0xFFFF) exigido pelo padrão PIX.
function pixCrc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// Gera o código "copia e cola" do PIX. `valor` em reais (número) ou null/0
// para não embutir valor (o pagador digita no app do banco).
function pixCopiaECola({ chave, nome, cidade, valor }) {
  const nomeLimpo = pixLimparTexto(nome, 25) || "RECEBEDOR";
  const cidadeLimpa = pixLimparTexto(cidade, 15) || "CIDADE";

  const mai = pixCampo("26", pixCampo("00", "br.gov.bcb.pix") + pixCampo("01", chave));
  const valorCampo = valor && Number(valor) > 0 ? pixCampo("54", Number(valor).toFixed(2)) : "";
  const adicional = pixCampo("62", pixCampo("05", "***"));

  const semCrc =
    pixCampo("00", "01") +
    mai +
    pixCampo("52", "0000") +
    pixCampo("53", "986") +
    valorCampo +
    pixCampo("58", "BR") +
    pixCampo("59", nomeLimpo) +
    pixCampo("60", cidadeLimpa) +
    adicional +
    "6304";

  return semCrc + pixCrc16(semCrc);
}

// Descobre o preço de um tamanho a partir do mapa preços-por-grupo.
function precoDoTamanho(tamanho, precosPorGrupo) {
  if (!precosPorGrupo) return null;
  const grupo = GRUPOS_TAMANHO.find((g) => g.tamanhos.includes(tamanho));
  if (grupo && precosPorGrupo[grupo.grupo] != null) return Number(precosPorGrupo[grupo.grupo]);
  return null;
}

// ---------------- Preços especiais (por cliente e por time) ----------------
// A tabela geral (config/geral -> precosPorGrupo) vale para todo mundo. Por
// cima dela, grupo a grupo:
//   1. o preço do CLIENTE (vale para todos os times dele);
//   2. o preço do TIME (vale só para ele e ganha do cliente).
// Os preços especiais ficam na coleção `precos` (docs "cliente_ID" e
// "time_ID", campo `precos: { grupo: valor }`). As regras deixam qualquer um
// LER UM documento pelo id (a página do pedido precisa do preço dela), mas só
// o admin LISTA a coleção — assim ninguém descobre o preço dos outros
// clientes. Os documentos lidos entram em memória no cfg, nos campos
// _precosCliente, _precosTime e _clienteDoTime (nunca gravados no Firestore).
// O cliente e o time guardam só a marca `temPrecoEspecial` (sem o valor),
// para a loja saber que não deve mostrar o preço para qualquer um.
//
// Antes, os preços por time ficavam em config/geral -> precosPorTime (legível
// por todos). O painel move esses valores para a coleção nova sozinho; até
// lá, o campo antigo continua sendo lido ("precosPorTurma" é o nome mais antigo).

const COL_PRECOS = "precos";
const idDocPrecoCliente = (id) => "cliente_" + id;
const idDocPrecoTime = (id) => "time_" + id;

function mapaPrecosPorTime(cfg) {
  return (cfg && (cfg.precosPorTime || cfg.precosPorTurma)) || {};
}

// Só os números de um mapa {grupo: valor}.
function precosLimpos(mapa) {
  const saida = {};
  Object.keys(mapa || {}).forEach((g) => {
    const v = Number(mapa[g]);
    if (mapa[g] != null && mapa[g] !== "" && !isNaN(v)) saida[g] = v;
  });
  return saida;
}

// Só os preços próprios de um time (sem os gerais e sem os do cliente).
function precosPersonalizadosDoTime(cfg, timeId) {
  const novo = cfg && cfg._precosTime && cfg._precosTime[timeId];
  return precosLimpos(novo || mapaPrecosPorTime(cfg)[timeId] || {});
}

// Só os preços próprios de um cliente.
function precosPersonalizadosDoCliente(cfg, clienteId) {
  if (!clienteId) return {};
  return precosLimpos((cfg && cfg._precosCliente && cfg._precosCliente[clienteId]) || {});
}

// Cliente de um time, pelo que foi carregado junto com os preços.
function clienteDoTimeNoCfg(cfg, timeId) {
  const m = cfg && cfg._clienteDoTime;
  if (typeof m === "function") return m(timeId) || "";
  return (m && m[timeId]) || "";
}

// Preços que valem de fato num time: geral → cliente → time.
function precosDoTime(cfg, timeId) {
  const efetivos = precosLimpos((cfg && cfg.precosPorGrupo) || {});
  const doCliente = precosPersonalizadosDoCliente(cfg, clienteDoTimeNoCfg(cfg, timeId));
  Object.keys(doCliente).forEach((g) => (efetivos[g] = doCliente[g]));
  const proprios = precosPersonalizadosDoTime(cfg, timeId);
  Object.keys(proprios).forEach((g) => (efetivos[g] = proprios[g]));
  return efetivos;
}

// O time (ou o cliente dele) tem preço especial? Só a marca, sem o valor.
function timeTemPrecoEspecial(time, clientes) {
  if (time && time.temPrecoEspecial === true) return true;
  const id = clienteIdDoTime(time);
  if (!id) return false;
  const lista = Array.isArray(clientes) ? clientes : Object.values(clientes || {});
  const c = lista.find((x) => x.id === id);
  return !!(c && c.temPrecoEspecial === true);
}

// Lê os preços especiais de alguns times (e dos clientes deles) e guarda no
// cfg. `times`: [{ id, clienteId }]. Um documento que não existe (ou que as
// regras ainda não deixam ler) só não muda nada.
async function carregarPrecosEspeciais(cfg, times) {
  if (!cfg) return;
  cfg._precosTime = cfg._precosTime || {};
  cfg._precosCliente = cfg._precosCliente || {};
  cfg._precosAluno = cfg._precosAluno || {};
  if (typeof cfg._clienteDoTime !== "function") cfg._clienteDoTime = cfg._clienteDoTime || {};
  const ler = async (docId) => {
    try {
      const doc = await colOrg(COL_PRECOS).doc(docId).get();
      return doc.exists ? doc.data() : null;
    } catch (e) {
      return null;
    }
  };
  const clientes = new Set();
  await Promise.all((times || []).map(async ({ id, clienteId }) => {
    if (!id) return;
    if (typeof cfg._clienteDoTime !== "function") cfg._clienteDoTime[id] = clienteId || "";
    if (clienteId) clientes.add(clienteId);
    const d = await ler(idDocPrecoTime(id));
    if (d && d.precos) cfg._precosTime[id] = d.precos;
    if (d && d.porAluno) cfg._precosAluno[id] = d.porAluno;
  }));
  await Promise.all([...clientes].map(async (id) => {
    const d = await ler(idDocPrecoCliente(id));
    if (d && d.precos) cfg._precosCliente[id] = d.precos;
  }));
}

// Preço de um tamanho já considerando o preço personalizado do time.
function precoDoTamanhoNoTime(tamanho, cfg, timeId) {
  return precoDoTamanho(tamanho, precosDoTime(cfg, timeId));
}

// Preço especial de UMA camiseta (definido na lista do Super Admin, ao lado
// da forma de pagamento). Fica no documento de preços do time (precos/time_ID
// → porAluno), então segue o mesmo sigilo dos preços do time. null = não tem.
function precoEspecialDoAluno(cfg, timeId, alunoId) {
  const m = cfg && cfg._precosAluno && cfg._precosAluno[timeId];
  const v = m ? Number(m[alunoId]) : NaN;
  return m && m[alunoId] != null && m[alunoId] !== "" && !isNaN(v) ? v : null;
}

// Preço de venda de uma camiseta: o especial dela, se houver; senão, o do
// tamanho no time (geral → cliente → time). É o que vale no pagamento, no
// Financeiro e no DRE.
function precoDoAluno(cfg, timeId, alunoId, tamanho) {
  const especial = precoEspecialDoAluno(cfg, timeId, alunoId);
  return especial != null ? especial : precoDoTamanhoNoTime(tamanho, cfg, timeId);
}

// Grupo de tamanho ao qual um tamanho pertence (ou null).
function grupoDoTamanho(tamanho) {
  return GRUPOS_TAMANHO.find((g) => g.tamanhos.includes(tamanho)) || null;
}

// Custo de impressão unitário de um tamanho (a partir do grupo).
function custoImpressaoDoTamanho(tamanho) {
  const grupo = grupoDoTamanho(tamanho);
  return grupo ? Number(grupo.custoImpressao || 0) : 0;
}

// Custo de costureira unitário de um tamanho (a partir do grupo).
function custoCostureiraDoTamanho(tamanho) {
  const grupo = grupoDoTamanho(tamanho);
  return grupo ? Number(grupo.custoCostureira || 0) : 0;
}

// Custo unitário total (Impressão + Costureira) de um tamanho.
function custoDoTamanho(tamanho) {
  return custoImpressaoDoTamanho(tamanho) + custoCostureiraDoTamanho(tamanho);
}

// Formata um número como moeda BRL (ex.: 45 -> "R$ 45,00").
function formatarReais(valor) {
  return "R$ " + Number(valor || 0).toFixed(2).replace(".", ",");
}

// Retorna o HTML do badge de status de pagamento de um aluno.
// Sinal: parte do valor que o pagante já deu (pagamentoSinal, em reais). A
// camiseta continua em aberto até ser marcada como paga; falta o restante.
function sinalDe(aluno) {
  const v = Number(aluno && aluno.pagamentoSinal);
  return isNaN(v) || v <= 0 ? 0 : Math.round(v * 100) / 100;
}

function badgePagamentoHtml(aluno) {
  // Camiseta interna (produção própria): custo entra no financeiro, sem receita.
  if (aluno.pago && aluno.pagamentoForma === "interno") {
    return '<span class="badge interno">Interno</span>';
  }
  if (aluno.pago) {
    const forma =
      aluno.pagamentoForma === "pix" ? " (PIX)" :
      aluno.pagamentoForma === "dinheiro" ? " (dinheiro)" : "";
    return `<span class="badge pago">Pago${forma}</span>`;
  }
  if (aluno.pagamentoDeclarado) {
    return '<span class="badge aguardando">Aguardando confirmação</span>';
  }
  if (sinalDe(aluno) > 0) {
    return `<span class="badge sinal" title="Pagou um sinal; falta o restante">Sinal ${formatarReais(sinalDe(aluno))}</span>`;
  }
  return '<span class="badge pendente">Pendente</span>';
}

// ---------------- Cadastro de camisetas ----------------

// Quantas camisetas iguais dá para cadastrar de uma vez.
const QTD_CAMISETAS_IGUAIS_MAX = 50;

function lerQuantidadeCamisetas(input) {
  const n = parseInt(input && input.value, 10);
  return Math.max(1, Math.min(QTD_CAMISETAS_IGUAIS_MAX, n || 1));
}

// Cadastra `quantidade` camisetas iguais no pedido. Cada uma vira um
// documento próprio — e a produção, o pagamento e a contagem por tamanho
// continuam vendo uma camiseta por linha, sem nada a mudar. As cópias levam
// o mesmo `grupoIguais`, para o número repetido entre elas não ser apontado
// como duplicado.
function cadastrarCamisetasIguais(timeId, dados, quantidade) {
  const col = colOrg(COL_TIMES).doc(timeId).collection("alunos");
  const qtd = Math.max(1, Math.min(QTD_CAMISETAS_IGUAIS_MAX, Number(quantidade) || 1));
  const doc = { ...dados, excluido: false, criadoEm: firebase.firestore.FieldValue.serverTimestamp() };
  if (qtd === 1) return col.add(doc);
  const lote = db.batch();
  const grupo = col.doc().id;
  for (let i = 0; i < qtd; i++) lote.set(col.doc(), { ...doc, grupoIguais: grupo });
  return lote.commit();
}

// Números repetidos no time — as cópias de um mesmo cadastro com quantidade
// (mesmo `grupoIguais`) contam uma vez só.
function numerosDuplicados(alunos) {
  const donos = {};
  (alunos || []).forEach((a) => {
    if (!a.numero) return;
    const n = String(a.numero);
    (donos[n] = donos[n] || new Set()).add(a.grupoIguais || a.id);
  });
  return Object.keys(donos).filter((n) => donos[n].size > 1);
}

// ---------------- Produção (o que vai ser impresso) ----------------

// Só entra na produção quem já pagou (a camiseta interna conta como paga).
// Quem não pagou fica pendente e não vai para a impressão.
function alunoSeraProduzido(aluno) {
  return !!(aluno && aluno.pago);
}

// Separa a lista em quem será produzido e quem ficou pendente.
function separarProducao(alunos) {
  const lista = alunos || [];
  return {
    produzir: lista.filter(alunoSeraProduzido),
    pendentes: lista.filter((a) => !alunoSeraProduzido(a))
  };
}

// Nome que vai estampado nas costas (cai para o nome do estudante se vazio).
function nomeNaCamiseta(aluno) {
  return String((aluno && (aluno.nomeCamiseta || aluno.nome)) || "").trim();
}

// Modelo de camiseta de um time: é a arte que vai ser impressa. Por padrão é o
// próprio nome do time (cada time tem a sua arte), mas dá para dar um nome de
// modelo na Configuração do time — assim dois times que usam a MESMA arte saem juntos
// num arquivo só, e um time cuja arte é diferente sai separado.
const MODELO_PADRAO = "Sem modelo";

function modeloDoTime(time) {
  const m = time && time.modeloCamiseta;
  const texto = String(m || "").trim();
  if (texto) return texto;
  return String((time && time.nome) || MODELO_PADRAO).trim() || MODELO_PADRAO;
}

// ============================================================
// VERSÕES DA CAMISETA — oficial, goleiro, uniformes escolares…
// ============================================================
// Um time pode ter quantas versões da camiseta quiser (goleiro, "Ensino
// Médio", "Fundamental", "Reserva"…). A oficial é a de base; cada versão
// tem nome e, se precisar, artes, brasão, fonte e ajustes próprios — o que
// ela não tiver usa o da oficial. Cada camiseta da lista escolhe a sua
// versão, e a produção separa as versões (cor ou arte diferente quer dizer
// arquivo de impressão diferente).
//
// No banco: time.producao.versoes = { [id]: { nome, ordem, ...arquivos } } e
// aluno.versao = id ("" = oficial). Dados antigos: time.producao.goleiro (os
// arquivos do goleiro) e aluno.goleiro (true) viram a versão "goleiro".

const VERSAO_GOLEIRO = "goleiro";
const NOME_VERSAO_OFICIAL = "Oficial";

// Times sem a lista nova começam com a versão "Goleiro" (o que existia antes).
function versoesBrutasDoTime(time) {
  const prod = (time && time.producao) || {};
  if (prod.versoes && typeof prod.versoes === "object") return prod.versoes;
  return { [VERSAO_GOLEIRO]: { nome: "Goleiro", ordem: 0, ...(prod.goleiro || {}) } };
}

// As versões do time além da oficial, na ordem: [{ id, nome }].
function versoesDoTime(time) {
  return Object.entries(versoesBrutasDoTime(time))
    .filter(([, v]) => v)
    .map(([id, v]) => ({ id, nome: String(v.nome || (id === VERSAO_GOLEIRO ? "Goleiro" : id)), ordem: Number(v.ordem) || 0 }))
    .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, "pt-BR"));
}

// A versão de uma camiseta ("" = oficial). Aceita a marca antiga de goleiro.
function versaoDoAluno(aluno) {
  if (!aluno) return "";
  if (typeof aluno.versao === "string") return aluno.versao;
  return aluno.goleiro ? VERSAO_GOLEIRO : "";
}

// Nome de uma versão do time ("Oficial" para a de base).
function nomeVersaoDoTime(time, versao) {
  if (!versao) return NOME_VERSAO_OFICIAL;
  const v = versoesDoTime(time).find((x) => x.id === versao);
  if (v) return v.nome;
  return versao === VERSAO_GOLEIRO ? "Goleiro" : versao;
}

// Nome da versão de uma camiseta ("" na oficial). Sem o time à mão (itens
// de produção), usa o nome guardado no item.
function nomeVersaoDoAluno(aluno, time) {
  const v = versaoDoAluno(aluno);
  if (!v) return "";
  if (time) return nomeVersaoDoTime(time, v);
  return (aluno && aluno.versaoNome) || (v === VERSAO_GOLEIRO ? "Goleiro" : v);
}

// A camiseta é de goleiro? (a versão "goleiro", vinda da marca antiga)
function ehGoleiro(aluno) {
  return versaoDoAluno(aluno) === VERSAO_GOLEIRO;
}

// Campos para gravar a versão numa camiseta. `goleiro` segue junto para as
// telas antigas (cache do navegador) não se perderem.
function camposVersaoAluno(versao) {
  return { versao: versao || "", goleiro: versao === VERSAO_GOLEIRO };
}

// Id novo para uma versão criada agora (a partir do nome).
function novoIdVersao(time, nome) {
  const usados = versoesBrutasDoTime(time);
  const base = slugify(nome) || "versao";
  let id = base, n = 2;
  while (usados[id] || id === "oficial") id = `${base}-${n++}`;
  return id;
}

// Ícone (js/icones.js) ou, numa página sem ele, o texto de reserva.
function iconeOu(nome, reserva) {
  return typeof icone === "function" ? icone(nome) : reserva;
}

function escapeHtmlVersao(texto) {
  return String(texto == null ? "" : texto).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Marca da versão para as listas que não têm a coluna de escolher
// (produção, levas, conferência). A oficial não ganha marca.
function badgeVersaoHtml(aluno, time) {
  const nome = nomeVersaoDoAluno(aluno, time);
  if (!nome) return "";
  const ic = ehGoleiro(aluno) ? iconeOu("hand", "🧤") : iconeOu("shirt", "👕");
  return `<span class="badge goleiro" title="Versão da camiseta: ${escapeHtmlVersao(nome)}">${ic} ${escapeHtmlVersao(nome)}</span>`;
}

// Opções do seletor de versão (<option>…), com a escolhida marcada. Uma
// versão que não existe mais no time ainda aparece, para não sumir calada.
function opcoesVersaoHtml(time, selecionada) {
  const lista = [{ id: "", nome: NOME_VERSAO_OFICIAL }].concat(versoesDoTime(time));
  if (selecionada && !lista.some((v) => v.id === selecionada)) {
    lista.push({ id: selecionada, nome: nomeVersaoDoTime(time, selecionada) });
  }
  return lista.map((v) => `<option value="${escapeHtmlVersao(v.id)}"${v.id === (selecionada || "") ? " selected" : ""}>${escapeHtmlVersao(v.nome)}</option>`).join("");
}

// Seletor da versão de uma camiseta — o mesmo na página do time e no Super
// Admin. `aoMudar(versao, sel)` é chamada a cada troca quando grava na hora;
// sem ela, o seletor só fica ali para ser lido ao salvar a linha inteira (é
// o caso da edição). O rótulo devolvido expõe o seletor em `.sel`.
function criarSeletorVersaoAluno(time, aluno, aoMudar) {
  const rotulo = document.createElement("label");
  rotulo.className = "seletor-versao-aluno";
  rotulo.title = "Versão da camiseta (oficial, goleiro…)";
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "Versão da camiseta de " + ((aluno && aluno.nome) || "esta pessoa"));
  sel.innerHTML = opcoesVersaoHtml(time, versaoDoAluno(aluno));
  const pintar = () => rotulo.classList.toggle("marcado", !!sel.value);
  pintar();
  sel.onchange = () => {
    pintar();
    if (aoMudar) aoMudar(sel.value, sel);
  };
  rotulo.appendChild(sel);
  rotulo.sel = sel;
  return rotulo;
}

// As versões na prévia do cliente (time.previaCliente.versoes): [{ id, nome,
// cena, frente, costas, arte, texturas }]. A prévia antiga tinha só
// `goleiro`.
function versoesDaPreviaCliente(pc) {
  if (!pc) return [];
  if (Array.isArray(pc.versoes)) return pc.versoes.filter(Boolean);
  return pc.goleiro ? [{ id: VERSAO_GOLEIRO, nome: "Goleiro", ...pc.goleiro }] : [];
}

// Contagem por versão (fora a oficial): [{ id, nome, n }], na ordem do time.
function contarVersoes(alunos, time) {
  const cont = new Map();
  (alunos || []).forEach((a) => {
    const v = versaoDoAluno(a);
    if (v) cont.set(v, (cont.get(v) || 0) + 1);
  });
  const ordem = versoesDoTime(time).map((v) => v.id);
  return [...cont.entries()]
    .sort((a, b) => ((ordem.indexOf(a[0]) + 1) || 999) - ((ordem.indexOf(b[0]) + 1) || 999))
    .map(([id, n]) => ({ id, nome: nomeVersaoDoTime(time, id), n }));
}

// Caixa de marcar genérica das colunas de marca da lista (Prof).
function criarCheckMarca(aluno, cfg, aoMudar) {
  const rotulo = document.createElement("label");
  rotulo.className = cfg.classe;
  rotulo.title = cfg.titulo;

  const chk = document.createElement("input");
  chk.type = "checkbox";
  chk.checked = !!cfg.marcado;
  chk.setAttribute("aria-label",
    "Marcar " + ((aluno && aluno.nome) || "esta camiseta") + " como " + cfg.palavra);

  // Ícone e palavra são separados de propósito: no celular a palavra some
  // (CSS) para a coluna não alargar a tabela, e o ícone continua identificando.
  const icone = document.createElement("span");
  icone.className = cfg.classe + "-icone";
  icone.innerHTML = iconeOu(cfg.icone, "");
  const texto = document.createElement("span");
  texto.className = cfg.classe + "-texto";

  const pintar = () => {
    icone.hidden = !chk.checked;
    texto.textContent = chk.checked ? cfg.palavra : "marcar";
  };
  pintar();

  chk.onchange = () => {
    pintar();
    if (aoMudar) aoMudar(chk.checked, chk);
  };

  rotulo.appendChild(chk);
  rotulo.appendChild(icone);
  rotulo.appendChild(texto);
  rotulo.chk = chk;
  return rotulo;
}

// ============================================================
// PROF — camiseta de professor
// ============================================================
// Marca só de organização (o campo `prof` do aluno): ajuda a separar e
// entregar as camisetas dos professores. Não muda nada na produção — a
// camiseta sai no mesmo CSV e na mesma leva das demais.

function ehProf(aluno) {
  return !!(aluno && aluno.prof);
}

function badgeProfHtml(aluno) {
  return ehProf(aluno)
    ? '<span class="badge prof" title="Camiseta de professor">' + iconeOu("graduation-cap", "🎓") + ' Prof</span>'
    : "";
}

// ---------------- Elementos tirados de UMA camiseta ----------------
// No pedido, a organização pode tirar o brasão, o nome ou o número de uma
// camiseta só (aluno.sem = { brasao: true, nome: true, numero: true }). A
// folha de impressão sai sem esses elementos para ela; o resto do time segue
// o layout normal.
const ELEMENTOS_TIRAVEIS = [
  { id: "brasao", rotulo: "Brasão", curto: "brasão", icone: "shield" },
  { id: "nome", rotulo: "Nome", curto: "nome", icone: "type" },
  { id: "numero", rotulo: "Número", curto: "nº", icone: "hash" }
];

// { brasao, nome, numero } só com os que estão tirados (true).
function semElementos(aluno) {
  const s = (aluno && aluno.sem) || {};
  const saida = {};
  ELEMENTOS_TIRAVEIS.forEach((e) => { if (s[e.id]) saida[e.id] = true; });
  return saida;
}

function badgeSemElementosHtml(aluno) {
  const s = semElementos(aluno);
  const tirados = ELEMENTOS_TIRAVEIS.filter((e) => s[e.id]);
  if (!tirados.length) return "";
  return '<span class="badge sem-elementos" title="Esta camiseta sai sem: ' +
    tirados.map((e) => e.rotulo.toLowerCase()).join(", ") + '">sem ' +
    tirados.map((e) => e.curto).join(", ") + "</span>";
}

// Número e nome na camiseta como aparecem nas listas: tirados desta
// camiseta, viram "sem nº" / "sem nome" (o valor guardado não se perde).
function escapeListaHtml(texto) {
  const div = document.createElement("div");
  div.textContent = texto ?? "";
  return div.innerHTML;
}
function numeroDaListaHtml(aluno) {
  if (semElementos(aluno).numero) return '<span class="tirado-lista" title="Número tirado desta camiseta">sem nº</span>';
  return escapeListaHtml(String((aluno && aluno.numero) || "-"));
}
function nomeCamisetaDaListaHtml(aluno, valor) {
  if (semElementos(aluno).nome) return '<span class="tirado-lista" title="Nome tirado desta camiseta">sem nome</span>';
  return escapeListaHtml(String(valor != null ? valor : (aluno && aluno.nomeCamiseta) || "-"));
}

// Três botões de liga/desliga (brasão, nome, número) para uma camiseta.
// aoMudar(id, tirar, botao) grava; o botão já troca de estado na hora.
function criarChavesSemElementos(aluno, aoMudar) {
  const caixa = document.createElement("span");
  caixa.className = "chaves-sem";
  const s = semElementos(aluno);
  ELEMENTOS_TIRAVEIS.forEach((e) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chave-sem" + (s[e.id] ? " tirado" : "");
    const pintar = () => {
      const tirado = b.classList.contains("tirado");
      b.title = tirado ? `Sem ${e.rotulo.toLowerCase()} — clique para pôr de volta` : `Tirar o ${e.rotulo.toLowerCase()} desta camiseta`;
      b.setAttribute("aria-pressed", tirado ? "true" : "false");
      b.setAttribute("aria-label", (tirado ? "Pôr de volta o " : "Tirar o ") + e.rotulo.toLowerCase() + " de " + ((aluno && aluno.nome) || "esta camiseta"));
    };
    b.innerHTML = iconeOu(e.icone, "") + `<span class="chave-sem-texto">${e.rotulo}</span>`;
    pintar();
    b.onclick = () => {
      b.classList.toggle("tirado");
      pintar();
      if (aoMudar) aoMudar(e.id, b.classList.contains("tirado"), b);
    };
    caixa.appendChild(b);
  });
  return caixa;
}

function criarCheckProf(aluno, aoMudar) {
  return criarCheckMarca(aluno, {
    classe: "check-prof",
    titulo: "Camiseta de professor (só para organização)",
    icone: "graduation-cap",
    palavra: "prof",
    marcado: ehProf(aluno)
  }, aoMudar);
}

// Na produção, cada versão vira uma variação do modelo: como a cor ou a arte
// da camiseta é outra, ela não pode sair no mesmo arquivo de impressão do
// restante ("<modelo> — <versão>").
const SEPARADOR_MODELO_VERSAO = " — ";
const SUFIXO_MODELO_GOLEIRO = SEPARADOR_MODELO_VERSAO + "goleiro";

function modeloComVersao(modelo, nomeVersao) {
  const base = String(modelo || MODELO_PADRAO).trim() || MODELO_PADRAO;
  return nomeVersao ? base + SEPARADOR_MODELO_VERSAO + String(nomeVersao).toLowerCase() : base;
}

// Sufixo de arquivo de uma versão ("-goleiros", "-ensino-medio").
function sufixoArquivoVersao(versao, nomeVersao) {
  if (!versao) return "";
  if (versao === VERSAO_GOLEIRO) return "-goleiros";
  return "-" + (slugify(nomeVersao || versao) || "versao");
}

// Nome de arquivo irmão ("producao-time.csv" + "-goleiros" ->
// "producao-time-goleiros.csv").
function nomeComSufixo(nomeArquivo, sufixo) {
  const base = String(nomeArquivo || "").replace(/\.csv$/i, "");
  return base + sufixo + ".csv";
}

// CSV de produção com as versões à parte: o arquivo principal (oficial) sai
// igual ao de sempre (mesmo nome, mesmo formato) e cada versão presente na
// lista sai num "-<versão>.csv". `timeDe(aluno)` diz o time de cada camiseta
// (para o nome da versão). Devolve [{ nome, n }] das versões à parte e
// quantas saíram no principal.
function baixarCSVProducaoSeparado(nomeArquivo, alunos, timeDe) {
  const produzir = (alunos || []).filter(alunoSeraProduzido);
  const grupos = new Map();
  const demais = [];
  produzir.forEach((a) => {
    const v = versaoDoAluno(a);
    if (!v) { demais.push(a); return; }
    const nome = nomeVersaoDoAluno(a, timeDe ? timeDe(a) : null);
    const suf = sufixoArquivoVersao(v, nome);
    if (!grupos.has(suf)) grupos.set(suf, { nome, itens: [] });
    grupos.get(suf).itens.push(a);
  });

  if (demais.length > 0) baixarCSVProducaoItens(nomeArquivo, demais);
  // O navegador barra vários downloads disparados no mesmo instante: cada
  // arquivo a mais sai logo depois, com um respiro.
  let atraso = demais.length > 0 ? 400 : 0;
  [...grupos.entries()].forEach(([suf, g]) => {
    const nome = nomeComSufixo(nomeArquivo, suf);
    if (!atraso) baixarCSVProducaoItens(nome, g.itens);
    else setTimeout(() => baixarCSVProducaoItens(nome, g.itens), atraso);
    atraso += 400;
  });
  return {
    versoes: [...grupos.entries()].map(([suf, g]) => ({ nome: g.nome, arquivo: nomeComSufixo(nomeArquivo, suf), n: g.itens.length })),
    demais: demais.length
  };
}

// Uma linha do CSV de produção: nome na camiseta (A), número (B), tamanho (C).
function linhaProducaoDe(item) {
  // Nome ou número tirados desta camiseta (no pedido) vão em branco.
  const sem = semElementos(item);
  return [sem.nome ? "" : nomeNaCamiseta(item), sem.numero ? "" : (item && item.numero) || "", (item && item.tamanho) || ""];
}

// CSV no padrão do programa de impressão a partir de itens JÁ escolhidos, sem
// filtrar por pagamento: quem decide o que entra é o Super Admin, na aba
// Produção (é assim que dá para adiantar camisetas ainda não pagas — as dos
// professores, por exemplo). Devolve quantas linhas foram geradas.
function baixarCSVProducaoItens(nomeArquivo, itens) {
  const linhas = (itens || []).map(linhaProducaoDe);
  if (linhas.length === 0) return 0;
  baixarCSV(nomeArquivo, linhas, { separador: ",", bom: false });
  return linhas.length;
}

// CSV no padrão do programa de impressão: SEM cabeçalho e separado por vírgula,
// com nome na camiseta (coluna A), número (B) e tamanho (C). Só entram as
// camisetas que serão produzidas. Devolve quantas linhas foram geradas.
function baixarCSVProducao(nomeArquivo, alunos) {
  return baixarCSVProducaoItens(nomeArquivo, (alunos || []).filter(alunoSeraProduzido));
}

// Camiseta interna: paga como "interno" (produção própria, sem receita).
function ehInterno(aluno) {
  return !!(aluno && aluno.pago && aluno.pagamentoForma === "interno");
}

// Normaliza um telefone para o formato do WhatsApp (só dígitos, com DDI).
// Se vier com 10/11 dígitos (DDD + número), assume Brasil e prefixa 55.
function normalizarTelefoneWhats(tel) {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return "";
  if ((d.length === 10 || d.length === 11) && !d.startsWith("55")) d = "55" + d;
  return d;
}

// Monta o link wa.me com texto pré-preenchido (ou "" se telefone inválido).
function linkWhatsapp(tel, texto) {
  const fone = normalizarTelefoneWhats(tel);
  if (fone.length < 10) return "";
  return "https://wa.me/" + fone + "?text=" + encodeURIComponent(texto || "");
}

// Formata um telefone brasileiro para exibir: "(11) 91234-5678".
// Se não reconhecer o formato, devolve o que foi digitado, sem inventar nada.
function formatarTelefone(tel) {
  const texto = String(tel || "").trim();
  let d = texto.replace(/\D/g, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return texto;
}

// ---------------- Representante do time (contato rápido) ----------------

// Contato do representante guardado no time ({ nome, telefone }).
function contatoDoTime(time) {
  return {
    nome: String((time && time.representanteNome) || "").trim(),
    telefone: String((time && time.representanteTelefone) || "").trim()
  };
}

function timeTemContato(time) {
  const c = contatoDoTime(time);
  return !!(c.nome || c.telefone);
}

// Mensagem que já vai escrita no WhatsApp, para não começar do zero.
function mensagemParaRepresentante(time) {
  const c = contatoDoTime(time);
  const primeiroNome = c.nome ? c.nome.split(/\s+/)[0] : "";
  const nomeTime = (time && time.nome) || "";
  return (
    (primeiroNome ? `Olá, ${primeiroNome}! ` : "Olá! ") +
    `Aqui é da organização do interclasse, sobre o pedido de camisetas do time ${nomeTime}` +
    ` (situação: ${labelStatus(statusPedidoDe(time))}).`
  );
}

// Link do WhatsApp do representante ("" quando não dá para abrir).
function linkRepresentante(time) {
  const c = contatoDoTime(time);
  return linkWhatsapp(c.telefone, mensagemParaRepresentante(time));
}

// Formata um instante em millis (Date.now()) como "dd/mm/aaaa hh:mm".
function formatarMillis(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// Campos da camiseta que podem ser corrigidos por um pedido de ajuste.
const CAMPOS_AJUSTE = [
  { key: "nome", label: "Nome" },
  { key: "tamanho", label: "Tamanho" },
  { key: "numero", label: "Número" },
  { key: "nomeCamiseta", label: "Nome na camiseta" }
];

// HTML da proposta de ajuste (valor atual → valor sugerido), quando houver.
function propostaAjusteHtml(aluno) {
  const p = aluno && aluno.ajusteProposto;
  if (!p || typeof p !== "object") return "";
  const linhas = CAMPOS_AJUSTE
    .filter((c) => p[c.key] !== undefined)
    .map((c) => {
      const de = (aluno[c.key] === undefined || aluno[c.key] === "") ? "-" : String(aluno[c.key]);
      const para = (p[c.key] === undefined || p[c.key] === "") ? "-" : String(p[c.key]);
      return `<li>${c.label}: <span class="prop-de">${escaparHtml(de)}</span> → <span class="prop-para">${escaparHtml(para)}</span></li>`;
    })
    .join("");
  if (!linhas) return "";
  const obs = aluno.ajusteMotivo ? `<div class="prop-obs">Obs.: ${escaparHtml(aluno.ajusteMotivo)}</div>` : "";
  return `<div class="ajuste-proposto"><strong>Ajuste solicitado</strong><ul>${linhas}</ul>${obs}</div>`;
}

// Resumo em texto das mudanças propostas (para histórico/CSV).
function resumoMudancasAjuste(aluno, proposto) {
  return CAMPOS_AJUSTE
    .filter((c) => proposto[c.key] !== undefined)
    .map((c) => {
      const de = (aluno[c.key] === undefined || aluno[c.key] === "") ? "-" : String(aluno[c.key]);
      return `${c.label}: ${de} → ${proposto[c.key] || "-"}`;
    })
    .join("; ");
}

// HTML do histórico de ajustes de uma unidade (solicitações e resoluções).
function historicoAjusteHtml(aluno) {
  const h = aluno && Array.isArray(aluno.ajusteHistorico) ? aluno.ajusteHistorico : [];
  if (h.length === 0) return "";
  const itens = h
    .slice()
    .sort((a, b) => (a.em || 0) - (b.em || 0))
    .map((e) => {
      const quando = formatarMillis(e.em);
      const label = e.tipo === "resolvido" ? "Ajuste resolvido" : "Ajuste solicitado";
      const detalhe = e.mudancas ? " — " + escaparHtml(e.mudancas) : (e.motivo ? ": " + escaparHtml(e.motivo) : "");
      const obs = e.mudancas && e.motivo ? ` (${escaparHtml(e.motivo)})` : "";
      return `<li>${quando ? quando + " — " : ""}${label}${detalhe}${obs}</li>`;
    })
    .join("");
  // <details> recolhível (fechado por padrão) para não alongar a página.
  return `<details class="hist-ajuste"><summary>Histórico de ajustes (${h.length})</summary><ul>${itens}</ul></details>`;
}

// ============================================================
// STATUS DO PEDIDO (etapas do time)
// ============================================================
const STATUS_PEDIDO = [
  { id: "aberto", label: "Aberto" },
  { id: "pagamento_1", label: "Pagamento 1º lote" },
  { id: "pagamento_1_encerrado", label: "Pagamento 1º lote encerrado" },
  { id: "pagamento_2", label: "Pagamento 2º lote" },
  { id: "pagamento_2_encerrado", label: "Pagamento 2º lote encerrado" },
  // Última etapa: o pedido acabou de vez e vai para o ARQUIVO — sai da lista
  // principal e do Kanban do painel e da tela inicial, mas continua existindo
  // (e contando no Financeiro). Para desarquivar, basta trocar o status.
  { id: "finalizado", label: "Finalizado" },
  // Status especiais (fora da linha do tempo): param tudo para os usuários —
  // sem cadastrar/editar nomes e sem receber pagamento. Só o admin muda.
  // "Suspenso" é a pausa temporária (o pedido volta de onde parou);
  // "Bloqueado" é a trava por decisão da organização (pendência com o cliente,
  // pedido em disputa...), até que ela mesma resolva e devolva o status.
  { id: "suspenso", label: "Suspenso" },
  { id: "bloqueado", label: "Bloqueado" },
  // Fim sem conclusão: o pedido foi CANCELADO (não vai ser produzido) ou só
  // OCULTADO pelo admin (teste, duplicado, pedido que não interessa mais).
  // Os dois travam tudo para os usuários e saem das listas do dia a dia,
  // indo cada um para a sua seção recolhível na aba Inicial. Para trazer de
  // volta, basta trocar o status. (O id é "ocultado" porque "oculto" já é a
  // classe CSS que esconde elementos.)
  { id: "cancelado", label: "Cancelado" },
  { id: "ocultado", label: "Oculto" }
];

// A produção (impressão, costura, logística, entrega) agora é acompanhada por
// LOTE (as levas da aba Produção — ver STATUS_LOTE), não pelo pedido. Os
// times gravados com a sequência antiga caem na etapa equivalente da nova.
const STATUS_PEDIDO_ANTIGO = {
  fechado: "pagamento_1",
  pagamento_andamento: "pagamento_1",
  pagamento_encerrado: "pagamento_1_encerrado",
  impressao: "pagamento_1_encerrado",
  costura: "pagamento_1_encerrado",
  logistica: "pagamento_1_encerrado",
  entregue: "pagamento_1_encerrado"
};

// Status que NÃO fazem parte da linha do tempo do pedido: ficam fora da barra
// de etapas e travam o pedido, apesar de virem no fim da lista acima.
const STATUS_FORA_DA_LINHA = ["suspenso", "bloqueado", "cancelado", "ocultado"];

// Status que tiram o pedido das listas do dia a dia (aba Inicial, Kanban,
// loja): cada um vira uma seção recolhível no fim da lista do admin.
const STATUS_ARQUIVO = ["finalizado", "cancelado", "ocultado"];

function statusForaDaLinha(statusId) {
  return STATUS_FORA_DA_LINHA.includes(statusId);
}

// Status atual do time (com compatibilidade para times antigos que só têm
// `fechado` ou que ainda estão num status da sequência antiga).
function statusPedidoDe(time) {
  if (time && time.statusPedido) return STATUS_PEDIDO_ANTIGO[time.statusPedido] || time.statusPedido;
  return time && time.fechado ? "pagamento_1" : "aberto";
}

function indiceStatus(id) {
  return STATUS_PEDIDO.findIndex((s) => s.id === id);
}

function labelStatus(id) {
  const s = STATUS_PEDIDO.find((x) => x.id === (STATUS_PEDIDO_ANTIGO[id] || id));
  return s ? s.label : id;
}

// Pedido finalizado: arquivado (fora das listas do dia a dia).
function pedidoFinalizado(time) {
  return statusPedidoDe(time) === "finalizado";
}

// Pedido fora das listas do dia a dia: finalizado, cancelado ou oculto.
function pedidoArquivado(time) {
  return STATUS_ARQUIVO.includes(statusPedidoDe(time));
}

// Pedido cancelado ou oculto: some e trava tudo para os usuários.
function pedidoCancelado(time) {
  return statusPedidoDe(time) === "cancelado";
}
function pedidoOcultado(time) {
  return statusPedidoDe(time) === "ocultado";
}

// O time está aberta para o representante editar quando o status é "aberto".
function pedidoAberto(time) {
  return statusPedidoDe(time) === "aberto";
}

// Pedido suspenso: tudo parado para os usuários (sem cadastro e sem pagamento).
function pedidoSuspenso(time) {
  return statusPedidoDe(time) === "suspenso";
}

// Pedido bloqueado: mesma trava do suspenso, mas por decisão da organização.
function pedidoBloqueado(time) {
  return statusPedidoDe(time) === "bloqueado";
}

// Pedido travado (suspenso, bloqueado, cancelado ou oculto): nada de cadastro nem de pagamento.
function pedidoTravado(time) {
  return statusForaDaLinha(statusPedidoDe(time));
}

// Etapas em que o representante ainda pode ADICIONAR/EDITAR nomes na lista:
// aberto e as duas janelas de pagamento (quem ficou de fora do 1º lote ainda
// entra no 2º). Com o pagamento de um lote encerrado, a lista trava.
// "Suspenso" e "Bloqueado" ficam de fora (travam tudo).
function pedidoAceitaCadastro(time) {
  const s = statusPedidoDe(time);
  return s === "aberto" || s === "pagamento_1" || s === "pagamento_2";
}

// Etapas em que dá para PAGAR: as janelas de pagamento do 1º e do 2º lote.
function pedidoAceitaPagamento(time) {
  const s = statusPedidoDe(time);
  return s === "pagamento_1" || s === "pagamento_2";
}

// Depois que o pagamento do 1º lote encerra, o pedido já está sendo produzido:
// o que foi pago vai para os lotes de produção e o que não foi fica em aberto
// (pode entrar no 2º lote). Os status fora da linha do tempo ("Suspenso" e
// "Bloqueado") ficam de fora, apesar de virem depois na lista.
function pedidoEmProducao(time) {
  const s = statusPedidoDe(time);
  return !statusForaDaLinha(s) && indiceStatus(s) >= indiceStatus("pagamento_1_encerrado");
}

// Classe CSS do badge conforme o status (usada em todas as telas).
function classeBadgeStatus(statusId) {
  statusId = STATUS_PEDIDO_ANTIGO[statusId] || statusId;
  if (statusId === "aberto") return "aberto";
  if (statusId === "pagamento_1" || statusId === "pagamento_2") return "aguardando";
  if (statusId === "finalizado") return "finalizado";
  if (statusId === "suspenso") return "suspenso";
  if (statusId === "bloqueado") return "bloqueado";
  if (statusId === "cancelado") return "cancelado";
  if (statusId === "ocultado") return "ocultado";
  return "fechado";
}

// Se o time tem data limite (string "YYYY-MM-DD") vencida e ainda está "aberto",
// retorna "pagamento_1" (fechamento automático: a lista fecha e começa o
// pagamento do 1º lote). Caso contrário, null (sem mudança).
function statusAutoPorData(time) {
  if (statusPedidoDe(time) !== "aberto" || !time.dataLimite) return null;
  const limite = new Date(time.dataLimite + "T23:59:59");
  if (isNaN(limite.getTime())) return null;
  return Date.now() > limite.getTime() ? "pagamento_1" : null;
}

// Renderiza a barra de acompanhamento (etapas do pedido) em `container`.
function renderizarBarraStatus(container, statusId) {
  if (!container) return;
  container.className = "barra-status";
  container.innerHTML = "";

  // Suspenso e bloqueado não fazem parte da linha do tempo: mostram um
  // indicador destacado no lugar das etapas.
  if (statusForaDaLinha(statusId)) {
    const etapa = document.createElement("span");
    etapa.className = "status-etapa " + statusId + " atual";
    const rotulos = {
      bloqueado: ["ban", "Pedido bloqueado"],
      cancelado: ["x", "Pedido cancelado"],
      ocultado: ["eye-off", "Pedido indisponível"],
      suspenso: ["circle-pause", "Pedido suspenso"]
    };
    const [ic, txt] = rotulos[statusId] || rotulos.suspenso;
    etapa.innerHTML = iconeOu(ic, "") + " " + txt;
    container.appendChild(etapa);
    return;
  }

  const atual = indiceStatus(statusId);
  STATUS_PEDIDO.forEach((s, i) => {
    if (statusForaDaLinha(s.id)) return; // fora da linha do tempo
    const etapa = document.createElement("span");
    etapa.className = "status-etapa" + (i < atual ? " concluida" : i === atual ? " atual" : "");
    etapa.textContent = s.label;
    container.appendChild(etapa);
  });
}

// ============================================================
// STATUS DO LOTE (levas da aba Produção)
// ============================================================
// Depois de paga, a camiseta entra num lote de produção, e é o lote que anda
// pelas etapas abaixo. Cada camiseta de pedido que está num lote guarda uma
// cópia do lote em `loteProducao` ({ id, nome, status }) — é por ela que a
// página do time mostra o andamento, já que os lotes em si são só do admin.
const STATUS_LOTE = [
  { id: "design", label: "Design" },
  { id: "impressao", label: "Impressão e corte" },
  { id: "costura", label: "Costura" },
  { id: "logistica", label: "Logística" },
  { id: "entregue", label: "Entregue" },
  { id: "finalizado", label: "Finalizado" }
];

// Levas gravadas com os status antigos caem na etapa equivalente.
const STATUS_LOTE_ANTIGO = { aberta: "design", enviada: "impressao", concluida: "finalizado" };

function normalizarStatusLote(id) {
  const s = STATUS_LOTE_ANTIGO[id] || id;
  return STATUS_LOTE.some((x) => x.id === s) ? s : STATUS_LOTE[0].id;
}

function labelStatusLote(id) {
  const s = normalizarStatusLote(id);
  return STATUS_LOTE.find((x) => x.id === s).label;
}

function classeBadgeLote(id) {
  const s = normalizarStatusLote(id);
  if (s === "finalizado") return "finalizado";
  if (s === "entregue") return "pago";
  if (s === "design") return "aberto";
  return "aguardando";
}

// Barra de etapas de um lote (mesmo visual da barra do pedido).
function renderizarBarraLote(container, statusId) {
  if (!container) return;
  container.className = "barra-status";
  container.innerHTML = "";
  const atual = STATUS_LOTE.findIndex((s) => s.id === normalizarStatusLote(statusId));
  STATUS_LOTE.forEach((s, i) => {
    const etapa = document.createElement("span");
    etapa.className = "status-etapa" + (i < atual ? " concluida" : i === atual ? " atual" : "");
    etapa.textContent = s.label;
    container.appendChild(etapa);
  });
}

// ============================================================
// LISTA AGRUPADA (página do time e Super Admin)
// ============================================================
// Em cima as camisetas em aberto (não pagas); embaixo as que estão em
// produção, separadas por lote, cada lote com a sua barra de etapas.

// Desenha a lista agrupada em `tbody`. Opções: colunas (da tabela),
// ajudaAberto (texto sob "em aberto") e criarLinha(aluno) -> <tr>.
function preencherListaAgrupada(tbody, alunos, { colunas, ajudaAberto, criarLinha }) {
  gruposDaLista(alunos, ajudaAberto).forEach((grupo) => {
    if (grupo.secao) tbody.appendChild(criarLinhaSecao(grupo.secao, grupo.ajuda, colunas));
    if (grupo.titulo) tbody.appendChild(criarLinhaGrupo(grupo, colunas));
    grupo.alunos.forEach((aluno) => tbody.appendChild(criarLinha(aluno)));
  });
}

// Separa a lista em: camisetas em aberto (não pagas), camisetas em produção
// (uma entrada por lote) e as pagas que ainda esperam entrar num lote. A
// camiseta que está num lote vai para ele mesmo sem pagamento (produção
// adiantada pela organização, como a dos professores).
function gruposDaLista(alunos, ajudaAberto) {
  const emAberto = [];
  const aguardando = [];
  const porLote = new Map();
  alunos.forEach((a) => {
    const lote = a.loteProducao;
    if (lote && lote.id) {
      if (!porLote.has(lote.id)) porLote.set(lote.id, { lote, alunos: [] });
      porLote.get(lote.id).alunos.push(a);
    } else if (a.pago) {
      aguardando.push(a);
    } else {
      emAberto.push(a);
    }
  });

  const grupos = [];
  if (emAberto.length > 0) {
    grupos.push({
      secao: `Camisetas em aberto (não pagas) — ${emAberto.length}`,
      ajuda: ajudaAberto || "",
      alunos: emAberto
    });
  }

  const lotes = [...porLote.values()].sort((a, b) =>
    String(a.lote.nome || "").localeCompare(String(b.lote.nome || ""), "pt-BR", { numeric: true })
  );
  if (lotes.length > 0 || aguardando.length > 0) {
    const nProducao = lotes.reduce((s, l) => s + l.alunos.length, 0) + aguardando.length;
    lotes.forEach((l, i) => {
      grupos.push({
        secao: i === 0 ? `Camisetas em produção por lote — ${nProducao}` : "",
        titulo: `${l.lote.nome || "Lote"} — ${l.alunos.length} camiseta(s)`,
        status: l.lote.status,
        alunos: l.alunos
      });
    });
    if (aguardando.length > 0) {
      grupos.push({
        secao: lotes.length === 0 ? `Camisetas em produção por lote — ${nProducao}` : "",
        titulo: `Pagas, aguardando lote — ${aguardando.length} camiseta(s)`,
        alunos: aguardando
      });
    }
  }
  return grupos;
}

// Linha de título de um bloco da lista ("em aberto" / "em produção").
function criarLinhaSecao(texto, ajuda, colunas) {
  const tr = document.createElement("tr");
  tr.className = "linha-secao-lista";
  const td = document.createElement("td");
  td.colSpan = colunas;
  td.dataset.label = "";
  td.innerHTML = `<strong>${escaparHtml(texto)}</strong>` +
    (ajuda ? `<br><small class="pix-ajuda">${escaparHtml(ajuda)}</small>` : "");
  tr.appendChild(td);
  return tr;
}

// Linha de título de um lote: nome e a barra de etapas da produção.
function criarLinhaGrupo(grupo, colunas) {
  const tr = document.createElement("tr");
  tr.className = "linha-lote-lista";
  const td = document.createElement("td");
  td.colSpan = colunas;
  td.dataset.label = "";
  const titulo = document.createElement("div");
  titulo.className = "lote-lista-titulo";
  titulo.innerHTML = iconeOu("factory", "") + " " + escaparHtml(grupo.titulo);
  td.appendChild(titulo);
  if (grupo.status !== undefined) {
    const barra = document.createElement("div");
    renderizarBarraLote(barra, grupo.status);
    td.appendChild(barra);
  }
  tr.appendChild(td);
  return tr;
}

// ============================================================
// CARRINHO — pagar várias camisetas de uma vez, sem login
// ============================================================
// O carrinho é uma lista guardada NESTE navegador (localStorage): não existe
// conta nem cadastro, e cada pessoa tem o seu. Ele vale para o site inteiro,
// não para um time só — um responsável com filhos em times diferentes junta
// tudo num pagamento só.
//
// Cada item guarda uma cópia do que a tela precisa (nome, tamanho, nome do
// time e valor), para a barra do carrinho aparecer sem ler o banco de novo.
// Antes de pagar, tudo é reconferido no Firestore — ver revalidarCarrinho().

const CHAVE_CARRINHO = "carrinho-interclasse";

// Identidade de um item: a camiseta é única dentro do time.
function chaveDoItem(timeId, alunoId) {
  return timeId + "/" + alunoId;
}

// localStorage pode falhar (janela anônima, site sem permissão de dados):
// aí o carrinho só deixa de sobreviver ao recarregar, o resto continua igual.
function lerCarrinho() {
  try {
    const bruto = localStorage.getItem(CHAVE_CARRINHO);
    const lista = bruto ? JSON.parse(bruto) : [];
    if (!Array.isArray(lista)) return [];
    return lista.filter((i) => i && typeof i.timeId === "string" && typeof i.alunoId === "string");
  } catch (e) {
    return [];
  }
}

function gravarCarrinho(itens) {
  try {
    localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(itens || []));
  } catch (e) {
    console.warn("Não deu para guardar o carrinho neste navegador.", e);
  }
}

function carrinhoTem(itens, timeId, alunoId) {
  const chave = chaveDoItem(timeId, alunoId);
  return (itens || []).some((i) => chaveDoItem(i.timeId, i.alunoId) === chave);
}

// Adiciona (sem repetir) e devolve a lista nova.
function carrinhoAdicionar(itens, item) {
  const lista = itens || [];
  if (carrinhoTem(lista, item.timeId, item.alunoId)) return lista;
  return lista.concat([item]);
}

function carrinhoRemover(itens, timeId, alunoId) {
  const chave = chaveDoItem(timeId, alunoId);
  return (itens || []).filter((i) => chaveDoItem(i.timeId, i.alunoId) !== chave);
}

// Soma do carrinho e quantos itens ficaram sem preço definido.
function carrinhoTotal(itens) {
  let total = 0;
  let semPreco = 0;
  (itens || []).forEach((i) => {
    const valor = Number(i.valor || 0);
    if (valor > 0) total += valor; else semPreco++;
  });
  return { total, semPreco };
}

// Nomes dos times representados no carrinho, na ordem em que aparecem.
function carrinhoTimes(itens) {
  const nomes = [];
  (itens || []).forEach((i) => {
    const nome = i.time || i.timeId;
    if (!nomes.includes(nome)) nomes.push(nome);
  });
  return nomes;
}

// Uma camiseta pode ser paga agora? Vale para o time dela, não para o time
// da página aberta — é o que permite juntar filhos de times diferentes.
function podePagarAgora(time, aluno) {
  if (!time || pedidoTravado(time) || !pedidoAceitaPagamento(time)) return false;
  if (!aluno || aluno.excluido || aluno.pago || aluno.ajusteSolicitado) return false;
  // Com sinal, o restante é cobrado pela organização (o site cobraria o
  // preço cheio).
  if (sinalDe(aluno) > 0) return false;
  return true;
}

// Reconfere o carrinho guardado e salva o resultado.
async function revalidarCarrinho(cfg) {
  const resultado = await revalidarItens(cfg, lerCarrinho());
  gravarCarrinho(resultado.itens);
  return resultado;
}

// Reconfere uma lista de itens no Firestore: atualiza nome/tamanho/preço de
// cada camiseta e tira o que não pode mais ser pago (já paga, apagada da
// lista, com ajuste em aberto, ou de um time que saiu da fase de pagamento).
// Devolve { itens, removidos } — `removidos` alimenta o aviso na tela.
async function revalidarItens(cfg, lista) {
  const itens = lista || [];
  if (itens.length === 0) return { itens: [], removidos: [] };

  // Um `get` por time e um por camiseta: o carrinho é pequeno por natureza.
  const times = {};
  await Promise.all(
    [...new Set(itens.map((i) => i.timeId))].map(async (timeId) => {
      try {
        const doc = await colOrg(COL_TIMES).doc(timeId).get();
        times[timeId] = doc.exists ? doc.data() : null;
      } catch (e) {
        times[timeId] = undefined; // erro de leitura: mantém o item como está
      }
    })
  );

  // Preços especiais dos times do carrinho (e dos clientes deles).
  await carregarPrecosEspeciais(cfg, Object.entries(times)
    .filter(([, t]) => t)
    .map(([id, t]) => ({ id, clienteId: clienteIdDoTime(t) })));

  const validos = [];
  const removidos = [];
  await Promise.all(
    itens.map(async (item) => {
      const time = times[item.timeId];
      if (time === undefined) { validos.push(item); return; } // não deu para conferir
      if (time === null) { removidos.push(item); return; }    // time apagado

      let aluno = null;
      try {
        const doc = await colOrg(COL_TIMES).doc(item.timeId)
          .collection("alunos").doc(item.alunoId).get();
        aluno = doc.exists ? doc.data() : null;
      } catch (e) {
        validos.push(item);
        return;
      }
      if (!podePagarAgora(time, aluno)) { removidos.push(item); return; }

      validos.push({
        timeId: item.timeId,
        alunoId: item.alunoId,
        nome: aluno.nome || "",
        tamanho: aluno.tamanho || "",
        numero: aluno.numero || "",
        nomeCamiseta: aluno.nomeCamiseta || "",
        time: time.nome || item.timeId,
        valor: Number(precoDoAluno(cfg, item.timeId, item.alunoId, aluno.tamanho) || 0)
      });
    })
  );

  // Mantém a ordem em que foram colocados no carrinho.
  const ordem = itens.map((i) => chaveDoItem(i.timeId, i.alunoId));
  validos.sort((a, b) => ordem.indexOf(chaveDoItem(a.timeId, a.alunoId)) - ordem.indexOf(chaveDoItem(b.timeId, b.alunoId)));

  return { itens: validos, removidos };
}

// ---------------- Cobrança juntada (link mandado pela organização) ----------------
// A organização junta camisetas de times diferentes (as dos professores, por
// exemplo) e manda UM link. Ele leva só os ids — `?cobrar=time/aluno,time/aluno` —
// e quem abre ganha essas camisetas no carrinho, já no pagamento. Nome, preço
// e se ainda dá para pagar vêm do banco, pela reconferência de sempre.

function textoCobranca(itens) {
  return (itens || []).map((i) => chaveDoItem(i.timeId, i.alunoId)).join(",");
}

// Lê o `?cobrar=` de volta para itens de carrinho (só os ids). Ids do
// Firestore não têm "/" nem ",", então a separação é segura.
function itensDaCobranca(texto) {
  const vistos = new Set();
  return String(texto || "").split(",").map((par) => {
    const [timeId, alunoId] = par.split("/").map((x) => (x || "").trim());
    return timeId && alunoId ? { timeId, alunoId } : null;
  }).filter((i) => {
    if (!i) return false;
    const chave = chaveDoItem(i.timeId, i.alunoId);
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

// Endereço da cobrança: abre a página do time da 1ª camiseta (o pagamento
// mora lá) já com a lista inteira, de qualquer time.
function linkCobranca(itens, base) {
  const lista = itens || [];
  if (lista.length === 0) return "";
  const caminho = comOrg("time.html?id=" + encodeURIComponent(lista[0].timeId) +
    "&cobrar=" + encodeURIComponent(textoCobranca(lista)));
  try {
    return new URL(caminho, base || window.location.href).href;
  } catch (e) {
    return caminho;
  }
}

// ============================================================
// IMAGEM DA CAMISETA (Google Drive via Apps Script)
// ============================================================

// Marca d'água por SOBREPOSIÇÃO (não altera o arquivo). Envolve uma <img>
// num wrapper posicionado e, quando `comMarca`, adiciona uma camada com o
// texto "REFERÊNCIA" repetido em diagonal (definida em CSS: .marca-overlay).
// Vale para qualquer imagem, inclusive as já enviadas ao Drive.
function envolverImagemComMarca(imgEl, comMarca) {
  const wrap = document.createElement("span");
  wrap.className = "wrap-imagem";
  imgEl.classList.add("img-na-marca");
  wrap.appendChild(imgEl);
  if (comMarca) {
    const camada = document.createElement("span");
    camada.className = "marca-overlay";
    camada.setAttribute("aria-hidden", "true");
    wrap.appendChild(camada);
  }
  return wrap;
}

// Reduz a imagem para no máximo `maxLargura` px e devolve base64 (JPEG, sem prefixo).
// O fundo é pintado de branco antes de desenhar porque o JPEG não tem
// transparência — sem isso, uma arte em PNG transparente sairia com fundo preto.
function redimensionarImagemBase64(file, maxLargura) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const escala = Math.min(1, maxLargura / img.width);
      const w = Math.max(1, Math.round(img.width * escala));
      const h = Math.max(1, Math.round(img.height * escala));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.85).split(",")[1]);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível ler a imagem."));
    };
    img.src = url;
  });
}

// Prefixo do arquivo no Drive conforme o tipo de imagem enviada.
const PREFIXOS_IMAGEM = { arte: "arte", tamanho: "tamanho", camiseta: "camiseta" };

// Envia um base64 já processado ao Apps Script (Google Drive) e retorna a URL pública.
// `tipo` entra no nome do arquivo no Drive ("camiseta" = simulação, "arte" = arte
// pura, "tamanho" = tabela de medidas de um grupo de tamanhos).
async function enviarImagemBase64Drive(scriptUrl, timeId, dataBase64, tipo) {
  const prefixo = PREFIXOS_IMAGEM[tipo] || PREFIXOS_IMAGEM.camiseta;
  const resp = await fetch(scriptUrl, {
    method: "POST",
    // text/plain (padrão do fetch com string) evita o preflight de CORS do Apps Script.
    body: JSON.stringify({
      timeId: timeId,
      nome: prefixo + "-" + timeId + ".jpg",
      mimeType: "image/jpeg",
      dataBase64: dataBase64
    })
  });
  const dados = await resp.json();
  if (!dados || !dados.ok) throw new Error((dados && dados.erro) || "Falha ao enviar a imagem.");
  return dados.url;
}

// Envia a imagem ao Apps Script (Google Drive) e retorna a URL pública para exibir.
// A arte pura e a tabela de medidas vão maiores (1600 px) porque têm detalhes e
// números que precisam continuar legíveis quando a imagem é ampliada.
async function enviarImagemDrive(scriptUrl, timeId, file, tipo) {
  const maiorResolucao = tipo === "arte" || tipo === "tamanho";
  const dataBase64 = await redimensionarImagemBase64(file, maiorResolucao ? 1600 : 1200);
  return enviarImagemBase64Drive(scriptUrl, timeId, dataBase64, tipo);
}

// ---------------- Arquivos originais (artes de produção) ----------------
// Diferente das imagens acima, estes arquivos vão ao Drive EXATAMENTE como
// foram escolhidos (EPS, PNG em alta, fontes) — nada de reduzir ou converter,
// porque é deles que sai o arquivo de impressão.

function lerArquivoBase64(file) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(",")[1] || "");
    leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(file);
  });
}

// O Apps Script aceita uns 50 MB por envio (e o base64 aumenta um terço),
// então arquivo grande — como uma arte em 600 dpi — vai em PARTES: cada parte
// vira um arquivo na pasta do Drive e o site junta tudo na hora de usar.
const TAMANHO_PARTE_DRIVE = 20 * 1024 * 1024;

// Uma parte, com até 4 tentativas (espera 2, 4 e 8 s) em falha de rede,
// resposta que não é JSON ou "ok" sem fileId — o Apps Script às vezes
// responde assim (o POST cai no "script ativo"), e gravar sem o id deixava a
// arte salva incompleta. Erro dado pelo próprio script não adianta repetir.
async function enviarBase64Drive(scriptUrl, nome, mimeType, dataBase64) {
  const TENTATIVAS = 4;
  let ultimoErro = "";
  for (let t = 1; t <= TENTATIVAS; t++) {
    if (t > 1) await new Promise((ok) => setTimeout(ok, 2000 * 2 ** (t - 2)));
    let dados;
    try {
      const resp = await fetch(scriptUrl, {
        method: "POST",
        body: JSON.stringify({ nome, mimeType, dataBase64 })
      });
      dados = await resp.json();
    } catch (e) {
      ultimoErro = e.message || String(e);
      continue;
    }
    if (dados && dados.ok === false) throw new Error(dados.erro || "Falha ao enviar o arquivo.");
    if (dados && dados.ok && typeof dados.fileId === "string" && dados.fileId) return dados;
    ultimoErro = "o Apps Script não devolveu o id do arquivo";
  }
  throw new Error(`Falha ao enviar o arquivo (${ultimoErro}; tentei ${TENTATIVAS} vezes).`);
}

// Os ids de um arquivo (um id ou a lista de partes) estão todos preenchidos?
function partesValidas(ref) {
  const ids = Array.isArray(ref) ? ref : [ref];
  return ids.length > 0 && ids.every((id) => typeof id === "string" && id !== "");
}

// Envia o arquivo original ao Drive. Devolve { fileId, partes, url }:
//   fileId — a primeira parte (ou o arquivo inteiro, se couber numa só);
//   partes — ids de todas as partes, em ordem (é o que se guarda);
//   url    — miniatura pública (só faz sentido para imagem de uma parte).
// `aoProgresso(fração)` é opcional.
async function enviarArquivoDrive(scriptUrl, file, prefixo, aoProgresso) {
  const nome = (prefixo ? prefixo + "-" : "") + file.name;
  const nPartes = Math.max(1, Math.ceil(file.size / TAMANHO_PARTE_DRIVE));
  const partes = [];
  let url = "";
  for (let i = 0; i < nPartes; i++) {
    const pedaco = nPartes === 1 ? file : file.slice(i * TAMANHO_PARTE_DRIVE, (i + 1) * TAMANHO_PARTE_DRIVE);
    const dataBase64 = await lerArquivoBase64(pedaco);
    const dados = await enviarBase64Drive(
      scriptUrl,
      nPartes === 1 ? nome : `${nome}.parte${i + 1}de${nPartes}`,
      nPartes === 1 ? file.type || "application/octet-stream" : "application/octet-stream",
      dataBase64
    ).catch((e) => {
      if (nPartes > 1) e.message = `Parte ${i + 1} de ${nPartes}: ${e.message} Envie de novo.`;
      throw e;
    });
    partes.push(dados.fileId);
    if (i === 0) url = dados.url;
    if (aoProgresso) aoProgresso((i + 1) / nPartes);
  }
  if (!partesValidas(partes)) throw new Error("O envio ficou incompleto (alguma parte sem id). Envie de novo.");
  return { fileId: partes[0], partes, url: nPartes === 1 ? url : "" };
}

// Bytes de um arquivo do Drive (via Apps Script, por causa do CORS). Aceita
// o id de um arquivo ou a lista de partes. Guarda em memória: a mesma arte é
// usada em todas as camisetas da leva.
const cacheArquivosDrive = {};
// Uma parte do arquivo, pelo Apps Script. O Apps Script falha de vez em
// quando (muitas chamadas, tempo esgotado) e devolve uma página de erro sem
// CORS — o navegador mostra "NetworkError"/"Failed to fetch". Por isso tenta
// de novo até 4 vezes (espera 2, 4 e 8 s). Erro dado pelo próprio script
// (arquivo inexistente, fora da pasta) não adianta repetir.
async function baixarParteDrive(scriptUrl, fileId) {
  const sep = scriptUrl.includes("?") ? "&" : "?";
  const url = scriptUrl + sep + "acao=arquivo&id=" + encodeURIComponent(fileId);
  const TENTATIVAS = 4;
  let ultimoErro = null;
  for (let t = 1; t <= TENTATIVAS; t++) {
    let dados;
    try {
      const r = await fetch(url);
      dados = await r.json();
    } catch (e) {
      ultimoErro = e;
      if (t < TENTATIVAS) await new Promise((ok) => setTimeout(ok, 2000 * 2 ** (t - 1)));
      continue;
    }
    if (!dados || !dados.ok) {
      throw new Error((dados && dados.erro) ||
        "Não foi possível baixar o arquivo. Reimplante o Apps Script (apps-script/README.md).");
    }
    const bin = atob(dados.dataBase64 || "");
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  throw new Error(`falha de conexão ao baixar do Drive (${(ultimoErro && ultimoErro.message) || "erro de rede"}; tentei ${TENTATIVAS} vezes)`);
}

function chaveArquivoDrive(ref) {
  return Array.isArray(ref) ? ref.join("+") : String(ref);
}

function baixarArquivoDrive(scriptUrl, ref) {
  // Sem a URL (Configurações ainda carregando) não adianta tentar — nem
  // guardar no cache uma tentativa que vai falhar.
  if (!scriptUrl) return Promise.reject(new Error("URL do Apps Script ainda não carregada (Configurações)."));
  if (!partesValidas(ref)) {
    const ids = Array.isArray(ref) ? ref : [ref];
    const i = ids.findIndex((id) => typeof id !== "string" || id === "");
    return Promise.reject(new Error(ids.length > 1
      ? `arquivo salvo incompleto (parte ${i + 1} de ${ids.length} sem id) — envie esse arquivo de novo`
      : "arquivo salvo sem id — envie esse arquivo de novo"));
  }
  const chave = chaveArquivoDrive(ref);
  if (!cacheArquivosDrive[chave]) {
    const ids = Array.isArray(ref) ? ref : [ref];
    cacheArquivosDrive[chave] = (async () => {
      const pedacos = [];
      for (let i = 0; i < ids.length; i++) {
        try {
          pedacos.push(await baixarParteDrive(scriptUrl, ids[i]));
        } catch (e) {
          if (ids.length > 1) e.message += ` — parte ${i + 1} de ${ids.length}`;
          throw e;
        }
      }
      if (pedacos.length === 1) return pedacos[0];
      const total = pedacos.reduce((s, p) => s + p.length, 0);
      const junto = new Uint8Array(total);
      let o = 0;
      pedacos.forEach((p) => { junto.set(p, o); o += p.length; });
      return junto;
    })().catch((e) => {
      delete cacheArquivosDrive[chave];
      throw e;
    });
  }
  return cacheArquivosDrive[chave];
}

// Guarda no cache os bytes de um arquivo que acabou de ser enviado (evita
// baixar de volta o que já está na memória).
function guardarArquivoDriveNoCache(ref, bytes) {
  cacheArquivosDrive[chaveArquivoDrive(ref)] = Promise.resolve(bytes);
}

// ---------------- Ampliar imagem (lightbox) ----------------

let lightboxEls = null;       // elementos do lightbox, criados na primeira vez
let focoAntesLightbox = null; // para devolver o foco ao fechar
let lightboxItens = [];       // imagens da ampliação atual
let lightboxIndice = 0;       // qual delas está sendo exibida

// Monta (uma única vez) a estrutura do lightbox e devolve seus elementos.
function obterLightbox() {
  if (lightboxEls) return lightboxEls;

  const fundo = document.createElement("div");
  fundo.className = "lightbox oculto";
  fundo.setAttribute("role", "dialog");
  fundo.setAttribute("aria-modal", "true");

  const conteudo = document.createElement("div");
  conteudo.className = "lightbox-conteudo";

  const fechar = document.createElement("button");
  fechar.type = "button";
  fechar.className = "lightbox-fechar";
  fechar.setAttribute("aria-label", "Fechar imagem ampliada");
  fechar.textContent = "×";

  const wrap = document.createElement("span");
  wrap.className = "wrap-imagem";

  const img = document.createElement("img");
  img.className = "lightbox-img img-na-marca";
  img.alt = "";

  const marca = document.createElement("span");
  marca.className = "marca-overlay oculto";
  marca.setAttribute("aria-hidden", "true");

  const legenda = document.createElement("p");
  legenda.className = "lightbox-legenda";

  // Setas para passar de uma imagem à outra sem sair da ampliação.
  const antes = document.createElement("button");
  antes.type = "button";
  antes.className = "lightbox-seta lightbox-antes";
  antes.setAttribute("aria-label", "Imagem anterior");
  antes.textContent = "‹";

  const depois = document.createElement("button");
  depois.type = "button";
  depois.className = "lightbox-seta lightbox-depois";
  depois.setAttribute("aria-label", "Próxima imagem");
  depois.textContent = "›";

  wrap.appendChild(img);
  wrap.appendChild(marca);
  conteudo.appendChild(fechar);
  conteudo.appendChild(antes);
  conteudo.appendChild(wrap);
  conteudo.appendChild(depois);
  conteudo.appendChild(legenda);
  fundo.appendChild(conteudo);
  document.body.appendChild(fundo);

  fechar.onclick = fecharLightbox;
  antes.onclick = () => passarLightbox(-1);
  depois.onclick = () => passarLightbox(1);
  // Clicar fora da imagem (no fundo escuro) também fecha.
  fundo.onclick = (ev) => {
    if (ev.target === fundo || ev.target === conteudo) fecharLightbox();
  };
  document.addEventListener("keydown", (ev) => {
    if (fundo.classList.contains("oculto")) return;
    if (ev.key === "Escape") fecharLightbox();
    if (ev.key === "ArrowLeft") passarLightbox(-1);
    if (ev.key === "ArrowRight") passarLightbox(1);
  });

  lightboxEls = { fundo, img, marca, legenda, fechar, antes, depois };
  return lightboxEls;
}

// Abre a galeria ampliada a partir de `indice`. Cada item é
// { url, legenda, comMarca } — a marca d'água, quando ligada, acompanha a
// ampliação, então ampliar não é um jeito de contornar a proteção.
function abrirLightbox(itens, indice) {
  const lista = (Array.isArray(itens) ? itens : [itens]).filter((i) => i && i.url);
  if (lista.length === 0) return;
  lightboxItens = lista;
  focoAntesLightbox = document.activeElement;
  const els = obterLightbox();
  els.fundo.classList.remove("oculto");
  document.body.classList.add("sem-rolagem");
  mostrarNoLightbox(Math.min(Math.max(indice || 0, 0), lista.length - 1));
  els.fechar.focus();
}

// Troca a imagem exibida na ampliação (usado pelas setas e pelo teclado).
function mostrarNoLightbox(indice) {
  const els = obterLightbox();
  const item = lightboxItens[indice];
  if (!item) return;
  lightboxIndice = indice;
  els.img.src = item.url;
  els.img.alt = item.legenda || "Imagem ampliada";
  els.legenda.textContent = item.legenda || "";
  els.legenda.classList.toggle("oculto", !item.legenda);
  els.marca.classList.toggle("oculto", item.comMarca !== true);
  // Com uma imagem só, as setas não fazem sentido.
  const varias = lightboxItens.length > 1;
  els.antes.classList.toggle("oculto", !varias);
  els.depois.classList.toggle("oculto", !varias);
}

// Passa para a imagem anterior/seguinte, dando a volta no fim da lista.
function passarLightbox(direcao) {
  if (lightboxItens.length < 2) return;
  const total = lightboxItens.length;
  mostrarNoLightbox((lightboxIndice + direcao + total) % total);
}

function fecharLightbox() {
  if (!lightboxEls) return;
  lightboxEls.fundo.classList.add("oculto");
  lightboxEls.img.removeAttribute("src");
  lightboxItens = [];
  document.body.classList.remove("sem-rolagem");
  if (focoAntesLightbox && focoAntesLightbox.focus) focoAntesLightbox.focus();
  focoAntesLightbox = null;
}

// Deixa uma <img> clicável (e acessível pelo teclado) para abrir ampliada.
// `comMarca` é lido na hora do clique, então pode ser uma função. Passando
// `itens`/`indice`, a ampliação já abre com a galeria inteira para navegar.
function tornarImagemAmpliavel(imgEl, legenda, comMarca, itens, indice) {
  if (!imgEl) return imgEl;
  imgEl.classList.add("imagem-ampliavel");
  imgEl.tabIndex = 0;
  imgEl.setAttribute("role", "button");
  imgEl.title = "Clique para ampliar";
  const marcaAtiva = () => (typeof comMarca === "function" ? comMarca() : comMarca === true);
  const abrir = () =>
    Array.isArray(itens) && itens.length > 0
      ? abrirLightbox(itens, indice || 0)
      : abrirLightbox([{ url: imgEl.currentSrc || imgEl.src, legenda, comMarca: marcaAtiva() }], 0);
  imgEl.onclick = abrir;
  imgEl.onkeydown = (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      abrir();
    }
  };
  return imgEl;
}

function mostrarMensagem(elemento, texto, tipo) {
  elemento.textContent = texto;
  elemento.className = tipo; // "aviso" ou "erro"
  elemento.classList.remove("oculto");
}

function esconderMensagem(elemento) {
  elemento.classList.add("oculto");
  elemento.textContent = "";
}
