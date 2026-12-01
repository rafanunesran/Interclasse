// ============================================================
// PÁGINA DO TIME: cadastro, conferência e fechamento do pedido
// ============================================================

const params = new URLSearchParams(window.location.search);
const timeId = params.get("id");

let timeAtual = null;
let desbloqueado = false;
let alunosAtuais = []; // cache da última leitura, para exportar/resumir
let alunosCarregados = false; // true depois da primeira leitura da lista
let cadastrosGlobaisAbertos = true; // controlado nas configurações gerais (admin)
let configGeral = {}; // config/geral (inclui dados de PIX e preços)

// Elementos
const elNomeTime = document.getElementById("nomeTime");
const elClienteTime = document.getElementById("clienteTime");
const elBadgeStatus = document.getElementById("badgeStatus");
const elMsgSenha = document.getElementById("msgSenha");
const elModalSenha = document.getElementById("modalSenha");
const elFormSenha = document.getElementById("formSenhaForm");
const elBtnEngrenagem = document.getElementById("btnEngrenagem");
const elBadgeRep = document.getElementById("badgeRep");
const elSemImagem = document.getElementById("semImagem");
const elPedidoNumeros = document.getElementById("pedidoNumeros");
const elBtnIrLista = document.getElementById("btnIrLista");
const elBuscaLista = document.getElementById("buscaLista");
const elListaVazia = document.getElementById("listaVazia");
const elTabelaGrupos = document.getElementById("tabelaGrupos");
const elCadastroFechado = document.getElementById("cadastroFechado");
const elDataLimiteTravada = document.getElementById("dataLimiteTravada");
const elBtnSairRep = document.getElementById("btnSairRep");
const elMsgCadastro = document.getElementById("msgCadastro");
const elLinkVoltarLoja = document.getElementById("linkVoltarLoja");
const elBlocoCadastro = document.getElementById("blocoCadastro");
const elFormAluno = document.getElementById("formAluno");
const elTabelaCorpo = document.querySelector("#tabelaAlunos tbody");
const elResumo = document.getElementById("resumoTamanhos");
const elAvisoDuplicado = document.getElementById("avisoDuplicado");
const elBtnExportar = document.getElementById("btnExportar");
const elMensagemFechado = document.getElementById("mensagemFechado");
const elMensagemGlobalFechado = document.getElementById("mensagemGlobalFechado");
const elMensagemSuspenso = document.getElementById("mensagemSuspenso");
const elMensagemBloqueado = document.getElementById("mensagemBloqueado");
const elMensagemProducao = document.getElementById("mensagemProducao");
const elBarraStatus = document.getElementById("barraStatus");
const elGaleria = document.getElementById("galeriaImagens");
const elGaleriaTrilho = document.getElementById("galeriaTrilho");
const elGaleriaAntes = document.getElementById("galeriaAntes");
const elGaleriaDepois = document.getElementById("galeriaDepois");
const elInfoDataLimite = document.getElementById("infoDataLimite");
const elInfoPrecos = document.getElementById("infoPrecos");
const elBlocoDataLimite = document.getElementById("blocoDataLimite");
const elDataLimite = document.getElementById("dataLimite");
const elBtnSalvarDataLimite = document.getElementById("btnSalvarDataLimite");
const elMsgDataLimite = document.getElementById("msgDataLimite");
const elBarraCarrinho = document.getElementById("barraCarrinho");
const elCarrinhoResumo = document.getElementById("carrinhoResumo");
const elBtnPagarCarrinho = document.getElementById("btnPagarCarrinho");
const elBtnEsvaziarCarrinho = document.getElementById("btnEsvaziarCarrinho");

if (!timeId) {
  elNomeTime.textContent = "Time não especificado.";
} else {
  iniciar();
}

async function iniciar() {
  // Login anônimo é necessário para GRAVAR (cadastrar/editar). Ler é público,
  // então não travamos a tela se ele falhar — apenas a gravação exigirá que o
  // provedor "Anônimo" esteja ativado no Firebase.
  try {
    await entrarAnonimo();
  } catch (e) {
    console.warn("Login anônimo indisponível; a página abre, mas cadastrar exige o provedor Anônimo ativo.", e);
  }

  // Carrega tamanhos e configurações gerais antes de montar a tela.
  await carregarTamanhos();
  configGeral = await carregarConfigGeral();
  aplicarConfigGeral(configGeral);
  cadastrosGlobaisAbertos = configGeral.cadastrosAbertos !== false;

  preencherSelectTamanhos(document.getElementById("tamanho"));

  const doc = await colOrg(COL_TIMES).doc(timeId).get();
  if (!doc.exists) {
    elNomeTime.textContent = "Time não encontrado.";
    return;
  }
  timeAtual = doc.data();
  elNomeTime.textContent = timeAtual.nome;
  preencherVersoesDoFormulario();
  // Preço especial deste time/cliente (só o dele: ninguém lista os outros).
  await carregarPrecosEspeciais(configGeral, [{ id: timeId, clienteId: clienteIdDoTime(timeAtual) }]);
  await mostrarCliente();
  await aplicarFechamentoAutomatico();
  atualizarBadge();

  carrinho = lerCarrinho();
  aplicarCobrancaDoLink();

  // Se já desbloqueou nesta aba antes, não pede senha de novo.
  if (sessionStorage.getItem("desbloqueado-" + timeId) === "1") {
    desbloqueado = true;
  }
  atualizarVisibilidade();

  escutarAlunos();

  // Mantém o status do time atualizado em tempo real.
  colOrg(COL_TIMES).doc(timeId).onSnapshot(async (snap) => {
    if (snap.exists) {
      timeAtual = snap.data();
      preencherVersoesDoFormulario();
      await aplicarFechamentoAutomatico();
      atualizarBadge();
      atualizarVisibilidade();
    }
  });
}

// Mostra de qual cliente é este pedido (quando o time tem um cliente).
async function mostrarCliente() {
  if (!elClienteTime) return;
  const clienteId = clienteIdDoTime(timeAtual);
  if (!clienteId) {
    elClienteTime.classList.add("oculto");
    return;
  }
  try {
    const doc = await colOrg(COL_CLIENTES).doc(clienteId).get();
    const nome = doc.exists ? doc.data().nome : "";
    if (!nome) {
      elClienteTime.classList.add("oculto");
      return;
    }
    elClienteTime.textContent = nome;
    elClienteTime.classList.remove("oculto");
    // "Voltar" leva para a loja já filtrada neste cliente.
    if (elLinkVoltarLoja) {
      elLinkVoltarLoja.href = comOrg("index.html?cliente=" + encodeURIComponent(clienteId));
      elLinkVoltarLoja.innerHTML = icone("arrow-left") + " " + escapeHtml("Times de " + nome);
    }
  } catch (e) {
    console.warn("Não foi possível carregar o cliente deste time.", e);
    elClienteTime.classList.add("oculto");
  }
}

// Fecha o pedido automaticamente quando a data limite passa (aberto -> fechado).
// Esta é a única mudança de status feita fora do Super Admin.
async function aplicarFechamentoAutomatico() {
  const novo = statusAutoPorData(timeAtual);
  if (!novo) return;
  try {
    await colOrg(COL_TIMES).doc(timeId).update({
      statusPedido: novo,
      fechado: true,
      fechadoEm: firebase.firestore.FieldValue.serverTimestamp()
    });
    timeAtual.statusPedido = novo;
    timeAtual.fechado = true;
  } catch (e) {
    console.warn("Não foi possível aplicar o fechamento automático por data.", e);
  }
}

// Monta a lista de imagens da galeria, na ordem em que aparecem: a simulação
// na camiseta, a arte pura e, em seguida, as medidas de cada grupo de tamanhos.
function imagensDaGaleria() {
  const itens = [];
  // Marca d'água sobreposta nas imagens da camiseta, conforme o flag do time.
  const comMarca = timeAtual && timeAtual.marcaDagua === true;
  if (timeAtual && timeAtual.imagemUrl) {
    itens.push({ url: timeAtual.imagemUrl, legenda: "Simulação na camiseta", comMarca });
  }
  if (timeAtual && timeAtual.arteUrl) {
    itens.push({ url: timeAtual.arteUrl, legenda: "Arte (sem simulação)", comMarca });
  }
  // Sem imagens postadas: a prévia montada no admin com as artes de produção
  // e os mockups (time.previaCliente), com "NOME" e "00" de exemplo.
  const pc = timeAtual && timeAtual.previaCliente;
  if (timeAtual && !timeAtual.imagemUrl && !timeAtual.arteUrl && pc) {
    const vistas = [["cena", "Simulação na camiseta"], ["frente", "Simulação — frente"], ["costas", "Simulação — costas"], ["arte", "Arte (sem simulação)"]];
    vistas.forEach(([chave, legenda]) => {
      if (pc[chave]) itens.push({ url: pc[chave], legenda, comMarca });
    });
    // Outras versões da camiseta (goleiro, uniformes…), quando o time tem.
    versoesDaPreviaCliente(pc).forEach((g) => {
      [["cena", "na camiseta"], ["frente", "frente"], ["costas", "costas"], ["arte", "arte (sem simulação)"]]
        .forEach(([chave, legenda]) => {
          if (g[chave]) itens.push({ url: g[chave], legenda: `${g.nome} — ${legenda}`, comMarca, versao: g });
        });
    });
  }
  // A tabela de medidas é informação para o aluno: nunca leva marca d'água.
  GRUPOS_TAMANHO.filter((g) => g.imagemUrl).forEach((g) => {
    itens.push({
      url: g.imagemUrl,
      legenda: "Medidas — " + g.grupo + " (" + g.tamanhos.join(", ") + ")",
      comMarca: false
    });
  });
  return itens;
}

let assinaturaGaleria = null; // evita remontar (e perder a posição) sem necessidade

// Galeria deslizante do topo da página. Cada imagem abre ampliada ao clicar, e
// dentro da ampliação dá para passar para a próxima com as setas.
function renderizarGaleria() {
  if (!elGaleria || !elGaleriaTrilho) return;
  atualizarBotao3D();

  const itens = imagensDaGaleria();
  const comMarcaDagua = timeAtual && timeAtual.marcaDagua === true;
  const assinatura = JSON.stringify([itens.map((i) => i.url), comMarcaDagua]);
  if (assinatura === assinaturaGaleria) return; // nada mudou: preserva a rolagem
  assinaturaGaleria = assinatura;

  elGaleria.classList.toggle("oculto", itens.length === 0);
  if (elSemImagem) elSemImagem.classList.toggle("oculto", itens.length > 0);
  elGaleriaTrilho.innerHTML = "";

  itens.forEach((item, indice) => {
    const figura = document.createElement("figure");
    figura.className = "carrossel-slide";

    const wrap = document.createElement("span");
    wrap.className = "wrap-imagem";

    const img = document.createElement("img");
    img.className = "imagem-galeria img-na-marca";
    // No slide, a miniatura do Drive em 1000 px (a ampliação usa a grande).
    img.src = /drive\.google\.com\/thumbnail/.test(item.url) ? item.url.replace(/sz=w\d+/, "sz=w1000") : item.url;
    img.alt = item.legenda;
    img.loading = indice === 0 ? "eager" : "lazy";
    if (indice === 0) img.fetchPriority = "high";
    // Clicar (ou Enter/Espaço) amplia, já dentro da galeria toda.
    tornarImagemAmpliavel(img, item.legenda, item.comMarca, itens, indice);
    wrap.appendChild(img);

    // Marca d'água sobreposta (não altera o arquivo), conforme o flag do time.
    if (item.comMarca) {
      const marca = document.createElement("span");
      marca.className = "marca-overlay";
      marca.setAttribute("aria-hidden", "true");
      wrap.appendChild(marca);
    }

    if (item.versao) {
      const selo = document.createElement("span");
      selo.className = "selo-goleiro";
      selo.innerHTML = icone(item.versao.id === VERSAO_GOLEIRO ? "hand" : "shirt") + " " + escapeHtml(item.versao.nome);
      wrap.appendChild(selo);
    }

    const legenda = document.createElement("figcaption");
    legenda.textContent = item.legenda;

    figura.appendChild(wrap);
    figura.appendChild(legenda);
    elGaleriaTrilho.appendChild(figura);
  });

  atualizarSetasGaleria();
}

// ---------------- Ver em 3D ----------------
// Com a prévia montada no admin (time.previaCliente.texturas), o cliente pode
// girar a camiseta em 3D. O three.js, os modelos e as texturas só são
// baixados ao tocar no botão (js/mockup3d.js).

const VERSAO_MOCKUP3D = "20261201f";
let botao3d = null;

// Texturas do 3D da oficial (versao "") ou de outra versão do time.
function texturas3D(versao) {
  const pc = timeAtual && timeAtual.previaCliente;
  if (!pc || timeAtual.imagemUrl || timeAtual.arteUrl) return null;
  const v = versao ? versoesDaPreviaCliente(pc).find((x) => x.id === versao) : null;
  const t = versao ? v && v.texturas : pc.texturas;
  return t && (t.frente || t.costas) ? t : null;
}

function atualizarBotao3D() {
  const t = texturas3D();
  if (!botao3d && t && elGaleria) {
    botao3d = document.createElement("button");
    botao3d.type = "button";
    botao3d.className = "secundario botao-3d";
    botao3d.innerHTML = icone("rotate-3d") + " Ver em 3D";
    botao3d.onclick = abrirVer3D;
    elGaleria.insertAdjacentElement("afterend", botao3d);
  }
  if (botao3d) botao3d.classList.toggle("oculto", !t);
  if (t) adiantar3D();
}

// Com a página parada, já baixa o three.js, o modelo e as texturas da versão
// oficial: tocar em "Ver em 3D" abre na hora. Não adianta com economia de
// dados ligada.
let adiantado3D = false;
function adiantar3D() {
  if (adiantado3D) return;
  const conexao = navigator.connection;
  if (conexao && (conexao.saveData || /2g/.test(conexao.effectiveType || ""))) return;
  adiantado3D = true;
  const ir = () => {
    const t = texturas3D();
    if (!t) return;
    modulo3D().then((M) => M.preparar && M.preparar()).catch(() => {});
    const url = configGeral && configGeral.driveScriptUrl;
    if (url) ["frente", "costas", "mangaEsq", "mangaDir"].filter((id) => t[id]).forEach((id) => texturaDoDrive(url, t[id]).catch(() => {}));
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(ir, { timeout: 5000 });
  else setTimeout(ir, 2000);
}

let promessaModulo3D = null;
function modulo3D() {
  if (!promessaModulo3D) {
    promessaModulo3D = import(new URL("js/mockup3d.js?v=" + VERSAO_MOCKUP3D, document.baseURI).href)
      .then((m) => m.default)
      .catch((e) => { promessaModulo3D = null; throw e; });
  }
  return promessaModulo3D;
}

function imagemDeBytes(bytes, tipo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Textura inválida.")); };
    img.src = url;
  });
}

// Textura pela miniatura pública do Drive (rápida, direto do Google). Só vale
// se vier liberada para o WebGL (CORS); senão, pelo Apps Script.
function texturaPelaMiniatura(fileId) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const desiste = setTimeout(() => { img.src = ""; reject(new Error("miniatura demorou")); }, 6000);
    img.onload = () => {
      clearTimeout(desiste);
      try {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        ctx.getImageData(0, 0, 1, 1); // falha se a imagem veio sem CORS
        resolve(c);
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => { clearTimeout(desiste); reject(new Error("miniatura indisponível")); };
    img.src = "https://drive.google.com/thumbnail?id=" + encodeURIComponent(fileId) + "&sz=w1024";
  });
}

// Texturas já baixadas (trocar de versão e voltar não baixa de novo).
const texturasBaixadas = {};
function texturaDoDrive(scriptUrl, fileId) {
  if (!texturasBaixadas[fileId]) {
    texturasBaixadas[fileId] = texturaPelaMiniatura(fileId)
      .catch(() => baixarArquivoDrive(scriptUrl, fileId).then((bytes) => imagemDeBytes(bytes, "image/jpeg")))
      .catch((e) => { delete texturasBaixadas[fileId]; throw e; });
  }
  return texturasBaixadas[fileId];
}

async function abrirVer3D() {
  if (!texturas3D()) return;
  const versoes = versoesDaPreviaCliente(timeAtual.previaCliente).filter((v) => texturas3D(v.id));
  const fundo = document.createElement("div");
  fundo.className = "modal-3d";
  fundo.innerHTML = `<div class="modal-3d-caixa" role="dialog" aria-label="Camiseta em 3D">
      <button type="button" class="modal-3d-fechar" aria-label="Fechar">${icone("x")}</button>
      ${versoes.length ? `<div class="modal-3d-variantes segmentado" role="tablist" aria-label="Camiseta">
        <button type="button" data-variante="" class="ativo">Oficial</button>
        ${versoes.map((v) => `<button type="button" data-variante="${escapeHtml(v.id)}">${icone(v.id === VERSAO_GOLEIRO ? "hand" : "shirt")} ${escapeHtml(v.nome)}</button>`).join("")}</div>` : ""}
      <span class="selo-goleiro modal-3d-selo oculto"></span>
      <div class="modal-3d-palco"></div>
      ${timeAtual.marcaDagua === true ? '<span class="marca-overlay" aria-hidden="true"></span>' : ""}
      ${timeAtual.marcaDagua === true ? "" : `<div class="modal-3d-acoes oculto">
        <button type="button" data-foto-3d title="Baixar uma foto em alta desta vista">${icone("camera")} Foto</button>
        <button type="button" data-video-3d title="Baixar um vídeo da camiseta girando (360°)">${icone("video")} Vídeo 360°</button></div>`}
      <p class="modal-3d-aviso">Carregando o 3D…</p>
    </div>`;
  document.body.appendChild(fundo);
  let vivo = null;
  const fechar = () => { if (vivo) vivo.destruir(); fundo.remove(); document.removeEventListener("keydown", tecla); };
  const tecla = (ev) => { if (ev.key === "Escape") fechar(); };
  document.addEventListener("keydown", tecla);
  fundo.querySelector(".modal-3d-fechar").onclick = fechar;
  fundo.addEventListener("click", (ev) => { if (ev.target === fundo) fechar(); });
  const aviso = fundo.querySelector(".modal-3d-aviso");
  const palco = fundo.querySelector(".modal-3d-palco");
  let vez = 0;
  // Monta (ou troca) a camiseta mostrada: a oficial ou outra versão.
  const mostrar = async (versao) => {
    const minha = ++vez;
    const t = texturas3D(versao);
    const v = versoes.find((x) => x.id === versao);
    const selo = fundo.querySelector(".modal-3d-selo");
    selo.classList.toggle("oculto", !v);
    selo.innerHTML = v ? icone(v.id === VERSAO_GOLEIRO ? "hand" : "shirt") + " " + escapeHtml(v.nome) : "";
    fundo.querySelectorAll("[data-variante]").forEach((b) => b.classList.toggle("ativo", b.dataset.variante === versao));
    aviso.textContent = "Carregando o 3D…";
    try {
      const [M, cfg] = await Promise.all([
        modulo3D(),
        configGeral && configGeral.driveScriptUrl ? configGeral : carregarConfigGeral()
      ]);
      if (!M.suportado()) throw new Error("Este aparelho não consegue mostrar o 3D.");
      if (!cfg.driveScriptUrl) throw new Error("As imagens do 3D não estão disponíveis.");
      const pecas = { gola: { cor: t.gola || "" }, modelo: ((timeAtual && timeAtual.producao) || {}).modelo3d || "", molde: t.molde || null };
      await Promise.all(["frente", "costas", "mangaEsq", "mangaDir"].filter((id) => t[id]).map(async (id) => {
        pecas[id] = { canvas: await texturaDoDrive(cfg.driveScriptUrl, t[id]) };
      }));
      // Estampa da gola (prévias publicadas depois desta mudança).
      if (t.golaArte) pecas.gola.canvas = await texturaDoDrive(cfg.driveScriptUrl, t.golaArte).catch(() => null);
      if (!fundo.isConnected || minha !== vez) return;
      if (vivo) { vivo.destruir(); vivo = null; }
      vivo = await M.visualizador(palco, pecas);
      aviso.textContent = "Arraste para girar · dois dedos para aproximar";
      const acoes = fundo.querySelector(".modal-3d-acoes");
      if (acoes) {
        acoes.classList.remove("oculto");
        const nome = "camiseta-" + (slugify(timeAtual.nome || "") || "time") + (versao ? "-" + slugify(versao) : "");
        M.ligarBotoesCaptura(acoes.querySelector("[data-foto-3d]"), acoes.querySelector("[data-video-3d]"), () => vivo, nome, (t) => { aviso.textContent = t; });
      }
    } catch (e) {
      console.error(e);
      if (minha === vez) aviso.textContent = e.message || "Não foi possível abrir o 3D.";
    }
  };
  fundo.querySelectorAll("[data-variante]").forEach((b) => (b.onclick = () => mostrar(b.dataset.variante)));
  mostrar("");
}

// Rola a galeria uma "página" para o lado.
function deslizarGaleria(direcao) {
  if (!elGaleriaTrilho) return;
  const slide = elGaleriaTrilho.querySelector(".carrossel-slide");
  const passo = slide ? slide.getBoundingClientRect().width + 12 : elGaleriaTrilho.clientWidth;
  elGaleriaTrilho.scrollBy({ left: direcao * passo, behavior: "smooth" });
}

// As setas só aparecem quando há mais imagens do que cabem na tela, e cada uma
// some quando a galeria já chegou ao fim daquele lado.
function atualizarSetasGaleria() {
  if (!elGaleriaTrilho || !elGaleriaAntes || !elGaleriaDepois) return;
  const sobra = elGaleriaTrilho.scrollWidth - elGaleriaTrilho.clientWidth;
  const x = elGaleriaTrilho.scrollLeft;
  elGaleriaAntes.classList.toggle("oculto", sobra <= 1 || x <= 1);
  elGaleriaDepois.classList.toggle("oculto", sobra <= 1 || x >= sobra - 1);
}

if (elGaleriaAntes) elGaleriaAntes.onclick = () => deslizarGaleria(-1);
if (elGaleriaDepois) elGaleriaDepois.onclick = () => deslizarGaleria(1);
if (elGaleriaTrilho) elGaleriaTrilho.addEventListener("scroll", atualizarSetasGaleria, { passive: true });
window.addEventListener("resize", atualizarSetasGaleria);

function atualizarBadge() {
  const statusId = statusPedidoDe(timeAtual);
  elBadgeStatus.textContent = labelStatus(statusId);
  elBadgeStatus.className = "badge " + classeBadgeStatus(statusId);

  renderizarBarraStatus(elBarraStatus, statusId);

  // Galeria de referência: simulação, arte e as medidas de cada grupo.
  renderizarGaleria();

  // Valor da camiseta neste time (o geral ou o preço próprio dele).
  mostrarPrecosDaTime();
  renderizarGrupos();

  // Info da data limite.
  if (elInfoDataLimite) {
    if (timeAtual.dataLimite) {
      const d = new Date(timeAtual.dataLimite + "T00:00:00");
      const txt = isNaN(d.getTime()) ? timeAtual.dataLimite : d.toLocaleDateString("pt-BR");
      elInfoDataLimite.innerHTML = icone("calendar") + " Pagamento até " + escapeHtml(txt);
      elInfoDataLimite.classList.remove("oculto");
    } else {
      elInfoDataLimite.classList.add("oculto");
    }
  }
}

// Mostra quanto custa a camiseta neste time, por grupo de tamanho. Usa os
// preços em vigor aqui: os gerais, com o preço próprio do time por cima.
function mostrarPrecosDaTime() {
  if (!elInfoPrecos) return;
  if (precoOculto(timeAtual)) {
    elInfoPrecos.classList.add("oculto");
    return;
  }
  const precos = precosDoTime(configGeral, timeId);
  const partes = GRUPOS_TAMANHO
    .filter((g) => precos[g.grupo] != null)
    .map((g) => `${g.grupo}: ${formatarReais(precos[g.grupo])}`);

  if (partes.length === 0) {
    elInfoPrecos.classList.add("oculto");
    return;
  }
  // Um preço só vira destaque; vários viram um chip por grupo de tamanho.
  const valores = GRUPOS_TAMANHO.filter((g) => precos[g.grupo] != null).map((g) => precos[g.grupo]);
  const unico = valores.every((v) => v === valores[0]);
  elInfoPrecos.innerHTML = unico
    ? `<span class="preco-destaque">${formatarReais(valores[0])}</span> <span class="pix-ajuda">por camiseta</span>`
    : GRUPOS_TAMANHO
      .filter((g) => precos[g.grupo] != null)
      .map((g) => `<span class="preco-chip">${escapeHtml(g.grupo)} <strong>${formatarReais(precos[g.grupo])}</strong></span>`)
      .join("");
  elInfoPrecos.classList.remove("oculto");
}

// Aba "Tamanhos e preços": um bloco por grupo, com os tamanhos, o preço neste
// time e a tabela de medidas (quando o grupo tem imagem).
function renderizarGrupos() {
  if (!elTabelaGrupos) return;
  const precos = precosDoTime(configGeral, timeId);
  const semPreco = precoOculto(timeAtual);
  // Com o preço oculto, a aba vira só "Tamanhos".
  const titulo = semPreco ? "Tamanhos" : "Tamanhos e preços";
  const abaTamanhos = document.querySelector('[data-aba-pedido="tamanhos"]');
  if (abaTamanhos) abaTamanhos.innerHTML = icone("ruler") + " " + titulo;
  const h2 = document.querySelector("#abaPedido-tamanhos h2");
  if (h2) h2.textContent = titulo;
  elTabelaGrupos.innerHTML = "";
  GRUPOS_TAMANHO.forEach((g) => {
    const bloco = document.createElement("div");
    bloco.className = "grupo-pedido";
    bloco.innerHTML = `
      <div class="grupo-pedido-topo">
        <h3>${escapeHtml(g.grupo)}</h3>
        ${semPreco ? "" : `<span class="grupo-pedido-preco">${precos[g.grupo] != null ? formatarReais(precos[g.grupo]) : "—"}</span>`}
      </div>
      <div class="chips-tamanho-pedido">${g.tamanhos.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>`;
    if (g.imagemUrl) {
      const img = document.createElement("img");
      img.className = "grupo-pedido-medidas";
      img.src = g.imagemUrl;
      img.alt = "Medidas — " + g.grupo;
      img.loading = "lazy";
      tornarImagemAmpliavel(img, "Medidas — " + g.grupo, false, [{ url: g.imagemUrl, legenda: "Medidas — " + g.grupo, comMarca: false }], 0);
      bloco.appendChild(img);
    }
    elTabelaGrupos.appendChild(bloco);
  });
}

function atualizarVisibilidade() {
  const aberto = pedidoAberto(timeAtual);
  const suspenso = pedidoSuspenso(timeAtual);
  const bloqueado = pedidoBloqueado(timeAtual);
  // Suspenso ou bloqueado: nada de cadastro nem de pagamento.
  const travado = pedidoTravado(timeAtual);
  const aceitaCadastro = pedidoAceitaCadastro(timeAtual); // aberto/fechado/pagamento
  const podeEditar = desbloqueado && aceitaCadastro && cadastrosGlobaisAbertos;

  // Engrenagem e abas do representante.
  if (elBtnEngrenagem) elBtnEngrenagem.classList.toggle("ativa", desbloqueado);
  if (elBadgeRep) elBadgeRep.classList.toggle("oculto", !desbloqueado);
  mostrarAbaPedidoBotao("cadastro", desbloqueado);
  mostrarAbaPedidoBotao("config", desbloqueado);
  if (!desbloqueado && (abaPedidoAtual === "cadastro" || abaPedidoAtual === "config")) {
    trocarAbaPedido("lista");
  }

  elBlocoCadastro.classList.toggle("oculto", !podeEditar);
  if (elCadastroFechado) {
    elCadastroFechado.classList.toggle("oculto", podeEditar || !desbloqueado);
    elCadastroFechado.textContent = !cadastrosGlobaisAbertos && aceitaCadastro
      ? "Os cadastros estão temporariamente fechados pela organização. Tente mais tarde."
      : "A lista não aceita novos nomes nesta etapa do pedido. Se faltou alguém, fale com a organização.";
  }
  // Data limite: o representante define enquanto o pedido está aberto.
  if (elBlocoDataLimite) {
    elBlocoDataLimite.classList.toggle("oculto", !(desbloqueado && aberto));
    if (elDataLimite && document.activeElement !== elDataLimite) {
      elDataLimite.value = timeAtual.dataLimite || "";
    }
  }
  if (elDataLimiteTravada) elDataLimiteTravada.classList.toggle("oculto", !desbloqueado || aberto);
  if (elBtnIrLista) {
    elBtnIrLista.textContent = pedidoAceitaPagamento(timeAtual) && !travado
      ? "Ver a lista e pagar"
      : "Ver a lista";
  }
  // Pagamento do 1º lote encerrado em diante: o que foi pago segue para os
  // lotes de produção (acompanhados na lista) e o que não foi fica em aberto.
  if (elMensagemProducao) {
    const { produzir, pendentes } = separarProducao(alunosAtuais);
    const mostrar = pedidoEmProducao(timeAtual) && alunosAtuais.length > 0;
    elMensagemProducao.classList.toggle("oculto", !mostrar);
    if (mostrar) {
      const pendenteTxt = pedidoAceitaPagamento(timeAtual)
        ? "ainda pode(m) ser paga(s) para entrar no 2º lote"
        : "não foi(ram) paga(s) e não entra(m) na produção";
      elMensagemProducao.innerHTML = icone("printer") + " " + (pendentes.length === 0
        ? `Produção em andamento: as ${produzir.length} camiseta(s) do time foram pagas. Acompanhe cada lote na lista.`
        : `Produção em andamento: ${produzir.length} camiseta(s) paga(s) seguem para a produção (acompanhe cada lote na lista). ` +
          `${pendentes.length} em aberto ${pendenteTxt}.`);
    }
  }

  // As mensagens de suspenso/bloqueado têm prioridade sobre a de "lista travada".
  if (elMensagemSuspenso) elMensagemSuspenso.classList.toggle("oculto", !suspenso);
  if (elMensagemBloqueado) elMensagemBloqueado.classList.toggle("oculto", !bloqueado);
  const elMsgCancelado = document.getElementById("mensagemCancelado");
  if (elMsgCancelado) elMsgCancelado.classList.toggle("oculto", !pedidoCancelado(timeAtual));
  const elMsgOcultado = document.getElementById("mensagemOcultado");
  if (elMsgOcultado) elMsgOcultado.classList.toggle("oculto", !pedidoOcultado(timeAtual));
  // "Não é mais possível editar" só quando a lista realmente travou (pagamento encerrado+).
  elMensagemFechado.classList.toggle("oculto", aceitaCadastro || travado);
  if (elMensagemGlobalFechado) {
    // Aviso global só quando o time aceitaria cadastro, mas o admin fechou tudo.
    elMensagemGlobalFechado.classList.toggle("oculto", cadastrosGlobaisAbertos || !aceitaCadastro);
  }

  renderizarTabela(); // re-render para mostrar/esconder botões de ação
}

// ---------------- Abas do pedido ----------------

let abaPedidoAtual = "lista";

function mostrarAbaPedidoBotao(aba, mostrar) {
  const b = document.querySelector(`[data-aba-pedido="${aba}"]`);
  if (b) b.classList.toggle("oculto", !mostrar);
}

function trocarAbaPedido(aba) {
  abaPedidoAtual = aba;
  document.querySelectorAll("[data-aba-pedido]").forEach((b) => {
    const ativa = b.dataset.abaPedido === aba;
    b.classList.toggle("ativa", ativa);
    b.setAttribute("aria-selected", ativa ? "true" : "false");
  });
  document.querySelectorAll(".secao-pedido").forEach((sec) => {
    sec.classList.toggle("oculto", sec.id !== "abaPedido-" + aba);
  });
}

document.querySelectorAll("[data-aba-pedido]").forEach((b) => {
  b.addEventListener("click", () => trocarAbaPedido(b.dataset.abaPedido));
});

if (elBtnIrLista) {
  elBtnIrLista.addEventListener("click", () => {
    trocarAbaPedido("lista");
    const alvo = document.querySelector(".abas-pedido");
    if (alvo) alvo.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

if (elBuscaLista) elBuscaLista.addEventListener("input", () => renderizarTabela());

// ---------------- Senha (engrenagem do topo) ----------------

function abrirModalSenha() {
  if (!elModalSenha || !timeAtual) return;
  // Já é representante: a engrenagem leva direto às configurações.
  if (desbloqueado) {
    trocarAbaPedido("config");
    const alvo = document.querySelector(".abas-pedido");
    if (alvo) alvo.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  esconderMensagem(elMsgSenha);
  elModalSenha.classList.remove("oculto");
  const campo = document.getElementById("senhaTime");
  if (campo) {
    campo.value = "";
    campo.focus();
  }
}

function fecharModalSenha() {
  if (elModalSenha) elModalSenha.classList.add("oculto");
}

if (elBtnEngrenagem) elBtnEngrenagem.addEventListener("click", abrirModalSenha);
const elFecharModalSenha = document.getElementById("fecharModalSenha");
if (elFecharModalSenha) elFecharModalSenha.addEventListener("click", fecharModalSenha);
if (elModalSenha) {
  elModalSenha.addEventListener("click", (ev) => {
    if (ev.target === elModalSenha) fecharModalSenha();
  });
}
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && elModalSenha && !elModalSenha.classList.contains("oculto")) fecharModalSenha();
});

if (elBtnSairRep) {
  elBtnSairRep.addEventListener("click", () => {
    desbloqueado = false;
    sessionStorage.removeItem("desbloqueado-" + timeId);
    trocarAbaPedido("lista");
    atualizarVisibilidade();
  });
}

// Confere a senha do time. A senha não fica mais no documento público do
// time (qualquer um conseguia lê-la): ela mora em turmas/ID/privado/acesso,
// que só o admin lê. Para conferir, o site grava a senha digitada em
// turmas/ID/sessoes/UID e as regras do Firestore só aceitam a gravação se ela
// for igual à guardada — gravou, a senha está certa. Time ainda não migrado
// (senha no documento público) continua conferido aqui mesmo.
async function conferirSenhaTime(valor) {
  if (!valor) return false;
  if (timeAtual && timeAtual.senha) return valor === timeAtual.senha;
  try {
    const user = auth.currentUser || (await entrarAnonimo());
    await colOrg(COL_TIMES).doc(timeId).collection("sessoes").doc(user.uid).set({
      senha: valor,
      em: firebase.firestore.FieldValue.serverTimestamp()
    });
    return true;
  } catch (erro) {
    if (erro && erro.code !== "permission-denied") console.error(erro);
    return false;
  }
}

elFormSenha.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const valor = document.getElementById("senhaTime").value.trim();
  esconderMensagem(elMsgSenha);
  const botao = elFormSenha.querySelector('button[type="submit"]');
  if (botao) botao.disabled = true;
  const certa = await conferirSenhaTime(valor);
  if (botao) botao.disabled = false;

  if (certa) {
    desbloqueado = true;
    sessionStorage.setItem("desbloqueado-" + timeId, "1");
    fecharModalSenha();
    atualizarVisibilidade();
    // Leva o representante direto para o cadastro (ou para as configurações,
    // quando a lista já não aceita nomes).
    const podeCadastrar = !elBlocoCadastro.classList.contains("oculto");
    trocarAbaPedido(podeCadastrar ? "cadastro" : "config");
    if (podeCadastrar) {
      const inputNome = document.getElementById("nomeAluno");
      if (inputNome) inputNome.focus();
    }
  } else {
    mostrarMensagem(elMsgSenha, "Senha incorreta. Confira com a coordenação/organização do interclasse.", "erro");
  }
});

// ============================================================
// CARRINHO — pagar várias camisetas de uma vez, sem login
// ============================================================
// A mecânica do carrinho (guardar, somar, reconferir) fica em js/utils.js,
// porque ele vale para o site inteiro: um responsável com filhos em times
// diferentes marca as camisetas em cada time e paga tudo de uma vez. Aqui
// ficam só as partes que dependem desta página.

let carrinho = [];            // itens do carrinho (podem ser de vários times)
let carrinhoConferido = false; // já reconferimos no Firestore nesta visita?

// Tem como cobrar? (chave PIX ou Mercado Pago configurados)
function temFormaDePagamento() {
  return !!(configGeral.pixChave || (configGeral.mpAtivo && configGeral.mpBackendUrl));
}

// Uma camiseta DESTE time pode entrar no carrinho?
function podeEntrarNoCarrinho(aluno) {
  return podePagarAgora(timeAtual, aluno) && temFormaDePagamento();
}

// Vira item de carrinho: leva o essencial para a barra e o modal montarem a
// tela sem precisar ler o banco de novo a cada clique.
function itemDoAluno(aluno) {
  return {
    timeId,
    alunoId: aluno.id,
    nome: aluno.nome || "",
    tamanho: aluno.tamanho || "",
    numero: aluno.numero || "",
    nomeCamiseta: aluno.nomeCamiseta || "",
    time: (timeAtual && timeAtual.nome) || timeId,
    valor: Number(precoDoAluno(configGeral, timeId, aluno.id, aluno.tamanho) || 0)
  };
}

function estaNoCarrinho(alunoId) {
  return carrinhoTem(carrinho, timeId, alunoId);
}

function alternarNoCarrinho(aluno) {
  carrinho = estaNoCarrinho(aluno.id)
    ? carrinhoRemover(carrinho, timeId, aluno.id)
    : carrinhoAdicionar(carrinho, itemDoAluno(aluno));
  gravarCarrinho(carrinho);
  renderizarTabela();
}

function esvaziarCarrinho() {
  carrinho = [];
  gravarCarrinho(carrinho);
  renderizarTabela();
}

// Mantém em dia só os itens DESTE time, a partir da lista que já chega em
// tempo real. Os de outros times ficam como estão até a reconferência.
function sincronizarCarrinhoDoTime() {
  if (!alunosCarregados) return;
  const antes = JSON.stringify(carrinho);
  carrinho = carrinho.filter((item) => {
    if (item.timeId !== timeId) return true;
    const aluno = alunosAtuais.find((a) => a.id === item.alunoId);
    if (!aluno || !podeEntrarNoCarrinho(aluno)) return false;
    // Nome/tamanho/preço podem ter mudado desde que entrou no carrinho.
    Object.assign(item, itemDoAluno(aluno));
    return true;
  });
  if (JSON.stringify(carrinho) !== antes) gravarCarrinho(carrinho);
}

// Item que saiu do carrinho, para o aviso. O que veio de um link de cobrança
// só tem os ids; aí não dá para dizer o nome.
function nomeDoItemRemovido(i) {
  return i.nome ? `${i.nome}${i.time ? ` (${i.time})` : ""}` : "camiseta de outra lista";
}

// Reconfere no Firestore o que veio de outros times (e o resto junto).
// Roda uma vez ao abrir a página e de novo antes de pagar.
async function conferirCarrinho() {
  const { itens, removidos } = await revalidarCarrinho(configGeral);
  carrinho = itens;
  carrinhoConferido = true;
  if (removidos.length > 0) {
    const nomes = removidos.map(nomeDoItemRemovido).join(", ");
    alert(
      `Tiramos do carrinho ${removidos.length} camiseta(s) que não podem mais ser pagas ` +
      `(já pagas, com ajuste em aberto ou de um pedido que mudou de etapa):\n\n${nomes}`
    );
  }
  renderizarTabela();
  return carrinho;
}

// Barra fixa do rodapé: quantidade, times, total e o botão de pagar tudo.
function renderizarCarrinho() {
  if (!elBarraCarrinho) return;
  elBarraCarrinho.classList.toggle("oculto", carrinho.length === 0);
  // A barra é fixa no rodapé: a classe abre espaço para ela não tampar nada.
  document.body.classList.toggle("com-carrinho", carrinho.length > 0);
  if (carrinho.length === 0) return;

  const { total: totalReal, semPreco } = carrinhoTotal(carrinho);
  // Preço oculto neste time: a barra não mostra valores (só na hora de pagar).
  const total = precoOculto(timeAtual) ? 0 : totalReal;
  const times = carrinhoTimes(carrinho);
  const valor = total > 0 ? " · " + formatarReais(total) : "";
  // Com filhos em times diferentes, dizer de quantos times é o carrinho ajuda.
  const deQuemE = times.length > 1 ? ` · ${times.length} times` : "";
  const aviso = semPreco > 0 && !precoOculto(timeAtual) ? ` (${semPreco} sem preço definido)` : "";
  elCarrinhoResumo.textContent = `${carrinho.length} camiseta(s)${deQuemE}${valor}${aviso}`;
  elCarrinhoResumo.title = times.join(" · ");
  if (elBtnPagarCarrinho) {
    elBtnPagarCarrinho.textContent = total > 0 ? `Pagar ${formatarReais(total)}` : "Pagar";
  }
}

if (elBtnEsvaziarCarrinho) {
  elBtnEsvaziarCarrinho.addEventListener("click", () => {
    if (carrinho.length > 0 && confirm("Tirar todas as camisetas do carrinho?")) esvaziarCarrinho();
  });
}
if (elBtnPagarCarrinho) {
  elBtnPagarCarrinho.addEventListener("click", () => {
    if (carrinho.length > 0) abrirPagamento(carrinho);
  });
}

// ---------------- Listagem em tempo real ----------------

function escutarAlunos() {
  colOrg(COL_TIMES)
    .doc(timeId)
    .collection("alunos")
    .where("excluido", "==", false)
    .onSnapshot(
      (snap) => {
        alunosAtuais = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
        const primeiraLeitura = !alunosCarregados;
        alunosCarregados = true;
        renderizarTabela();
        verificarConfirmacaoPix();
        // Na primeira leitura, confere no banco o que veio de outros times.
        if (primeiraLeitura && !carrinhoConferido && carrinho.length > 0) {
          conferirCarrinho().then(abrirCarrinhoSePedido);
        } else if (primeiraLeitura) {
          carrinhoConferido = true;
          abrirCarrinhoSePedido();
        }
      },
      (erro) => console.error("Erro ao carregar alunos:", erro)
    );
}

function renderizarTabela() {
  const podeEditar = desbloqueado && pedidoAceitaCadastro(timeAtual) && cadastrosGlobaisAbertos;

  // Conta ocorrências de cada número (ignorando vazios) para destacar duplicados
  const duplicados = numerosDuplicados(alunosAtuais);

  if (duplicados.length > 0) {
    mostrarMensagem(
      elAvisoDuplicado,
      "Atenção: números de camiseta duplicados neste time: " + duplicados.join(", "),
      "aviso"
    );
  } else {
    esconderMensagem(elAvisoDuplicado);
  }

  // Atualiza (e limpa) os itens deste time antes de desenhar. Os de outros
  // times são conferidos por conferirCarrinho(), no banco.
  sincronizarCarrinhoDoTime();

  // Busca da lista: ajuda a achar o próprio nome numa lista comprida.
  const termos = normalizarTexto(elBuscaLista ? elBuscaLista.value : "").split(/\s+/).filter(Boolean);
  const visiveis = termos.length === 0
    ? alunosAtuais
    : alunosAtuais.filter((a) => {
      const alvo = normalizarTexto([a.nome, a.nomeCamiseta, a.numero].filter(Boolean).join(" "));
      return termos.every((t) => alvo.includes(t));
    });
  if (elListaVazia) {
    elListaVazia.classList.toggle("oculto", visiveis.length > 0 || !alunosCarregados);
    elListaVazia.textContent = alunosAtuais.length === 0
      ? "Nenhuma camiseta na lista ainda."
      : "Nenhum nome da lista combina com a busca.";
  }
  if (elBuscaLista) elBuscaLista.closest(".campo-busca").classList.toggle("oculto", alunosAtuais.length < 8);

  // A lista vem em dois blocos: em cima as camisetas em aberto (não pagas) e
  // embaixo as que já estão em produção, separadas por lote, cada lote com a
  // sua barra de etapas.
  elTabelaCorpo.innerHTML = "";
  preencherListaAgrupada(elTabelaCorpo, visiveis, {
    colunas: 10,
    ajudaAberto: pedidoAceitaPagamento(timeAtual)
      ? "Ainda não entraram na produção. Pague para garantir a camiseta no lote."
      : "Ainda não entraram na produção.",
    criarLinha: (aluno) => criarLinhaAluno(aluno, podeEditar, duplicados)
  });

  renderizarCarrinho();
  renderizarResumo();
}

// Uma camiseta da lista.
function criarLinhaAluno(aluno, podeEditar, duplicados) {
  const tr = document.createElement("tr");
  if (aluno.numero && duplicados.includes(String(aluno.numero))) {
    tr.classList.add("duplicado");
  }

  const marca = aluno.ajusteSolicitado
    ? '<span class="marca-ajuste" title="Ajuste solicitado à organização">!</span> '
    : "";

  tr.innerHTML = `
    <td data-label="Nome" class="cel-nome">${marca}${escapeHtml(aluno.nome)}${propostaAjusteHtml(aluno)}${historicoAjusteHtml(aluno)}</td>
    <td data-label="Tamanho">${escapeHtml(aluno.tamanho)}</td>
    <td data-label="Número">${numeroDaListaHtml(aluno)}</td>
    <td data-label="Nome na camiseta">${nomeCamisetaDaListaHtml(aluno)}</td>
    <td data-label="Versão" class="cel-goleiro"></td>
    <td data-label="Prof" class="cel-prof"></td>
    <td data-label="Sem" class="cel-sem"></td>
    <td data-label="Pagamento">${badgePagamentoHtml(aluno)}</td>
    <td data-label="Carrinho" class="cel-carrinho"></td>
    <td data-label="" class="acoes-linha"></td>
  `;

  // Versão (oficial, goleiro, uniformes…): quem entrou com a senha do time
  // troca aqui mesmo. Para quem só está olhando a lista, fica a marca (ou "-").
  preencherCelulaVersao(tr.querySelector(".cel-goleiro"), aluno, podeEditar);
  // Prof: camiseta de professor, marca só para organização.
  preencherCelulaProf(tr.querySelector(".cel-prof"), aluno, podeEditar);
  // Sem brasão / nome / número: só nesta camiseta.
  preencherCelulaSem(tr.querySelector(".cel-sem"), aluno, podeEditar);

  // Carrinho: marque quantas quiser e pague todas de uma vez lá embaixo.
  const tdCarrinho = tr.querySelector(".cel-carrinho");
  if (podeEntrarNoCarrinho(aluno)) {
    const rotulo = document.createElement("label");
    rotulo.className = "check-carrinho";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = estaNoCarrinho(aluno.id);
    chk.setAttribute("aria-label", "Colocar a camiseta de " + aluno.nome + " no carrinho");
    chk.onchange = () => alternarNoCarrinho(aluno);
    rotulo.appendChild(chk);
    rotulo.appendChild(document.createTextNode(estaNoCarrinho(aluno.id) ? " no carrinho" : " somar"));
    tdCarrinho.appendChild(rotulo);
    if (estaNoCarrinho(aluno.id)) tr.classList.add("linha-no-carrinho");
  } else {
    tdCarrinho.textContent = "-";
  }

  const tdAcoes = tr.querySelector(".acoes-linha");

  if (!pedidoTravado(timeAtual)) {
    // Editar/excluir: liberado enquanto a lista aceita cadastro
    // (aberto, fechado e pagamento em andamento).
    if (podeEditar) {
      const btnEditar = document.createElement("button");
      btnEditar.textContent = "Editar";
      btnEditar.className = "secundario";
      btnEditar.onclick = () => editarLinha(tr, aluno);

      const btnExcluir = document.createElement("button");
      btnExcluir.textContent = "Excluir";
      btnExcluir.className = "perigo";
      btnExcluir.onclick = () => excluirAluno(aluno);

      tdAcoes.appendChild(btnEditar);
      tdAcoes.appendChild(btnExcluir);
    }

    const ajustePendente = !!aluno.ajusteSolicitado;

    // Pagar: disponível nas etapas de pagamento (fechado / em andamento),
    // se houver PIX/Mercado Pago e o aluno não estiver pago. Fica BLOQUEADO
    // enquanto houver um ajuste pendente nesta unidade.
    const temMp = !!(configGeral.mpAtivo && configGeral.mpBackendUrl);
    const podePagar = pedidoAceitaPagamento(timeAtual) && !aluno.pago && (configGeral.pixChave || temMp);
    if (podePagar && !ajustePendente) {
      const btnPagar = document.createElement("button");
      btnPagar.className = "primario";
      // Mostra o valor no botão (o deste time, se ele tiver preço próprio).
      const valorLinha = precoDoAluno(configGeral, timeId, aluno.id, aluno.tamanho);
      btnPagar.textContent = valorLinha && !precoOculto(timeAtual) ? `Pagar ${formatarReais(valorLinha)}` : "Pagar";
      btnPagar.title = "Pagar só esta camiseta (para juntar várias, use o carrinho)";
      btnPagar.onclick = () => abrirPagamento([itemDoAluno(aluno)]);
      tdAcoes.appendChild(btnPagar);
    }

    // Solicitar ajuste: em qualquer fase que não seja "aberto" (onde dá para
    // editar direto), enquanto o pagamento não foi feito nem declarado —
    // pagar confirma os dados e encerra a possibilidade de ajuste.
    if (!pedidoAberto(timeAtual) && !aluno.pago && !aluno.pagamentoDeclarado) {
      const btnAjuste = document.createElement("button");
      btnAjuste.className = "secundario";
      if (ajustePendente) {
        btnAjuste.textContent = "Ajuste solicitado ✓";
        btnAjuste.disabled = true;
      } else {
        btnAjuste.textContent = "Solicitar ajuste";
        btnAjuste.onclick = () => solicitarAjuste(aluno);
      }
      tdAcoes.appendChild(btnAjuste);
    }

    // Aviso de pagamento bloqueado por ajuste pendente.
    if (podePagar && ajustePendente) {
      const nota = document.createElement("small");
      nota.className = "motivo-ajuste";
      nota.textContent = "Pagamento bloqueado até a organização resolver o ajuste.";
      tdAcoes.appendChild(nota);
    }
  }

  return tr;
}

// Célula "Versão" da lista. Com permissão de editar (senha do time, lista
// aberta), é um seletor que grava na hora; sem permissão, é só a marca da
// versão (a oficial fica "-").
function preencherCelulaVersao(td, aluno, podeEditar) {
  if (!td) return;
  td.innerHTML = "";

  // Time só com a oficial: não há o que escolher.
  if (!podeEditar || (!versoesDoTime(timeAtual).length && !versaoDoAluno(aluno))) {
    td.innerHTML = badgeVersaoHtml(aluno, timeAtual) || '<span class="pix-ajuda">-</span>';
    return;
  }

  td.appendChild(criarSeletorVersaoAluno(timeAtual, aluno, (valor, sel) => {
    sel.disabled = true;
    marcarVersao(aluno, valor).finally(() => { sel.disabled = false; });
  }));
}

// Grava a versão da camiseta. O onSnapshot redesenha a lista sozinho.
function marcarVersao(aluno, valor) {
  return colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id)
    .update(camposVersaoAluno(valor))
    .catch((erro) => {
      console.error(erro);
      alert("Não foi possível salvar a versão da camiseta. Tente novamente.");
      renderizarTabela();
    });
}

// Opções do campo "Versão da camiseta" do cadastro (as do time). Some quando
// o time só tem a oficial.
function preencherVersoesDoFormulario() {
  const sel = document.getElementById("versaoAluno");
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = opcoesVersaoHtml(timeAtual, "");
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
  const caixa = document.getElementById("campoVersaoAluno");
  if (caixa) caixa.classList.toggle("oculto", !versoesDoTime(timeAtual).length);
}

// Célula "Prof" da lista: mesma lógica do goleiro, mas a marca serve só para
// organizar (quais camisetas são de professor) — não mexe na produção.
function preencherCelulaProf(td, aluno, podeEditar) {
  if (!td) return;
  td.innerHTML = "";

  if (!podeEditar) {
    td.innerHTML = ehProf(aluno) ? badgeProfHtml(aluno) : '<span class="pix-ajuda">-</span>';
    return;
  }

  td.appendChild(criarCheckProf(aluno, (valor, chk) => {
    chk.disabled = true;
    colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id)
      .update({ prof: !!valor })
      .catch((erro) => {
        console.error(erro);
        alert("Não foi possível salvar a marca de prof. Tente novamente.");
        renderizarTabela();
      })
      .finally(() => { chk.disabled = false; });
  }));
}

// Tirar o brasão, o nome ou o número de UMA camiseta (aluno.sem). Quem entrou
// com a senha liga e desliga; quem só olha vê o que foi tirado.
function preencherCelulaSem(td, aluno, podeEditar) {
  if (!td) return;
  td.innerHTML = "";
  if (!podeEditar) {
    td.innerHTML = badgeSemElementosHtml(aluno) || '<span class="pix-ajuda">-</span>';
    return;
  }
  td.appendChild(criarChavesSemElementos(aluno, (id, tirar, botao) => {
    botao.disabled = true;
    colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id)
      .update({ ["sem." + id]: tirar ? true : firebase.firestore.FieldValue.delete() })
      .catch((erro) => {
        console.error(erro);
        alert("Não foi possível salvar. Tente novamente.");
        renderizarTabela();
      })
      .finally(() => { botao.disabled = false; });
  }));
}

function renderizarResumo() {
  const contagem = {};
  TODOS_TAMANHOS.forEach((t) => (contagem[t] = 0));
  alunosAtuais.forEach((a) => {
    if (contagem[a.tamanho] !== undefined) contagem[a.tamanho]++;
  });

  // Números do topo da página: quantas camisetas e quantas já pagas.
  if (elPedidoNumeros) {
    const nPagas = alunosAtuais.filter((a) => a.pago).length;
    elPedidoNumeros.innerHTML = alunosAtuais.length === 0
      ? ""
      : `<span class="numero-chip"><strong>${alunosAtuais.length}</strong> camiseta(s)</span>` +
        `<span class="numero-chip ok"><strong>${nPagas}</strong> paga(s)</span>` +
        (alunosAtuais.length - nPagas > 0
          ? `<span class="numero-chip"><strong>${alunosAtuais.length - nPagas}</strong> a pagar</span>`
          : "");
  }

  elResumo.innerHTML = `<span><strong>Total: ${alunosAtuais.length}</strong></span>`;
  if (pedidoEmProducao(timeAtual)) {
    // Mesma conta dos blocos da lista: o que está num lote conta como em
    // produção mesmo sem pagamento (produção adiantada).
    const produzir = alunosAtuais.filter((a) => a.pago || a.loteProducao);
    const pendentes = alunosAtuais.filter((a) => !a.pago && !a.loteProducao);
    const emProducao = document.createElement("span");
    emProducao.innerHTML = `<strong>Em produção: ${produzir.length}</strong>`;
    elResumo.appendChild(emProducao);
    if (pendentes.length > 0) {
      const fora = document.createElement("span");
      fora.textContent = `Em aberto: ${pendentes.length}`;
      elResumo.appendChild(fora);
    }
  }
  contarVersoes(alunosAtuais, timeAtual).forEach((v) => {
    const span = document.createElement("span");
    span.innerHTML = `<strong>${icone(v.id === VERSAO_GOLEIRO ? "hand" : "shirt")} ${escapeHtml(v.nome)}: ${v.n}</strong>`;
    span.title = "Versão da camiseta";
    elResumo.appendChild(span);
  });
  const nProfs = alunosAtuais.filter(ehProf).length;
  if (nProfs > 0) {
    const span = document.createElement("span");
    span.innerHTML = `<strong>${icone("graduation-cap")} Prof: ${nProfs}</strong>`;
    span.title = "Camisetas de professor";
    elResumo.appendChild(span);
  }
  TODOS_TAMANHOS.forEach((t) => {
    if (contagem[t] > 0) {
      const span = document.createElement("span");
      span.textContent = `${t}: ${contagem[t]}`;
      elResumo.appendChild(span);
    }
  });
}

function escapeHtml(texto) {
  const div = document.createElement("div");
  div.textContent = texto ?? "";
  return div.innerHTML;
}

// ---------------- Cadastro de aluno ----------------

elFormAluno.addEventListener("submit", async (ev) => {
  ev.preventDefault();

  // Segurança: só cadastra enquanto a lista aceita nomes (aberto/fechado/
  // pagamento em andamento) e os cadastros globais estão liberados.
  if (!pedidoAceitaCadastro(timeAtual) || !cadastrosGlobaisAbertos) {
    alert("Os cadastros estão fechados para este time no momento.");
    return;
  }

  const nome = document.getElementById("nomeAluno").value.trim();
  const tamanho = document.getElementById("tamanho").value;
  const numero = document.getElementById("numeroCamiseta").value.trim();
  const nomeCamiseta = document.getElementById("nomeCostas").value.trim();
  const elVersao = document.getElementById("versaoAluno");
  const versao = elVersao ? elVersao.value : "";
  const elProf = document.getElementById("profAluno");
  const prof = !!(elProf && elProf.checked);

  if (!nome || !tamanho || !nomeCamiseta) {
    alert("Preencha nome, tamanho e nome para a camiseta.");
    return;
  }

  const botao = elFormAluno.querySelector("button[type=submit]");
  botao.disabled = true;

  try {
    const quantidade = lerQuantidadeCamisetas(document.getElementById("qtdCamisetas"));
    await cadastrarCamisetasIguais(timeId, {
      nome,
      tamanho,
      numero,
      nomeCamiseta,
      // Versão da camiseta (goleiro, uniforme…): sai separada na produção.
      ...camposVersaoAluno(versao),
      // Camiseta de professor: marca só para organização.
      prof
    }, quantidade);
    elFormAluno.reset();
    if (elMsgCadastro) {
      mostrarMensagem(elMsgCadastro, quantidade > 1
        ? `✅ ${quantidade} camisetas iguais de ${nome} entraram na lista. Pode cadastrar o próximo.`
        : `✅ ${nome} entrou na lista. Pode cadastrar o próximo.`, "aviso");
    }
    document.getElementById("nomeAluno").focus();
  } catch (erro) {
    console.error(erro);
    alert("Erro ao salvar aluno. Tente novamente.");
  } finally {
    botao.disabled = false;
  }
});

// ---------------- Editar aluno (inline) ----------------

function editarLinha(tr, aluno) {
  tr.innerHTML = "";

  const tdNome = document.createElement("td");
  const inputNome = document.createElement("input");
  inputNome.type = "text";
  inputNome.value = aluno.nome;
  tdNome.appendChild(inputNome);

  const tdTamanho = document.createElement("td");
  const selectTamanho = document.createElement("select");
  preencherSelectTamanhos(selectTamanho);
  selectTamanho.value = aluno.tamanho;
  tdTamanho.appendChild(selectTamanho);

  const tdNumero = document.createElement("td");
  const inputNumero = document.createElement("input");
  inputNumero.type = "text";
  inputNumero.value = aluno.numero || "";
  tdNumero.appendChild(inputNumero);

  const tdCostas = document.createElement("td");
  const inputCostas = document.createElement("input");
  inputCostas.type = "text";
  inputCostas.value = aluno.nomeCamiseta || "";
  tdCostas.appendChild(inputCostas);

  const tdGoleiro = document.createElement("td");
  const rotuloVersao = criarSeletorVersaoAluno(timeAtual, aluno);
  tdGoleiro.appendChild(rotuloVersao);

  const tdProf = document.createElement("td");
  const rotuloProf = criarCheckProf(aluno);
  tdProf.appendChild(rotuloProf);

  const tdAcoes = document.createElement("td");
  tdAcoes.className = "acoes-linha";

  const btnSalvar = document.createElement("button");
  btnSalvar.textContent = "Salvar";
  btnSalvar.className = "sucesso";
  btnSalvar.onclick = async () => {
    const novoNome = inputNome.value.trim();
    const novoNomeCamiseta = inputCostas.value.trim();
    if (!novoNome || !selectTamanho.value || !novoNomeCamiseta) {
      alert("Preencha nome, tamanho e nome para a camiseta.");
      return;
    }
    try {
      await colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id).update({
        nome: novoNome,
        tamanho: selectTamanho.value,
        numero: inputNumero.value.trim(),
        nomeCamiseta: novoNomeCamiseta,
        ...camposVersaoAluno(rotuloVersao.sel.value),
        prof: rotuloProf.chk.checked
      });
    } catch (erro) {
      console.error(erro);
      alert("Erro ao salvar. Tente novamente.");
    }
  };

  const btnCancelar = document.createElement("button");
  btnCancelar.textContent = "Cancelar";
  btnCancelar.className = "secundario";
  btnCancelar.onclick = () => renderizarTabela();

  tdAcoes.appendChild(btnSalvar);
  tdAcoes.appendChild(btnCancelar);

  const tdSem = document.createElement("td");       // sem brasão/nome/número (fora da edição)
  const tdPagamento = document.createElement("td"); // coluna de pagamento (vazia na edição)
  const tdCarrinho = document.createElement("td");  // coluna do carrinho (vazia na edição)
  [[tdNome, "Nome"], [tdTamanho, "Tamanho"], [tdNumero, "Número"], [tdCostas, "Nome na camiseta"],
    [tdGoleiro, "Versão"], [tdProf, "Prof"], [tdSem, ""], [tdPagamento, ""], [tdCarrinho, ""], [tdAcoes, ""]]
    .forEach(([td, rotulo]) => (td.dataset.label = rotulo));
  tr.classList.add("linha-editando");

  tr.appendChild(tdNome);
  tr.appendChild(tdTamanho);
  tr.appendChild(tdNumero);
  tr.appendChild(tdCostas);
  tr.appendChild(tdGoleiro);
  tr.appendChild(tdProf);
  tr.appendChild(tdSem);
  tr.appendChild(tdPagamento);
  tr.appendChild(tdCarrinho);
  tr.appendChild(tdAcoes);
}

async function excluirAluno(aluno) {
  if (!confirm(`Remover "${aluno.nome}" da lista?`)) return;
  try {
    await colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id).update({
      excluido: true
    });
  } catch (erro) {
    console.error(erro);
    alert("Erro ao remover. Tente novamente.");
  }
}

// ---------------- Solicitar ajuste (correção guiada por campos) ----------------

const elModalAjuste = document.getElementById("modalAjuste");
const elFormAjuste = document.getElementById("formAjuste");
const elAjusteNome = document.getElementById("ajusteNome");
const elAjusteTamanho = document.getElementById("ajusteTamanho");
const elAjusteNumero = document.getElementById("ajusteNumero");
const elAjusteNomeCamiseta = document.getElementById("ajusteNomeCamiseta");
const elAjusteObs = document.getElementById("ajusteObs");
const elAjusteContato = document.getElementById("ajusteContato");
const elMsgAjuste = document.getElementById("msgAjuste");
const elFecharModalAjuste = document.getElementById("fecharModalAjuste");

let ajusteAlunoAtual = null; // aluno aberto no modal de ajuste

// Abre o modal de ajuste com os campos já preenchidos com os valores atuais.
function solicitarAjuste(aluno) {
  ajusteAlunoAtual = aluno;
  if (elAjusteTamanho && elAjusteTamanho.options.length === 0) {
    preencherSelectTamanhos(elAjusteTamanho);
  }
  if (elAjusteNome) elAjusteNome.value = aluno.nome || "";
  if (elAjusteTamanho) elAjusteTamanho.value = aluno.tamanho || "";
  if (elAjusteNumero) elAjusteNumero.value = aluno.numero || "";
  if (elAjusteNomeCamiseta) elAjusteNomeCamiseta.value = aluno.nomeCamiseta || "";
  if (elAjusteObs) elAjusteObs.value = "";
  if (elAjusteContato) elAjusteContato.value = aluno.ajusteContato || "";
  if (elMsgAjuste) esconderMensagem(elMsgAjuste);
  if (elModalAjuste) elModalAjuste.classList.remove("oculto");
}

function fecharModalAjuste() {
  if (elModalAjuste) elModalAjuste.classList.add("oculto");
  ajusteAlunoAtual = null;
}

if (elFecharModalAjuste) elFecharModalAjuste.addEventListener("click", fecharModalAjuste);
if (elModalAjuste) {
  elModalAjuste.addEventListener("click", (ev) => {
    if (ev.target === elModalAjuste) fecharModalAjuste();
  });
}

if (elFormAjuste) {
  elFormAjuste.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!ajusteAlunoAtual) return;
    const aluno = ajusteAlunoAtual;
    esconderMensagem(elMsgAjuste);

    // Monta apenas os campos que mudaram em relação ao valor atual.
    const novos = {
      nome: elAjusteNome.value.trim(),
      tamanho: elAjusteTamanho.value,
      numero: elAjusteNumero.value.trim(),
      nomeCamiseta: elAjusteNomeCamiseta.value.trim()
    };
    const proposto = {};
    CAMPOS_AJUSTE.forEach((c) => {
      const atual = (aluno[c.key] || "").toString();
      if (novos[c.key] !== atual) proposto[c.key] = novos[c.key];
    });

    if (Object.keys(proposto).length === 0) {
      mostrarMensagem(elMsgAjuste, "Altere pelo menos um campo para solicitar o ajuste.", "erro");
      return;
    }
    if (proposto.nome === "" || proposto.tamanho === "" || proposto.nomeCamiseta === "") {
      mostrarMensagem(elMsgAjuste, "Nome, tamanho e nome na camiseta não podem ficar em branco.", "erro");
      return;
    }

    const obs = elAjusteObs.value.trim();
    const contato = elAjusteContato.value.trim();
    const resumo = resumoMudancasAjuste(aluno, proposto);

    const botao = elFormAjuste.querySelector("button[type=submit]");
    botao.disabled = true;
    try {
      await colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(aluno.id).update({
        ajusteSolicitado: true,
        ajusteProposto: proposto,
        ajusteMotivo: obs,
        ajusteContato: contato,
        ajusteSolicitadoEm: firebase.firestore.FieldValue.serverTimestamp(),
        // Arrays não aceitam serverTimestamp; usamos millis + resumo em texto.
        ajusteHistorico: firebase.firestore.FieldValue.arrayUnion({
          tipo: "solicitado",
          em: Date.now(),
          mudancas: resumo,
          motivo: obs
        })
      });
      fecharModalAjuste();
      alert("Ajuste enviado para a organização. O pagamento desta unidade fica bloqueado até aplicarem a correção.");
    } catch (erro) {
      console.error(erro);
      mostrarMensagem(elMsgAjuste, "Não foi possível enviar o ajuste. Tente novamente.", "erro");
      botao.disabled = false;
    }
  });
}

// ---------------- Pagamento via PIX ----------------

const elModalPix = document.getElementById("modalPix");
const elPixAluno = document.getElementById("pixAluno");
const elPixValor = document.getElementById("pixValor");
const elPixQr = document.getElementById("pixQr");
const elPixCodigo = document.getElementById("pixCodigo");
const elPixCopiar = document.getElementById("pixCopiar");
const elPixCopiado = document.getElementById("pixCopiado");
const elPixFechar = document.getElementById("fecharModalPix");
const elPixJaPaguei = document.getElementById("pixJaPaguei");
const elPixDeclarado = document.getElementById("pixDeclarado");
const elPixStatus = document.getElementById("pixStatus");
const elPixConteudo = document.getElementById("pixConteudo");
const elPixTitulo = document.getElementById("pixTitulo");
const elPixItens = document.getElementById("pixItens");
const elPixAvisoLote = document.getElementById("pixAvisoLote");

let pagamentoAtual = []; // itens abertos agora no modal (um ou o carrinho)

function definirStatusPix(texto, tipo) {
  if (!elPixStatus) return;
  if (!texto) {
    elPixStatus.classList.add("oculto");
    elPixStatus.textContent = "";
    return;
  }
  elPixStatus.textContent = texto;
  elPixStatus.className =
    tipo === "erro" ? "erro" :
    tipo === "aguardando" ? "aviso" :
    tipo === "pago" ? "pix-ok" : "pix-ajuda";
}

// Uma linha de resumo por camiseta. Com camisetas de times diferentes no
// mesmo pagamento, o nome do time entra junto para não confundir.
function descricaoDoItem(item, comTime) {
  const valor = Number(item.valor || 0);
  return `${item.nome} — ${item.tamanho}` +
    (comTime ? ` · ${item.time}` : "") +
    (valor > 0 ? ` · ${formatarReais(valor)}` : " · sem preço");
}

// Abre o pagamento de UMA camiseta ou de várias (o carrinho, que pode ter
// camisetas de times diferentes). O caminho é o mesmo nos dois casos.
async function abrirPagamento(itens) {
  const lista = (itens || []).filter(Boolean);
  if (lista.length === 0) return;

  // Reconfere no banco antes de cobrar: preço, tamanho e se ainda pode pagar.
  // É aqui que camisetas de outros times são validadas de verdade.
  const { itens: validos, removidos } = await revalidarItens(configGeral, lista);
  if (removidos.length > 0) {
    const nomes = removidos.map(nomeDoItemRemovido).join(", ");
    alert(
      `Não dá para pagar ${removidos.length} camiseta(s) agora — já pagas, com ajuste em ` +
      `aberto ou de um pedido que mudou de etapa:\n\n${nomes}`
    );
    // O carrinho guardado também perde o que não vale mais.
    removidos.forEach((i) => { carrinho = carrinhoRemover(carrinho, i.timeId, i.alunoId); });
    gravarCarrinho(carrinho);
    renderizarTabela();
  }
  if (validos.length === 0) return;

  const varios = carrinhoTimes(validos).length > 1;

  // Confirmação: pagar confirma os dados e encerra a possibilidade de ajuste.
  const { total, semPreco } = carrinhoTotal(validos);
  const linhas = validos.slice(0, 12).map((i) =>
    `• ${i.nome} — ${i.tamanho}, nº ${i.numero || "-"}, nas costas "${i.nomeCamiseta || "-"}"` +
    (varios ? ` [${i.time}]` : "")
  );
  if (validos.length > linhas.length) linhas.push(`• …e mais ${validos.length - linhas.length}`);

  const confirmar = confirm(
    (validos.length === 1
      ? "Confira os dados desta camiseta antes de pagar:\n\n"
      : `Confira as ${validos.length} camisetas antes de pagar:\n\n`) +
    linhas.join("\n") +
    (total > 0 ? `\n\nTotal: ${formatarReais(total)}` : "") +
    (semPreco > 0 ? `\n(${semPreco} sem preço definido — digite o valor no app do banco)` : "") +
    "\n\nAo pagar, você CONFIRMA que estes dados estão corretos. " +
    (validos.length === 1
      ? "Depois do pagamento, NÃO será mais possível solicitar ajuste desta unidade.\n\n"
      : "Depois do pagamento, NÃO será mais possível solicitar ajuste dessas unidades.\n\n") +
    "Deseja continuar?"
  );
  if (!confirmar) return;

  pagamentoAtual = validos;

  if (elPixTitulo) {
    elPixTitulo.textContent = validos.length === 1
      ? "Pagamento via PIX"
      : `Pagamento de ${validos.length} camisetas`;
  }
  elPixAluno.textContent = validos.length === 1
    ? descricaoDoItem(validos[0], varios)
    : `${validos.length} camisetas neste pagamento` +
      (varios ? ` (${carrinhoTimes(validos).join(", ")})` : "");

  // Com mais de uma camiseta, lista tudo para a pessoa conferir.
  if (elPixItens) {
    elPixItens.innerHTML = validos.length > 1
      ? validos.map((i) => `<li>${escapeHtml(descricaoDoItem(i, varios))}</li>`).join("")
      : "";
    elPixItens.classList.toggle("oculto", validos.length <= 1);
  }
  if (elPixAvisoLote) elPixAvisoLote.classList.toggle("oculto", validos.length <= 1);

  elPixCopiado.classList.add("oculto");
  elPixDeclarado.classList.add("oculto");
  definirStatusPix("", "");
  elModalPix.classList.remove("oculto");

  const usarMp = !!(configGeral.mpAtivo && configGeral.mpBackendUrl);

  if (usarMp) {
    // Checkout Pro: o conteúdo de PIX estático não é usado (vamos redirecionar).
    if (elPixConteudo) elPixConteudo.classList.add("oculto");
    irParaCheckoutMp(validos);
    return;
  }

  // Modo PIX estático (no próprio site).
  if (elPixConteudo) elPixConteudo.classList.remove("oculto");
  if (elPixJaPaguei) {
    elPixJaPaguei.classList.remove("oculto");
    elPixJaPaguei.textContent = validos.length === 1
      ? "Já fiz o pagamento"
      : `Já paguei as ${validos.length} camisetas`;
  }
  gerarPagamentoEstatico(validos);
}

// Chegou por uma cobrança juntada pela organização (?cobrar=time/aluno,...):
// o carrinho deste navegador vira exatamente aquela lista — quem recebeu o
// link paga aquilo, nem mais nem menos — e o pagamento abre sozinho, como no
// ?carrinho=1. A reconferência no banco completa nome e preço de cada uma.
function aplicarCobrancaDoLink() {
  const itens = itensDaCobranca(params.get("cobrar"));
  if (itens.length === 0) return;
  carrinho = itens;
  gravarCarrinho(carrinho);
  carrinhoConferido = false;
  params.set("carrinho", "1");
  // Tira o parâmetro para um F5 não refazer o carrinho por cima de mudanças.
  try {
    const limpa = new URL(window.location.href);
    limpa.searchParams.delete("cobrar");
    window.history.replaceState({}, "", limpa.toString());
  } catch (e) { /* navegador antigo: segue sem limpar */ }
}

// Abre o carrinho já no pagamento quando a pessoa chegou pelo botão da tela
// inicial (index.html manda ?carrinho=1).
function abrirCarrinhoSePedido() {
  if (params.get("carrinho") !== "1" || carrinho.length === 0) return;
  // Tira o parâmetro para um F5 não reabrir o pagamento sem querer.
  try {
    const limpa = new URL(window.location.href);
    limpa.searchParams.delete("carrinho");
    window.history.replaceState({}, "", limpa.toString());
  } catch (e) { /* navegador antigo: segue sem limpar */ }
  abrirPagamento(carrinho);
}

// Modo padrão: PIX estático gerado no próprio site (chave direta, sem taxa).
// Com várias camisetas é um código só, com a soma — o banco cobra de uma vez.
function gerarPagamentoEstatico(itens) {
  const { total, semPreco } = carrinhoTotal(itens);
  const codigo = pixCopiaECola({
    chave: configGeral.pixChave,
    nome: configGeral.pixNome,
    cidade: configGeral.pixCidade,
    valor: total
  });

  if (total > 0 && semPreco === 0) {
    elPixValor.textContent = formatarReais(total) +
      (itens.length > 1 ? ` (${itens.length} camisetas)` : "");
  } else if (total > 0) {
    elPixValor.textContent = formatarReais(total) +
      ` — ${semPreco} camiseta(s) sem preço ficaram de fora; combine o valor com a organização.`;
  } else {
    elPixValor.textContent = "Valor não definido para estes tamanhos — digite no app do banco.";
  }

  elPixCodigo.value = codigo;
  elPixQr.src =
    "https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=10&data=" +
    encodeURIComponent(codigo);
}

// Modo Mercado Pago (Checkout Pro): pede a preferência ao backend e redireciona
// para a página hospedada do Mercado Pago. Depois de pagar, o pagador volta ao
// site e o status vira "Pago" sozinho (webhook -> Firestore -> onSnapshot).
// Vai a lista inteira, com o time de cada camiseta: é uma cobrança só.
async function irParaCheckoutMp(itens) {
  definirStatusPix("Abrindo o Mercado Pago…", "");
  try {
    const url = configGeral.mpBackendUrl.replace(/\/$/, "") + "/api/criar-preferencia";
    const daPagina = itens.filter((i) => i.timeId === timeId);
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // Formato novo: cada camiseta com o seu time (o carrinho pode ter
        // filhos de times diferentes).
        itens: itens.map((i) => ({ timeId: i.timeId, alunoId: i.alunoId })),
        // Empresa dona do pedido (o backend lê orgs/{org}/...).
        org: MODO_ORGS ? ORG_ID : undefined,
        // Campos antigos, para um backend ainda não republicado cobrar pelo
        // menos as camisetas deste time em vez de falhar.
        timeId: timeId,
        turmaId: timeId,
        alunoIds: daPagina.map((i) => i.alunoId),
        alunoId: daPagina.length > 0 ? daPagina[0].alunoId : undefined,
        retornoUrl: window.location.href
      })
    });
    const dados = await resp.json();
    if (!resp.ok || !dados.initPoint) {
      throw new Error((dados && (dados.detalhe || dados.erro)) || "Falha ao gerar pagamento");
    }
    window.location.href = dados.initPoint;
  } catch (erro) {
    console.error(erro);
    definirStatusPix("Não foi possível abrir o Mercado Pago: " + erro.message, "erro");
  }
}

// Se o pagamento aberto no modal for confirmado (em tempo real), mostra a
// confirmação sem precisar recarregar. Só dá para acompanhar as camisetas
// DESTE time — as de outros times a página não escuta.
function verificarConfirmacaoPix() {
  if (pagamentoAtual.length === 0 || !elModalPix || elModalPix.classList.contains("oculto")) return;
  const deOutrosTimes = pagamentoAtual.filter((i) => i.timeId !== timeId).length;
  const pagas = pagamentoAtual.filter((i) => {
    if (i.timeId !== timeId) return false;
    const aluno = alunosAtuais.find((a) => a.id === i.alunoId);
    return aluno && aluno.pago;
  }).length;
  if (pagas === 0) return;

  if (pagas === pagamentoAtual.length) {
    definirStatusPix("Pagamento confirmado! ✅", "pago");
    if (elPixJaPaguei) elPixJaPaguei.classList.add("oculto");
  } else {
    definirStatusPix(
      `${pagas} de ${pagamentoAtual.length} camisetas já confirmadas` +
      (deOutrosTimes > 0 ? " (as de outros times aparecem na página de cada um)." : "."),
      "aguardando"
    );
  }
}

function fecharPagamentoPix() {
  elModalPix.classList.add("oculto");
  pagamentoAtual = [];
}

if (elPixFechar) elPixFechar.addEventListener("click", fecharPagamentoPix);
if (elModalPix) {
  // Fecha ao clicar fora do conteúdo (no fundo escuro).
  elModalPix.addEventListener("click", (ev) => {
    if (ev.target === elModalPix) fecharPagamentoPix();
  });
}
if (elPixCopiar) {
  elPixCopiar.addEventListener("click", async () => {
    const texto = elPixCodigo.value;
    try {
      await navigator.clipboard.writeText(texto);
    } catch (e) {
      // Fallback para navegadores sem clipboard API.
      elPixCodigo.select();
      document.execCommand("copy");
    }
    elPixCopiado.classList.remove("oculto");
  });
}
if (elPixJaPaguei) {
  elPixJaPaguei.addEventListener("click", async () => {
    if (pagamentoAtual.length === 0) return;
    // Não checamos o status desta página aqui: o carrinho pode ter camisetas
    // de outros times, e cada uma já foi conferida em abrirPagamento().
    elPixJaPaguei.disabled = true;
    try {
      // Um aviso por camiseta do lote: a organização confere e confirma cada
      // uma. Vai em lote (que atravessa times) para as linhas não ficarem
      // pela metade.
      const lote = db.batch();
      pagamentoAtual.forEach((item) => {
        const ref = colOrg(COL_TIMES).doc(item.timeId)
          .collection("alunos").doc(item.alunoId);
        lote.update(ref, {
          pagamentoDeclarado: true,
          pagamentoForma: "pix",
          pagamentoDeclaradoEm: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      await lote.commit();

      // Já avisado: sai do carrinho para não ser pago duas vezes sem querer.
      pagamentoAtual.forEach((item) => {
        carrinho = carrinhoRemover(carrinho, item.timeId, item.alunoId);
      });
      gravarCarrinho(carrinho);
      renderizarCarrinho();

      elPixJaPaguei.classList.add("oculto");
      elPixDeclarado.textContent = pagamentoAtual.length === 1
        ? "Pagamento informado! A organização vai confirmar."
        : `Pagamento das ${pagamentoAtual.length} camisetas informado! A organização vai confirmar.`;
      elPixDeclarado.classList.remove("oculto");
    } catch (erro) {
      console.error(erro);
      alert("Não foi possível registrar. Tente novamente.");
    } finally {
      elPixJaPaguei.disabled = false;
    }
  });
}

// ---------------- Data limite para pagamento ----------------

if (elBtnSalvarDataLimite) {
  elBtnSalvarDataLimite.addEventListener("click", async () => {
    esconderMensagem(elMsgDataLimite);
    const valor = elDataLimite.value; // "YYYY-MM-DD" ou ""
    try {
      await colOrg(COL_TIMES).doc(timeId).update({
        dataLimite: valor || firebase.firestore.FieldValue.delete()
      });
      mostrarMensagem(
        elMsgDataLimite,
        valor ? "Data limite salva. O pedido fecha sozinho ao passar dessa data." : "Data limite removida. O pedido fica aberto até a organização fechar.",
        "aviso"
      );
    } catch (erro) {
      console.error(erro);
      mostrarMensagem(elMsgDataLimite, "Erro ao salvar a data limite. Tente novamente.", "erro");
    }
  });
}

// ---------------- Exportar CSV ----------------

elBtnExportar.addEventListener("click", () => {
  if (alunosAtuais.length === 0) {
    alert("Não há alunos cadastrados para exportar.");
    return;
  }
  const linhas = [["Nome do Estudante", "Tamanho", "Numero", "Nome na Camiseta", "Versao", "Prof", "Pago", "Forma Pagto"]];
  alunosAtuais.forEach((a) => {
    linhas.push([a.nome, a.tamanho, a.numero || "", a.nomeCamiseta || "", nomeVersaoDoAluno(a, timeAtual) || NOME_VERSAO_OFICIAL, ehProf(a) ? "Sim" : "Nao", a.pago ? "Sim" : "Nao", a.pagamentoForma || ""]);
  });
  baixarCSV(`pedido-${slugify(timeAtual.nome)}.csv`, linhas);
});
