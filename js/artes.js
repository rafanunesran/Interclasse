// ============================================================
// PRODUÇÃO EM EPS — arquivos do time, layout (aba Artes) e geração
// ============================================================
// A folha de impressão de um pedido junta três coisas:
//   1. os MOLDES de corte (aba Tamanhos — js/moldes.js): um EPS por peça em
//      cada tamanho;
//   2. os ARQUIVOS DO TIME (time aberto → Arquivos de produção): a arte de cada peça em
//      PNG 600 dpi, o brasão em EPS e a fonte do nome/número;
//   3. o LAYOUT (aba Artes, este arquivo): onde ficam o brasão e as caixas-
//      limite do nome e do número em cada peça. Há um layout GERAL, e cada
//      time pode ter um ajuste próprio.
// Na aba Produção, "Folhas EPS" pergunta a largura da folha, o espaço entre
// as peças e se o fornecedor deixa girar, e monta um EPS CMYK por time
// (js/eps.js), com as peças encaixadas para aproveitar a folha.
//
// No Firestore: config/layout (layout geral) e o campo `producao` de cada
// time (arquivos + ajustes). Os arquivos em si ficam no Drive.
//
// Carregado depois de js/admin.js, js/producao.js, js/eps.js,
// js/png-stream.js, js/previa-eps.js e js/moldes.js.

// ---------------- Bibliotecas (carregadas só quando precisar) ----------------

const LIBS_PRODUCAO = {
  opentype: "https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.min.js",
  pako: "https://cdn.jsdelivr.net/npm/pako@2.1.0/dist/pako.min.js",
  JSZip: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
  jspdf: "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js",
  ImageTracer: "https://cdn.jsdelivr.net/npm/imagetracerjs@1.2.6/imagetracer_v1.2.6.js"
};
const libsProducao = {};

function carregarLib(nome) {
  if (window[nome]) return Promise.resolve(window[nome]);
  if (!libsProducao[nome]) {
    libsProducao[nome] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = LIBS_PRODUCAO[nome];
      s.onload = () => (window[nome] ? resolve(window[nome]) : reject(new Error("Biblioteca " + nome + " não carregou.")));
      s.onerror = () => {
        delete libsProducao[nome];
        reject(new Error("Não foi possível carregar a biblioteca " + nome + " (sem internet?)."));
      };
      document.head.appendChild(s);
    });
  }
  return libsProducao[nome];
}

const esperarTela = () => new Promise((r) => setTimeout(r, 0));

function novoIdLayout(prefixo) {
  return prefixo + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// O Firestore não aceita `undefined`: a ida e volta pelo JSON limpa tudo.
function limparParaFirestore(obj) {
  return JSON.parse(JSON.stringify(obj));
}

const arred1 = (v) => Math.round(v * 10) / 10;

// Sangria usada nas prévias (a mesma da última geração; padrão 2 mm).
// Resolução real da arte em cada tamanho: ela é feita para o molde base e
// esticada para cobrir o molde de cada tamanho (mais a sangria), então nos
// tamanhos maiores sobram menos pixels por polegada. [{ tam, ppi }] na ordem
// da tabela de tamanhos (só os que têm molde da peça).
function ppiPorTamanho(arte, pecaId) {
  if (!arte || !arte.larguraPx) return [];
  const moldes = moldesConfig.pecas[pecaId] || {};
  const mb = moldes[moldesConfig.tamanhoBase];
  const sangria = sangriaDaPrevia();
  return TODOS_TAMANHOS.filter((t) => moldes[t] && moldes[t].bbox).map((t) => {
    const dim = EPS.tamanhoMmDoBbox(moldes[t].bbox);
    const base = mb && mb.bbox ? EPS.tamanhoMmDoBbox(mb.bbox) : dim;
    const c = EPS.caixaArte(arte, base, dim, sangria);
    const ppi = Math.min(arte.larguraPx / (c.w / 25.4), arte.alturaPx / (c.h / 25.4));
    return { tam: t, ppi: Math.round(ppi) };
  });
}

const PPI_BOM = 200, PPI_MINIMO = 150;

// "600 ppi no M · 430 ppi no G4" e o nível ("" / "baixo" / "ruim").
function resumoPpi(arte, pecaId) {
  const lista = ppiPorTamanho(arte, pecaId);
  if (!lista.length) return null;
  const pior = lista.reduce((a, b) => (b.ppi < a.ppi ? b : a));
  const melhor = lista.reduce((a, b) => (b.ppi > a.ppi ? b : a));
  const texto = melhor.tam === pior.tam ? `${pior.ppi} ppi no ${pior.tam}` : `${melhor.ppi} ppi no ${melhor.tam} · ${pior.ppi} ppi no ${pior.tam}`;
  return { texto, pior, nivel: pior.ppi < PPI_MINIMO ? "ruim" : pior.ppi < PPI_BOM ? "baixo" : "" };
}

function sangriaDaPrevia() {
  const s = layoutConfig && layoutConfig.folha && layoutConfig.folha.sangriaMm;
  return s == null ? 2 : Number(s) || 0;
}

// Brasão (do time) e logo (da empresa) são caixas de imagem: mantêm a
// proporção e não têm estilo de texto.
function ehCaixaImagem(el) {
  return el.tipo === "brasao" || el.tipo === "logo" || el.tipo === "detalhe" || el.tipo === "imagem";
}

// Texto (nome, número, textos da etiqueta): o que não é imagem nem forma.
function ehTextoLayout(el) {
  return !ehCaixaImagem(el) && el.tipo !== "forma";
}

// Forma no SVG (mm × s): preenchida (com contorno e sombra, como o texto)
// ou só a linha.
function svgDaForma(el, c, s, semGiro) {
  const l = EPS.comandosDaForma(el, { w: c.w, h: c.h }, { semGiro });
  if (el.soContorno) {
    return `<path d="${caminhoSvg(l.comandos, s)}" fill="none" stroke="${cmykParaCss(el.corCmyk)}" stroke-width="${(Math.max(0.1, Number(el.linhaMm) || 2) * s).toFixed(2)}" stroke-linejoin="round" />`;
  }
  return svgDoTexto(l.comandos, { ...el, contorno2Mm: 0 }, s);
}

// Miniatura (url) de uma caixa de imagem para um time e uma peça.
function imagemDaCaixa(el, prod, pecaId) {
  if (el.tipo === "logo") return logoEmpresa && logoEmpresa.previaUrl;
  if (el.tipo === "imagem") return el.arquivo && el.arquivo.previaUrl;
  if (el.tipo === "detalhe") {
    const d = EPS.detalheDaPeca(prod, pecaId);
    return d && d.img.previaUrl;
  }
  return prod.brasao && prod.brasao.previaUrl;
}

// Fontes (opentype) já lidas, por arquivo.
const fontesLidas = {};
// Fonte própria do marcador da costureira (DejaVu Sans Mono Bold, de largura fixa, só os
// caracteres latinos — fonts/marcador.ttf). O marcador sai em toda peça, mesmo
// em time sem fonte enviada (sem nome/número na camiseta).
let promessaFonteMarcador = null;
let fonteMarcadorPronta = null;
function fonteDoMarcador() {
  if (!promessaFonteMarcador) {
    promessaFonteMarcador = Promise.all([carregarLib("opentype"), fetch(new URL("fonts/marcador.ttf?v=2", document.baseURI)).then((r) => {
      if (!r.ok) throw new Error("fonte do marcador não encontrada");
      return r.arrayBuffer();
    })]).then(([opentype, buf]) => (fonteMarcadorPronta = opentype.parse(buf)))
      .catch((e) => { promessaFonteMarcador = null; throw e; });
  }
  return promessaFonteMarcador;
}

function obterFonte(ref) {
  const chave = chaveArquivoDrive(ref);
  if (!fontesLidas[chave]) {
    fontesLidas[chave] = Promise.all([carregarLib("opentype"), baixarArquivoDrive(driveScriptUrl, ref)])
      .then(([opentype, bytes]) => opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)))
      .catch((e) => {
        delete fontesLidas[chave];
        throw e;
      });
  }
  return fontesLidas[chave];
}
// Versão síncrona para a prévia: devolve a fonte se já carregou; senão pede
// e redesenha o editor quando chegar.
const fontesProntas = {};
function fonteProntaDoTime(time) {
  const f = time && time.producao && time.producao.fonte;
  if (!f || !f.partes) return null;
  const chave = chaveArquivoDrive(f.partes);
  if (fontesProntas[chave]) return fontesProntas[chave];
  obterFonte(f.partes).then((fonte) => {
    fontesProntas[chave] = fonte;
    renderizarPalcoLayout();
    // A prévia da arte do time aberto também usa a fonte.
    if (typeof timeAbertoAdmin !== "undefined" && timeAbertoAdmin) renderizarTimesAdmin();
  }).catch((e) => console.warn("Fonte do time não carregou:", e));
  return null;
}

// ============================================================
// LAYOUT GERAL (config/layout)
// ============================================================

let layoutConfig = { pecas: {}, folha: {} };
let layoutIniciado = false;
let salvarLayoutTimer = null;

function escutarLayout() {
  if (layoutIniciado) return;
  layoutIniciado = true;
  escutarLogoEmpresa();
  colOrg("config").doc("layout").onSnapshot(
    (doc) => {
      // Enquanto há uma gravação pendente, a cópia local é a mais nova.
      if (salvarLayoutTimer) return;
      const d = doc.exists ? doc.data() : {};
      layoutConfig = { pecas: d.pecas || {}, folha: d.folha || {} };
      ultimoLayoutSalvo = JSON.stringify(layoutConfig);
      renderizarEditorLayout();
      if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
    },
    (erro) => console.error("Erro ao carregar o layout:", erro)
  );
}

function elementosDaPeca(pecaId) {
  const p = layoutConfig.pecas[pecaId] || (layoutConfig.pecas[pecaId] = { elementos: [] });
  p.elementos = p.elementos || [];
  return p.elementos;
}

// ---------------- Desfazer / refazer ----------------
// Cada mudança do editor guarda o "antes" e o "depois": do layout geral
// (config/layout) ou da produção do time (ajustes próprios).
const historicoEditor = { desfazer: [], refazer: [] };
let ultimoLayoutSalvo = "";   // layout geral como estava na última gravação
let aplicandoHistorico = false;

function registrarHistorico(entrada) {
  if (aplicandoHistorico || entrada.antes === entrada.depois) return;
  historicoEditor.desfazer.push(entrada);
  if (historicoEditor.desfazer.length > 100) historicoEditor.desfazer.shift();
  historicoEditor.refazer = [];
  atualizarBotoesHistorico();
}

function atualizarBotoesHistorico() {
  const b1 = document.querySelector('[data-historico="desfazer"]');
  const b2 = document.querySelector('[data-historico="refazer"]');
  if (b1) b1.disabled = !historicoEditor.desfazer.length;
  if (b2) b2.disabled = !historicoEditor.refazer.length;
}

async function aplicarHistorico(de, para, lado) {
  const e = historicoEditor[de].pop();
  if (!e) return;
  historicoEditor[para].push(e);
  const valor = e[lado];
  aplicandoHistorico = true;
  try {
    if (e.tipo === "geral") {
      layoutConfig = JSON.parse(valor);
      ultimoLayoutSalvo = valor;
      salvarLayout(true);
    } else if (e.tipo === "cliente") {
      await gravarArteCliente(e.clienteId, JSON.parse(valor));
    } else if (estadoTimes[e.timeId]) {
      await gravarProducaoTime(e.timeId, JSON.parse(valor));
    }
  } finally {
    aplicandoHistorico = false;
  }
  estadoSalvarLayout(de === "desfazer" ? "↶ Desfeito" : "↷ Refeito");
  renderizarPalcoLayout();
  renderizarPainelLayout();
  atualizarBotoesHistorico();
}

const desfazerEditor = () => aplicarHistorico("desfazer", "refazer", "antes");
const refazerEditor = () => aplicarHistorico("refazer", "desfazer", "depois");

function salvarLayout(imediato) {
  if (loteEditor) { loteEditor.geral = true; return; }
  const agora = JSON.stringify(layoutConfig);
  if (ultimoLayoutSalvo) registrarHistorico({ tipo: "geral", antes: ultimoLayoutSalvo, depois: agora });
  ultimoLayoutSalvo = agora;
  estadoSalvarLayout("Salvando…");
  clearTimeout(salvarLayoutTimer);
  const gravar = async () => {
    salvarLayoutTimer = null;
    try {
      await colOrg("config").doc("layout").set(limparParaFirestore(layoutConfig));
      estadoSalvarLayout("✓ Salvo");
    } catch (e) {
      console.error(e);
      estadoSalvarLayout("⚠️ Erro ao salvar");
    }
  };
  if (imediato) gravar();
  else salvarLayoutTimer = setTimeout(gravar, 700);
}

function estadoSalvarLayout(texto) {
  const el = document.getElementById("layoutEstadoSalvar");
  if (el) el.textContent = texto;
}

// ============================================================
// LOGO DA EMPRESA (Configurações)
// ============================================================
// Um EPS só, o mesmo para todos os times, usado como detalhe das camisetas
// (ex.: a assinatura no peito ou na manga). Fica em config/geral.logoEmpresa
// e entra no layout como uma caixa, igual ao brasão ("+ Logo" na aba Artes).

let logoEmpresa = null;

function escutarLogoEmpresa() {
  colOrg("config").doc("geral").onSnapshot(
    (doc) => {
      const antes = JSON.stringify(logoEmpresa);
      logoEmpresa = (doc.exists && doc.data().logoEmpresa) || null;
      perfilCmyk = (doc.exists && doc.data().perfilCmyk) || null;
      renderizarLogoEmpresa();
      renderizarPerfilCmyk();
      renderizarEditorLayout();
      if (antes !== JSON.stringify(logoEmpresa) && typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
    },
    (erro) => console.error("Erro ao carregar o logo da empresa:", erro)
  );
}

// Caixa inicial do logo: pequena, no peito à esquerda, na proporção do EPS.
function caixaLogoInicial(b) {
  const w = b.w * 0.14;
  const dim = logoEmpresa && logoEmpresa.bbox ? EPS.tamanhoMmDoBbox(logoEmpresa.bbox) : { w: 1, h: 1 };
  return { x: b.w * 0.18, y: b.h * 0.2, w, h: (w * dim.h) / dim.w };
}

// Caixa inicial do detalhe da manga: no meio da manga, perto da barra, na
// proporção do PNG do time mostrado na prévia (ou quadrada).
function caixaDetalheInicial(b) {
  const d = EPS.detalheDaPeca(producaoDoTime(timeDaPrevia()), layoutPeca);
  const prop = d && d.img.larguraPx ? d.img.alturaPx / d.img.larguraPx : 1;
  const w = b.w * 0.3;
  return { x: (b.w - w) / 2, y: b.h * 0.55, w, h: w * prop };
}

function renderizarLogoEmpresa() {
  const el = document.getElementById("logoEmpresaBloco");
  if (!el) return;
  const l = logoEmpresa;
  const dim = l && l.bbox ? EPS.tamanhoMmDoBbox(l.bbox) : null;
  el.innerHTML = `
    <div class="logo-empresa">
      <div class="logo-empresa-previa">${l && l.previaUrl
        ? `<img src="${escAttr(l.previaUrl)}" alt="Logo da empresa" />`
        : `<span>${l ? "EPS enviado (sem prévia)" : "Nenhum logo"}</span>`}</div>
      <div>
        ${l ? `<p><strong>${escapeHtmlAdmin(l.nomeArquivo || "logo.eps")}</strong>${dim ? ` · ${dim.w.toFixed(0)} × ${dim.h.toFixed(0)} mm` : ""}</p>` : ""}
        <button type="button" class="secundario" data-logo="enviar">${l ? "Trocar logo" : "Enviar logo (EPS)"}</button>
        ${l ? '<button type="button" class="perigo" data-logo="remover">Remover</button>' : ""}
      </div>
    </div>`;
  el.querySelector('[data-logo="enviar"]').onclick = async () => {
    if (!exigirDriveProducao()) return;
    const file = await escolherArquivos(".eps,.ps,application/postscript");
    if (!file) return;
    try {
      const dados = await enviarEpsComPrevia(file, "logo-empresa", 600);
      await colOrg("config").doc("geral").set({ logoEmpresa: limparParaFirestore(dados) }, { merge: true });
      if (dados.semPrevia) alert("O logo foi enviado, mas a prévia não pôde ser desenhada. Ele aparece como uma caixa no editor.");
    } catch (e) {
      console.error(e);
      alert(e.message || "Não foi possível enviar o logo.");
    } finally {
      avisoProducao("");
    }
  };
  const rem = el.querySelector('[data-logo="remover"]');
  if (rem) {
    rem.onclick = async () => {
      if (!confirm("Remover o logo da empresa? As caixas de logo do layout ficam vazias até enviar outro.")) return;
      await colOrg("config").doc("geral").update({ logoEmpresa: firebase.firestore.FieldValue.delete() });
    };
  }
}

// ============================================================
// PERFIL DE COR CMYK (Configurações) — PNG → CMYK como o Corel (js/cor-icc.js)
// ============================================================
// config/geral.perfilCmyk = { partes, nome, descricao, intencao, bpc }. As artes
// em PNG (e TIFF RGB) são convertidas com ele na folha EPS; o TIFF CMYK não.

let perfilCmyk = null;
const NOME_INTENCAO = { perceptual: "Perceptual", relativa: "Colorimétrica relativa" };

// Compensação de ponto preto: a gravada; nos perfis antigos (sem o campo),
// ligada na relativa, como era.
function bpcDoPerfil(p) {
  return p && p.bpc != null ? !!p.bpc : !!(p && p.intencao === "relativa");
}

function renderizarPerfilCmyk() {
  const el = document.getElementById("perfilCmykBloco");
  if (!el) return;
  const p = perfilCmyk;
  el.innerHTML = `
    <div class="perfil-cmyk">
      ${p ? `<p>${icone("palette")} <strong>${escapeHtmlAdmin(p.descricao || p.nome || "Perfil CMYK")}</strong>
        <span class="pix-ajuda">(${escapeHtmlAdmin(p.nome || "")})</span></p>
        <label class="campo-inline">Intenção de renderização
          <select data-perfil="intencao">${Object.entries(NOME_INTENCAO).map(([v, t]) =>
            `<option value="${v}"${(p.intencao || "perceptual") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="interruptor"><input type="checkbox" data-perfil="bpc" ${bpcDoPerfil(p) ? "checked" : ""} /> <span>Compensação de ponto preto</span></label>
        <p class="pix-ajuda">Use o mesmo <strong>Perfil CMYK</strong> e a mesma <strong>Finalidade de renderização</strong> do Corel (Ferramentas → Gerenciamento de cores → aba Padrão). Com o mecanismo "Microsoft ICM CMM", deixe a compensação de ponto preto desligada.</p>`
        : '<p class="pix-ajuda">Nenhum perfil: as artes em PNG usam a fórmula simples.</p>'}
      <p>
        <button type="button" class="secundario" data-perfil="enviar">${p ? "Trocar perfil" : "Enviar perfil (.icc, .icm ou TIFF/JPG do Corel)"}</button>
        ${p ? '<button type="button" class="perigo" data-perfil="remover">Remover</button>' : ""}
      </p>
      <p class="pix-ajuda">Onde achar: no Corel, <em>Ferramentas → Gerenciamento de cores → Configurações padrão</em> mostra o perfil CMYK em uso (ex.: "Coated FOGRA39", "U.S. Web Coated (SWOP) v2", "Japan Color 2001 Coated"). O arquivo fica em <code>C:\Windows\System32\spool\drivers\color</code>.</p>
      <p class="pix-ajuda"><strong>Não achou o .icc?</strong> No Corel, exporte qualquer desenho em <strong>TIFF</strong> (ou JPG) com modo de cor <strong>CMYK</strong> e <strong>"Incorporar perfil de cor"</strong> marcado, e envie esse arquivo aqui: o site tira de dentro dele o perfil exato que o Corel usa.</p>
    </div>`;
  el.querySelector('[data-perfil="enviar"]').onclick = enviarPerfilCmyk;
  const rem = el.querySelector('[data-perfil="remover"]');
  if (rem) rem.onclick = async () => {
    if (!confirm("Remover o perfil CMYK? As artes em PNG voltam a usar a fórmula simples.")) return;
    await colOrg("config").doc("geral").update({ perfilCmyk: firebase.firestore.FieldValue.delete() });
  };
  const sel = el.querySelector('[data-perfil="intencao"]');
  if (sel) sel.onchange = () => colOrg("config").doc("geral").set({ perfilCmyk: { ...perfilCmyk, intencao: sel.value, bpc: bpcDoPerfil(perfilCmyk) } }, { merge: true });
  const chkBpc = el.querySelector('[data-perfil="bpc"]');
  if (chkBpc) chkBpc.onchange = () => colOrg("config").doc("geral").set({ perfilCmyk: { ...perfilCmyk, bpc: chkBpc.checked } }, { merge: true });
}

async function enviarPerfilCmyk() {
  if (!exigirDriveProducao()) return;
  const file = await escolherArquivos(".icc,.icm,.tif,.tiff,.jpg,.jpeg,application/vnd.iccprofile,image/tiff,image/jpeg");
  if (!file) return;
  try {
    avisoProducao("Conferindo o perfil…");
    let bytes = new Uint8Array(await file.arrayBuffer());
    // TIFF/JPG exportado pelo Corel: o perfil vem de dentro dele.
    let arquivo = file, nome = file.name;
    const tiff = TiffStream.ehTiff(bytes), jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (tiff || jpeg) {
      const p = tiff ? TiffStream.perfilEmbutido(bytes) : CorIcc.perfilDoJpeg(bytes);
      if (!p) throw new Error("Este arquivo não tem perfil de cor embutido. No Corel, exporte de novo em modo CMYK com \"Incorporar perfil de cor\" marcado.");
      bytes = new Uint8Array(p);
      nome = "perfil de " + file.name;
      arquivo = new File([bytes], file.name.replace(/\.[^.]+$/, "") + "-perfil.icc", { type: "application/vnd.iccprofile" });
    }
    const lib = await CorIcc.carregar();
    const info = CorIcc.descreverPerfil(lib, bytes);
    if (info.espaco !== "CMYK") throw new Error(`Este perfil é ${info.espaco || "de outro tipo"}, não CMYK. Envie o perfil CMYK que o Corel usa.`);
    CorIcc.criarLut(lib, bytes, {}); // confere se a conversão funciona
    avisoProducao("Enviando o perfil…");
    const env = await enviarArquivoDrive(driveScriptUrl, arquivo, "perfil-cmyk");
    guardarArquivoDriveNoCache(env.partes, bytes);
    await colOrg("config").doc("geral").set({
      perfilCmyk: { partes: env.partes, nome, descricao: info.descricao, intencao: (perfilCmyk && perfilCmyk.intencao) || "perceptual", bpc: perfilCmyk ? bpcDoPerfil(perfilCmyk) : false }
    }, { merge: true });
  } catch (e) {
    console.warn(e);
    alert(e.message || "Não foi possível enviar o perfil.");
  } finally {
    avisoProducao("");
  }
}

// Tabela RGB → CMYK do perfil (e do perfil embutido no PNG), ou null sem
// perfil / se o conversor não carregar (aí vale a fórmula simples, com aviso).
async function lutDoPerfil(bytesImagem, aviso) {
  if (!perfilCmyk || !perfilCmyk.partes) return null;
  try {
    const lib = await CorIcc.carregar();
    const perfil = await baixarArquivoDrive(driveScriptUrl, perfilCmyk.partes);
    const pako = await carregarLib("pako");
    const origem = bytesImagem && PngStream.perfilEmbutido(bytesImagem, pako);
    return CorIcc.criarLut(lib, perfil, { intencao: perfilCmyk.intencao, bpc: bpcDoPerfil(perfilCmyk), origem: origem || undefined });
  } catch (e) {
    console.warn(e);
    if (aviso) aviso(`Perfil CMYK indisponível (${e.message || e}) — usando a fórmula simples.`);
    return null;
  }
}

function resumoConversaoCor() {
  return perfilCmyk
    ? `Artes em PNG: convertidas com o perfil ${perfilCmyk.descricao || perfilCmyk.nome} (${NOME_INTENCAO[perfilCmyk.intencao] || "Perceptual"}${bpcDoPerfil(perfilCmyk) ? ", com compensação de ponto preto" : ""}). TIFF CMYK: sem conversão.`
    : "Artes em PNG: fórmula simples (cor aproximada) — envie o perfil CMYK em Configurações ou use TIFF CMYK. TIFF CMYK: sem conversão.";
}

// ============================================================
// ARQUIVOS DE PRODUÇÃO DO TIME (time aberto → aba Arquivos de produção)
// ============================================================

const blocoProducaoAberto = {}; // timeId -> true quando o bloco está aberto
const enviandoProducao = {};    // "timeId|slot" -> texto de andamento

function producaoDoTime(time) {
  return (time && time.producao) || {};
}

// A camiseta tem cor base (lisa, sem arquivo por peça)? Ver EPS.corBaseDaPeca.
// Numa versão, `corBase: { nenhuma: true }` desliga a cor da oficial.
function temCorBase(prod) {
  return !!(prod && prod.corBase && Array.isArray(prod.corBase.cmyk));
}

// ---------------- Versões da camiseta (goleiro, uniformes…) ----------------
// Além da oficial, o time pode ter quantas versões quiser (js/utils.js →
// versoesDoTime). Cada uma pode ter artes, brasão, detalhe e fonte próprios e
// ajustar a arte à parte (producao.versoes[id], com o mesmo formato da
// oficial). O que a versão não tiver usa o da oficial.
// Nas abas "Arquivos de produção" e "Editar arte" um seletor escolhe qual
// versão está sendo mexida (o mesmo nas duas abas), e cria, renomeia ou
// exclui versões.
const varianteVersaoTime = {}; // timeId -> id da versão aberta ("" = oficial)

// A versão aberta nas abas do pedido ("" = oficial). Uma versão que deixou
// de existir volta para a oficial.
function versaoEditando(timeId) {
  const v = varianteVersaoTime[timeId] || "";
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  return v && time && versoesDoTime(time).some((x) => x.id === v) ? v : "";
}

// Só os arquivos e ajustes próprios de uma versão (sem os da oficial).
function producaoVersaoPropria(prod, versao) {
  if (!prod || !versao) return {};
  if (prod.versoes) return prod.versoes[versao] || {};
  return versao === VERSAO_GOLEIRO ? prod.goleiro || {} : {};
}

// A versão tem algum arquivo ou ajuste próprio?
function temVersaoPropria(time, versao) {
  const g = producaoVersaoPropria(producaoDoTime(time), versao);
  return !!(Object.keys(g.pecas || {}).length || g.brasao || g.fonte || g.detalheManga || g.detalheMangaDir || g.corBase ||
    Object.keys(g.layoutAjustes || {}).length || Object.keys(g.elementosExtras || {}).length || Object.keys(g.desativados || {}).length);
}

// As versões do time que têm arquivo ou ajuste próprio.
function versoesComArtePropria(time) {
  return versoesDoTime(time).filter((v) => temVersaoPropria(time, v.id));
}

// A versão tem a cor base dela (não a "nenhuma", que só desliga a da oficial)?
// Nesse caso ela não herda as artes das peças da oficial.
function versaoTemCorPropria(propria) {
  return temCorBase(propria);
}

// Ajuste da versão por cima do da oficial: a posição vem inteira de um ou do
// outro; o estilo mistura (o da versão ganha); "oculto" da versão ganha.
function mesclarAjusteVersao(comum, gol) {
  if (!gol) return comum;
  const m = { ...(comum || {}) };
  if (gol.base || gol.tamanhos) {
    delete m.base;
    delete m.tamanhos;
    if (gol.base) m.base = gol.base;
    if (gol.tamanhos) m.tamanhos = gol.tamanhos;
  }
  if (gol.estilo) m.estilo = { ...(m.estilo || {}), ...gol.estilo };
  if ("oculto" in gol) m.oculto = gol.oculto;
  return m;
}

// Os arquivos e ajustes que valem para a camiseta de uma versão ("" = a
// própria oficial).
function producaoDaVersao(prod, versao) {
  const p = prod || {};
  if (!versao) return p;
  const g = producaoVersaoPropria(p, versao);
  // Versão com cor base própria (camiseta lisa + estampa): as artes das
  // peças da oficial NÃO valem nela — iriam por cima da cor e a camiseta
  // sairia com a arte da oficial. Só entram as artes enviadas na versão.
  const pecasDaOficial = versaoTemCorPropria(g) ? {} : (p.pecas || {});
  const saida = { ...p, pecas: { ...pecasDaOficial, ...(g.pecas || {}) } };
  delete saida.goleiro;
  delete saida.versoes;
  ["brasao", "fonte", "detalheManga", "detalheMangaDir", "corBase"].forEach((k) => { if (g[k]) saida[k] = g[k]; });
  // Elementos só do time: a versão pode ter a lista própria de uma peça.
  if (p.elementosExtras || g.elementosExtras) saida.elementosExtras = { ...(p.elementosExtras || {}), ...(g.elementosExtras || {}) };
  // Espaços desativados: o da versão (true ou false) ganha sobre o da oficial.
  if (p.desativados || g.desativados) saida.desativados = { ...(p.desativados || {}), ...(g.desativados || {}) };
  const ajustes = {};
  const pecasAj = new Set([...Object.keys(p.layoutAjustes || {}), ...Object.keys(g.layoutAjustes || {})]);
  pecasAj.forEach((pecaId) => {
    const c = (p.layoutAjustes || {})[pecaId] || {};
    const gl = (g.layoutAjustes || {})[pecaId] || {};
    const porPeca = {};
    new Set([...Object.keys(c), ...Object.keys(gl)]).forEach((elId) => {
      porPeca[elId] = mesclarAjusteVersao(c[elId], gl[elId]);
    });
    ajustes[pecaId] = porPeca;
  });
  saida.layoutAjustes = ajustes;
  return saida;
}

// O time "vestido" numa versão (ou o próprio time, na oficial), para a
// prévia, o editor e a folha EPS — que leem tudo de time.producao.
function timeNaVariante(time, versao) {
  if (!time || !versao) return time;
  return { ...time, producao: producaoDaVersao(producaoDoTime(time), versao) };
}

// Passa os dados antigos (producao.goleiro) para a lista de versões, numa
// cópia editável da produção, antes de mexer nela.
function migrarVersoes(prod) {
  if (!prod.versoes) {
    prod.versoes = { [VERSAO_GOLEIRO]: { nome: "Goleiro", ordem: 0, ...(prod.goleiro || {}) } };
  }
  delete prod.goleiro;
  return prod.versoes;
}

// Onde gravar os arquivos/ajustes de uma versão ("" = a oficial).
function alvoDaVersao(prod, versao) {
  if (!versao) return prod;
  const versoes = migrarVersoes(prod);
  if (!versoes[versao]) {
    versoes[versao] = { nome: versao === VERSAO_GOLEIRO ? "Goleiro" : versao, ordem: Object.keys(versoes).length };
  }
  return versoes[versao];
}

// Tira o que ficou vazio nas versões (para não sobrar lixo no banco). O
// nome e a ordem ficam: a versão continua existindo, só sem nada próprio.
function limparVersoesVazias(prod) {
  Object.values(prod.versoes || {}).forEach((g) => {
    if (!g) return;
    if (g.pecas && !Object.keys(g.pecas).length) delete g.pecas;
    if (g.layoutAjustes && !Object.keys(g.layoutAjustes).length) delete g.layoutAjustes;
    if (g.elementosExtras && !Object.keys(g.elementosExtras).length) delete g.elementosExtras;
    if (g.desativados && !Object.keys(g.desativados).length) delete g.desativados;
  });
}

// "da camiseta Goleiro", "da camiseta Ensino Médio" (textos das telas).
function daVersaoTexto(timeId, versao) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  return `da versão “${escapeHtmlAdmin(nomeVersaoDoTime(time, versao))}”`;
}

// Cria uma versão nova no time (pergunta o nome) e a deixa aberta.
async function criarVersaoTime(timeId) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!time) return;
  const nome = (prompt("Nome da nova versão da camiseta (ex.: Goleiro, Ensino Médio, 3º ano, Reserva):") || "").trim();
  if (!nome) return;
  if (normalizarTexto(nome) === normalizarTexto(NOME_VERSAO_OFICIAL) ||
    versoesDoTime(time).some((v) => normalizarTexto(v.nome) === normalizarTexto(nome))) {
    alert(`O time já tem uma versão chamada “${nome}”.`);
    return;
  }
  try {
    const prod = limparParaFirestore(producaoDoTime(time));
    const versoes = migrarVersoes(prod);
    const id = novoIdVersao({ producao: prod }, nome);
    const ordem = Object.values(versoes).reduce((m, v) => Math.max(m, Number(v && v.ordem) || 0), -1) + 1;
    versoes[id] = { nome, ordem };
    varianteVersaoTime[timeId] = id;
    delete varianteIndividualTime[timeId];
    await gravarProducaoTime(timeId, prod);
    if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível criar a versão.");
  }
}

async function renomearVersaoTime(timeId, versao) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!time || !versao) return;
  const atual = nomeVersaoDoTime(time, versao);
  const nome = (prompt("Novo nome da versão:", atual) || "").trim();
  if (!nome || nome === atual) return;
  if (normalizarTexto(nome) === normalizarTexto(NOME_VERSAO_OFICIAL) ||
    versoesDoTime(time).some((v) => v.id !== versao && normalizarTexto(v.nome) === normalizarTexto(nome))) {
    alert(`O time já tem uma versão chamada “${nome}”.`);
    return;
  }
  try {
    const prod = limparParaFirestore(producaoDoTime(time));
    alvoDaVersao(prod, versao).nome = nome;
    await gravarProducaoTime(timeId, prod);
    if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível renomear a versão.");
  }
}

// Exclui a versão: os arquivos e ajustes dela somem e as camisetas que
// estavam nela voltam para a oficial.
async function excluirVersaoTime(timeId, versao) {
  const estado = estadoTimes[timeId];
  const time = estado && estado.time;
  if (!time || !versao) return;
  const nome = nomeVersaoDoTime(time, versao);
  const usam = (estado.alunos || []).filter((a) => versaoDoAluno(a) === versao);
  if (!confirm(`Excluir a versão “${nome}”?\n\n` +
    (temVersaoPropria(time, versao) ? "Os arquivos e ajustes próprios dela deixam de valer.\n" : "") +
    (usam.length ? `${usam.length} camiseta(s) nesta versão voltam para a oficial.` : "Nenhuma camiseta está nesta versão."))) return;
  try {
    for (let i = 0; i < usam.length; i += 400) {
      const lote = db.batch();
      usam.slice(i, i + 400).forEach((a) =>
        lote.update(colOrg(COL_TIMES).doc(timeId).collection("alunos").doc(a.id), camposVersaoAluno("")));
      await lote.commit();
    }
    const prod = limparParaFirestore(producaoDoTime(time));
    delete migrarVersoes(prod)[versao];
    varianteVersaoTime[timeId] = "";
    await gravarProducaoTime(timeId, prod);
    if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível excluir a versão.");
  }
}

// ---------------- Arte de uma camiseta só ----------------
// Uma camiseta da lista pode ter a arte própria — um logo a mais, um texto
// diferente, algo oculto… — sem mudar as outras do time:
// producao.individuais[alunoId] = { layoutAjustes, elementosExtras } (os
// mesmos campos do time). Vai por cima do time (ou da versão da camiseta —
// goleiro, uniforme…); o que não mudar ali segue o time.
const varianteIndividualTime = {}; // timeId -> alunoId aberto no "Editar arte"

function alunoDoTime(timeId, alunoId) {
  const e = estadoTimes[timeId];
  return (e && alunoId && (e.alunos || []).find((a) => a.id === alunoId)) || null;
}

function editandoIndividual(timeId) {
  const a = varianteIndividualTime[timeId];
  return a && alunoDoTime(timeId, a) ? a : "";
}

function arteIndividual(prod, alunoId) {
  return (alunoId && ((prod && prod.individuais) || {})[alunoId]) || null;
}

function temArteIndividual(time, alunoId) {
  const a = arteIndividual(producaoDoTime(time), alunoId);
  return !!(a && (Object.keys(a.layoutAjustes || {}).length || Object.keys(a.elementosExtras || {}).length));
}

// A produção de base de uma camiseta, antes da arte própria dela.
function producaoBaseDaCamiseta(prod, versao) {
  return producaoDaVersao(prod, versao);
}

// A produção que vale para uma camiseta: a do time (ou da versão dela) e,
// por cima, a arte própria dela (ajustes mesclados, elementos acrescentados).
function producaoDaCamiseta(prod, alunoId, versao) {
  const base = producaoBaseDaCamiseta(prod, versao);
  const ind = arteIndividual(prod, alunoId);
  if (!ind) return base;
  const extras = { ...(base.elementosExtras || {}) };
  Object.entries(ind.elementosExtras || {}).forEach(([p, l]) => { extras[p] = (extras[p] || []).concat(l || []); });
  const ajustes = {};
  new Set([...Object.keys(base.layoutAjustes || {}), ...Object.keys(ind.layoutAjustes || {})]).forEach((p) => {
    const c = (base.layoutAjustes || {})[p] || {};
    const i = (ind.layoutAjustes || {})[p] || {};
    const porPeca = {};
    new Set([...Object.keys(c), ...Object.keys(i)]).forEach((id) => { porPeca[id] = mesclarAjusteVersao(c[id], i[id]); });
    ajustes[p] = porPeca;
  });
  return { ...base, elementosExtras: extras, layoutAjustes: ajustes };
}

// O time "vestido" para uma camiseta (prévia, editor e folha EPS).
function timeDaCamiseta(time, alunoId, versao) {
  if (!time || !arteIndividual(producaoDoTime(time), alunoId)) return timeNaVariante(time, versao);
  return { ...time, producao: producaoDaCamiseta(producaoDoTime(time), alunoId, versao) };
}

// Tira de producao.individuais o que ficou vazio.
function limparIndividuaisVazios(prod) {
  const ind = prod.individuais;
  if (!ind) return;
  Object.keys(ind).forEach((id) => {
    const a = ind[id] || {};
    if (a.layoutAjustes && !Object.keys(a.layoutAjustes).length) delete a.layoutAjustes;
    if (a.elementosExtras && !Object.keys(a.elementosExtras).length) delete a.elementosExtras;
    if (!Object.keys(a).length) delete ind[id];
  });
  if (!Object.keys(ind).length) delete prod.individuais;
}

// Caracteres do nome/número de uma camiseta que a fonte do time não tem e
// que não dá para montar nem tirar o acento (ficariam em branco na folha).
// [] quando está tudo certo ou a fonte ainda não carregou.
function caracteresSemJeito(time, aluno) {
  if (!time || !aluno || typeof EPS === "undefined") return [];
  const t = timeDaCamiseta(time, aluno.id, versaoDoAluno(aluno));
  const fonte = fonteProntaDoTime(t);
  if (!fonte) return [];
  const d = EPS.diagnosticoTexto(fonte, [aluno.nomeCamiseta || aluno.nome || "", aluno.numero == null ? "" : String(aluno.numero)]);
  return d ? d.falta : [];
}

// Nome curto de uma camiseta (apelido ou nome, e o número).
function rotuloCamiseta(aluno) {
  if (!aluno) return "";
  const nome = aluno.nomeCamiseta || aluno.nome || "(sem nome)";
  return aluno.numero ? `${nome} · ${aluno.numero}` : nome;
}

// "Arte" de uma camiseta na lista do time: abre o Editar arte nela.
function abrirArteDaCamiseta(timeId, alunoId) {
  varianteIndividualTime[timeId] = alunoId;
  varianteVersaoTime[timeId] = "";
  layoutElSel = "";
  const a = alunoDoTime(timeId, alunoId);
  if (a) Object.assign(amostraLayout, { nomeCamiseta: a.nomeCamiseta || "", nome: a.nome || "", numero: a.numero || "" });
  if (typeof abrirTimeAdmin === "function") abrirTimeAdmin(timeId, "editarArte");
  // Já na aba (o endereço não muda): redesenha com a camiseta escolhida.
  if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
}

// Seletor "Oficial | Goleiro | … | + Nova versão" das abas do pedido. No
// Editar arte (`comCamiseta`), também "Uma camiseta": a arte própria de uma só.
function criarSeletorVariante(timeId, comCamiseta) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  const ind = comCamiseta ? editandoIndividual(timeId) : "";
  const vAberta = ind ? "" : versaoEditando(timeId);
  const versoes = versoesDoTime(time);
  const alunos = comCamiseta ? ((estadoTimes[timeId] && estadoTimes[timeId].alunos) || []).slice()
    .sort((a, b) => rotuloCamiseta(a).localeCompare(rotuloCamiseta(b), "pt-BR")) : [];
  const alunoInd = ind ? alunoDoTime(timeId, ind) : null;
  const nomeV = (id) => escapeHtmlAdmin(nomeVersaoDoTime(time, id));
  const vInd = alunoInd ? versaoDoAluno(alunoInd) : "";
  const wrap = document.createElement("div");
  wrap.className = "seletor-variante";
  wrap.innerHTML = `
    <div class="segmentado" role="tablist" aria-label="Versão da camiseta">
      <button type="button" data-variante="" class="${vAberta || ind ? "" : "ativo"}" aria-selected="${!vAberta && !ind}">${escapeHtmlAdmin(NOME_VERSAO_OFICIAL)}</button>
      ${versoes.map((v) => `<button type="button" data-variante="${escAttr(v.id)}" class="${v.id === vAberta ? "ativo" : ""}" aria-selected="${v.id === vAberta}">${icone(v.id === VERSAO_GOLEIRO ? "hand" : "shirt")} ${escapeHtmlAdmin(v.nome)}${temVersaoPropria(time, v.id) ? " ●" : ""}</button>`).join("")}
      <button type="button" data-versao-nova title="Criar outra versão da camiseta (goleiro, uniforme de outra turma, reserva…)">+ Nova versão</button>
    </div>
    ${vAberta ? `<span class="seletor-versao-acoes">
      <button type="button" class="secundario" data-versao-renomear>Renomear</button>
      <button type="button" class="secundario botao-remover" data-versao-excluir>Excluir versão</button></span>` : ""}
    ${comCamiseta ? `<label class="campo-inline seletor-camiseta${ind ? " ativo" : ""}">${icone("shirt")} Uma camiseta
      <select data-camiseta aria-label="Arte própria de uma camiseta"><option value="">— escolha —</option>${alunos.map((a) =>
        `<option value="${escAttr(a.id)}"${a.id === ind ? " selected" : ""}>${escapeHtmlAdmin(rotuloCamiseta(a))}${temArteIndividual(time, a.id) ? " ●" : ""}${versaoDoAluno(a) ? ` (${escapeHtmlAdmin(nomeVersaoDoAluno(a, time))})` : ""}</option>`).join("")}</select></label>` : ""}
    <span class="pix-ajuda">${ind
      ? `Arte só da camiseta de <strong>${escapeHtmlAdmin(rotuloCamiseta(alunoInd))}</strong>: um logo a mais, um texto diferente, algo oculto… O que não mudar aqui segue ${vInd ? `a versão “${nomeV(vInd)}”` : "o time"}. As outras camisetas não mudam.`
      : vAberta
      ? `Arquivos e ajustes só da versão <strong>${nomeV(vAberta)}</strong>. O que não for enviado ou mudado aqui usa o da oficial. Na lista do time, escolha a versão de cada camiseta.`
      : `Arquivos e ajustes da camiseta oficial. Crie versões (goleiro, uniformes de outras turmas…) em “+ Nova versão” e envie só o que muda nelas${comCamiseta ? ", ou escolha “Uma camiseta” para mudar só a de uma pessoa" : ""}.`}</span>`;
  wrap.querySelectorAll("[data-variante]").forEach((b) => {
    b.onclick = () => {
      varianteVersaoTime[timeId] = b.dataset.variante;
      delete varianteIndividualTime[timeId];
      layoutElSel = "";
      if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
    };
  });
  wrap.querySelector("[data-versao-nova]").onclick = () => criarVersaoTime(timeId);
  const bRen = wrap.querySelector("[data-versao-renomear]");
  if (bRen) bRen.onclick = () => renomearVersaoTime(timeId, vAberta);
  const bExc = wrap.querySelector("[data-versao-excluir]");
  if (bExc) bExc.onclick = () => excluirVersaoTime(timeId, vAberta);
  const sel = wrap.querySelector("[data-camiseta]");
  if (sel) {
    sel.onchange = () => {
      if (sel.value) abrirArteDaCamiseta(timeId, sel.value);
      else {
        delete varianteIndividualTime[timeId];
        layoutElSel = "";
        if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
      }
    };
  }
  return wrap;
}

// ============================================================
// ARTE DO CLIENTE (geral → cliente → time → versão)
// ============================================================
// Cada cliente pode ter a sua versão da arte, que vale SÓ para os times dele
// (os outros clientes nunca recebem nada dela): clientes/{id}.arte, com os
// mesmos campos do time — `layoutAjustes` (posição, estilo, ocultar os
// elementos do layout geral) e `elementosExtras` (elementos só do cliente).
// Antes de chegar ao time, o layout geral passa pela arte do cliente
// (layoutDoCliente); o time ajusta e acrescenta por cima, como sempre.

function arteDoCliente(clienteId) {
  const c = clienteId && typeof estadoClientes !== "undefined" && estadoClientes[clienteId];
  return (c && c.arte) || null;
}

function clienteDaArte(time) {
  return typeof clienteIdDoTime === "function" ? clienteIdDoTime(time) : "";
}

// O elemento com o ajuste do cliente já embutido. A posição do cliente
// entra no lugar da geral; "oculto" fica marcado no elemento (o time pode
// mostrar de novo).
function aplicarAjusteNivel(el, aj) {
  const e = { ...el };
  if (aj.estilo) Object.assign(e, aj.estilo);
  if (aj.base) {
    e.caixa = aj.base;
    e.ajustes = { ...(aj.tamanhos || {}) };
  } else if (aj.tamanhos) {
    e.ajustes = { ...(e.ajustes || {}), ...aj.tamanhos };
  }
  if ("oculto" in aj) e.oculto = !!aj.oculto;
  return e;
}

// O layout geral como fica para os times de um cliente.
function layoutDoCliente(clienteId) {
  const arte = arteDoCliente(clienteId);
  if (!arte || (!arte.layoutAjustes && !arte.elementosExtras)) return layoutConfig;
  const pecas = {};
  new Set([...Object.keys(layoutConfig.pecas || {}), ...Object.keys(arte.elementosExtras || {})]).forEach((pecaId) => {
    const cfg = layoutConfig.pecas[pecaId] || {};
    const nGerais = (cfg.elementos || []).length;
    const els = EPS.elementosDaPecaNoTime(layoutConfig, arte, pecaId).map((el, i) => {
      // `clienteArte`: veio da arte do cliente (o editor do time marca).
      if (i >= nGerais) return { ...el, clienteArte: true };
      const aj = ajusteDaProducao(arte, pecaId, el.id);
      return aj ? aplicarAjusteNivel(el, aj) : el;
    });
    pecas[pecaId] = { ...cfg, elementos: els };
  });
  return { ...layoutConfig, pecas };
}

// O layout que chega a um time (o geral depois da arte do cliente dele).
function layoutDoTime(time) {
  return layoutDoCliente(clienteDaArte(time));
}

// Algum elemento (do layout geral, do cliente ou só deste time) passa no teste?
function usaNoTime(time, teste) {
  const lay = layoutDoTime(time);
  const prod = producaoDoTime(time);
  return PECAS_EDITOR.some((pc) => EPS.elementosDaPecaNoTime(lay, prod, pc.id)
    .some((e) => !!EPS.elementoDoTime(e, ajusteDaProducao(prod, pc.id, e.id)) && teste(e)));
}

// O checklist dos arquivos de produção: cada item diz se o layout usa aquilo
// (necessário) e se o time já enviou (tem).
function requisitosProducao(time) {
  const p = producaoDoTime(time);
  const usa = (teste) => usaNoTime(time, teste);
  const ativo = (slot) => EPS.slotAtivo(p, slot);
  const nArtes = PECAS_PRODUCAO.filter((x) => p.pecas && p.pecas[x.id] && ativo("arte:" + x.id)).length;
  // Com a cor base, as peças não precisam de arquivo (camiseta lisa).
  const cor = temCorBase(p);
  return [
    { id: "artes", rotulo: cor && !nArtes ? "Cor base" : "Artes das peças", necessario: true, tem: nArtes > 0 || cor,
      detalhe: cor ? (nArtes ? `cor base + ${nArtes} arte(s)` : "") : `${nArtes} enviada(s)` },
    { id: "fonte", rotulo: "Fonte", necessario: usa((e) => ehTextoLayout(e)), tem: !!p.fonte && ativo("fonte") },
    { id: "brasao", rotulo: "Brasão", necessario: usa((e) => e.tipo === "brasao"), tem: !!p.brasao && ativo("brasao") },
    { id: "detalhe", rotulo: "Detalhe da manga", necessario: usa((e) => e.tipo === "detalhe"), tem: !!p.detalheManga && ativo("detalhe") }
  ];
}

// O que falta para o time poder gerar a folha (numa versão, passe
// timeNaVariante(time, versao)).
function pendenciasProducao(time) {
  const p = producaoDoTime(time);
  const falta = [];
  const temArte = temCorBase(p) || PECAS_PRODUCAO.some((x) => p.pecas && p.pecas[x.id] && EPS.slotAtivo(p, "arte:" + x.id));
  if (!temArte) falta.push("arte das peças (ou a cor base)");
  const usaTexto = usaNoTime(time, (e) => ehTextoLayout(e));
  const usaBrasao = usaNoTime(time, (e) => e.tipo === "brasao");
  if (usaTexto && !p.fonte) falta.push("fonte");
  if (usaBrasao && !p.brasao) falta.push("brasão");
  const usaDetalhe = usaNoTime(time, (e) => e.tipo === "detalhe");
  if (usaDetalhe && !p.detalheManga) falta.push("detalhe da manga");
  return falta;
}

async function gravarProducaoTime(timeId, producao) {
  const limpo = limparParaFirestore(producao);
  if (estadoTimes[timeId]) estadoTimes[timeId].time.producao = limpo;
  await colOrg(COL_TIMES).doc(timeId).update({ producao: limpo });
  agendarPreviaCliente(timeId); // prévia do cliente, se o time não tem imagens postadas
}

function criarBlocoProducaoTime(timeId, time) {
  const gol = versaoEditando(timeId);
  const comum = producaoDoTime(time);
  const propria = gol ? producaoVersaoPropria(comum, gol) : comum;
  const prod = gol ? producaoDaVersao(comum, gol) : comum;
  const bloco = document.createElement("details");
  bloco.className = "producao-time" + (gol ? " variante-goleiro" : "");
  bloco.open = !!blocoProducaoAberto[timeId];
  bloco.addEventListener("toggle", () => (blocoProducaoAberto[timeId] = bloco.open));

  // Checklist: o que o layout usa e o que já foi enviado.
  const reqs = requisitosProducao(timeNaVariante(time, gol));
  const falta = reqs.filter((r) => r.necessario && !r.tem);
  const nProprios = gol ? Object.keys(propria.pecas || {}).length +
    ["brasao", "fonte", "detalheManga", "detalheMangaDir", "corBase"].filter((k) => propria[k]).length : 0;
  bloco.innerHTML = `<summary class="producao-resumo">
      <span class="producao-estado ${falta.length ? "falta" : "pronto"}">${falta.length
        ? `Falta ${escapeHtmlAdmin(falta.map((r) => r.rotulo.toLowerCase()).join(", "))}`
        : "✓ Pronto para gerar a folha"}</span>
      <span class="producao-checklist">${reqs.filter((r) => r.necessario || r.tem).map((r) =>
        `<span class="check-item ${r.tem ? "ok" : "falta"}">${r.tem ? "✓" : "○"} ${escapeHtmlAdmin(r.rotulo)}${r.detalhe && r.tem ? ` <small>${escapeHtmlAdmin(r.detalhe)}</small>` : ""}</span>`).join("")}</span>
      ${gol ? `<span class="pix-ajuda">${icone("shirt")} ${nProprios} arquivo(s) próprio(s) ${daVersaoTexto(timeId, gol)} — o resto usa o da oficial</span>` : ""}
    </summary>`;

  const infoPng = (a, pecaId) => a ? {
    ppi: pecaId ? resumoPpi(a, pecaId) : null,
    tiffCmyk: a.tipoArquivo === "tiff" && !!a.cmyk,
    incompleto: !partesValidas(a.partes),
    previa: a.previaUrl,
    nome: a.nomeArquivo || "",
    info: `${Math.round((a.larguraPx / (a.dpi || 600)) * 25.4)} × ${Math.round((a.alturaPx / (a.dpi || 600)) * 25.4)} mm · ${a.dpi || "?"} dpi · ` +
      (a.tipoArquivo === "tiff" ? (a.cmyk ? "TIFF CMYK (cor exata)" : "TIFF RGB → CMYK") : "PNG (RGB → CMYK)")
  } : null;
  const infoBrasao = (b) => b ? { previa: b.previaUrl, nome: b.nomeArquivo || "", info: "EPS vetorial", incompleto: !partesValidas(b.partes || b.epsId) } : null;
  const infoFonte = (f) => f ? { nome: f.nome, info: "Fonte do nome e do número", fonte: true, incompleto: !partesValidas(f.partes) } : null;

  const grupo = (titulo, ajuda) => {
    const sec = document.createElement("section");
    sec.className = "producao-grupo";
    sec.innerHTML = `<h4 class="producao-grupo-titulo">${escapeHtmlAdmin(titulo)}</h4>${ajuda ? `<p class="pix-ajuda">${ajuda}</p>` : ""}`;
    const grade = document.createElement("div");
    grade.className = "producao-grade";
    sec.appendChild(grade);
    bloco.appendChild(sec);
    return grade;
  };
  // Numa versão, um espaço sem arquivo próprio mostra (apagado) o da
  // oficial, que é o que vai ser usado.
  const slot = (grade, id, titulo, proprio, daComum, formato) => {
    const herdado = gol && !proprio && daComum ? daComum : null;
    grade.appendChild(criarSlotProducao(timeId, id, titulo, proprio, formato, herdado));
  };

  // Cor base: a camiseta lisa, sem um arquivo para cada peça.
  bloco.appendChild(criarGrupoCorBase(timeId, comum, propria, gol));

  const gradePecas = grupo("Peças da camiseta", "TIFF CMYK (cor exata) ou PNG, feito para o molde do tamanho base — nos outros tamanhos a arte é esticada para cobrir o molde, então perde resolução nos maiores. O espaço mostra a resolução real em cada ponta (ex.: \"300 ppi no M · 215 ppi no G4\"): mantenha pelo menos ~200 ppi no maior tamanho (em geral ~300 ppi no base basta). No Illustrator, marque \"Compactação LZW\" ao exportar o TIFF: o arquivo fica muito menor e sobe mais rápido.");
  // Uma arte serve para as duas mangas; a da direita só aparece quando o
  // time ativa "manga direita com arte diferente".
  PECAS_PRODUCAO.forEach((peca) => {
    if (peca.id === "mangaDir" && !comum.mangaDirDiferente) return;
    const titulo = peca.id === "mangaEsq" && !comum.mangaDirDiferente ? "Mangas (as duas)" : peca.nome;
    // Versão com cor própria: a arte da oficial não vale aqui (não mostra como herdada).
    slot(gradePecas, `arte:${peca.id}`, titulo, infoPng(propria.pecas && propria.pecas[peca.id], peca.id),
      gol && versaoTemCorPropria(propria) ? null : infoPng(comum.pecas && comum.pecas[peca.id], peca.id), "TIFF CMYK ou PNG, 600 dpi");
  });

  const gradeExtras = grupo("Brasão, detalhe e fonte", "");
  slot(gradeExtras, "brasao", "Brasão", infoBrasao(propria.brasao), infoBrasao(comum.brasao), "EPS");
  slot(gradeExtras, "detalhe", comum.detalheDirDiferente ? "Detalhe da manga esquerda" : "Detalhe da manga",
    infoPng(propria.detalheManga), infoPng(comum.detalheManga), "TIFF CMYK ou PNG, 600 dpi");
  if (comum.detalheDirDiferente) {
    slot(gradeExtras, "detalhe:dir", "Detalhe da manga direita", infoPng(propria.detalheMangaDir), infoPng(comum.detalheMangaDir), "TIFF CMYK ou PNG, 600 dpi");
  }
  slot(gradeExtras, "fonte", "Fonte", infoFonte(propria.fonte), infoFonte(comum.fonte), ".ttf / .otf");

  // Elementos extras: imagens a mais (patrocinador, selo…) só deste time, com
  // o "+" para acrescentar. Cada uma é um elemento de imagem do layout.
  bloco.appendChild(criarGrupoExtrasProducao(timeId, prod, gol));

  // Mangas e detalhe diferentes em cada lado (padrão: um arquivo para as duas).
  // Valem para a oficial e todas as versões.
  const opcoes = document.createElement("div");
  opcoes.className = "producao-opcoes";
  opcoes.innerHTML = `
    <label class="interruptor"><input type="checkbox" data-op="mangaDirDiferente" ${comum.mangaDirDiferente ? "checked" : ""} /> <span>Manga direita com arte diferente</span></label>
    <label class="interruptor"><input type="checkbox" data-op="detalheDirDiferente" ${comum.detalheDirDiferente ? "checked" : ""} /> <span>Detalhe diferente na manga direita</span></label>
    ${gol ? '<span class="pix-ajuda">(vale para a oficial e todas as versões)</span>' : ""}`;
  opcoes.querySelectorAll("[data-op]").forEach((inp) => {
    inp.onchange = async () => {
      const p = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
      p[inp.dataset.op] = inp.checked;
      await gravarProducaoTime(timeId, p);
    };
  });
  bloco.appendChild(opcoes);

  // Cor do reforço de ombro deste time (vazio = a cor padrão da aba Tamanhos).
  if (temReforcoOmbro()) {
    const cor = comum.reforcoCmyk || moldesConfig.reforcoCmyk || [0, 0, 0, 0];
    const ref = document.createElement("div");
    ref.className = "producao-opcoes producao-reforco";
    ref.innerHTML = `<span>Cor do reforço de ombro (CMYK %)</span>
      <span class="arte-amostra-cor" style="background:${cmykParaCss(cor)}"></span>
      ${["C", "M", "Y", "K"].map((l, i) =>
        `<label>${l}<input type="number" min="0" max="100" step="1" class="input-curto" data-reforco-time="${i}" value="${Number(cor[i]) || 0}" /></label>`).join("")}
      <span class="pix-ajuda">${comum.reforcoCmyk ? "Cor própria deste time" : "Cor padrão (aba Tamanhos)"}</span>
      ${comum.reforcoCmyk ? '<button type="button" class="secundario" data-reforco-padrao>Usar a padrão</button>' : ""}`;
    ref.querySelectorAll("[data-reforco-time]").forEach((inp) => {
      inp.onchange = async () => {
        const p = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
        const c = (p.reforcoCmyk || moldesConfig.reforcoCmyk || [0, 0, 0, 0]).slice();
        c[Number(inp.dataset.reforcoTime)] = Math.max(0, Math.min(100, Number(inp.value) || 0));
        p.reforcoCmyk = c;
        await gravarProducaoTime(timeId, p);
      };
    });
    const bPadrao = ref.querySelector("[data-reforco-padrao]");
    if (bPadrao) bPadrao.onclick = async () => {
      const p = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
      delete p.reforcoCmyk;
      await gravarProducaoTime(timeId, p);
    };
    bloco.appendChild(ref);
  }

  const rodape = document.createElement("div");
  rodape.className = "producao-rodape";
  const btnLayout = document.createElement("button");
  btnLayout.type = "button";
  btnLayout.className = "primario";
  btnLayout.innerHTML = icone("pencil") + (gol ? " Editar arte " + daVersaoTexto(timeId, gol) : " Editar arte deste time");
  btnLayout.onclick = () => abrirLayoutDoTime(timeId);
  rodape.appendChild(btnLayout);
  const nAjustes = Object.values(propria.layoutAjustes || {}).reduce((s, p) => s + Object.keys(p || {}).length, 0);
  rodape.insertAdjacentHTML("beforeend", `<span class="pix-ajuda">${nAjustes
    ? `${nAjustes} ajuste(s) próprio(s)${gol ? " " + daVersaoTexto(timeId, gol) : ""} de posição, letra ou cor`
    : "Posição do nome, número e brasão: segue o layout geral (aba Artes)"}</span>`);
  bloco.appendChild(rodape);
  return bloco;
}

// ---------------- Cor base (camiseta lisa + estampa) ----------------
// Peças que a cor base pode pintar ("mangaEsq" vale para as duas mangas).
const PECAS_COR_BASE = [
  { id: "frente", nome: "Frente" },
  { id: "costas", nome: "Costas" },
  { id: "mangaEsq", nome: "Mangas" },
  { id: "gola", nome: "Gola" }
];

// Muda a cor base no nível aberto (oficial ou versão) e grava.
async function mudarCorBase(timeId, gol, mudar) {
  try {
    const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
    const alvo = alvoDaVersao(prod, gol);
    // A versão que ainda usa a cor da oficial parte dela.
    const atual = alvo.corBase || (gol && prod.corBase) || null;
    const nova = mudar(atual ? limparParaFirestore(atual) : null);
    if (nova) alvo.corBase = nova;
    else delete alvo.corBase;
    limparVersoesVazias(prod);
    await gravarProducaoTime(timeId, prod);
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível salvar a cor base.");
  }
}

function criarGrupoCorBase(timeId, comum, propria, gol) {
  const daOficial = gol && !propria.corBase;
  const cb = (gol ? propria.corBase || comum.corBase : comum.corBase) || null;
  const usa = temCorBase({ corBase: cb });
  const cor = usa ? cb.cmyk : [0, 0, 0, 0];
  const sem = (usa && cb.sem) || {};
  const sec = document.createElement("section");
  sec.className = "producao-grupo producao-cor-base";
  sec.innerHTML = `<h4 class="producao-grupo-titulo">Cor base da camiseta</h4>
    <p class="pix-ajuda">Para a camiseta lisa: escolha a cor e as peças saem pintadas inteiras, sem precisar de um arquivo para cada parte. A estampa entra como imagem em “Elementos extras” (+) e é posicionada em “Editar arte”. Se alguma peça tiver arte enviada, a arte fica por cima da cor. Numa versão com cor própria, as artes das peças da oficial não entram — só as enviadas na versão.</p>
    <div class="producao-opcoes producao-reforco">
      <label class="interruptor"><input type="checkbox" data-cor-usar ${usa ? "checked" : ""} /> <span>Usar cor base</span></label>
      ${usa ? `
        <label class="arte-amostra-cor" style="background:${cmykParaCss(cor)}" title="Escolher a cor">
          <input type="color" data-cor-hex value="${cmykParaHex(cor)}" aria-label="Escolher a cor base" /></label>
        ${["C", "M", "Y", "K"].map((l, i) =>
          `<label>${l}<input type="number" min="0" max="100" step="1" class="input-curto" data-cor-cmyk="${i}" value="${Number(cor[i]) || 0}" /></label>`).join("")}
        <span class="producao-cor-pecas">Pintar: ${PECAS_COR_BASE.map((p) =>
          `<label><input type="checkbox" data-cor-peca="${p.id}" ${sem[p.id] ? "" : "checked"} /> ${escapeHtmlAdmin(p.nome)}</label>`).join("")}</span>` : ""}
      ${daOficial && usa ? '<span class="pix-ajuda">Cor da oficial (mudar aqui cria uma cor só desta versão)</span>' : ""}
      ${gol && propria.corBase ? `<span class="pix-ajuda">${usa ? "Cor própria desta versão" : "Esta versão não usa a cor base da oficial"}</span>
        <button type="button" class="secundario" data-cor-oficial>Usar a da oficial</button>` : ""}
    </div>`;
  const cmykAtual = (c) => (c && Array.isArray(c.cmyk) ? c.cmyk.slice() : cor.slice());
  sec.querySelector("[data-cor-usar]").onchange = (ev) => {
    const ligar = ev.target.checked;
    mudarCorBase(timeId, gol, (c) => {
      if (ligar) {
        const base = c && Array.isArray(c.cmyk) ? c.cmyk : temCorBase(comum) ? comum.corBase.cmyk : [0, 0, 0, 0];
        return { cmyk: base.slice(), ...(c && c.sem ? { sem: c.sem } : {}) };
      }
      // Numa versão, desligar com a oficial usando a cor: marca "nenhuma".
      return gol && temCorBase(comum) ? { nenhuma: true } : null;
    });
  };
  const hex = sec.querySelector("[data-cor-hex]");
  if (hex) {
    hex.oninput = () => { hex.parentElement.style.background = hex.value; };
    hex.onchange = () => mudarCorBase(timeId, gol, (c) => ({ ...(c || {}), cmyk: hexParaCmyk(hex.value) }));
  }
  sec.querySelectorAll("[data-cor-cmyk]").forEach((inp) => {
    inp.onchange = () => mudarCorBase(timeId, gol, (c) => {
      const v = cmykAtual(c);
      v[Number(inp.dataset.corCmyk)] = Math.max(0, Math.min(100, Number(inp.value) || 0));
      return { ...(c || {}), cmyk: v };
    });
  });
  sec.querySelectorAll("[data-cor-peca]").forEach((inp) => {
    inp.onchange = () => mudarCorBase(timeId, gol, (c) => {
      const n = { ...(c || {}), cmyk: cmykAtual(c), sem: { ...((c && c.sem) || {}) } };
      if (inp.checked) delete n.sem[inp.dataset.corPeca];
      else n.sem[inp.dataset.corPeca] = true;
      if (!Object.keys(n.sem).length) delete n.sem;
      return n;
    });
  });
  const bOf = sec.querySelector("[data-cor-oficial]");
  if (bOf) bOf.onclick = () => mudarCorBase(timeId, gol, () => null);
  return sec;
}

// Amostra da fonte do time ("AaBb 0123"), desenhada com a própria fonte.
function amostraDaFonteHtml(time) {
  const fonte = fonteProntaDoTime(time);
  if (!fonte) return '<span class="producao-fonte-carregando">Aa 123</span>';
  const l = EPS.layoutTexto(fonte, "AaBb 0123", { w: 120, h: 22 }, { maiusculas: false });
  return `<svg viewBox="0 0 120 22" class="producao-fonte-amostra" role="img" aria-label="Amostra da fonte"><path d="${caminhoSvg(l.comandos, 1)}" fill="#111827"/></svg>`;
}

// Aviso, no espaço da fonte, dos caracteres que ela não tem — só aparece
// quando falta algo. Confere os nomes e números do time e, para avisar antes
// de a lista chegar, os acentos do português e os algarismos.
function avisoGlifosHtml(time, timeId) {
  const fonte = fonteProntaDoTime(time);
  if (!fonte) return "";
  const alunos = (estadoTimes[timeId] && estadoTimes[timeId].alunos) || [];
  const textosDe = (a) => [a.nomeCamiseta || a.nome || "", a.numero == null ? "" : String(a.numero)];
  const d = EPS.diagnosticoTexto(fonte, [...alunos.flatMap(textosDe), "ÁÂÃÉÊÍÓÔÕÚÇ 0123456789"]);
  if (!d) return "";
  const frases = EPS.resumoDiagnostico(d);
  return ["composto", "semAcento", "outraCaixa", "falta"].filter((m) => d[m].length).map((m, i) => {
    const atingidos = alunos.filter((a) => textosDe(a).some((t) => {
      const T = t.normalize("NFC").toLocaleUpperCase("pt-BR");
      return d[m].some((c) => T.includes(c));
    })).map((a) => a.nomeCamiseta || a.nome || String(a.numero));
    const titulo = frases[i] + (atingidos.length ? ` No time: ${atingidos.join(", ")}.` : "");
    return `<span class="producao-slot-ppi ${m === "falta" ? "ruim" : "baixo"}" title="${escAttr(titulo)}">! ${escapeHtmlAdmin(d[m].join(" "))}</span>`;
  }).join("");
}

// `herdado`: numa versão, o arquivo da oficial que vale no lugar.
function criarSlotProducao(timeId, slot, titulo, atual, formato, herdado) {
  const gol = versaoEditando(timeId);
  const div = document.createElement("div");
  const timeAtual = estadoTimes[timeId] && estadoTimes[timeId].time;
  const prodAtual = producaoDaVersao(producaoDoTime(timeAtual), gol);
  const desativado = !EPS.slotAtivo(prodAtual, slot);
  div.className = "producao-slot" + (desativado ? " desativado" : atual ? " ok" : " vazio") + (herdado && !desativado ? " herdado" : "");
  const andamento = enviandoProducao[chaveEnvio(timeId, slot, gol)];
  if (andamento) div.classList.add("enviando");
  const mostrar = atual || herdado;
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  const previa = mostrar && mostrar.fonte
    ? amostraDaFonteHtml(timeNaVariante(time, gol))
    : mostrar && mostrar.previa
      ? `<img src="${escAttr(mostrar.previa)}" alt="" loading="lazy" />`
      : mostrar ? '<span class="producao-slot-ok">✓</span>'
        : `<span class="producao-slot-soltar"><span class="producao-slot-seta">${icone("file-up")}</span>Clique ou arraste<br><small>${escapeHtmlAdmin(formato)}</small></span>`;
  div.innerHTML = `
    <div class="producao-slot-titulo"><span>${escapeHtmlAdmin(titulo)}</span>${atual ? '<span class="producao-slot-selo">✓</span>' : herdado ? '<span class="producao-slot-selo herdado" title="Usa o da oficial">oficial</span>' : ""}</div>
    <div class="producao-slot-previa">${previa}</div>
    <div class="producao-slot-info">${andamento
      ? `<span class="producao-slot-andamento">${escapeHtmlAdmin(andamento)}</span>`
      : atual ? `${atual.nome ? `<span class="producao-slot-nome" title="${escAttr(atual.nome)}">${escapeHtmlAdmin(atual.nome)}</span>` : ""}<span>${escapeHtmlAdmin(atual.info || "")}</span>` +
        (atual.incompleto ? '<span class="producao-slot-ppi ruim" title="Uma parte do arquivo não foi gravada no envio — a folha não sai com ele">⚠️ Arquivo incompleto — envie de novo</span>' : "") +
        (atual.ppi ? `<span class="producao-slot-ppi ${atual.ppi.nivel}" title="Resolução real da arte em cada tamanho (ela é esticada para cobrir o molde)">${escapeHtmlAdmin(atual.ppi.texto)}${atual.ppi.nivel ? (atual.ppi.nivel === "ruim" ? " — baixo demais" : " — baixo para impressão") : ""}</span>` : "")
        : herdado ? "Usa o da oficial" : "Nenhum arquivo"}${mostrar && mostrar.fonte && !andamento ? avisoGlifosHtml(timeNaVariante(time, gol), timeId) : ""}</div>`;
  const acoes = document.createElement("div");
  acoes.className = "producao-slot-acoes";
  const env = document.createElement("button");
  env.type = "button";
  env.className = atual ? "secundario" : "primario";
  env.textContent = atual ? "Trocar" : "Enviar";
  env.disabled = !!andamento;
  env.onclick = (ev) => { ev.stopPropagation(); enviarArquivoProducao(timeId, slot, gol); };
  acoes.appendChild(env);
  if (atual && atual.tiffCmyk && !andamento) {
    // Miniaturas antigas de TIFF CMYK saíam com a conta simples (roxo
    // azulado); refaz com o perfil de cor sem precisar enviar o TIFF de novo.
    const ref = document.createElement("button");
    ref.type = "button";
    ref.className = "secundario";
    ref.textContent = "Refazer miniatura";
    ref.title = "Gera de novo a imagem da tela com o perfil de cor (a impressão não muda)";
    ref.onclick = (ev) => { ev.stopPropagation(); refazerMiniatura(timeId, slot, gol); };
    acoes.appendChild(ref);
  }
  if (atual) {
    const rem = document.createElement("button");
    rem.type = "button";
    rem.className = "secundario botao-remover";
    rem.textContent = "Remover";
    rem.title = gol ? "Remover (volta a usar o da oficial)" : "Remover";
    rem.onclick = async (ev) => {
      ev.stopPropagation();
      if (!confirm(gol
        ? `Remover ${titulo.toLowerCase()} ${daVersaoTexto(timeId, gol).replace(/<[^>]+>/g, "")}? Ela volta a usar o da oficial.`
        : `Remover ${titulo.toLowerCase()} deste time?`)) return;
      const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
      const alvo = alvoDaVersao(prod, gol);
      if (slot === "brasao") delete alvo.brasao;
      else if (slot === "fonte") delete alvo.fonte;
      else if (slot === "detalhe") delete alvo.detalheManga;
      else if (slot === "detalhe:dir") delete alvo.detalheMangaDir;
      else if (alvo.pecas) delete alvo.pecas[slot.slice(5)];
      limparVersoesVazias(prod);
      await gravarProducaoTime(timeId, prod);
    };
    acoes.appendChild(rem);
  }
  div.appendChild(acoes);
  div.prepend(criarChaveSlot(timeId, slot, !desativado, gol));
  if (desativado) {
    // Desativado: o time não tem este arquivo. Fica de fora da folha e das
    // pendências (o arquivo, se houver, continua guardado).
    div.querySelector(".producao-slot-info").textContent = atual || herdado
      ? "Desativado — o arquivo fica guardado, mas não vai na folha"
      : "Desativado — este time não tem";
    acoes.remove();
    return div;
  }

  // Espaço vazio: clicar em qualquer lugar abre o seletor de arquivo.
  if (!atual && !andamento) {
    div.tabIndex = 0;
    div.setAttribute("role", "button");
    div.setAttribute("aria-label", `Enviar ${titulo}`);
    div.onclick = () => enviarArquivoProducao(timeId, slot, gol);
    div.onkeydown = (ev) => { if (ev.target === div && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); div.click(); } };
  }
  // Arrastar e soltar o arquivo em cima do espaço.
  if (!andamento) {
    div.addEventListener("dragover", (ev) => { ev.preventDefault(); div.classList.add("arrastando"); });
    div.addEventListener("dragleave", () => div.classList.remove("arrastando"));
    div.addEventListener("drop", (ev) => {
      ev.preventDefault();
      div.classList.remove("arrastando");
      const file = ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (file) enviarArquivoProducao(timeId, slot, gol, file);
    });
  }
  return div;
}

// Chave (liga/desliga) no alto de um espaço: desativa quando o time não tem
// aquele arquivo. Desativado, ele sai da folha, da prévia e das pendências.
function criarChaveSlot(timeId, slot, ativo, gol) {
  const l = document.createElement("label");
  l.className = "interruptor producao-slot-chave";
  l.title = ativo ? "Desativar: este time não tem" : "Ativar de novo";
  l.innerHTML = `<input type="checkbox" ${ativo ? "checked" : ""} aria-label="Usar este espaço" /><span>${ativo ? "Ativo" : "Desativado"}</span>`;
  l.onclick = (ev) => ev.stopPropagation();
  l.querySelector("input").onchange = (ev) => alternarSlotProducao(timeId, slot, ev.target.checked, gol);
  return l;
}

async function alternarSlotProducao(timeId, slot, ativo, gol) {
  try {
    const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
    const alvo = alvoDaVersao(prod, gol);
    alvo.desativados = alvo.desativados || {};
    // Na versão só fica gravado o que difere da oficial.
    const valor = gol ? !ativo !== !!(prod.desativados || {})[slot] : !ativo;
    if (valor) alvo.desativados[slot] = !ativo;
    else delete alvo.desativados[slot];
    if (!Object.keys(alvo.desativados).length) delete alvo.desativados;
    limparVersoesVazias(prod);
    await gravarProducaoTime(timeId, prod);
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível salvar.");
  }
}

// ---------------- Elementos extras (imagens a mais do time) ----------------
const extraNovoPeca = {}; // timeId -> peça escolhida enquanto o "+" está aberto

// Muda a lista de extras de uma peça no nível aberto (oficial ou versão) e grava.
async function mudarExtrasProducao(timeId, gol, pecaId, mudar) {
  const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
  const alvo = alvoDaVersao(prod, gol);
  alvo.elementosExtras = alvo.elementosExtras || {};
  if (!alvo.elementosExtras[pecaId]) {
    // Versão mexendo pela primeira vez: parte da lista da oficial.
    alvo.elementosExtras[pecaId] = gol ? limparParaFirestore((prod.elementosExtras || {})[pecaId] || []) : [];
  }
  mudar(alvo.elementosExtras[pecaId], alvo);
  if (!alvo.elementosExtras[pecaId].length && !gol) delete alvo.elementosExtras[pecaId];
  if (!Object.keys(alvo.elementosExtras).length) delete alvo.elementosExtras;
  if (alvo.desativados && !Object.keys(alvo.desativados).length) delete alvo.desativados;
  limparVersoesVazias(prod);
  await gravarProducaoTime(timeId, prod);
}

// Peças que já têm molde (onde dá para pôr uma imagem extra).
function pecasParaExtra() {
  return PECAS_PRODUCAO.filter((p) => Object.keys(moldesConfig.pecas[p.id] || {}).length);
}

// Molde base da peça (mm), para dimensionar a imagem nova.
function medidasBaseDaPeca(pecaId) {
  const moldes = moldesConfig.pecas[pecaId] || {};
  const molde = moldes[moldesConfig.tamanhoBase] || moldes[Object.keys(moldes)[0]];
  return molde ? EPS.tamanhoMmDoBbox(molde.bbox) : null;
}

// Escolhe o arquivo e acrescenta a imagem como elemento extra da peça.
async function adicionarElementoExtra(timeId, gol, pecaId) {
  const b = medidasBaseDaPeca(pecaId);
  if (!b) {
    alert("Envie o molde de corte desta peça na aba Tamanhos primeiro.");
    return;
  }
  const marcar = (t) => marcarEnvio(timeId, "extra-novo", t ? "Imagem extra: " + t : "", gol);
  let arquivo;
  try {
    arquivo = await escolherImagemDeElemento(marcar, undefined, () => b.w * 0.3 * escalaAteMaiorTamanho(pecaId));
  } finally {
    marcar("");
  }
  if (!arquivo) return;
  const w = b.w * 0.3;
  const caixa = { x: (b.w - w) / 2, y: b.h * 0.3, w, h: w * proporcaoDoArquivo(arquivo) };
  ["x", "y", "w", "h"].forEach((k) => (caixa[k] = arred1(caixa[k])));
  try {
    await mudarExtrasProducao(timeId, gol, pecaId, (lista) => lista.push({ id: novoIdLayout("e"), tipo: "imagem", caixa, arquivo: limparParaFirestore(arquivo) }));
    delete extraNovoPeca[timeId];
    if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível salvar a imagem extra.");
  }
}

function criarGrupoExtrasProducao(timeId, prod, gol) {
  const sec = document.createElement("section");
  sec.className = "producao-grupo producao-extras";
  const aberto = extraNovoPeca[timeId] !== undefined;
  sec.innerHTML = `<div class="producao-grupo-cab">
      <h4 class="producao-grupo-titulo">Elementos extras</h4>
      <button type="button" class="producao-mais" data-extra-mais title="Adicionar elemento extra" aria-label="Adicionar elemento extra" aria-expanded="${aberto}">${aberto ? "×" : "+"}</button>
    </div>
    <p class="pix-ajuda">Imagens a mais só ${gol ? daVersaoTexto(timeId, gol) : "deste time"} (a estampa da camiseta lisa, patrocinador, selo…), quando precisar. Cada uma entra na folha; ajuste a posição em “Editar arte”.</p>`;
  const grade = document.createElement("div");
  grade.className = "producao-grade";
  const pecas = PECAS_PRODUCAO;
  let n = 0;
  pecas.forEach((peca) => {
    (((prod.elementosExtras || {})[peca.id]) || []).filter((el) => el.tipo === "imagem").forEach((el) => {
      grade.appendChild(criarSlotExtra(timeId, peca, el, prod, gol));
      n++;
    });
  });
  if (n) sec.appendChild(grade);

  const progresso = enviandoProducao[chaveEnvio(timeId, "extra-novo", gol)];
  if (aberto || progresso) {
    const disp = pecasParaExtra();
    const form = document.createElement("div");
    form.className = "producao-extra-novo";
    if (progresso) {
      form.innerHTML = `<span class="producao-slot-andamento">${escapeHtmlAdmin(progresso)}</span>`;
    } else if (!disp.length) {
      form.innerHTML = '<span class="pix-ajuda">Envie o molde de corte de alguma peça na aba Tamanhos primeiro.</span>';
    } else {
      if (!disp.some((p) => p.id === extraNovoPeca[timeId])) extraNovoPeca[timeId] = disp[0].id;
      form.innerHTML = `<label class="campo-inline">Em qual peça?
          <select data-extra-peca>${disp.map((p) => `<option value="${escAttr(p.id)}"${p.id === extraNovoPeca[timeId] ? " selected" : ""}>${escapeHtmlAdmin(p.nome)}</option>`).join("")}</select></label>
        <button type="button" class="primario" data-extra-arquivo>${icone("file-up")} Escolher arquivo</button>
        <span class="pix-ajuda">PNG / TIFF (600 dpi) ou EPS</span>`;
      form.querySelector("[data-extra-peca]").onchange = (ev) => { extraNovoPeca[timeId] = ev.target.value; };
      form.querySelector("[data-extra-arquivo]").onclick = () => adicionarElementoExtra(timeId, gol, extraNovoPeca[timeId]);
    }
    sec.appendChild(form);
  }
  sec.querySelector("[data-extra-mais]").onclick = () => {
    if (extraNovoPeca[timeId] !== undefined) delete extraNovoPeca[timeId];
    else extraNovoPeca[timeId] = "";
    if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
  };
  return sec;
}

function criarSlotExtra(timeId, peca, el, prod, gol) {
  const slot = "extra:" + el.id;
  const desativado = !EPS.slotAtivo(prod, slot);
  const a = el.arquivo || {};
  const div = document.createElement("div");
  div.className = "producao-slot " + (desativado ? "desativado" : "ok");
  const dim = a.formato === "eps" && a.bbox ? EPS.tamanhoMmDoBbox(a.bbox) : null;
  const info = desativado ? "Desativado — este time não tem"
    : a.formato === "eps" ? `EPS vetorial${dim ? ` · ${Math.round(dim.w)} × ${Math.round(dim.h)} mm` : ""}`
      : a.larguraPx ? `${Math.round((a.larguraPx / (a.dpi || 600)) * 25.4)} × ${Math.round((a.alturaPx / (a.dpi || 600)) * 25.4)} mm · ${a.dpi || "?"} dpi` : "";
  div.innerHTML = `
    <div class="producao-slot-titulo"><span>${escapeHtmlAdmin(peca.nome)}</span>${desativado ? "" : '<span class="producao-slot-selo">✓</span>'}</div>
    <div class="producao-slot-previa">${a.previaUrl ? `<img src="${escAttr(a.previaUrl)}" alt="" loading="lazy" />` : '<span class="producao-slot-ok">✓</span>'}</div>
    <div class="producao-slot-info"><span class="producao-slot-nome" title="${escAttr(a.nomeArquivo || "")}">${escapeHtmlAdmin(a.nomeArquivo || "imagem")}</span><span>${escapeHtmlAdmin(info)}</span></div>`;
  div.prepend(criarChaveSlot(timeId, slot, !desativado, gol));
  if (desativado) return div;
  const acoes = document.createElement("div");
  acoes.className = "producao-slot-acoes";
  const trocar = document.createElement("button");
  trocar.type = "button";
  trocar.className = "secundario";
  trocar.textContent = "Trocar";
  trocar.onclick = async (ev) => {
    ev.stopPropagation();
    if (!exigirDriveProducao()) return;
    const marcar = (t) => marcarEnvio(timeId, "extra-novo", t ? "Imagem extra: " + t : "", gol);
    let novo;
    try {
      const k = escalaAteMaiorTamanho(peca.id);
      const cx = el.caixa || {};
      novo = await escolherImagemDeElemento(marcar, undefined,
        (wPx, hPx) => (cx.w > 0 && cx.h > 0 ? k * Math.min(cx.w, cx.h * wPx / hPx) : 0));
    } finally {
      marcar("");
    }
    if (!novo) return;
    try {
      await mudarExtrasProducao(timeId, gol, peca.id, (lista) => {
        const e = lista.find((x) => x.id === el.id);
        if (e) e.arquivo = limparParaFirestore(novo);
      });
    } catch (e) {
      console.error(e);
      alert(e.message || "Não foi possível trocar a imagem.");
    }
  };
  const remover = document.createElement("button");
  remover.type = "button";
  remover.className = "secundario botao-remover";
  remover.textContent = "Remover";
  remover.onclick = async (ev) => {
    ev.stopPropagation();
    if (!confirm(`Remover esta imagem extra (${a.nomeArquivo || "imagem"}) ${gol ? daVersaoTexto(timeId, gol).replace(/<[^>]+>/g, "") : "deste time"}?`)) return;
    try {
      await mudarExtrasProducao(timeId, gol, peca.id, (lista, alvo) => {
        const i = lista.findIndex((x) => x.id === el.id);
        if (i >= 0) lista.splice(i, 1);
        if (alvo.desativados) delete alvo.desativados[slot];
        if (alvo.layoutAjustes && alvo.layoutAjustes[peca.id]) delete alvo.layoutAjustes[peca.id][el.id];
      });
    } catch (e) {
      console.error(e);
      alert(e.message || "Não foi possível remover a imagem.");
    }
  };
  acoes.append(trocar, remover);
  div.appendChild(acoes);
  return div;
}

// Baixa a arte do Drive e gera a miniatura de novo (perfil de cor atual).
async function refazerMiniatura(timeId, slot, versao) {
  const marcar = (t) => marcarEnvio(timeId, slot, t, versao);
  try {
    const prodAtual = producaoDoTime(estadoTimes[timeId].time);
    const fonte = versao ? producaoVersaoPropria(prodAtual, versao) : prodAtual;
    const dados = slot === "detalhe" ? fonte.detalheManga : slot === "detalhe:dir" ? fonte.detalheMangaDir : (fonte.pecas || {})[slot.slice(5)];
    if (!dados || !dados.partes) return;
    marcar("baixando a arte…");
    const bytes = await baixarArquivoDrive(driveScriptUrl, dados.partes);
    marcar("gerando miniatura…");
    const info = leitorDeBitmap(bytes).lerCabecalho(bytes);
    const mini = await miniaturaDaArte(bytes, info);
    delete cacheArquivosDrive[chaveArquivoDrive(dados.partes)];
    const pref = `${slugify(estadoTimes[timeId].time.nome) || timeId}${versao ? "-" + versao : ""}-${slot.replace(":", "-")}`;
    const url = (await enviarArquivoDrive(driveScriptUrl,
      new File([mini], (dados.nomeArquivo || "arte").replace(/\.(png|tiff?)$/i, "") + "-mini.png", { type: "image/png" }), pref + "-mini")).url;
    const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
    const alvo = alvoDaVersao(prod, versao);
    const d = slot === "detalhe" ? alvo.detalheManga : slot === "detalhe:dir" ? alvo.detalheMangaDir : (alvo.pecas || {})[slot.slice(5)];
    if (d) d.previaUrl = url;
    await gravarProducaoTime(timeId, prod);
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível refazer a miniatura.");
  } finally {
    marcar("");
  }
}

function chaveEnvio(timeId, slot, versao) {
  return `${timeId}|${versao ? versao + ":" : ""}${slot}`;
}

function marcarEnvio(timeId, slot, texto, versao) {
  const k = chaveEnvio(timeId, slot, versao);
  if (texto) enviandoProducao[k] = texto; else delete enviandoProducao[k];
  if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin();
}

// Leitor do bitmap de produção pelos primeiros bytes: TIFF (CMYK com a cor
// exata, js/tiff-stream.js) ou PNG (RGB → CMYK pela fórmula simples).
function leitorDeBitmap(bytes) {
  return typeof TiffStream !== "undefined" && TiffStream.ehTiff(bytes) ? TiffStream : PngStream;
}

// Miniatura (PNG pequeno) de uma arte enorme, sem abrir no <canvas>: lê o
// arquivo em fluxo pulando pixels e desfaz o CMYK para mostrar na tela.
// `passoFixo`: 1 = na resolução inteira (ferramentas de imagem).
async function miniaturaDaArte(bytes, info, passoFixo) {
  const pako = await carregarLib("pako");
  const passo = passoFixo || Math.max(1, Math.ceil(Math.max(info.largura, info.altura) / 700));
  const r = await leitorDeBitmap(bytes).converterParaCmyk(bytes, { pako, passo, nivel: 1, pausa: esperarTela });
  const juntar = (lista) => {
    const tot = lista.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(tot);
    let o = 0;
    lista.forEach((p) => { out.set(p, o); o += p.length; });
    return out;
  };
  const cmyk = pako.inflate(juntar(r.cmykZ));
  const masc = r.mascaraZ ? pako.inflate(juntar(r.mascaraZ)) : null;
  // TIFF CMYK: tinta → tela pelo perfil (o embutido no arquivo ou o das
  // Configurações), como o Corel mostra. Sem perfil, a conta simples (que
  // deixa roxos azulados demais).
  let rgb = null;
  if (leitorDeBitmap(bytes) !== PngStream && info.cmyk) {
    try {
      let perfil = TiffStream.perfilEmbutido(bytes);
      if (!perfil && perfilCmyk && perfilCmyk.partes) perfil = await baixarArquivoDrive(driveScriptUrl, perfilCmyk.partes);
      if (perfil) rgb = CorIcc.cmykParaRgb(await CorIcc.carregar(), new Uint8Array(perfil), cmyk);
    } catch (e) {
      console.warn("Miniatura sem perfil de cor:", e);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = r.largura;
  canvas.height = r.altura;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(r.largura, r.altura);
  const bl = Math.ceil(r.largura / 8);
  for (let y = 0; y < r.altura; y++) {
    for (let x = 0; x < r.largura; x++) {
      const i = y * r.largura + x;
      if (rgb) {
        img.data[i * 4] = rgb[i * 3]; img.data[i * 4 + 1] = rgb[i * 3 + 1]; img.data[i * 4 + 2] = rgb[i * 3 + 2];
      } else {
        const max = 255 - cmyk[i * 4 + 3];
        img.data[i * 4] = max - (cmyk[i * 4] * max) / 255;
        img.data[i * 4 + 1] = max - (cmyk[i * 4 + 1] * max) / 255;
        img.data[i * 4 + 2] = max - (cmyk[i * 4 + 2] * max) / 255;
      }
      img.data[i * 4 + 3] = masc && (masc[y * bl + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

// `arquivo`: já escolhido (arrastar e soltar); sem ele, abre o seletor.
// Envia um PNG de produção (600 dpi) ao Drive, com a miniatura para a tela.
// Devolve os dados a gravar, ou null se cancelado. `marcar(texto)` mostra o
// andamento.
// Aceita TIFF (de preferência CMYK: a cor sai exata) ou PNG.
async function enviarPngProducao(file, pref, marcar, pecaId) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const leitor = leitorDeBitmap(bytes);
  const tiff = leitor !== PngStream;
  const info = leitor.lerCabecalho(bytes); // valida (formato aceito)
  const tipo = tiff ? "TIFF" : "PNG";
  if (tiff && !info.cmyk &&
      !confirm("Este TIFF não está em CMYK: as cores serão convertidas pela fórmula simples (como no PNG). Para a cor exata, exporte o TIFF em CMYK. Enviar mesmo assim?")) return null;
  // Arte de peça: a resolução que importa é a real no maior tamanho.
  const rp = pecaId ? resumoPpi({ larguraPx: info.largura, alturaPx: info.altura, dpi: info.dpi || 600 }, pecaId) : null;
  if (rp && rp.nivel &&
      !confirm(`Esta arte fica com ${rp.pior.ppi} ppi no tamanho ${rp.pior.tam} (${rp.texto}) — ${rp.nivel === "ruim" ? "baixo demais" : "abaixo de " + PPI_BOM + " ppi"} para impressão. Enviar mesmo assim?`)) return null;
  if (!rp && info.dpi && info.dpi < 300 &&
      !confirm(`Este ${tipo} está em ${info.dpi} dpi. O tamanho real na peça é calculado pelo dpi do arquivo. Enviar mesmo assim?`)) return null;
  marcar("enviando 0%…");
  const env = await enviarArquivoDrive(driveScriptUrl, file, pref,
    (f) => marcar(`enviando ${Math.round(f * 100)}%…`));
  marcar("gerando miniatura…");
  let previaUrl = "";
  try {
    const mini = await miniaturaDaArte(bytes, info);
    previaUrl = (await enviarArquivoDrive(driveScriptUrl,
      new File([mini], file.name.replace(/\.(png|tiff?)$/i, "") + "-mini.png", { type: "image/png" }), pref + "-mini")).url;
  } catch (e) {
    console.warn("Miniatura não gerada:", e);
  }
  return {
    partes: env.partes, nomeArquivo: file.name,
    larguraPx: info.largura, alturaPx: info.altura, dpi: info.dpi || 600, ...(info.dpi ? {} : { semDpi: true }), previaUrl,
    ...(tiff ? { tipoArquivo: "tiff", cmyk: !!info.cmyk } : { tipoArquivo: "png" })
  };
}

async function enviarArquivoProducao(timeId, slot, versao, arquivo) {
  if (!exigirDriveProducao()) return;
  const accept = slot === "brasao" ? ".eps,.ps,application/postscript"
    : slot === "fonte" ? ".ttf,.otf,font/ttf,font/otf" : ".png,.tif,.tiff,image/png,image/tiff";
  const file = arquivo || await escolherArquivos(accept);
  if (!file) return;
  // Arquivo solto do tipo errado: avisa antes de tentar enviar.
  const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1] || "";
  const esperado = slot === "brasao" ? ["eps", "ps"] : slot === "fonte" ? ["ttf", "otf"] : ["tif", "tiff", "png"];
  if (!esperado.includes(ext.toLowerCase())) {
    alert(`Este espaço aceita ${esperado.map((e) => "." + e).join(" ou ")} — o arquivo "${file.name}" não é desse tipo.`);
    return;
  }
  const pref = `${slugify(estadoTimes[timeId].time.nome) || timeId}${versao ? "-" + versao : ""}-${slot.replace(":", "-")}`;
  const marcar = (texto) => marcarEnvio(timeId, slot, texto, versao);
  try {
    let dados;
    if (slot === "brasao") {
      marcar("enviando…");
      dados = await enviarEpsComPrevia(file, pref, 600);
      if (dados.semPrevia) alert("O brasão foi enviado, mas a prévia não pôde ser desenhada. Ele aparece como uma caixa no editor.");
    } else if (slot === "fonte") {
      marcar("enviando…");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opentype = await carregarLib("opentype");
      opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); // valida
      const env = await enviarArquivoDrive(driveScriptUrl, file, pref);
      guardarArquivoDriveNoCache(env.partes, bytes);
      dados = { partes: env.partes, nome: file.name.replace(/\.(ttf|otf)$/i, "") };
    } else {
      dados = await enviarPngProducao(file, pref, marcar, slot.startsWith("arte:") ? slot.slice(5) : null);
      if (!dados) return;
    }
    const prod = limparParaFirestore(producaoDoTime(estadoTimes[timeId].time));
    const alvo = alvoDaVersao(prod, versao);
    if (slot === "brasao") alvo.brasao = dados;
    else if (slot === "fonte") alvo.fonte = dados;
    else if (slot === "detalhe") alvo.detalheManga = dados;
    else if (slot === "detalhe:dir") alvo.detalheMangaDir = dados;
    else {
      alvo.pecas = alvo.pecas || {};
      alvo.pecas[slot.slice(5)] = dados;
    }
    await gravarProducaoTime(timeId, prod);
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível enviar o arquivo.");
  } finally {
    avisoProducao("");
    marcar("");
  }
}

// ============================================================
// PRÉVIA DA ARTE DO TIME (time aberto → Arquivos de produção)
// ============================================================
// Monta, com os arquivos enviados e o layout (aba Artes), como a camiseta
// está ficando — sem gerar EPS nenhum:
//   • Arte (sem simulação): cada peça plana, no molde de corte do tamanho
//     escolhido, com o brasão e o nome/número de teste;
//   • Mockup: as peças vestidas numa camiseta (frente e costas).
// É só desenho na tela (SVG com as miniaturas do Drive); a folha de verdade
// continua saindo na aba Produção.

const previaTime = { modo: "arte", tam: "", vista: "cena" };
const amostraPrevia = { nomeCamiseta: "JOÃO PEDRO", nome: "João Pedro Silva", numero: "10" };

// Tamanhos com molde em alguma peça, na ordem da tabela de tamanhos.
function tamanhosDaPrevia() {
  return TODOS_TAMANHOS.filter((t) =>
    PECAS_PRODUCAO.some((p) => moldesConfig.pecas[p.id] && moldesConfig.pecas[p.id][t]));
}

function tamanhoDaPrevia() {
  const tams = tamanhosDaPrevia();
  if (previaTime.tam && tams.includes(previaTime.tam)) return previaTime.tam;
  if (tams.includes(moldesConfig.tamanhoBase)) return moldesConfig.tamanhoBase;
  return tams[0] || "";
}

// Uma peça como SVG, em milímetros: { w, h, svg, temArte }. null quando a
// peça não tem nem molde nem arte (não há o que mostrar).
// `semRecorte`: sem o recorte no formato do molde (o mockup usa a peça
// inteira; quem dá o formato é a foto). `soArte`: só a arte, sem brasão,
// logo, detalhe, nome e número (fundo das bordas no mockup); "elementos":
// só eles, sem a arte (a caixa própria das regiões do mockup).
// Espessura da faca (linha de corte), toda por fora do molde — igual à folha.
const FACA_MM = 3;

function pecaEmSvg(time, timeId, pecaId, tam, amostra, comMolde, semRecorte, soArte) {
  const prod = producaoDoTime(time);
  const virtual = !!EPS.PECAS_VIRTUAIS[pecaId];
  const ad = virtual ? null : EPS.arteDaPeca(prod, pecaId);
  const arte = ad && ad.arte;
  const moldes = virtual ? {} : moldesConfig.pecas[pecaId] || {};
  const molde = tam ? moldeDaPecaNoTam(pecaId, tam) : null;
  const mb = moldes[moldesConfig.tamanhoBase];
  amostra = amostraComTam(amostra, tam, time);

  let dim;
  let base;
  if (molde && molde.bbox) {
    dim = EPS.tamanhoMmDoBbox(molde.bbox);
    base = mb && mb.bbox ? EPS.tamanhoMmDoBbox(mb.bbox) : dim;
  } else if (arte && arte.larguraPx) {
    const dpi = arte.dpi > 0 ? arte.dpi : 600;
    dim = { w: (arte.larguraPx / dpi) * 25.4, h: (arte.alturaPx / dpi) * 25.4 };
    base = dim;
  } else {
    return null;
  }

  const n = (v) => Number(v).toFixed(2);
  const partes = [];
  // Recorte no formato do molde (a arte, o brasão, o logo e os textos).
  const idClip = "pc" + Math.random().toString(36).slice(2, 8);
  const recorte = !semRecorte && molde && molde.contorno ? molde.contorno : "";
  // Reforço de ombro e etiqueta: fundo de cor sólida.
  if (virtual) {
    const fundo = pecaId === "reforcoOmbro"
      ? prod.reforcoCmyk || moldesConfig.reforcoCmyk || [0, 0, 0, 0]
      : (layoutConfig.pecas.etiquetaTam || {}).fundoCmyk || [0, 0, 0, 0];
    partes.push(`<rect x="0" y="0" width="${n(dim.w)}" height="${n(dim.h)}" fill="${cmykParaCss(fundo)}" />`);
  }
  // Cor base da camiseta (lisa): a peça inteira pintada, por baixo da arte.
  const corBase = virtual ? null : EPS.corBaseDaPeca(prod, pecaId);
  if (corBase && soArte !== "elementos") {
    partes.push(`<rect x="-5" y="-5" width="${n(dim.w + 10)}" height="${n(dim.h + 10)}" fill="${cmykParaCss(corBase)}" />`);
  }
  if (arte && arte.previaUrl && soArte !== "elementos") {
    const c = EPS.caixaArte(arte, base, dim, sangriaDaPrevia());
    partes.push(`<image href="${escAttr(urlPreviaGrande(arte.previaUrl))}" x="${n(c.x)}" y="${n(c.y)}" ` +
      `width="${n(c.w)}" height="${n(c.h)}" preserveAspectRatio="none" />`);
  }

  const fonte = fonteProntaDoTime(time);
  const elementos = EPS.elementosDaPecaNoTime(layoutDoTime(time), prod, pecaId);
  (soArte === true ? [] : elementos).forEach((elGeral) => {
    const ajTime = ajusteDaProducao(prod, pecaId, elGeral.id);
    const el = EPS.elementoDoTime(elGeral, ajTime);
    if (!el) return; // oculto neste time
    const c = EPS.caixaEfetiva(el, tam, base, dim, ajTime);
    if (ehCaixaImagem(el)) {
      const url = imagemDaCaixa(el, prod, pecaId);
      if (url) {
        partes.push(`<image href="${escAttr(urlPreviaGrande(url))}" x="${n(c.x)}" y="${n(c.y)}" ` +
          `width="${n(c.w)}" height="${n(c.h)}" preserveAspectRatio="${EPS.imagemLivre(el) ? "none" : "xMidYMid meet"}"${transformSvgDoElemento(el, c)} />`);
      } else if (comMolde) {
        partes.push(`<rect x="${n(c.x)}" y="${n(c.y)}" width="${n(c.w)}" height="${n(c.h)}" class="previa-caixa" />`);
      }
      return;
    }
    if (el.tipo === "forma") {
      partes.push(`<g transform="translate(${n(c.x)} ${n(c.y)})">${svgDaForma(el, c, 1)}</g>`);
      return;
    }
    if (fonte) {
      const l = EPS.textoDoElemento(fonte, EPS.textoDoCampo(el, amostra), { w: c.w, h: c.h }, el);
      if (!l.comandos.length) return;
      partes.push(`<g transform="translate(${n(c.x)} ${n(c.y)})">${svgDoTexto(l.comandos, el, 1)}</g>`);
    } else if (comMolde) {
      // Sem a fonte (ainda carregando ou não enviada): a caixa-limite tracejada.
      partes.push(`<rect x="${n(c.x)}" y="${n(c.y)}" width="${n(c.w)}" height="${n(c.h)}" class="previa-caixa" />`);
    }
  });

  // Marcador da costureira (só na prévia "Arte", como vai sair na folha).
  // Mesma fonte própria da folha; enquanto não carrega, desenha de novo depois.
  if (comMolde && !fonteMarcadorPronta && !promessaFonteMarcador) {
    fonteDoMarcador().then(() => { if (typeof renderizarTimesAdmin === "function") renderizarTimesAdmin(); }).catch(() => {});
  }
  const fonteMarc = fonteMarcadorPronta || fonte;
  if (comMolde && fonteMarc && tam && molde && pecaId !== "etiquetaTam") {
    const cmds = EPS.marcadorDaPeca(fonteMarc, EPS.textoDoMarcador(time.nome, tam, nomePecaProducao(pecaId)), dim.w, dim.h, pecaId === "gola",
      molde.contorno ? EPS.comandosDoContorno(molde.contorno) : null);
    if (cmds.length) {
      partes.push(`<path d="${caminhoSvg(cmds, 1)}" fill="#000" stroke="#fff" stroke-width="0.5" stroke-linejoin="round" paint-order="stroke" />`);
    }
  }
  let svg = recorte
    ? `<clipPath id="${idClip}"><path d="${escAttr(recorte)}" /></clipPath><g clip-path="url(#${idClip})">${partes.join("")}</g>`
    : partes.join("");
  // Linha de corte por cima: do contorno (a prévia do EPS pode ter fundo
  // branco e taparia a arte); sem contorno, a prévia do molde.
  // A faca tem 3 mm, toda por fora do contorno (como na folha): traço de
  // 3 mm sobre o contorno deslocado 1,5 mm para fora.
  let margem = 0;
  if (comMolde && molde && molde.contorno) {
    margem = FACA_MM + 1; // os cantos da faca passam um pouco dos 3 mm
    const faca = EPS.deslocarContorno(EPS.comandosDoContorno(molde.contorno), FACA_MM / 2);
    svg += `<path d="${caminhoSvg(faca, 1)}" fill="none" stroke="#111" stroke-width="${FACA_MM}" stroke-linejoin="round" />`;
  } else if (comMolde && molde && molde.previaUrl) {
    svg += `<image href="${escAttr(urlPreviaGrande(molde.previaUrl))}" x="0" y="0" ` +
      `width="${n(dim.w)}" height="${n(dim.h)}" preserveAspectRatio="none" />`;
  }
  return { w: dim.w, h: dim.h, svg, contorno: recorte, temArte: !!arte || !!corBase || virtual, margem };
}

// ---------------- Mockup nas fotos base (js/mockup.js) ----------------

// As miniaturas do Drive entram na peça como data: URL — o navegador não
// carrega imagens de fora dentro de um SVG desenhado no canvas, e assim o
// mockup pode ser baixado em PNG.
const dataUrlsDrive = {};
const bytesDrive = {};
function bytesDoDrive(id) {
  if (!bytesDrive[id]) {
    bytesDrive[id] = baixarArquivoDrive(driveScriptUrl, id).catch((e) => {
      delete bytesDrive[id];
      throw e;
    });
  }
  return bytesDrive[id];
}

// `limite` (px no lado maior): a miniatura (2000 px) vai reduzida para o
// tamanho em que a peça é desenhada no mockup — decodificar o SVG da peça
// com a imagem inteira embutida era o passo mais lento da montagem.
function dataUrlDoDrive(url, limite) {
  const m = /[?&]id=([^&"]+)/.exec(url);
  if (!m || !driveScriptUrl) return Promise.resolve(url);
  const id = m[1];
  const chave = limite ? id + "@" + limite : id;
  if (!dataUrlsDrive[chave]) {
    dataUrlsDrive[chave] = (limite ? reduzirImagemDrive(id, url, limite) : bytesDoDrive(id).then((bytes) => {
      let bin = "";
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      return "data:image/png;base64," + btoa(bin);
    })).catch((e) => {
      delete dataUrlsDrive[chave];
      throw e;
    });
  }
  return dataUrlsDrive[chave];
}

async function reduzirImagemDrive(id, url, limite) {
  if (typeof createImageBitmap !== "function") return dataUrlDoDrive(url);
  const bytes = await bytesDoDrive(id);
  let bmp;
  try {
    bmp = await createImageBitmap(new Blob([bytes]));
  } catch (e) {
    return dataUrlDoDrive(url);
  }
  const k = limite / Math.max(bmp.width, bmp.height);
  if (k >= 0.9) {
    bmp.close && bmp.close();
    return dataUrlDoDrive(url);
  }
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  // WebP com alfa (onde o navegador não gera WebP, sai PNG).
  return c.toDataURL("image/webp", 0.92);
}

async function embutirImagens(svg, limite) {
  const hrefs = [...new Set([...svg.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
  const dados = await Promise.all(hrefs.map((h) => {
    const url = h.replace(/&amp;/g, "&");
    return dataUrlDoDrive(url, limite).catch(() => url);
  }));
  let saida = svg;
  hrefs.forEach((h, i) => { saida = saida.split(`href="${h}"`).join(`href="${dados[i]}"`); });
  return saida;
}

// Peça plana (SVG em mm) → canvas com `pxMax` no lado maior. `reduzir`: as
// imagens embutidas vão no tamanho do canvas (mockup), não na miniatura cheia.
async function pecaEmCanvas(p, pxMax, reduzir) {
  const k = pxMax / Math.max(p.w, p.h);
  const W = Math.max(1, Math.round(p.w * k)), H = Math.max(1, Math.round(p.h * k));
  const limite = reduzir ? Math.max(768, Math.round(pxMax * 1.25)) : 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${p.w.toFixed(2)} ${p.h.toFixed(2)}" preserveAspectRatio="none">${await embutirImagens(p.svg, limite)}</svg>`;
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  c.getContext("2d").drawImage(img, 0, 0, W, H);
  return c;
}

// Cor média (css) do que está desenhado no canvas — para a faixa da gola.
function corMedia(canvas) {
  try {
    const d = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3] < 128) continue;
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
    return n ? `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})` : "";
  } catch (e) {
    return "";
  }
}

// Todas as peças do time prontas para o mockup: { pecaId: { canvas, cor } }.
// As peças são montadas em paralelo. As camadas extras do mockup em foto
// (`fundo` = só a arte, `elementos` = só nome/número/brasão) só são montadas
// se o mockup em foto for usado (sem WebGL): `await pecas.prepararFoto()`.
async function pecasParaMockup(time, timeId, tam, amostra) {
  const saida = {};
  // Nome e número precisam da fonte do time já carregada.
  const f = producaoDoTime(time).fonte;
  if (f && f.partes) {
    const fonte = await obterFonte(f.partes).catch(() => null);
    if (fonte) fontesProntas[chaveArquivoDrive(f.partes)] = fonte;
  }
  const extras = [];
  const ids = ["frente", "costas", "mangaEsq", "mangaDir", "gola"];
  const prontas = await Promise.all(ids.map(async (id) => {
    const p = pecaEmSvg(time, timeId, id, tam, amostra, false, true);
    if (!p || !p.svg) return null;
    const px = id === "frente" || id === "costas" ? 900 : id === "gola" ? 1400 : 520;
    const canvas = await pecaEmCanvas(p, px, true);
    const peca = { canvas, fundo: null, elementos: null, cor: id === "gola" ? corMedia(canvas) : "" };
    if (id !== "gola") {
      extras.push(async () => {
        // Só a arte (sem nome/número/brasão), para preencher as bordas das
        // regiões com caixa própria no mockup sem duplicar os textos.
        const soArte = pecaEmSvg(time, timeId, id, tam, amostra, false, true, true);
        // Só os elementos (fundo transparente), para as regiões com caixa própria.
        const soElem = id === "frente" || id === "costas" ? pecaEmSvg(time, timeId, id, tam, amostra, false, true, "elementos") : null;
        const [fundo, elementos] = await Promise.all([
          soArte && soArte.svg ? pecaEmCanvas(soArte, px, true) : null,
          soElem && soElem.svg ? pecaEmCanvas(soElem, px, true) : null
        ]);
        peca.fundo = fundo;
        peca.elementos = elementos;
      });
    }
    return [id, peca];
  }));
  prontas.forEach((x) => { if (x) saida[x[0]] = x[1]; });
  // Modelo 3D da camiseta (gola V, careca ou oversize), escolhido no editor,
  // nas proporções da faca cadastrada (frente e manga, no tamanho mostrado).
  saida.modelo = producaoDoTime(time).modelo3d || "";
  const medida = (id) => {
    const mo = (tam && moldeDaPecaNoTam(id, tam)) || (moldesConfig.pecas[id] || {})[moldesConfig.tamanhoBase];
    return mo && mo.bbox ? EPS.tamanhoMmDoBbox(mo.bbox) : null;
  };
  const fr = medida("frente"), mg = medida("mangaDir") || medida("mangaEsq");
  if (fr) saida.molde = { frente: { w: fr.w, h: fr.h }, manga: mg ? { w: mg.w, h: mg.h } : null };
  let foto = null;
  Object.defineProperty(saida, "prepararFoto", {
    enumerable: false,
    value: () => foto || (foto = Promise.all(extras.map((g) => g())))
  });
  return saida;
}

// Cache da prévia do admin: trocar a vista, abrir o "Girar 3D" ou redesenhar
// a tela do time sem mudar nada não monta as peças (nem o mockup) de novo.
const cacheMockupPrevia = new Map(); // chave → { pecas: Promise, vistas: { vista: Promise<canvas> } }
const hashesPorObjeto = new WeakMap();
function hashDoObjeto(o) {
  if (!o || typeof o !== "object") return String(o);
  if (!hashesPorObjeto.has(o)) hashesPorObjeto.set(o, hashTexto(jsonEstavel(o)));
  return hashesPorObjeto.get(o);
}

function entradaMockupPrevia(time, timeId, tam, amostra) {
  const chave = hashTexto(jsonEstavel({
    timeId, nome: time.nome || "", prod: producaoDoTime(time), layout: layoutDoTime(time), tam: tam || "", amostra,
    moldes: hashDoObjeto(moldesConfig), drive: !!driveScriptUrl
  }));
  let e = cacheMockupPrevia.get(chave);
  if (e) {
    cacheMockupPrevia.delete(chave);
    cacheMockupPrevia.set(chave, e); // mais recente por último
    return e;
  }
  e = { pecas: pecasParaMockup(time, timeId, tam, { ...amostra }), vistas: {} };
  e.pecas.catch(() => cacheMockupPrevia.delete(chave));
  cacheMockupPrevia.set(chave, e);
  while (cacheMockupPrevia.size > 4) cacheMockupPrevia.delete(cacheMockupPrevia.keys().next().value);
  return e;
}

function pecasDaPrevia(time, timeId, tam, amostra) {
  return entradaMockupPrevia(time, timeId, tam, amostra).pecas;
}

// Canvas do mockup da prévia (uma cópia: o do cache não vai para a tela).
async function mockupDaPrevia(time, timeId, tam, amostra, vista) {
  const e = entradaMockupPrevia(time, timeId, tam, amostra);
  if (!e.vistas[vista]) {
    e.vistas[vista] = e.pecas.then((pecas) => renderizarMockup(vista, pecas));
    e.vistas[vista].catch(() => { delete e.vistas[vista]; });
  }
  const origem = await e.vistas[vista];
  const c = document.createElement("canvas");
  c.width = origem.width;
  c.height = origem.height;
  c.getContext("2d").drawImage(origem, 0, 0);
  return c;
}

// ---------------- Prévia para o cliente ----------------
// Quando o time não tem simulação/arte postadas à mão (imagemUrl/arteUrl),
// a página do pedido mostra imagens montadas daqui: mockups Cena, Frente e
// Costas + a arte plana, com "NOME" e "00" de amostra. São PNGs no Drive,
// gravados em time.previaCliente — o cliente só vê as imagens prontas.

const AMOSTRA_CLIENTE = { nomeCamiseta: "NOME", nome: "NOME", numero: "00" };
const previaClienteEstado = {}; // timeId → { gerando, deNovo, erro, timer }

function timeTemImagemPostada(time) {
  return !!(time && (time.imagemUrl || time.arteUrl));
}

function timeTemArteDeProducao(time) {
  const prod = producaoDoTime(time);
  const pecas = prod.pecas || {};
  return !!(pecas.frente || pecas.costas || temCorBase(prod));
}

// Arte plana (sem simulação): as peças recortadas no molde, arrumadas como
// na prévia "Arte" (gola, mangas, frente e costas), em fundo branco.
// `op`: { amostra, extras: true = também reforço de ombro e etiqueta, comMolde }.
async function arteDoClienteEmCanvas(time, timeId, tam, op) {
  const o = op || {};
  const ids = [["gola"], ["mangaEsq", "mangaDir"], ["frente", "costas"]];
  if (o.extras) ids.push(pecasVirtuaisDoTime(time));
  const linhas = ids
    .map((l) => l.map((id) => {
      const p = pecaEmSvg(time, timeId, id, tam, o.amostra || AMOSTRA_CLIENTE, !!o.comMolde, false);
      return p && { ...p, contornar: !!EPS.PECAS_VIRTUAIS[id] };
    }).filter((p) => p && p.svg))
    .filter((l) => l.length);
  if (!linhas.length) return null;
  const GAP = 20; // mm
  const larguraMm = Math.max(...linhas.map((l) => l.reduce((t, p) => t + p.w, 0) + GAP * (l.length + 1)));
  const alturaMm = linhas.reduce((t, l) => t + Math.max(...l.map((p) => p.h)), 0) + GAP * (linhas.length + 1);
  const k = Math.min(3, 2000 / larguraMm); // px por mm
  const c = document.createElement("canvas");
  c.width = Math.round(larguraMm * k);
  c.height = Math.round(alturaMm * k);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  let y = GAP;
  for (const l of linhas) {
    const alt = Math.max(...l.map((p) => p.h));
    const larg = l.reduce((t, p) => t + p.w, 0) + GAP * (l.length - 1);
    let x = (larguraMm - larg) / 2;
    for (const p of l) {
      const pc = await pecaEmCanvas(p, Math.max(p.w, p.h) * k);
      ctx.drawImage(pc, x * k, (y + (alt - p.h) / 2) * k, p.w * k, p.h * k);
      // Reforço e etiqueta (retângulos, às vezes brancos): um contorno fino.
      if (p.contornar) {
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = Math.max(1, k * 0.6);
        ctx.strokeRect(x * k, (y + (alt - p.h) / 2) * k, p.w * k, p.h * k);
      }
      x += p.w + GAP;
    }
    y += alt + GAP;
  }
  return c;
}

// ---------------- Mockup 3D (js/mockup3d.js) ----------------
// Carregado só quando é usado (three.js ~600 KB + os modelos). Sem WebGL
// ou com erro, o mockup em foto (js/mockup.js) continua valendo.
const VERSAO_MOCKUP3D = "20261208g";
let promessaMockup3D = null;
function obterMockup3D() {
  if (window.Mockup3D) return Promise.resolve(window.Mockup3D);
  if (!promessaMockup3D) {
    promessaMockup3D = import(new URL("js/mockup3d.js?v=" + VERSAO_MOCKUP3D, document.baseURI).href)
      .then((m) => m.default)
      .catch((e) => { promessaMockup3D = null; throw e; });
  }
  return promessaMockup3D;
}

async function renderizarMockup(vista, pecas) {
  try {
    const M = await obterMockup3D();
    if (M.suportado()) return await M.renderizar(vista, pecas);
  } catch (e) {
    console.warn("Mockup 3D indisponível; usando o mockup em foto.", e);
  }
  if (pecas.prepararFoto) await pecas.prepararFoto();
  return Mockup.renderizar(vista, pecas);
}

function canvasEmJpeg(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Não foi possível gerar a imagem."))), "image/jpeg", 0.88));
}

function canvasEmPng(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Não foi possível gerar a imagem."))), "image/png"));
}

// Monta e publica a prévia do cliente. Uma geração por time de cada vez; um
// pedido no meio faz rodar de novo no fim (com os dados mais novos).
// Etiqueta com o nome da versão ("GOLEIRO", "ENSINO MÉDIO"…) gravada na
// imagem (canto de cima, à esquerda).
function carimbarVersao(canvas, nome) {
  const ctx = canvas.getContext("2d");
  const esc = canvas.width / 1024;
  const txt = String(nome || "").toUpperCase();
  ctx.save();
  ctx.font = `800 ${Math.round(38 * esc)}px "Segoe UI", Arial, sans-serif`;
  const w = ctx.measureText(txt).width + 44 * esc, h = 62 * esc, x = 28 * esc, y = 28 * esc, r = 14 * esc;
  ctx.fillStyle = "rgba(20, 83, 45, 0.92)";
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(txt, x + 22 * esc, y + h / 2 + 2 * esc);
  ctx.restore();
  return canvas;
}

// Imagens (Cena, Frente, Costas, Arte) e texturas 3D de uma versão do time
// (a oficial ou outra — `nomeVersao` carimba as imagens), enviadas ao Drive.
async function gerarPreviaVariante(timeV, timeId, tam, pref, nomeVersao) {
  const pecas = await pecasParaMockup(timeV, timeId, tam, AMOSTRA_CLIENTE);
  const saida = {};
  const imagens = ["cena", "frente", "costas"].map((vista) => async () => [vista, await renderizarMockup(vista, pecas)]);
  imagens.push(async () => ["arte", await arteDoClienteEmCanvas(timeV, timeId, tam)]);
  for (const gerar of imagens) {
    const [chave, canvas] = await gerar();
    if (!canvas) continue;
    if (nomeVersao) carimbarVersao(canvas, nomeVersao);
    // Os mockups (foto, fundo sem transparência) vão em JPEG: bem menores que
    // o PNG, sobem e abrem mais rápido na página do cliente. A arte plana
    // continua em PNG (traços nítidos).
    const arquivo = chave === "arte"
      ? new File([await canvasEmPng(canvas)], chave + ".png", { type: "image/png" })
      : new File([await canvasEmJpeg(canvas)], chave + ".jpg", { type: "image/jpeg" });
    const env = await enviarArquivoDrive(driveScriptUrl, arquivo, pref);
    saida[chave] = urlPreviaGrande(env.url);
  }
  // Texturas das peças para o "Ver em 3D" da página do cliente.
  const texturas = { gola: (pecas.gola && pecas.gola.cor) || "" };
  // Medidas da faca: o 3D do cliente sai nas mesmas proporções.
  if (pecas.molde) texturas.molde = pecas.molde;
  for (const id of ["frente", "costas", "mangaEsq", "mangaDir", "gola"]) {
    if (!pecas[id] || !pecas[id].canvas) continue;
    const blob = await canvasEmJpeg(pecas[id].canvas);
    const fileId = (await enviarArquivoDrive(driveScriptUrl, new File([blob], "textura-" + id + ".jpg", { type: "image/jpeg" }), pref)).fileId;
    // A gola guarda a cor (média) em `gola`; a estampa dela vai em `golaArte`.
    texturas[id === "gola" ? "golaArte" : id] = fileId;
  }
  saida.texturas = texturas;
  return saida;
}

// Impressão digital do que entra na prévia de uma versão (arquivos, cor,
// elementos, ajustes, layout, moldes): igual à da prévia publicada, as
// imagens dela continuam valendo e não são montadas e enviadas de novo.
// Antes, qualquer mudança refazia a oficial e TODAS as versões (3 mockups,
// a arte e 4 texturas cada, tudo enviado ao Drive), o que deixava lenta a
// montagem de uma versão nova (sem brasão, sem nome, cor base…).
function jsonEstavel(v) {
  if (Array.isArray(v)) return "[" + v.map(jsonEstavel).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined)
      .map((k) => JSON.stringify(k) + ":" + jsonEstavel(v[k])).join(",") + "}";
  }
  return JSON.stringify(v === undefined ? null : v);
}

function hashTexto(t) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

function assinaturaPreviaVariante(timeV, tam, nomeVersao, baseComum) {
  const prod = { ...producaoDoTime(timeV) };
  delete prod.versoes; // as outras versões não mudam esta
  delete prod.goleiro;
  return hashTexto(jsonEstavel({ prod, layout: layoutDoTime(timeV), tam, nomeVersao: nomeVersao || "", base: baseComum }));
}

async function publicarPreviaCliente(timeId, opcoes) {
  const auto = !!(opcoes && opcoes.automatico);
  const est = previaClienteEstado[timeId] = previaClienteEstado[timeId] || {};
  if (est.gerando) { est.deNovo = true; return; }
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!time) return;
  if (!driveScriptUrl) {
    if (!auto) exigirDriveProducao();
    return;
  }
  if (!timeTemArteDeProducao(time)) {
    if (!auto) alert("Envie ao menos a arte da frente ou das costas do time para montar a prévia.");
    return;
  }
  est.gerando = true;
  est.erro = "";
  atualizarStatusPreviaCliente(timeId);
  try {
    const tam = moldesConfig.tamanhoBase || tamanhoDaPrevia();
    const pref = `${slugify(time.nome) || timeId}-previa-cliente`;
    // O que vale para todas as versões (moldes, versão do mockup 3D).
    const baseComum = hashTexto(jsonEstavel({ moldes: moldesConfig, m3d: VERSAO_MOCKUP3D }));
    // Publicação automática: o que não mudou desde a última prévia é
    // reaproveitado. O botão "Publicar" refaz tudo.
    const anterior = auto ? time.previaCliente : null;
    const versoesAnteriores = versoesDaPreviaCliente(anterior);
    const assOficial = assinaturaPreviaVariante(time, tam, "", baseComum);
    const oficial = anterior && anterior.assinatura === assOficial && anterior.cena
      ? (({ versoes: _v, goleiro: _g, geradaEmMs: _t, ...resto }) => resto)(anterior)
      : { ...(await gerarPreviaVariante(time, timeId, tam, pref, "")), assinatura: assOficial };
    const previa = { ...oficial, geradaEmMs: Date.now() };
    // Versões com arquivos/ajustes próprios (goleiro, uniformes…): as mesmas
    // imagens e o 3D, marcados com o nome da versão.
    const versoes = [];
    for (const v of versoesComArtePropria(time)) {
      const timeV = timeNaVariante(time, v.id);
      const ass = assinaturaPreviaVariante(timeV, tam, v.nome, baseComum);
      const igual = versoesAnteriores.find((x) => x.id === v.id && x.assinatura === ass && x.cena);
      versoes.push(igual ? { ...igual, nome: v.nome }
        : { id: v.id, nome: v.nome, ...(await gerarPreviaVariante(timeV, timeId, tam, `${pref}-${v.id}`, v.nome)), assinatura: ass });
    }
    if (versoes.length) previa.versoes = versoes;
    await colOrg(COL_TIMES).doc(timeId).update({ previaCliente: previa });
    if (estadoTimes[timeId]) estadoTimes[timeId].time.previaCliente = previa;
  } catch (e) {
    console.error("Prévia do cliente:", e);
    est.erro = e.message || String(e);
    if (!auto) alert("Não foi possível publicar a prévia do cliente: " + est.erro);
  } finally {
    est.gerando = false;
    atualizarStatusPreviaCliente(timeId);
    if (est.deNovo) {
      est.deNovo = false;
      publicarPreviaCliente(timeId, { automatico: true });
    }
  }
}

// Automático: depois de mudar os arquivos/ajustes do time, se ele não tem
// imagens postadas à mão. Espera alguns segundos para juntar vários envios.
function agendarPreviaCliente(timeId) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!time || timeTemImagemPostada(time) || !timeTemArteDeProducao(time) || !driveScriptUrl) return;
  const est = previaClienteEstado[timeId] = previaClienteEstado[timeId] || {};
  clearTimeout(est.timer);
  est.timer = setTimeout(() => publicarPreviaCliente(timeId, { automatico: true }), 5000);
}

function textoStatusPreviaCliente(timeId) {
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  const est = previaClienteEstado[timeId] || {};
  if (est.gerando) return "Gerando a prévia do cliente…";
  if (est.erro) return "A última prévia do cliente falhou: " + est.erro;
  const pc = time && time.previaCliente;
  const quando = pc && pc.geradaEmMs
    ? new Date(pc.geradaEmMs).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";
  if (timeTemImagemPostada(time)) {
    return "A página do cliente mostra a simulação/arte postadas" + (quando ? ` (a prévia montada de ${quando} fica guardada).` : ".");
  }
  return quando ? `Prévia do cliente publicada em ${quando}${versoesDaPreviaCliente(pc).length ? ` (com ${versoesDaPreviaCliente(pc).map((v) => v.nome).join(", ")})` : ""}.` : "A página do cliente ainda não tem prévia.";
}

function atualizarStatusPreviaCliente(timeId) {
  document.querySelectorAll(`[data-previa-cliente-status="${CSS.escape(timeId)}"]`).forEach((el) => {
    el.textContent = textoStatusPreviaCliente(timeId);
  });
  document.querySelectorAll(`[data-publicar-previa="${CSS.escape(timeId)}"]`).forEach((b) => {
    b.disabled = !!(previaClienteEstado[timeId] || {}).gerando;
  });
}

// Bloco completo da prévia: controles + desenho.
function criarPreviaArteTime(timeId, timeComum) {
  // Com o seletor numa versão, a prévia mostra a camiseta dela.
  const time = timeNaVariante(timeComum, versaoEditando(timeId));
  const wrap = document.createElement("div");
  wrap.className = "previa-arte";
  const tams = tamanhosDaPrevia();
  const tam = tamanhoDaPrevia();

  wrap.innerHTML = `
    <div class="previa-controles">
      <div class="segmentado" role="tablist" aria-label="Tipo de prévia">
        <button type="button" data-modo="arte" class="${previaTime.modo === "arte" ? "ativo" : ""}">Arte (sem simulação)</button>
        <button type="button" data-modo="mockup" class="${previaTime.modo === "mockup" ? "ativo" : ""}">Mockup na camiseta</button>
      </div>
      ${tams.length ? `<label>Tamanho <select data-previa="tam">${tams.map((t) =>
        `<option value="${escAttr(t)}"${t === tam ? " selected" : ""}>${escapeHtmlAdmin(t)}${t === moldesConfig.tamanhoBase ? " (base)" : ""}</option>`).join("")}</select></label>` : ""}
      <label>Apelido <input type="text" data-amostra="nomeCamiseta" value="${escAttr(amostraPrevia.nomeCamiseta)}" /></label>
      <label>Número <input type="text" data-amostra="numero" value="${escAttr(amostraPrevia.numero)}" class="input-curto" /></label>
      <div class="segmentado ${previaTime.modo === "mockup" ? "" : "oculto"}" data-so-mockup role="tablist" aria-label="Vista do mockup">
        <button type="button" data-vista="cena" class="${previaTime.vista === "cena" ? "ativo" : ""}">Cena</button>
        <button type="button" data-vista="frente" class="${previaTime.vista === "frente" ? "ativo" : ""}">Frente</button>
        <button type="button" data-vista="costas" class="${previaTime.vista === "costas" ? "ativo" : ""}">Costas</button>
      </div>
      <button type="button" class="secundario ${previaTime.modo === "mockup" ? "" : "oculto"}" data-so-mockup data-girar-3d>${icone("rotate-3d")} Girar 3D</button>
      <button type="button" class="secundario ${previaTime.modo === "mockup" ? "" : "oculto"}" data-so-mockup data-baixar-mockup>${icone("download")} Baixar PNG</button>
      <button type="button" class="secundario oculto" data-foto-3d title="Foto em alta da vista do 3D">${icone("camera")} Foto 3D</button>
      <button type="button" class="secundario oculto" data-video-3d title="Vídeo da camiseta girando (360°), para mandar ao cliente">${icone("video")} Vídeo 360°</button>
    </div>
    <div class="previa-area"></div>
    <p class="pix-ajuda previa-nota"></p>
    <div class="previa-cliente">
      <button type="button" class="secundario" data-publicar-previa="${escAttr(timeId)}">${icone("send")} Publicar prévia para o cliente</button>
      <span class="pix-ajuda" data-previa-cliente-status="${escAttr(timeId)}"></span>
    </div>
    <p class="pix-ajuda">Sem simulação/arte postadas, a página do pedido mostra os mockups (Cena, Frente, Costas) e a arte montados daqui, com "NOME" e "00" — atualizados sozinhos quando os arquivos do time mudam.</p>`;
  const btPublicar = wrap.querySelector("[data-publicar-previa]");
  btPublicar.onclick = () => publicarPreviaCliente(timeId);
  btPublicar.disabled = !!(previaClienteEstado[timeId] || {}).gerando;
  wrap.querySelector("[data-previa-cliente-status]").textContent = textoStatusPreviaCliente(timeId);

  const area = wrap.querySelector(".previa-area");
  const nota = wrap.querySelector(".previa-nota");
  // Adianta o three.js e o modelo 3D enquanto a tela está parada.
  if (!window.Mockup3D) {
    const adiantar = () => obterMockup3D().then((M) => M.preparar && M.preparar()).catch(() => {});
    if (typeof requestIdleCallback === "function") requestIdleCallback(adiantar, { timeout: 4000 });
    else setTimeout(adiantar, 1500);
  }
  let desenhoMockup = 0;   // descarta desenhos antigos quando algo muda no meio
  let ultimoMockup = null;
  let vivo3d = null;       // visualizador 3D aberto (girar)

  let esperandoFonte = false;
  const desenhar = () => {
    if (vivo3d) { vivo3d.destruir(); vivo3d = null; }
    wrap.querySelectorAll("[data-foto-3d], [data-video-3d]").forEach((b) => b.classList.add("oculto"));
    const tamAtual = tamanhoDaPrevia();
    const prod = producaoDoTime(time);
    // A fonte do time ainda não chegou: desenha de novo quando chegar.
    if (prod.fonte && prod.fonte.partes && !fonteProntaDoTime(time) && !esperandoFonte) {
      esperandoFonte = true;
      obterFonte(prod.fonte.partes).then(() => setTimeout(() => { esperandoFonte = false; desenhar(); }, 0))
        .catch(() => { esperandoFonte = false; });
    }
    const temArquivos = PECAS_PRODUCAO.some((p) => prod.pecas && prod.pecas[p.id]);
    const semFonte = prod.fonte ? "" : " Sem a fonte do time, o nome e o número aparecem só como caixas tracejadas.";

    if (previaTime.modo === "mockup") {
      if (!temArquivos && time.imagemUrl) {
        area.innerHTML = `<figure class="previa-imagem"><img src="${escAttr(time.imagemUrl)}" alt="Simulação enviada" /><figcaption>Simulação enviada (imagem da página do pedido)</figcaption></figure>`;
        nota.textContent = "Envie as artes das peças acima para ver o mockup montado com os arquivos de produção.";
        return;
      }
      const vez = ++desenhoMockup;
      area.innerHTML = '<div class="mockup-carregando">Montando o mockup…</div>';
      nota.textContent = "";
      mockupDaPrevia(time, timeId, tamAtual, amostraPrevia, previaTime.vista)
        .then((canvas) => {
          if (vez !== desenhoMockup) return;
          canvas.className = "mockup-canvas";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Mockup da camiseta de ${time.nome}`);
          area.innerHTML = "";
          area.appendChild(canvas);
          ultimoMockup = canvas;
          nota.textContent = temArquivos
            ? `Simulação em 3D, montada com as artes${tamAtual ? " do tamanho " + tamAtual : ""}. Use "Girar 3D" para ver de todos os lados.`
            : "Ainda sem as artes das peças: o mockup mostra só o nome e o número de teste.";
        })
        .catch((e) => {
          console.error(e);
          if (vez !== desenhoMockup) return;
          area.innerHTML = '<div class="vazio-lista"><p>Não foi possível montar o mockup.</p></div>';
          nota.textContent = e.message || "";
        });
      return;
    }

    const pecas = PECAS_PRODUCAO.concat(pecasVirtuaisDoTime(time).map((id) => ({ id, nome: nomePecaProducao(id) })))
      .map((p) => ({ p, s: pecaEmSvg(time, timeId, p.id, tamAtual, amostraPrevia, true) }))
      .filter((x) => x.s);
    if (pecas.length === 0) {
      area.innerHTML = time.arteUrl
        ? `<figure class="previa-imagem"><img src="${escAttr(time.arteUrl)}" alt="Arte enviada" /><figcaption>Arte enviada (imagem da página do pedido)</figcaption></figure>`
        : '<div class="vazio-lista"><p>Nada para mostrar ainda.</p><p class="pix-ajuda">Envie as artes das peças acima (e os moldes na aba Tamanhos) para ver a prévia.</p></div>';
      nota.textContent = "";
      return;
    }
    // Como a folha do molde: gola em cima, mangas no meio, frente e costas
    // embaixo — todas na MESMA escala (a manga do tamanho certo perto do corpo).
    const linhas = [["gola"], ["mangaEsq", "mangaDir", "detalheMangaEsq", "detalheMangaDir"], ["frente", "costas"], ["reforcoOmbro", "etiquetaTam"]]
      .map((ids) => pecas.filter(({ p }) => ids.includes(p.id)))
      .filter((l) => l.length);
    const larguraTela = Math.max(280, area.clientWidth || 800);
    const larguraLinha = Math.max(...linhas.map((l) => l.reduce((t, { s }) => t + s.w + 2 * s.margem, 0)));
    const alturaTotal = linhas.reduce((t, l) => t + Math.max(...l.map(({ s }) => s.h + 2 * s.margem)), 0);
    const k = Math.min((larguraTela - 60) / larguraLinha, 640 / alturaTotal);
    area.innerHTML = `<div class="previa-pecas previa-pecas-folha">${linhas.map((l) => `<div class="previa-linha">${l.map(({ p, s }) => `
      <figure class="previa-peca">
        <svg viewBox="${-s.margem} ${-s.margem} ${(s.w + 2 * s.margem).toFixed(2)} ${(s.h + 2 * s.margem).toFixed(2)}" style="width:${((s.w + 2 * s.margem) * k).toFixed(0)}px;height:${((s.h + 2 * s.margem) * k).toFixed(0)}px" role="img" aria-label="${escAttr(p.nome)}">${s.svg}</svg>
        <figcaption>${escapeHtmlAdmin(p.nome)}${s.temArte ? "" : ' <span class="badge pendente">sem arte</span>'}</figcaption>
      </figure>`).join("")}</div>`).join("")}</div>`;
    nota.textContent = (tamAtual
      ? `Peças no molde do tamanho ${tamAtual}, com o layout da aba Artes.`
      : "Sem moldes de corte: as artes aparecem no tamanho do arquivo.") + semFonte;
  };

  wrap.querySelectorAll("[data-modo]").forEach((b) => {
    b.onclick = () => {
      previaTime.modo = b.dataset.modo;
      wrap.querySelectorAll("[data-modo]").forEach((x) => x.classList.toggle("ativo", x === b));
      wrap.querySelectorAll("[data-so-mockup]").forEach((x) => x.classList.toggle("oculto", previaTime.modo !== "mockup"));
      desenhar();
    };
  });
  const selTam = wrap.querySelector('[data-previa="tam"]');
  if (selTam) selTam.onchange = () => { previaTime.tam = selTam.value; desenhar(); };
  wrap.querySelectorAll("[data-vista]").forEach((b) => {
    b.onclick = () => {
      previaTime.vista = b.dataset.vista;
      wrap.querySelectorAll("[data-vista]").forEach((x) => x.classList.toggle("ativo", x === b));
      desenhar();
    };
  });
  wrap.querySelector("[data-girar-3d]").onclick = async () => {
    const vez = ++desenhoMockup;
    if (vivo3d) { vivo3d.destruir(); vivo3d = null; }
    area.innerHTML = '<div class="mockup-carregando">Montando o 3D…</div>';
    try {
      const [M, pecas] = await Promise.all([obterMockup3D(), pecasDaPrevia(time, timeId, tamanhoDaPrevia(), amostraPrevia)]);
      if (vez !== desenhoMockup) return;
      if (!M.suportado()) throw new Error("Este navegador não tem WebGL.");
      area.innerHTML = '<div class="mockup-3d-vivo"></div>';
      vivo3d = await M.visualizador(area.firstChild, pecas);
      nota.textContent = "Arraste para girar; use a roda do mouse (ou dois dedos) para aproximar.";
      const btFoto = wrap.querySelector("[data-foto-3d]"), btVideo = wrap.querySelector("[data-video-3d]");
      btFoto.classList.remove("oculto");
      btVideo.classList.remove("oculto");
      M.ligarBotoesCaptura(btFoto, btVideo, () => vivo3d, "mockup-" + (slugify(time.nome) || "time"), (t) => { nota.textContent = t; });
    } catch (e) {
      console.error(e);
      area.innerHTML = '<div class="vazio-lista"><p>Não foi possível abrir o 3D.</p></div>';
      nota.textContent = e.message || "";
    }
  };
  wrap.querySelector("[data-baixar-mockup]").onclick = () => {
    if (!ultimoMockup) return;
    try {
      ultimoMockup.toBlob((blob) => {
        if (blob) baixarBlob(`mockup-${slugify(time.nome) || "time"}-${previaTime.vista}.png`, blob);
      }, "image/png");
    } catch (e) {
      alert("Não foi possível baixar o mockup: " + (e.message || e));
    }
  };
  wrap.querySelectorAll("[data-amostra]").forEach((inp) => {
    inp.oninput = () => { amostraPrevia[inp.dataset.amostra] = inp.value; desenhar(); };
  });

  desenhar();
  return wrap;
}

// ============================================================
// EDITOR DE LAYOUT (aba Artes)
// ============================================================

// O mesmo editor serve à aba Artes (#editorLayout, layout geral ou um time)
// e à aba "Editar arte" do pedido (travado naquele time). Só um desenha por
// vez: o do pedido quando está visível, senão o da aba Artes.
let elEditorLayout = document.getElementById("editorLayout");
let editorPedido = null;    // { container, timeId } da aba "Editar arte"
let editorTravado = false;  // desenhando no pedido?
let layoutModoArtes = "";   // o que a aba Artes estava editando
let layoutModo = "";        // "" = layout geral; timeId = ajuste daquele time
let layoutVersao = "";      // no pedido: a versão da camiseta aberta ("" = oficial)
let layoutAluno = "";       // no pedido: editando a arte de uma camiseta só (alunoId)
let layoutTimePrevia = "";  // time cuja arte/fonte aparece na prévia (modo geral)
let layoutPeca = "costas";
let layoutTam = "";
let layoutElSel = "";
let layoutArrastando = false;
let layoutZoom = 1;         // zoom do palco (1 = a peça inteira cabendo)
const amostraLayout = { nomeCamiseta: "JOÃO PEDRO", nome: "João Pedro Silva", numero: "10" };
// Abas do editor: as peças da camiseta e a etiqueta de tamanho (que não tem
// molde EPS: é um retângulo do tamanho definido na própria aba).
const PECAS_EDITOR = PECAS_PRODUCAO.concat([{ id: "etiquetaTam", nome: "Etiqueta" }]);

// Molde de uma peça num tamanho: o EPS da aba Tamanhos ou, no reforço de
// ombro e na etiqueta, o retângulo "virtual".
function moldeDaPecaNoTam(pecaId, tam) {
  if (EPS.PECAS_VIRTUAIS[pecaId]) return EPS.moldeVirtual(moldesConfig, layoutConfig, pecaId, tam);
  return (moldesConfig.pecas[pecaId] || {})[tam] || null;
}

// A amostra do editor com o tamanho e o nome do time (textos da etiqueta).
function amostraComTam(amostra, tam, time) {
  return { ...amostra, tamanho: tam || "", nomeTime: time ? time.nome : "TIME" };
}

// "Ajustar layout deste time": abre a aba "Editar arte" do pedido.
function abrirLayoutDoTime(timeId) {
  if (typeof abrirTimeAdmin === "function") abrirTimeAdmin(timeId, "editarArte");
}

// Chamado pela aba "Editar arte" do pedido: desenha o editor ali.
function montarEditorLayout(container, timeId) {
  container.dataset.editorLayout = "1";
  editorPedido = { container, timeId };
  desenharEditorLayout();
}

// O palco do pedido já montado para este time (para reaproveitar quando a
// tela do time é redesenhada).
function editorDoPedidoAberto(timeId) {
  const c = editorPedido && editorPedido.timeId === timeId && editorPedido.container;
  return c && c.querySelector("#layoutPalco") ? c : null;
}

function editorNoPedidoVisivel() {
  const c = editorPedido && editorPedido.container;
  return !!(c && c.isConnected && !c.closest(".oculto") && estadoTimes[editorPedido.timeId]);
}

// Escolhe onde o editor desenha (pedido ou aba Artes) e limpa o outro, para
// não haver dois palcos com os mesmos ids na página.
function escolherAlvoDoEditor() {
  const noPedido = editorNoPedidoVisivel();
  const alvo = noPedido ? editorPedido.container : document.getElementById("editorLayout");
  if (alvo !== elEditorLayout) {
    if (elEditorLayout && elEditorLayout.isConnected) elEditorLayout.innerHTML = "";
    elEditorLayout = alvo;
    htmlEditorAnterior = "";
  }
  if (noPedido) {
    if (!editorTravado) layoutModoArtes = layoutModo;
    layoutModo = editorPedido.timeId;
    layoutTimePrevia = editorPedido.timeId;
    layoutAluno = editandoIndividual(editorPedido.timeId);
    layoutVersao = layoutAluno ? "" : versaoEditando(editorPedido.timeId);
  } else {
    if (editorTravado) layoutModo = layoutModoArtes;
    layoutVersao = "";
    layoutAluno = "";
  }
  editorTravado = noPedido;
}

// Trocar de aba principal muda onde o editor aparece (aba Artes ou o
// pedido aberto): redesenha no lugar certo.
document.querySelectorAll(".aba").forEach((aba) =>
  aba.addEventListener("click", () => setTimeout(desenharEditorLayout, 0)));

// Times que aparecem nos seletores (com o filtro de cliente do topo).
function timesParaLayout() {
  return Object.entries(estadoTimes)
    .filter(([, e]) => !clienteFiltro || timesFiltrados().some(([id]) => estadoTimes[id] === e))
    .sort((a, b) => a[1].time.nome.localeCompare(b[1].time.nome, "pt-BR"));
}

// O editor mexe num nível: "" = layout geral; "c:<id>" = a arte de um
// cliente (só os times dele); o id de um time = aquele time (e, com o
// seletor numa versão, a camiseta daquela versão).
const PREFIXO_MODO_CLIENTE = "c:";

function modoCliente() {
  return layoutModo.startsWith(PREFIXO_MODO_CLIENTE) ? layoutModo.slice(PREFIXO_MODO_CLIENTE.length) : "";
}

function modoTime() {
  return layoutModo && !layoutModo.startsWith(PREFIXO_MODO_CLIENTE) ? layoutModo : "";
}

function nomeClienteArte(clienteId) {
  const c = typeof estadoClientes !== "undefined" && estadoClientes[clienteId];
  return c ? c.nome || c.id : clienteId;
}

// "neste time", "na versão “Goleiro”", "neste cliente" (textos do painel).
function ondeNoEditor() {
  if (modoCliente()) return "neste cliente";
  if (layoutAluno) return "nesta camiseta";
  return layoutVersao ? `na versão “${nomeVersaoDoTime(estadoTimes[modoTime()] && estadoTimes[modoTime()].time, layoutVersao)}”` : "neste time";
}

// "Arte do cliente": abre a aba Artes editando aquele cliente.
function abrirArteDoCliente(clienteId) {
  layoutModo = layoutModoArtes = PREFIXO_MODO_CLIENTE + clienteId;
  layoutElSel = "";
  const aba = document.querySelector('.aba[data-aba="artes"]');
  if (aba) aba.click();
  else desenharEditorLayout();
}

// Time cujos arquivos (arte, brasão, fonte) aparecem no palco: no modo time,
// o próprio time (na variante aberta); senão, o escolhido em "Prévia com a
// arte de" (no modo cliente, um time daquele cliente).
function timeDaPrevia() {
  const t = modoTime();
  const id = t || layoutTimePrevia;
  if (!id || !estadoTimes[id]) return null;
  if (t && layoutAluno) return timeDaCamiseta(estadoTimes[id].time, layoutAluno, versaoDoAlunoNoEditor());
  return timeNaVariante(estadoTimes[id].time, t ? layoutVersao : "");
}

// A versão da camiseta aberta no editor (a base dela é a daquela versão).
function versaoDoAlunoNoEditor() {
  return layoutAluno ? versaoDoAluno(alunoDoTime(modoTime(), layoutAluno)) : "";
}

// Elementos "de cima" da peça no editor (fora os extras do nível aberto):
// no time, o layout geral já com a arte do cliente dele; no cliente e no
// geral, o layout geral.
function elementosBaseNoEditor(pecaId) {
  const p = pecaId || layoutPeca;
  const t = modoTime();
  if (t && estadoTimes[t]) {
    const time = estadoTimes[t].time;
    const lay = layoutDoTime(time);
    // Numa camiseta só, os elementos do time (ou da versão) também vêm de cima.
    if (layoutAluno) return EPS.elementosDaPecaNoTime(lay, producaoBaseDaCamiseta(producaoDoTime(time), versaoDoAlunoNoEditor()), p);
    return (lay.pecas[p] && lay.pecas[p].elementos) || [];
  }
  return elementosDaPeca(p);
}

// Oculto no nível aberto? O ajuste dele decide; sem ele, vale o de cima
// (o cliente pode ter escondido um elemento do layout geral).
function ocultoNoEditor(el, aj) {
  return aj && "oculto" in aj ? !!aj.oculto : !!el.oculto;
}

// Abre o nível do editor para mudar e gravar: { prod (cópia editável),
// alvo (onde ficam layoutAjustes/elementosExtras), gravar() }.
// Lote: várias mudanças (ex.: mover 5 elementos selecionados) viram uma
// gravação só e um passo só de desfazer. Dentro do lote, abrirNivelEditor
// devolve sempre a mesma cópia e salvarLayout só marca; quem grava é o fim.
let loteEditor = null;
async function emLoteEditor(fazer) {
  if (loteEditor) { fazer(); return; }
  loteEditor = { nivel: null, geral: false };
  let lote;
  try {
    fazer();
  } finally {
    lote = loteEditor;
    loteEditor = null;
  }
  if (lote.geral) salvarLayout(true);
  if (lote.nivel) await lote.nivel.gravarDeVerdade();
}

function abrirNivelEditor() {
  if (loteEditor && loteEditor.nivel) return loteEditor.nivel;
  const nivel = abrirNivelEditorSemLote();
  if (nivel && loteEditor) {
    nivel.gravarDeVerdade = nivel.gravar;
    nivel.gravar = () => Promise.resolve();
    loteEditor.nivel = nivel;
  }
  return nivel;
}

function abrirNivelEditorSemLote() {
  const erro = (e) => { console.error(e); estadoSalvarLayout("⚠️ Erro ao salvar"); };
  const cid = modoCliente();
  if (cid) {
    if (!estadoClientes[cid]) return null;
    const antes = JSON.stringify(arteDoCliente(cid) || {});
    const prod = limparParaFirestore(arteDoCliente(cid) || {});
    return {
      prod, alvo: prod,
      gravar: () => {
        registrarHistorico({ tipo: "cliente", clienteId: cid, antes, depois: JSON.stringify(prod) });
        return gravarArteCliente(cid, prod).then(() => estadoSalvarLayout("✓ Salvo no cliente")).catch(erro);
      }
    };
  }
  const timeId = modoTime();
  const time = estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!time) return null;
  const antes = JSON.stringify(producaoDoTime(time));
  const prod = limparParaFirestore(producaoDoTime(time));
  let alvo = prod;
  if (layoutAluno) {
    prod.individuais = prod.individuais || {};
    alvo = prod.individuais[layoutAluno] = prod.individuais[layoutAluno] || {};
  } else if (layoutVersao) {
    alvo = alvoDaVersao(prod, layoutVersao);
  }
  return {
    prod, alvo,
    gravar: () => {
      if (layoutVersao) limparVersoesVazias(prod);
      if (layoutAluno) limparIndividuaisVazios(prod);
      registrarHistorico({ tipo: "time", timeId, antes, depois: JSON.stringify(prod) });
      return gravarProducaoTime(timeId, prod)
        .then(() => estadoSalvarLayout(layoutAluno ? "✓ Salvo nesta camiseta" : layoutVersao ? "✓ Salvo na versão" : "✓ Salvo no time")).catch(erro);
    }
  };
}

// Grava a arte de um cliente (sem o que ficou vazio). A prévia do cliente de
// cada time dele é refeita.
async function gravarArteCliente(clienteId, arte) {
  const a = limparParaFirestore(arte || {});
  Object.keys(a.layoutAjustes || {}).forEach((p) => { if (!Object.keys(a.layoutAjustes[p] || {}).length) delete a.layoutAjustes[p]; });
  Object.keys(a.elementosExtras || {}).forEach((p) => { if (!(a.elementosExtras[p] || []).length) delete a.elementosExtras[p]; });
  if (a.layoutAjustes && !Object.keys(a.layoutAjustes).length) delete a.layoutAjustes;
  if (a.elementosExtras && !Object.keys(a.elementosExtras).length) delete a.elementosExtras;
  if (estadoClientes[clienteId]) estadoClientes[clienteId].arte = a; // já mostra
  await colOrg(COL_CLIENTES).doc(clienteId).update({ arte: a });
  Object.entries(estadoTimes).forEach(([id, e]) => {
    if (clienteIdDoTime(e.time) === clienteId) agendarPreviaCliente(id);
  });
}

function tamanhosComMolde(pecaId) {
  if (pecaId === "etiquetaTam") return TODOS_TAMANHOS.slice();
  if (EPS.PECAS_VIRTUAIS[pecaId]) return TODOS_TAMANHOS.filter((t) => moldeDaPecaNoTam(pecaId, t));
  const m = moldesConfig.pecas[pecaId] || {};
  return TODOS_TAMANHOS.filter((t) => m[t]);
}

function tamanhoDoEditor() {
  const tams = tamanhosComMolde(layoutPeca);
  if (layoutTam && tams.includes(layoutTam)) return layoutTam;
  if (tams.includes(moldesConfig.tamanhoBase)) return moldesConfig.tamanhoBase;
  return tams[0] || "";
}

// Pedido de redesenho vindo de fora (Firestore: times, clientes, tamanhos,
// layout). Junta vários pedidos num quadro só; o editor escondido não é
// desenhado (fica marcado e desenha quando a aba aparece).
let quadroEditor = 0;
let htmlEditorAnterior = "";
function renderizarEditorLayout() {
  if (quadroEditor) return;
  quadroEditor = requestAnimationFrame(() => { quadroEditor = 0; desenharEditorLayout(); });
}

function editorEscondido() {
  return !elEditorLayout || !elEditorLayout.isConnected || !!elEditorLayout.closest(".oculto");
}

function desenharEditorLayout() {
  if (layoutArrastando || empurraoLayout) return;
  escolherAlvoDoEditor();
  if (!elEditorLayout) return;
  if (editorEscondido()) { htmlEditorAnterior = ""; return; }
  const foco = document.activeElement && elEditorLayout.contains(document.activeElement) ? document.activeElement : null;
  // Não redesenha com o cursor num campo de texto (perderia o que se digita).
  if (foco && foco.tagName === "INPUT" && foco.type !== "checkbox") return;

  const times = timesParaLayout();
  if (modoTime() && !estadoTimes[modoTime()]) layoutModo = "";
  if (modoCliente() && !(typeof estadoClientes !== "undefined" && estadoClientes[modoCliente()])) layoutModo = "";
  // Times da prévia: no modo cliente, só os daquele cliente.
  const cid = modoCliente();
  const timesPrevia = cid ? times.filter(([, e]) => clienteIdDoTime(e.time) === cid) : times;
  if (!modoTime() && !timesPrevia.some(([id]) => id === layoutTimePrevia)) {
    const comArte = timesPrevia.find(([, e]) => e.time.producao && e.time.producao.pecas);
    layoutTimePrevia = comArte ? comArte[0] : (timesPrevia[0] ? timesPrevia[0][0] : "");
  }
  const tam = tamanhoDoEditor();
  const opcTimes = (sel, lista) => (lista || times).map(([id, e]) =>
    `<option value="${escAttr(id)}"${id === sel ? " selected" : ""}>${escapeHtmlAdmin(e.time.nome)}</option>`).join("");
  const clientes = typeof clientesOrdenados === "function" ? clientesOrdenados() : [];
  const opcClientes = clientes.map((c) => {
    const v = PREFIXO_MODO_CLIENTE + c.id;
    return `<option value="${escAttr(v)}"${v === layoutModo ? " selected" : ""}>Cliente: ${escapeHtmlAdmin(c.nome || c.id)}</option>`;
  }).join("");

  const qtdNaPeca = (id) => elementosBaseNoEditor(id).length + extrasNoEditor(id).length;
  const nomeTime = modoTime() && estadoTimes[modoTime()] ? escapeHtmlAdmin(estadoTimes[modoTime()].time.nome)
    : cid ? "Cliente: " + escapeHtmlAdmin(nomeClienteArte(cid)) : "";
  // No time de um cliente com arte própria, o de cima é a arte do cliente.
  const cliDoTime = modoTime() ? clienteIdDoTime(estadoTimes[modoTime()].time) : "";
  const cimaDoTime = cliDoTime && arteDoCliente(cliDoTime)
    ? `a arte do cliente <strong>${escapeHtmlAdmin(nomeClienteArte(cliDoTime))}</strong> e o layout geral`
    : "o layout geral (aba Artes)";
  const linkCliente = cliDoTime && editorTravado
    ? ` <button type="button" class="link-botao" data-l="abrirCliente">Editar a arte do cliente</button>` : "";
  const ferramenta = (tipo, ic, titulo) =>
    `<button type="button" class="ferramenta" data-add="${tipo}" title="${escAttr(titulo)}" aria-label="${escAttr(titulo)}">${icone(ic)}</button>`;
  const htmlEditor = `
    <div class="estudio tela-cheia">
      <header class="estudio-topo">
        <button type="button" class="estudio-voltar" data-l="voltar" title="${editorTravado ? "Voltar para a lista do time" : "Voltar para o início"}">${icone("arrow-left")} Voltar</button>
        <span class="estudio-titulo">${icone("palette")} ${layoutModo ? nomeTime : "Layout geral"}</span>
        ${editorTravado ? "" : `<label class="campo-inline">Editando
          <select data-l="modo"><option value="">Layout geral (todos os times)</option>
            ${opcClientes ? `<optgroup label="Clientes (só os times do cliente)">${opcClientes}</optgroup>` : ""}
            <optgroup label="Times">${opcTimes(modoTime())}</optgroup></select></label>`}
        ${modoTime() ? "" : `<label class="campo-inline">Prévia com a arte de
          <select data-l="previa"><option value="">(nenhum time)</option>${opcTimes(layoutTimePrevia, timesPrevia)}</select></label>`}
        <label class="campo-inline">Apelido de teste <input type="text" data-amostra="nomeCamiseta" value="${escAttr(amostraLayout.nomeCamiseta)}" /></label>
        <label class="campo-inline">Nº <input type="text" data-amostra="numero" value="${escAttr(amostraLayout.numero)}" class="input-curto" /></label>
        <span class="estudio-espaco"></span>
        <span class="estudio-vistas" role="group" aria-label="Vista do editor">${[["molde", "Molde"], ["dividido", "Dividido"], ["3d", "3D"]].map(([v, t]) =>
          `<button type="button" data-vista-editor="${v}" class="${vistaEditor === v ? "ativo" : ""}" aria-pressed="${vistaEditor === v}" title="${v === "dividido" ? "Molde e camiseta 3D lado a lado" : v === "3d" ? "Só a camiseta 3D" : "Só o molde"}">${t}</button>`).join("")}</span>
        <span class="estudio-historico">
          <button type="button" data-historico="desfazer" title="Desfazer (Ctrl+Z)" aria-label="Desfazer">${icone("undo-2")}</button>
          <button type="button" data-historico="refazer" title="Refazer (Ctrl+Y)" aria-label="Refazer">${icone("redo-2")}</button>
        </span>
        <span id="layoutEstadoSalvar" class="estudio-salvo" aria-live="polite"></span>
        <button type="button" class="botao-acento" data-l="teste" title="Baixa esta peça (PDF ou EPS, como na última folha gerada) com o apelido e o número de teste">${icone("download")} Arquivo de teste</button>
      </header>
      ${!layoutModo ? "" : `<p class="estudio-aviso${layoutVersao ? " goleiro" : ""}">${layoutAluno
        ? `${icone("shirt")} Editando só a camiseta de <strong>${escapeHtmlAdmin(rotuloCamiseta(alunoDoTime(modoTime(), layoutAluno)))}</strong> (${nomeTime}). O que mudar ou adicionar aqui vale só para ela; o resto segue ${versaoDoAlunoNoEditor() ? `a versão “${escapeHtmlAdmin(nomeVersaoDoTime(estadoTimes[modoTime()].time, versaoDoAlunoNoEditor()))}”` : "o time"}.`
        : layoutVersao
        ? `${icone(layoutVersao === VERSAO_GOLEIRO ? "hand" : "shirt")} Editando a versão <strong>${escapeHtmlAdmin(nomeVersaoDoTime(estadoTimes[modoTime()].time, layoutVersao))}</strong> de <strong>${nomeTime}</strong>. O que não mudar aqui segue a camiseta oficial do time.`
        : cid
        ? `${icone("pencil")} Editando a arte do cliente <strong>${escapeHtmlAdmin(nomeClienteArte(cid))}</strong>: o que mudar ou adicionar aqui vale só para os times deste cliente — os outros clientes não veem nada disto. Cada time ainda pode ter o ajuste próprio por cima.`
        : `${icone("pencil")} Editando <strong>${nomeTime}</strong>: o que mudar ou adicionar aqui vale só para este time. O resto segue ${cimaDoTime}.${linkCliente}`}</p>`}
      <div class="estudio-corpo vista-${vistaEditor}">
        <div class="estudio-canvas">
          ${`<div class="estudio-ferramentas" role="toolbar" aria-label="${layoutModo ? "Adicionar só neste time" : "Adicionar à peça"}">
            <button type="button" class="ferramenta" data-ferramenta="selecionar" title="Selecionar (V)" aria-label="Selecionar">${icone("mouse-pointer-2")}</button>
            <button type="button" class="ferramenta" data-ferramenta="mao" title="Mão: arrastar a tela (H, ou segure Espaço)" aria-label="Mão">${icone("hand")}</button>
            <span class="ferramenta-divisor"></span>
            ${layoutPeca === "etiquetaTam" ? `
            ${ferramenta("tamanho", "shirt", "Adicionar o tamanho da camiseta")}
            ${ferramenta("time", "users", "Adicionar o nome do time")}
            ${ferramenta("nome", "type", "Adicionar nome / apelido")}
            ${ferramenta("fixo", "case-upper", "Adicionar texto fixo")}
            ${ferramenta("logo", "tag", "Adicionar logo da empresa")}
            ${ferramenta("brasao", "shield", "Adicionar brasão do time")}` : `
            ${ferramenta("nome", "type", "Adicionar nome")}
            ${ferramenta("numero", "hash", "Adicionar número")}
            ${ferramenta("brasao", "shield", "Adicionar brasão do time")}
            ${ferramenta("logo", "tag", "Adicionar logo da empresa")}
            ${ferramenta("detalhe", "waves", "Adicionar detalhe da manga")}
            ${ferramenta("imagem", "image", "Adicionar imagem própria (TIFF CMYK, PNG 600 dpi ou EPS): patrocinador, selo, desenho… Também dá para soltar o arquivo no desenho ou colar com Ctrl+V")}
            ${ferramenta("biblioteca", "library", "Biblioteca: pôr na peça uma arte guardada (fundos, logos, figuras, textos)")}
            ${ferramenta("ia-gerar", "sparkles", "Gerar imagem com IA (texto → figura ou fundo)")}
            ${ferramenta("ia-extrair", "scan", "Extrair artes de uma foto com IA (fundo, mascote, escudo, logos)")}`}
            <div class="ferramenta-grupo">
              <button type="button" class="ferramenta" data-ferramenta="forma" title="Formas (U): escolha e arraste no molde para desenhar" aria-label="Formas">${icone("shapes")}</button>
              <div class="menu-formas" role="menu">${Object.entries(EPS.FORMAS).map(([v, t]) =>
                `<button type="button" role="menuitem" data-forma="${v}" title="${escAttr(t)}" aria-label="${escAttr(t)}">${icone(ICONE_FORMA[v])}</button>`).join("")}</div>
            </div>
            <span class="ferramenta-divisor"></span>
            <div class="ferramenta-unidades" role="group" aria-label="Unidade">${Object.keys(UNIDADES).map((u) =>
              `<button type="button" data-unidade="${u}" title="Medidas em ${UNIDADES[u].nome}">${UNIDADES[u].rot}</button>`).join("")}</div>
          </div>`}
          <p class="estudio-peca-rotulo">${escapeHtmlAdmin(nomePecaProducao(layoutPeca))}${tam ? ` · ${escapeHtmlAdmin(tam)}${tam === moldesConfig.tamanhoBase ? " (base)" : ""}` : ""}</p>
          <span class="estudio-status" aria-live="off"></span>
          <div class="arte-palco-wrap estudio-palco-fundo"><div class="palco-reguas"><svg class="regua regua-h" aria-hidden="true"></svg><svg class="regua regua-v" aria-hidden="true"></svg><div id="layoutPalco" class="arte-palco"></div></div></div>
          <div class="estudio-rodape">
            <nav class="estudio-pecas" role="tablist" aria-label="Peça da camiseta">${PECAS_EDITOR.map((p) =>
              `<button type="button" role="tab" aria-selected="${p.id === layoutPeca}" class="estudio-peca${p.id === layoutPeca ? " ativa" : ""}" data-peca="${p.id}">${escapeHtmlAdmin(p.nome)}${qtdNaPeca(p.id) ? ` <span class="estudio-peca-qtd">${qtdNaPeca(p.id)}</span>` : ""}</button>`).join("")}</nav>
            <span class="estudio-divisor"></span>
            <label class="campo-inline campo-rodape">${icone("ruler")}<select data-l="tam" aria-label="Tamanho">${tamanhosComMolde(layoutPeca).map((t) =>
              `<option value="${escAttr(t)}"${t === tam ? " selected" : ""}>${escapeHtmlAdmin(t)}${t === moldesConfig.tamanhoBase ? " (base)" : ""}</option>`).join("")}</select></label>
            <button type="button" class="estudio-prancha-bt${editarTodosTamanhos ? " ativo" : ""}" data-l="todosTam" title="${editarTodosTamanhos ? "Ligado: o que você mexer em qualquer tamanho vale para todos, adaptado à peça de cada um. Clique para mexer só no tamanho aberto." : "Desligado: o que você mexer vale só para o tamanho aberto. Clique para refletir em todos os tamanhos."}" aria-pressed="${editarTodosTamanhos}">${icone("link")} ${editarTodosTamanhos ? "Todos os tamanhos" : "Só este tamanho"}</button>
            <button type="button" class="estudio-prancha-bt${mostrarPrancha ? " ativo" : ""}" data-l="prancha" title="Mostrar todas as peças da faca juntas (arraste um elemento de uma peça para outra)" aria-pressed="${mostrarPrancha}">${icone("layout-grid")} Todas</button>
            <span class="estudio-zoom">
              <button type="button" data-zoom="-1" title="Diminuir" aria-label="Diminuir">${icone("minus")}</button>
              <button type="button" data-zoom="0" class="estudio-zoom-valor" title="Ajustar à tela">${Math.round(layoutZoom * 100)}%</button>
              <button type="button" data-zoom="1" title="Aumentar" aria-label="Aumentar">${icone("plus")}</button>
            </span>
            <button type="button" class="estudio-atalhos" data-l="atalhos" title="Atalhos do teclado (?)" aria-label="Atalhos do teclado">?</button>
          </div>
        </div>
        <div class="estudio-3d">
          <div class="estudio-3d-slot"></div>
          <span class="estudio-3d-titulo">${icone("rotate-3d")} Prévia 3D <i class="estudio-3d-ao-vivo">ao vivo</i></span>
          <label class="estudio-3d-modelo" title="${modoTime() ? "Modelo da camiseta deste time (vale também na prévia do cliente)" : "Modelo da camiseta na prévia (cada time guarda o seu)"}">${icone("shirt")}
            <select data-modelo3d aria-label="Modelo da camiseta">${[["golaV", "Gola V"], ["careca", "Gola careca"], ["oversize", "Oversize"]].map(([v, t]) =>
              `<option value="${v}"${modelo3dNoEditor() === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
          <p class="estudio-3d-msg" aria-live="polite"></p>
          <div class="estudio-3d-barra" role="group" aria-label="Olhar a camiseta">${[["frente", "Frente"], ["costas", "Costas"], ["mangaDir", "Manga D"], ["mangaEsq", "Manga E"]].map(([v, t]) =>
            `<button type="button" data-olhar="${v}">${t}</button>`).join("")}<button type="button" data-girar3d title="Girar sozinha">${icone("rotate-cw")}</button></div>
        </div>
        <aside class="arte-painel estudio-painel" id="layoutPainel"></aside>
      </div>
      <p class="estudio-dica">Rodinha: zoom · <kbd>Espaço</kbd>+arrastar ou botão direito: mover a tela · duplo clique: ajustar · <kbd>Ctrl</kbd> ao arrastar: sem ímã · <kbd>Alt</kbd>+arrastar: copia · <kbd>Shift</kbd>+clique: vários · <kbd>?</kbd> todos os atalhos</p>
    </div>`;
  // Nada mudou em volta do desenho (o caso comum quando chega uma
  // atualização do Firestore): refaz só o palco e o painel.
  if (htmlEditor === htmlEditorAnterior && elEditorLayout.querySelector("#layoutPalco")) {
    atualizarBotoesHistorico();
    renderizarPalcoLayout();
    renderizarPainelLayout();
    return;
  }
  htmlEditorAnterior = htmlEditor;
  elEditorLayout.innerHTML = htmlEditor;

  elEditorLayout.querySelector('[data-historico="desfazer"]').onclick = desfazerEditor;
  elEditorLayout.querySelector('[data-historico="refazer"]').onclick = refazerEditor;
  atualizarBotoesHistorico();
  if (contaGotasAlvo) elEditorLayout.querySelector(".estudio-palco-fundo").classList.add("modo-conta-gotas");

  // Zoom do palco (100% = a peça inteira cabendo na tela).
  elEditorLayout.querySelectorAll("[data-zoom]").forEach((b) => {
    b.onclick = () => {
      const d = Number(b.dataset.zoom);
      mudarZoomLayout(d === 0 ? 1 : layoutZoom * (d > 0 ? 1.25 : 0.8));
    };
  });
  // Clique no fundo do palco solta a seleção.
  const palcoFundo = elEditorLayout.querySelector(".estudio-palco-fundo");
  // Conta-gotas: lupa com o pixel embaixo do mouse.
  palcoFundo.addEventListener("pointermove", mostrarLupaContaGotas);
  palcoFundo.addEventListener("pointerleave", () => {
    const lupa = document.querySelector(".lupa-conta-gotas");
    if (lupa) lupa.remove();
  });

  palcoFundo.addEventListener("pointerdown", async (ev) => {
    if (contaGotasAlvo) {
      ev.preventDefault();
      const pt = mmDoPonteiro(ev);
      if (!pt) return;
      const chave = contaGotasAlvo;
      estadoSalvarLayout("Lendo a cor…");
      try {
        const hex = await corNoPontoDaPeca(pt.x, pt.y);
        sairContaGotas();
        gravarEstiloElemento(layoutElSel, chave, hexParaCmyk(hex));
        estadoSalvarLayout(`Cor ${hex.toUpperCase()} aplicada`);
      } catch (e) {
        console.warn(e);
        estadoSalvarLayout(e.message || "Não foi possível ler a cor");
      }
      return;
    }
    if (ev.target.closest(".arte-el") || ev.target.closest(".prancha-peca") || ev.button !== 0) return;
    // Clique na barra de rolagem não seleciona nada.
    if (ev.offsetX > palcoFundo.clientWidth || ev.offsetY > palcoFundo.clientHeight) return;
    selecionarPorLaco(ev, palcoFundo);
  });
  // Rodinha (ou pinça no touchpad): zoom no ponto do mouse, como no
  // BlankBuilder. Shift+rodinha rola para o lado.
  palcoFundo.addEventListener("wheel", (ev) => {
    if (ev.shiftKey && !ev.ctrlKey) return;
    ev.preventDefault();
    mudarZoomLayout(layoutZoom * Math.exp(-ev.deltaY * (ev.ctrlKey || ev.metaKey ? 0.006 : 0.0018)), ev);
  }, { passive: false });
  ligarNavegacaoPalco(palcoFundo);

  const q = (s) => elEditorLayout.querySelector(s);
  if (q('[data-l="modo"]')) q('[data-l="modo"]').onchange = (ev) => {
    layoutModo = ev.target.value;
    layoutModoArtes = layoutModo;
    if (modoTime()) layoutTimePrevia = layoutModo;
    layoutElSel = "";
    desenharEditorLayout();
  };
  if (q('[data-l="voltar"]')) q('[data-l="voltar"]').onclick = () => {
    // No pedido: a lista do time; na aba Artes: o início.
    if (editorTravado && typeof trocarAbaTimeAdmin === "function") trocarAbaTimeAdmin("lista");
    else {
      const ini = document.querySelector('.aba[data-aba="inicial"]');
      if (ini) ini.click();
    }
  };
  if (q('[data-l="prancha"]')) q('[data-l="prancha"]').onclick = () => {
    mostrarPrancha = !mostrarPrancha;
    gravarPrefEditor("prancha", mostrarPrancha ? "1" : "0");
    layoutZoom = 1;
    desenharEditorLayout();
  };
  if (q('[data-l="todosTam"]')) q('[data-l="todosTam"]').onclick = () => {
    editarTodosTamanhos = !editarTodosTamanhos;
    gravarPrefEditor("todosTam", editarTodosTamanhos ? "1" : "0");
    desenharEditorLayout();
  };
  if (q('[data-l="abrirCliente"]')) q('[data-l="abrirCliente"]').onclick = () => abrirArteDoCliente(cliDoTime);
  if (q('[data-l="previa"]')) q('[data-l="previa"]').onchange = (ev) => { layoutTimePrevia = ev.target.value; desenharEditorLayout(); };
  elEditorLayout.querySelectorAll("[data-peca]").forEach((b) => {
    b.onclick = () => abrirPecaNoEditor(b.dataset.peca);
  });
  const selTam = q('[data-l="tam"]');
  if (selTam) selTam.onchange = () => { layoutTam = selTam.value; renderizarPalcoLayout(); renderizarPainelLayout(); };
  elEditorLayout.querySelectorAll("[data-amostra]").forEach((inp) => {
    inp.oninput = () => { amostraLayout[inp.dataset.amostra] = inp.value; renderizarPalcoLayout(); };
  });
  elEditorLayout.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => adicionarElementoLayout(b.dataset.add)));
  elEditorLayout.querySelectorAll("[data-ferramenta]").forEach((b) => {
    b.onclick = () => escolherFerramenta(b.dataset.ferramenta === ferramentaEditor && b.dataset.ferramenta !== "selecionar" ? "selecionar" : b.dataset.ferramenta);
  });
  elEditorLayout.querySelectorAll("[data-forma]").forEach((b) => {
    b.onclick = () => { formaEscolhida = b.dataset.forma; gravarPrefEditor("forma", formaEscolhida); escolherFerramenta("forma"); };
  });
  elEditorLayout.querySelectorAll("[data-unidade]").forEach((b) => (b.onclick = () => mudarUnidadeEditor(b.dataset.unidade)));
  atualizarFerramentasUI();
  q('[data-l="teste"]').onclick = baixarEpsDeTesteLayout;
  q('[data-l="atalhos"]').onclick = mostrarAtalhosEditor;
  ligarVista3dEditor();

  renderizarPalcoLayout();
  renderizarPainelLayout();
}

// ---------------- Prévia 3D ao vivo, ao lado do molde ----------------
// Como no BlankBuilder: o molde (faca) de um lado e a camiseta 3D do outro,
// redesenhada sozinha a cada mudança. O visualizador é criado uma vez e
// sobrevive aos redesenhos do editor (o elemento muda de lugar, o WebGL fica).
let vistaEditor = lerPrefEditor("vista", "dividido"); // "molde" | "dividido" | "3d"
const editor3d = { el: null, vivo: null, montando: null, pecas: null, vez: 0, timer: 0, peca: "" };

function lerPrefEditor(k, padrao) {
  try { return localStorage.getItem("editorArte." + k) || padrao; } catch (e) { return padrao; }
}
function gravarPrefEditor(k, v) {
  try { localStorage.setItem("editorArte." + k, v); } catch (e) { /* sem armazenamento: só nesta visita */ }
}

function ligarVista3dEditor() {
  if (!elEditorLayout) return;
  elEditorLayout.querySelectorAll("[data-vista-editor]").forEach((b) => {
    b.onclick = () => mudarVistaEditor(b.dataset.vistaEditor);
  });
  elEditorLayout.querySelectorAll("[data-olhar]").forEach((b) => {
    b.onclick = () => { if (editor3d.vivo) editor3d.vivo.olhar(b.dataset.olhar); };
  });
  const selModelo = elEditorLayout.querySelector("[data-modelo3d]");
  if (selModelo) selModelo.onchange = () => mudarModelo3dEditor(selModelo.value);
  const gira = elEditorLayout.querySelector("[data-girar3d]");
  if (gira) {
    gira.onclick = () => {
      if (!editor3d.vivo) return;
      gira.classList.toggle("ativo");
      editor3d.vivo.girar(gira.classList.contains("ativo"));
    };
  }
  agendar3dEditor(0);
}

function mudarVistaEditor(v) {
  vistaEditor = v;
  gravarPrefEditor("vista", v);
  if (!elEditorLayout) return;
  layoutZoom = 1;
  desenharEditorLayout();
  agendar3dEditor(0);
}

// Modelo 3D da camiseta (gola V ou oversize): o do time aberto (ou o da
// prévia); sem time, a última escolha neste navegador.
function modelo3dNoEditor() {
  const t = timeDaPrevia();
  const doTime = t && producaoDoTime(t).modelo3d;
  return doTime || lerPrefEditor("modelo3d", "golaV");
}

async function mudarModelo3dEditor(modelo) {
  gravarPrefEditor("modelo3d", modelo);
  const timeId = modoTime();
  const time = timeId && estadoTimes[timeId] && estadoTimes[timeId].time;
  if (time) {
    // Fica no time (a prévia do cliente e o 3D da página do pedido usam).
    const prod = limparParaFirestore(producaoDoTime(time));
    if (modelo === "golaV") delete prod.modelo3d; else prod.modelo3d = modelo;
    estadoSalvarLayout("Salvando o modelo…");
    try {
      await gravarProducaoTime(timeId, prod);
      estadoSalvarLayout(`✓ Modelo ${modelo === "oversize" ? "Oversize" : "Gola V"} no time`);
    } catch (e) {
      console.error(e);
      estadoSalvarLayout("⚠️ Erro ao salvar o modelo");
    }
  }
  agendar3dEditor(0);
}

// A peça que a câmera mostra quando se abre uma peça no molde.
function vista3dDaPeca(pecaId) {
  return { costas: "costas", mangaDir: "mangaDir", mangaEsq: "mangaEsq", gola: "gola", reforcoOmbro: "costas" }[pecaId] || "frente";
}

function agendar3dEditor(espera) {
  if (vistaEditor === "molde") return;
  clearTimeout(editor3d.timer);
  editor3d.timer = setTimeout(atualizar3dEditor, espera == null ? 300 : espera);
}

async function atualizar3dEditor() {
  if (!elEditorLayout || vistaEditor === "molde" || editorEscondido()) return;
  const slot = elEditorLayout.querySelector(".estudio-3d-slot");
  const msg = elEditorLayout.querySelector(".estudio-3d-msg");
  if (!slot) return;
  if (!editor3d.el) {
    editor3d.el = document.createElement("div");
    editor3d.el.className = "estudio-3d-vivo";
  }
  if (editor3d.el.parentElement !== slot) slot.appendChild(editor3d.el);
  const vez = ++editor3d.vez;
  // Sem time escolhido (layout geral): a camiseta branca com o que não
  // depende do time (formas, imagens próprias).
  const time = timeDaPrevia() || { nome: "TIME", producao: {} };
  const timeId = modoTime() || layoutTimePrevia || "";
  const tam = layoutPeca === "etiquetaTam" || EPS.PECAS_VIRTUAIS[layoutPeca] ? (moldesConfig.tamanhoBase || tamanhoDoEditor()) : tamanhoDoEditor();
  if (!editor3d.vivo && msg) msg.textContent = "Montando a camiseta 3D…";
  try {
    const [M, pecasTime] = await Promise.all([obterMockup3D(), pecasDaPrevia(time, timeId, tam, { ...amostraLayout })]);
    if (vez !== editor3d.vez) return;
    // Sem modelo gravado no time, vale a escolha do seletor (uma cópia rasa:
    // as peças em cache são de todos).
    const modelo = modelo3dNoEditor();
    const pecas = pecasTime.modelo === modelo ? pecasTime
      : (editor3d.base === pecasTime && editor3d.pecas && editor3d.pecas.modelo === modelo ? editor3d.pecas : { ...pecasTime, modelo });
    editor3d.base = pecasTime;
    if (!M.suportado()) throw new Error("Este navegador não tem WebGL — a prévia 3D não abre.");
    if (!editor3d.vivo) {
      if (!editor3d.montando) {
        editor3d.montando = M.visualizador(editor3d.el, pecas, { girar: false });
        editor3d.pecas = pecas;
      }
      const v = await editor3d.montando;
      editor3d.montando = null;
      editor3d.vivo = v;
    }
    if (editor3d.pecas !== pecas) {
      editor3d.pecas = pecas;
      editor3d.vivo.atualizar(pecas);
    }
    // O giro da camiseta é manual (botões e arrastar no 3D).
    if (msg) msg.textContent = "";
  } catch (e) {
    console.warn(e);
    editor3d.montando = null;
    if (msg && vez === editor3d.vez) msg.textContent = e.message || "Não foi possível montar a prévia 3D.";
  }
}

// ---------------- Ferramentas do palco (como no BlankBuilder) ----------------
// Selecionar (V), Mão (H ou Espaço segurado), Formas (U). Rodinha = zoom,
// botão direito/do meio ou Espaço = mover a tela, duplo clique = ajustar.
let ferramentaEditor = "selecionar"; // "selecionar" | "mao" | "forma"
let formaEscolhida = lerPrefEditor("forma", "retangulo");
let espacoApertado = false;
const ICONE_FORMA = { retangulo: "square", elipse: "circle", triangulo: "triangle", losango: "diamond", estrela: "star", hexagono: "hexagon" };

// Unidades das medidas no painel, na régua e na seleção. Por dentro é tudo mm.
const UNIDADES = {
  mm: { f: 1, casas: 1, passo: 0.5, rot: "mm", nome: "milímetros" },
  cm: { f: 10, casas: 2, passo: 0.1, rot: "cm", nome: "centímetros" },
  pol: { f: 25.4, casas: 2, passo: 0.05, rot: "pol", nome: "polegadas" }
};
let unidadeEditor = UNIDADES[lerPrefEditor("unidade", "mm")] ? lerPrefEditor("unidade", "mm") : "mm";
const unidade = () => UNIDADES[unidadeEditor] || UNIDADES.mm;
const emUnidade = (mm) => (Number(mm) / unidade().f).toFixed(unidade().casas);
const deUnidade = (v) => Number(v) * unidade().f;
const medidaTxt = (mm) => emUnidade(mm).replace(".", ",");
const medidasTxt = (w, h) => `${medidaTxt(w)} × ${medidaTxt(h)} ${unidade().rot}`;

function mudarUnidadeEditor(u) {
  if (!UNIDADES[u]) return;
  unidadeEditor = u;
  gravarPrefEditor("unidade", u);
  atualizarFerramentasUI();
  renderizarPalcoLayout();
  renderizarPainelLayout();
}

function escolherFerramenta(f) {
  ferramentaEditor = f;
  atualizarFerramentasUI();
  if (f === "forma") estadoSalvarLayout(`${EPS.FORMAS[formaEscolhida] || "Forma"}: arraste no molde para desenhar (Shift: proporção igual · Esc cancela)`);
}

function atualizarFerramentasUI() {
  if (!elEditorLayout) return;
  elEditorLayout.querySelectorAll("[data-ferramenta]").forEach((b) => b.classList.toggle("ativo", b.dataset.ferramenta === ferramentaEditor));
  elEditorLayout.querySelectorAll("[data-forma]").forEach((b) => b.classList.toggle("ativo", b.dataset.forma === formaEscolhida));
  const botaoForma = elEditorLayout.querySelector('[data-ferramenta="forma"]');
  if (botaoForma) botaoForma.innerHTML = icone(ferramentaEditor === "forma" ? ICONE_FORMA[formaEscolhida] : "shapes");
  elEditorLayout.querySelectorAll("[data-unidade]").forEach((b) => b.classList.toggle("ativo", b.dataset.unidade === unidadeEditor));
  const fundo = elEditorLayout.querySelector(".estudio-palco-fundo");
  if (fundo) {
    fundo.classList.toggle("modo-mao", ferramentaEditor === "mao" || espacoApertado);
    fundo.classList.toggle("modo-forma", ferramentaEditor === "forma" && !espacoApertado);
  }
}

// Ponto (mm do molde mostrado) embaixo do ponteiro.
function pontoMmNoPalco(ev, m) {
  const palco = document.getElementById("layoutPalco");
  if (!palco || !m) return null;
  const r = palco.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / m.s, y: (ev.clientY - r.top) / m.s };
}

function ligarNavegacaoPalco(fundo) {
  // Antes dos elementos (captura): mover a tela e desenhar forma valem em
  // cima de qualquer coisa.
  fundo.addEventListener("pointerdown", (ev) => {
    if (contaGotasAlvo) return;
    const mover = ev.button === 1 || ev.button === 2 || (ev.button === 0 && (ferramentaEditor === "mao" || espacoApertado));
    if (mover) {
      ev.preventDefault();
      ev.stopPropagation();
      arrastarTela(ev, fundo);
    } else if (ev.button === 0 && ferramentaEditor === "forma") {
      ev.preventDefault();
      ev.stopPropagation();
      desenharFormaNoPalco(ev, fundo);
    }
  }, true);
  fundo.addEventListener("contextmenu", (ev) => ev.preventDefault());
  fundo.addEventListener("dblclick", (ev) => {
    if (ev.target.closest(".arte-el") || ferramentaEditor !== "selecionar") return;
    mudarZoomLayout(1);
  });
  // Posição do ponteiro na barra de status.
  const status = elEditorLayout.querySelector(".estudio-status");
  fundo.addEventListener("pointermove", (ev) => {
    if (!status) return;
    const m = medidasLayout();
    const p = pontoMmNoPalco(ev, m);
    if (!p) return;
    const dentro = p.x >= 0 && p.y >= 0 && p.x <= m.dim.w && p.y <= m.dim.h;
    status.textContent = dentro ? `x ${medidaTxt(p.x)} · y ${medidaTxt(p.y)} ${unidade().rot}` : "";
  });
  fundo.addEventListener("pointerleave", () => { if (status) status.textContent = ""; });
  // Soltar um arquivo de imagem no desenho: entra onde caiu.
  fundo.addEventListener("dragover", (ev) => {
    if (![...(ev.dataTransfer && ev.dataTransfer.types) || []].includes("Files")) return;
    ev.preventDefault();
    fundo.classList.add("soltando-arquivo");
  });
  fundo.addEventListener("dragleave", () => fundo.classList.remove("soltando-arquivo"));
  fundo.addEventListener("drop", (ev) => {
    const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    fundo.classList.remove("soltando-arquivo");
    if (!f) return;
    ev.preventDefault();
    adicionarImagemLayout(f, pontoMmNoPalco(ev, medidasLayout()));
  });
}

function arrastarTela(ev, fundo) {
  const x0 = ev.clientX, y0 = ev.clientY, sl = fundo.scrollLeft, st = fundo.scrollTop;
  fundo.setPointerCapture(ev.pointerId);
  fundo.classList.add("arrastando-tela");
  const mover = (e) => {
    fundo.scrollLeft = sl - (e.clientX - x0);
    fundo.scrollTop = st - (e.clientY - y0);
  };
  const soltar = () => {
    fundo.classList.remove("arrastando-tela");
    fundo.removeEventListener("pointermove", mover);
    fundo.removeEventListener("pointerup", soltar);
    fundo.removeEventListener("pointercancel", soltar);
  };
  fundo.addEventListener("pointermove", mover);
  fundo.addEventListener("pointerup", soltar);
  fundo.addEventListener("pointercancel", soltar);
}

// Ferramenta Formas: arrastar no molde desenha a caixa (Shift: igual nos
// dois lados). Um clique sem arrastar põe uma de 60 mm ali.
function desenharFormaNoPalco(ev, fundo) {
  const m = medidasLayout();
  const palco = document.getElementById("layoutPalco");
  const p0 = pontoMmNoPalco(ev, m);
  if (!m || !palco || !p0) return;
  const forma = formaEscolhida;
  const fantasma = document.createElement("div");
  fantasma.className = "desenho-forma";
  palco.appendChild(fantasma);
  let caixa = null;
  fundo.setPointerCapture(ev.pointerId);
  const mover = (e) => {
    const p1 = pontoMmNoPalco(e, m);
    let w = p1.x - p0.x, h = p1.y - p0.y;
    if (e.shiftKey) { const l = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * l; h = Math.sign(h || 1) * l; }
    caixa = { x: Math.min(p0.x, p0.x + w), y: Math.min(p0.y, p0.y + h), w: Math.abs(w), h: Math.abs(h) };
    Object.assign(fantasma.style, { left: caixa.x * m.s + "px", top: caixa.y * m.s + "px", width: caixa.w * m.s + "px", height: caixa.h * m.s + "px" });
    fantasma.innerHTML = `<svg width="${caixa.w * m.s}" height="${caixa.h * m.s}" overflow="visible">${svgDaForma({ forma, corCmyk: [0, 0, 0, 100] }, caixa, m.s, true)}</svg>`;
    mostrarMedidaSelecao(caixa, 0, m.s);
  };
  const soltar = () => {
    fundo.removeEventListener("pointermove", mover);
    fundo.removeEventListener("pointerup", soltar);
    fundo.removeEventListener("pointercancel", soltar);
    fantasma.remove();
    if (!caixa || (caixa.w < 3 && caixa.h < 3)) caixa = { x: p0.x - 30, y: p0.y - 30, w: 60, h: 60 };
    caixa.w = Math.max(2, caixa.w);
    caixa.h = Math.max(2, caixa.h);
    escolherFerramenta("selecionar");
    adicionarFormaLayout(forma, caixa, m);
  };
  fundo.addEventListener("pointermove", mover);
  fundo.addEventListener("pointerup", soltar);
  fundo.addEventListener("pointercancel", soltar);
}

// Caixa do molde mostrado (mm) → caixa no tamanho base (onde o elemento mora).
function caixaParaBase(c, m) {
  const sx = m.base.w / m.dim.w, sy = m.base.h / m.dim.h;
  return { x: arred1(c.x * sx), y: arred1(c.y * sy), w: arred1(c.w * sx), h: arred1(c.h * sy) };
}

function adicionarFormaLayout(forma, caixa, m) {
  const el = {
    id: novoIdLayout("e"), tipo: "forma", forma, caixa: caixaParaBase(caixa, m),
    corCmyk: [0, 0, 0, 100], contornoMm: 0, contornoCmyk: [0, 0, 0, 0]
  };
  layoutElSel = el.id;
  if (layoutModo) {
    mudarExtrasTime((lista) => lista.push(el)).then(() => desenharEditorLayout());
    return;
  }
  elementosDaPeca(layoutPeca).push(el);
  salvarLayout(true);
  desenharEditorLayout();
}

// "Posicionar em": lugares prontos de cada peça (centro da caixa, em
// fração do molde). Peito esquerdo = de quem veste (à direita no molde).
const LUGARES_PECA = {
  frente: [["Peito (centro)", 0.5, 0.3], ["Escudo (peito esq.)", 0.7, 0.26], ["Peito dir.", 0.3, 0.26], ["Centro", 0.5, 0.5], ["Barra", 0.5, 0.86]],
  costas: [["Nuca", 0.5, 0.08], ["Nome (topo)", 0.5, 0.2], ["Número (centro)", 0.5, 0.42], ["Barra", 0.5, 0.86]],
  mangaEsq: [["Centro da manga", 0.5, 0.55], ["Perto da barra", 0.5, 0.78]],
  mangaDir: [["Centro da manga", 0.5, 0.55], ["Perto da barra", 0.5, 0.78]]
};
function lugaresDaPeca(pecaId) {
  return LUGARES_PECA[pecaId] || [["Centro", 0.5, 0.5], ["Topo", 0.5, 0.2], ["Base", 0.5, 0.8]];
}

// Medidas do molde mostrado e do molde base (mm) e a escala do palco.
function medidasLayout() {
  const tam = tamanhoDoEditor();
  const virtual = !!EPS.PECAS_VIRTUAIS[layoutPeca];
  const moldes = virtual ? {} : moldesConfig.pecas[layoutPeca] || {};
  const molde = moldeDaPecaNoTam(layoutPeca, tam);
  if (!molde) return null;
  const dim = EPS.tamanhoMmDoBbox(molde.bbox);
  // Peça virtual: a mesma caixa em todos os tamanhos (sem base).
  const mb = moldes[moldesConfig.tamanhoBase];
  const base = mb ? EPS.tamanhoMmDoBbox(mb.bbox) : dim;
  // A área visível é a do fundo rolável (largura fixa da coluna), nunca a
  // moldura do palco: ela tem o tamanho do desenho, e medir por ela fazia
  // o molde encolher a cada redesenho.
  const palco = document.getElementById("layoutPalco");
  const fundo = palco && palco.closest(".estudio-palco-fundo");
  const cheia = !!(fundo && fundo.closest(".estudio.tela-cheia"));
  const dispW = fundo ? fundo.clientWidth - 24 - 18 : 0;
  const dispH = cheia && fundo ? fundo.clientHeight - 24 - 18 : 0;
  const larguraDisp = dispW > 120 ? (cheia ? dispW : Math.min(820, dispW)) : 620;
  const alturaDisp = dispH > 120 ? dispH : 620;
  const prancha = arranjoPrancha(tam);
  let s;
  if (prancha) {
    s = Math.min((larguraDisp - 2 * PRANCHA_RESPIRO_PX) / prancha.w, (alturaDisp - 2 * PRANCHA_RESPIRO_PX) / prancha.h) * layoutZoom;
  } else {
    s = Math.min(larguraDisp / dim.w, alturaDisp / dim.h) * layoutZoom;
  }
  return { tam, molde, dim, base, s, ehBase: tam === moldesConfig.tamanhoBase || !mb, prancha };
}

// ---------------- Prancha: todas as peças da faca juntas ----------------
// Como no BlankBuilder: mangas e gola em cima, frente e costas embaixo,
// todas na mesma escala. A peça aberta é a editável; as outras são o
// desenho dela, e um clique abre a peça (o 3D vira para ela).
const PRANCHA_FOLGA_MM = 70;   // entre peças lado a lado
const PRANCHA_FOLGA_V_MM = 90; // entre linhas (cabe o nome da peça e a régua)
const PRANCHA_RESPIRO_PX = 28;
let mostrarPrancha = lerPrefEditor("prancha", "1") !== "0";
// Ligado (padrão): mexer na posição ou no tamanho de um elemento em qualquer
// tamanho grava no base (proporcional) e tira os ajustes por tamanho, então
// a mudança vale para todos, adaptada à peça de cada tamanho. Desligado:
// cria um ajuste só do tamanho aberto (como era antes).
let editarTodosTamanhos = lerPrefEditor("todosTam", "1") !== "0";

function arranjoPrancha(tam) {
  if (!mostrarPrancha || vistaEditor === "3d" || EPS.PECAS_VIRTUAIS[layoutPeca]) return null;
  const ids = PECAS_PRODUCAO.map((p) => p.id).filter((id) => {
    const mo = moldeDaPecaNoTam(id, tam);
    return mo && mo.bbox;
  });
  if (ids.length < 2 || !ids.includes(layoutPeca)) return null;
  const dimDe = (id) => EPS.tamanhoMmDoBbox(moldeDaPecaNoTam(id, tam).bbox);
  // Mangas em cima, frente e costas no meio, gola (comprida e baixa) embaixo.
  const cima = ["mangaDir", "mangaEsq"].filter((id) => ids.includes(id));
  const fim = ["gola"].filter((id) => ids.includes(id));
  const meio = ids.filter((id) => !cima.includes(id) && !fim.includes(id));
  const linhas = [cima, meio, fim].filter((l) => l.length);
  const F = PRANCHA_FOLGA_MM;
  const FV = PRANCHA_FOLGA_V_MM;
  const larguraLinha = (l) => l.reduce((t, id) => t + dimDe(id).w, 0) + F * (l.length - 1);
  const w = Math.max(...linhas.map(larguraLinha));
  const itens = [];
  let y = 0;
  linhas.forEach((l) => {
    let x = (w - larguraLinha(l)) / 2;
    const alt = Math.max(...l.map((id) => dimDe(id).h));
    l.forEach((id) => {
      const d = dimDe(id);
      // Mais baixa que a linha (gola): no meio da altura.
      itens.push({ id, x, y: y + (alt - d.h) / 2, w: d.w, h: d.h });
      x += d.w + F;
    });
    y += alt + FV;
  });
  return { w, h: y - FV, itens, tam };
}

const cachePrancha = {};
// As outras peças da prancha, como o desenho (arte, cor, elementos).
function desenharPrancha(palco, m) {
  const fundo = palco.closest(".estudio-palco-fundo");
  const moldura = palco.parentElement; // .palco-reguas
  if (!fundo || !moldura) return;
  let prancha = fundo.querySelector(":scope > .prancha");
  if (!m || !m.prancha) {
    if (prancha) {
      fundo.appendChild(moldura);
      moldura.style.position = moldura.style.left = moldura.style.top = "";
      prancha.remove();
    }
    fundo.classList.remove("com-prancha");
    palco.classList.remove("palco-transparente");
    return;
  }
  const { s } = m;
  const P = PRANCHA_RESPIRO_PX;
  if (!prancha) {
    prancha = document.createElement("div");
    prancha.className = "prancha";
    fundo.appendChild(prancha);
    prancha.addEventListener("click", (ev) => {
      const alvo = ev.target.closest("[data-prancha-peca]");
      if (!alvo) return;
      abrirPecaNoEditor(alvo.dataset.pranchaPeca);
    });
  }
  fundo.classList.add("com-prancha");
  palco.classList.toggle("palco-transparente", !!moldeDaPecaNoTam(layoutPeca, m.prancha.tam).contorno);
  prancha.style.width = m.prancha.w * s + 2 * P + "px";
  prancha.style.height = m.prancha.h * s + 2 * P + 24 + "px";
  const time = timeDaPrevia() || { nome: "TIME", producao: {} };
  const timeId = modoTime() || layoutTimePrevia || "";
  const prod = producaoDoTime(time);
  const fonte = fonteProntaDoTime(time);
  const vivos = new Set();
  m.prancha.itens.forEach((it) => {
    const nome = nomePecaProducao(it.id);
    const medida = `${medidaTxt(it.w)} × ${medidaTxt(it.h)}`;
    const left = P + it.x * s, top = P + it.y * s;
    let rot = prancha.querySelector(`.prancha-rotulo[data-rotulo-peca="${it.id}"]`);
    if (!rot) {
      rot = document.createElement("div");
      rot.className = "prancha-rotulo";
      rot.dataset.rotuloPeca = it.id;
      prancha.appendChild(rot);
    }
    rot.innerHTML = `<strong>${escapeHtmlAdmin(nome)}</strong> <span>${escapeHtmlAdmin(medida)}</span>`;
    rot.classList.toggle("ativa", it.id === layoutPeca);
    rot.style.left = left + "px";
    rot.style.top = top + it.h * s + 6 + "px";
    rot.style.width = it.w * s + "px";
    vivos.add(it.id);
    if (it.id === layoutPeca) {
      if (moldura.parentElement !== prancha) prancha.appendChild(moldura);
      moldura.style.position = "absolute";
      // A moldura tem 18 px das réguas antes do palco.
      moldura.style.left = left - 18 + "px";
      moldura.style.top = top - 18 + "px";
      return;
    }
    const chave = [it.id, m.prancha.tam, s.toFixed(4), timeId, !!fonte, JSON.stringify(layoutConfig.pecas[it.id] || {}),
      JSON.stringify(prod), JSON.stringify(amostraLayout), layoutModo, layoutVersao, layoutAluno].join("|");
    let div = prancha.querySelector(`.prancha-peca[data-prancha-peca="${it.id}"]`);
    if (!div) {
      div = document.createElement("button");
      div.type = "button";
      div.className = "prancha-peca";
      div.dataset.pranchaPeca = it.id;
      div.title = "Editar " + nome;
      prancha.appendChild(div);
    }
    div.style.left = left + "px";
    div.style.top = top + "px";
    div.style.width = it.w * s + "px";
    div.style.height = it.h * s + "px";
    if (div.dataset.chave !== chave) {
      div.dataset.chave = chave;
      let corpo = cachePrancha[chave];
      if (corpo === undefined) {
        try {
          const p = pecaEmSvg(time, timeId, it.id, m.prancha.tam, amostraLayout, false, false);
          const mo = moldeDaPecaNoTam(it.id, m.prancha.tam);
          const linha = mo.contorno ? `<path d="${escAttr(mo.contorno)}" fill="none" stroke="#111" stroke-width="${(1.2 / s).toFixed(2)}" stroke-linejoin="round" />` : "";
          // Sem arte nem cor: o molde em branco, como no palco.
          const branco = mo.contorno ? `<path d="${escAttr(mo.contorno)}" fill="#fff" />` : `<rect width="${p.w}" height="${p.h}" fill="#fff" />`;
          corpo = `<svg viewBox="0 0 ${p.w.toFixed(2)} ${p.h.toFixed(2)}" preserveAspectRatio="none" aria-hidden="true">${branco}${p.svg}${linha}</svg>`;
        } catch (e) {
          console.warn("Peça da prancha não desenhada:", e);
          corpo = "";
        }
        Object.keys(cachePrancha).forEach((k) => { if (k.startsWith(it.id + "|")) delete cachePrancha[k]; });
        cachePrancha[chave] = corpo;
      }
      div.innerHTML = corpo;
    }
  });
  prancha.querySelectorAll("[data-prancha-peca], [data-rotulo-peca]").forEach((d) => {
    const id = d.dataset.pranchaPeca || d.dataset.rotuloPeca;
    if (!vivos.has(id) || (d.dataset.pranchaPeca && id === layoutPeca)) d.remove();
  });
}

// Peça da prancha onde cai o centro da caixa (mm da peça aberta), se não
// for a aberta.
function pecaDeDestino(m, c) {
  if (!m || !m.prancha || !c) return null;
  const aqui = m.prancha.itens.find((it) => it.id === layoutPeca);
  const px = aqui.x + c.x + c.w / 2, py = aqui.y + c.y + c.h / 2;
  if (px >= aqui.x && px <= aqui.x + aqui.w && py >= aqui.y && py <= aqui.y + aqui.h) return null;
  return m.prancha.itens.find((it) => it.id !== layoutPeca &&
    px >= it.x && px <= it.x + it.w && py >= it.y && py <= it.y + it.h) || null;
}

function marcarPecaDeDestino(m, c) {
  const alvo = m ? pecaDeDestino(m, c) : null;
  document.querySelectorAll(".prancha-peca").forEach((d) => d.classList.toggle("alvo-soltar", !!alvo && d.dataset.pranchaPeca === alvo.id));
  if (alvo) estadoSalvarLayout("Soltando, vai para " + nomePecaProducao(alvo.id));
}

// Arrastou um elemento para outra peça da prancha: ele sai desta e entra
// naquela, no ponto onde caiu (a posição vale no tamanho base dela).
function moverElementoParaPeca(el, m, atual, it) {
  const aqui = m.prancha.itens.find((x) => x.id === layoutPeca);
  const destino = it.id;
  const dimD = { w: it.w, h: it.h };
  const mbD = (moldesConfig.pecas[destino] || {})[moldesConfig.tamanhoBase];
  const baseD = mbD && mbD.bbox ? EPS.tamanhoMmDoBbox(mbD.bbox) : dimD;
  const sx = baseD.w / dimD.w, sy = baseD.h / dimD.h;
  const caixa = {
    x: arred1((atual.x + aqui.x - it.x) * sx), y: arred1((atual.y + aqui.y - it.y) * sy),
    w: arred1(atual.w * sx), h: arred1(atual.h * sy)
  };
  const levar = (e) => {
    const novo = limparParaFirestore(e);
    novo.caixa = caixa;
    delete novo.ajustes; // os ajustes por tamanho eram da outra peça
    return novo;
  };
  const origem = layoutPeca;
  let novoId = el.id;
  if (!layoutModo) {
    const lista = elementosDaPeca(origem);
    const i = lista.findIndex((e) => e.id === el.id);
    if (i < 0) return;
    const [e] = lista.splice(i, 1);
    elementosDaPeca(destino).push(levar(e));
    salvarLayout(true);
  } else if (ehExtra(el.id)) {
    const nivel = abrirNivelEditor();
    if (!nivel) return;
    const { prod, alvo } = nivel;
    alvo.elementosExtras = alvo.elementosExtras || {};
    [origem, destino].forEach((pid) => {
      if (!alvo.elementosExtras[pid]) {
        alvo.elementosExtras[pid] = layoutVersao ? limparParaFirestore(((prod.elementosExtras || {})[pid]) || []) : [];
      }
    });
    const de = alvo.elementosExtras[origem];
    const i = de.findIndex((e) => e.id === el.id);
    if (i < 0) return;
    const [e] = de.splice(i, 1);
    alvo.elementosExtras[destino].push(levar(e));
    if (!de.length && !layoutVersao) delete alvo.elementosExtras[origem];
    nivel.gravar();
  } else {
    // Elemento do layout geral (ou do cliente) aberto num time: some desta
    // peça só neste time e entra na outra como elemento só do time, igual
    // a ele (com o estilo próprio daqui).
    const copia = levar(elementoNoEditor(el));
    copia.id = novoIdLayout("e");
    delete copia.oculto;
    novoId = copia.id;
    emLoteEditor(() => {
      gravarAjusteTime(el.id, (a) => { a.oculto = true; });
      const nivel = abrirNivelEditor();
      if (!nivel) return;
      const { prod, alvo } = nivel;
      alvo.elementosExtras = alvo.elementosExtras || {};
      if (!alvo.elementosExtras[destino]) {
        alvo.elementosExtras[destino] = layoutVersao ? limparParaFirestore(((prod.elementosExtras || {})[destino]) || []) : [];
      }
      alvo.elementosExtras[destino].push(copia);
      nivel.gravar();
    }).then(() => desenharEditorLayout());
  }
  layoutPeca = destino;
  layoutElSel = novoId;
  desenharEditorLayout();
  estadoSalvarLayout("Movido para " + nomePecaProducao(destino));
}

function abrirPecaNoEditor(id) {
  if (id === layoutPeca) return;
  layoutPeca = id;
  layoutElSel = "";
  desenharEditorLayout();
}

function ajusteDaProducao(prod, pecaId, elId) {
  const aj = prod && prod.layoutAjustes;
  return aj && aj[pecaId] && aj[pecaId][elId];
}

// Ajuste que vale no time (numa versão: o dela por cima do da oficial).
function ajusteDoTime(timeId, pecaId, elId, versao) {
  const t = timeId && estadoTimes[timeId] && estadoTimes[timeId].time;
  if (!t) return undefined;
  const prod = producaoDoTime(t);
  return ajusteDaProducao(producaoDaVersao(prod, versao), pecaId, elId);
}

// O que vale no editor (time e variante abertos).
function ajusteNoEditor(pecaId, elId) {
  const cid = modoCliente();
  if (cid) return ajusteDaProducao(arteDoCliente(cid), pecaId, elId);
  if (layoutAluno) return ajusteDaProducao(producaoDoTime(timeDaPrevia()), pecaId, elId);
  return ajusteDoTime(layoutModo, pecaId, elId, layoutVersao);
}

// Só o ajuste próprio da camiseta aberta (sem o do time), no editor.
function ajusteProprioIndividual(pecaId, elId) {
  const t = modoTime() && estadoTimes[modoTime()] && estadoTimes[modoTime()].time;
  return layoutAluno && t ? ajusteDaProducao(arteIndividual(producaoDoTime(t), layoutAluno), pecaId, elId) : undefined;
}

// Só o ajuste próprio da versão aberta (sem o da oficial), no editor.
function ajusteProprioVersao(pecaId, elId) {
  const t = layoutModo && estadoTimes[layoutModo] && estadoTimes[layoutModo].time;
  return layoutVersao && t ? ajusteDaProducao(producaoVersaoPropria(producaoDoTime(t), layoutVersao), pecaId, elId) : undefined;
}

function caixaNoEditor(el, m) {
  return EPS.caixaEfetiva(el, m.tam, m.base, m.dim, ajusteNoEditor(layoutPeca, el.id));
}

function cmykParaCss(c) {
  const [C, M, Y, K] = (c || [0, 0, 0, 100]).map((v) => (Number(v) || 0) / 100);
  return `rgb(${Math.round(255 * (1 - C) * (1 - K))},${Math.round(255 * (1 - M) * (1 - K))},${Math.round(255 * (1 - Y) * (1 - K))})`;
}

// Cor da tela (hex) para CMYK em % — a conta inversa de cmykParaCss, a mesma
// conversão simples usada nas artes (K = 1 − máx(R, G, B)).
function hexParaCmyk(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  const c = (x) => Math.round(((1 - x - k) / (1 - k)) * 100);
  return [c(r), c(g), c(b), Math.round(k * 100)];
}

function cmykParaHex(v) {
  const [C, M, Y, K] = (v || [0, 0, 0, 100]).map((x) => (Number(x) || 0) / 100);
  const h = (x) => Math.round(255 * (1 - x) * (1 - K)).toString(16).padStart(2, "0");
  return "#" + h(C) + h(M) + h(Y);
}

// Giro/espelho de uma imagem (brasão, logo, detalhe) no SVG, em volta do
// centro da caixa c (mm) — o mesmo que a folha EPS faz.
function transformSvgDoElemento(el, c, s) {
  const k = s || 1;
  const rot = Number(el.rotacao) || 0;
  if (!rot && !el.espelharH && !el.espelharV) return "";
  const cx = (c.x + c.w / 2) * k, cy = (c.y + c.h / 2) * k;
  return ` transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${rot}) scale(${el.espelharH ? -1 : 1} ${el.espelharV ? -1 : 1}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})"`;
}

// O texto (comandos já prontos) em SVG: sombra, segundo contorno, contorno e
// preenchimento, na mesma ordem da folha EPS. `s` = px por mm.
function svgDoTexto(comandos, el, s) {
  const d = caminhoSvg(comandos, s);
  const c1 = Number(el.contornoMm) || 0, c2 = Number(el.contorno2Mm) || 0;
  let out = "";
  const sombra = EPS.sombraDoElemento(el);
  if (sombra) {
    const cor = cmykParaCss(sombra.cmyk);
    out += `<path transform="translate(${(sombra.dx * s).toFixed(2)} ${(sombra.dy * s).toFixed(2)})" d="${d}" fill="${cor}"` +
      (c1 + c2 > 0 ? ` stroke="${cor}" stroke-width="${((c1 + c2) * 2 * s).toFixed(2)}" stroke-linejoin="round"` : "") + " />";
  }
  if (c2 > 0) out += `<path d="${d}" fill="none" stroke="${cmykParaCss(el.contorno2Cmyk || [0, 0, 0, 100])}" stroke-width="${((c1 + c2) * 2 * s).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round" />`;
  if (c1 > 0) out += `<path d="${d}" fill="none" stroke="${cmykParaCss(el.contornoCmyk)}" stroke-width="${(c1 * 2 * s).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round" />`;
  return out + `<path d="${d}" fill="${cmykParaCss(el.corCmyk)}" />`;
}

function caminhoSvg(comandos, s) {
  const f = (v) => (v * s).toFixed(2);
  return comandos.map((c) => {
    if (c.type === "M" || c.type === "L") return `${c.type}${f(c.x)} ${f(c.y)}`;
    if (c.type === "Q") return `Q${f(c.x1)} ${f(c.y1)} ${f(c.x)} ${f(c.y)}`;
    if (c.type === "C") return `C${f(c.x1)} ${f(c.y1)} ${f(c.x2)} ${f(c.y2)} ${f(c.x)} ${f(c.y)}`;
    return "Z";
  }).join("");
}

function iconeElementoLayout(el) {
  if (el.tipo === "brasao") return icone("shield");
  if (el.tipo === "logo") return icone("tag");
  if (el.tipo === "detalhe") return icone("waves");
  if (el.tipo === "imagem") return icone("image");
  if (el.tipo === "forma") return icone(ICONE_FORMA[el.forma] || "square");
  if (el.tipo === "numero") return icone("hash");
  if (el.campo === "tamanho") return icone("shirt");
  if (el.campo === "time") return icone("users");
  if (el.campo === "fixo") return icone("case-upper");
  return icone("type");
}

function rotuloElementoLayout(el) {
  if (el.tipo === "brasao") return "Brasão";
  if (el.tipo === "logo") return "Logo da empresa";
  if (el.tipo === "detalhe") return "Detalhe da manga";
  if (el.tipo === "imagem") return "Imagem: " + ((el.arquivo && el.arquivo.nomeArquivo) || "(sem arquivo)");
  if (el.tipo === "forma") return "Forma: " + (EPS.FORMAS[el.forma] || "Retângulo");
  if (el.tipo === "numero") return "Número";
  if (el.campo === "tamanho") return "Tamanho";
  if (el.campo === "time") return "Nome do time";
  if (el.campo === "fixo") return "Texto: " + (el.texto || "(vazio)");
  return el.campo === "nomeCompleto" ? "Nome completo" : "Nome na camiseta";
}

function renderizarPalcoLayout() {
  const palco = document.getElementById("layoutPalco");
  if (!palco || layoutArrastando) return;
  palco.innerHTML = "";
  const m = medidasLayout();
  if (!m) {
    desenharPrancha(palco, null);
    palco.style.width = "";
    palco.style.height = "";
    palco.innerHTML = `<p class="arte-palco-vazio">Sem molde de corte de "${escapeHtmlAdmin(nomePecaProducao(layoutPeca))}". Envie os moldes na aba <strong>Tamanhos</strong>.</p>`;
    return;
  }
  const { dim, base, s } = m;
  palco.style.width = dim.w * s + "px";
  palco.style.height = dim.h * s + "px";
  desenharReguas(palco, dim, s);
  desenharPrancha(palco, m);
  const time = timeDaPrevia();
  const prod = producaoDoTime(time);

  // Arte do time (por baixo) e o molde por cima (a prévia do molde é
  // transparente, só as linhas).
  if (m.molde.virtual) {
    const fundo = ((layoutConfig.pecas.etiquetaTam || {}).fundoCmyk) || [0, 0, 0, 0];
    palco.insertAdjacentHTML("beforeend",
      `<div class="layout-fundo-etiqueta" style="position:absolute;inset:0;background:${cmykParaCss(fundo)}"></div>`);
  }
  // Na prancha o palco é transparente: o branco do molde só dentro do contorno.
  if (m.prancha && m.molde.contorno) {
    palco.insertAdjacentHTML("beforeend",
      `<svg class="layout-arte" viewBox="0 0 ${dim.w.toFixed(2)} ${dim.h.toFixed(2)}" preserveAspectRatio="none"
        style="left:0;top:0;width:${dim.w * s}px;height:${dim.h * s}px"><path d="${escAttr(m.molde.contorno)}" fill="#fff" /></svg>`);
  }
  // Cor base do time (camiseta lisa), recortada no molde.
  const corEd = m.molde.virtual ? null : EPS.corBaseDaPeca(prod, layoutPeca);
  if (corEd) {
    const idClipCor = "lb" + Math.random().toString(36).slice(2, 8);
    const clipCor = m.molde.contorno ? `<clipPath id="${idClipCor}"><path d="${escAttr(m.molde.contorno)}" /></clipPath>` : "";
    palco.insertAdjacentHTML("beforeend",
      `<svg class="layout-arte" viewBox="0 0 ${dim.w.toFixed(2)} ${dim.h.toFixed(2)}" preserveAspectRatio="none"
        style="left:0;top:0;width:${dim.w * s}px;height:${dim.h * s}px">${clipCor}
        <rect x="0" y="0" width="${dim.w.toFixed(2)}" height="${dim.h.toFixed(2)}" fill="${cmykParaCss(corEd)}"${clipCor ? ` clip-path="url(#${idClipCor})"` : ""} /></svg>`);
  }
  const adEd = m.molde.virtual ? null : EPS.arteDaPeca(prod, layoutPeca);
  const arte = adEd && adEd.arte;
  if (arte && arte.previaUrl) {
    const c = EPS.caixaArte(arte, base, dim, sangriaDaPrevia());
    // Recortada no formato do molde, como vai sair na folha.
    const idClip = "lc" + Math.random().toString(36).slice(2, 8);
    const clip = m.molde.contorno ? `<clipPath id="${idClip}"><path d="${escAttr(m.molde.contorno)}" /></clipPath>` : "";
    palco.insertAdjacentHTML("beforeend",
      `<svg class="layout-arte" viewBox="0 0 ${dim.w.toFixed(2)} ${dim.h.toFixed(2)}" preserveAspectRatio="none"
        style="left:0;top:0;width:${dim.w * s}px;height:${dim.h * s}px">${clip}
        <image href="${escAttr(urlPreviaGrande(arte.previaUrl))}" x="${c.x.toFixed(2)}" y="${c.y.toFixed(2)}"
          width="${c.w.toFixed(2)}" height="${c.h.toFixed(2)}" preserveAspectRatio="none"${clip ? ` clip-path="url(#${idClip})"` : ""} /></svg>`);
  }
  if (m.molde.contorno) {
    palco.insertAdjacentHTML("beforeend",
      `<svg class="arte-palco-molde" viewBox="0 0 ${dim.w.toFixed(2)} ${dim.h.toFixed(2)}" preserveAspectRatio="none">` +
      `<path d="${escAttr(m.molde.contorno)}" fill="none" stroke="#111" stroke-width="${(1.2 / s).toFixed(2)}" stroke-linejoin="round" /></svg>`);
  } else if (m.molde.previaUrl) {
    palco.insertAdjacentHTML("beforeend",
      `<img class="arte-palco-molde" src="${escAttr(urlPreviaGrande(m.molde.previaUrl))}" alt="" draggable="false" />`);
  }

  const fonte = fonteProntaDoTime(time);
  const selVarios = idsSelecionados();
  palco.classList.toggle("varios-selecionados", selVarios.length > 1);
  elementosNoEditor().forEach((elGeral) => {
    const ajTime = ehExtra(elGeral.id) ? undefined : ajusteNoEditor(layoutPeca, elGeral.id);
    // Oculto neste time: aparece apagado (dá para selecionar e mostrar de novo).
    const el = EPS.elementoDoTime(elGeral, ajTime) || elGeral;
    const oculto = ocultoNoEditor(elGeral, ajTime);
    const c = caixaNoEditor(el, m);
    const div = document.createElement("div");
    const temAjusteTime = !!ajTime;
    div.className = "arte-el arte-el-" + el.tipo + (el.id === layoutElSel ? " selecionado" : "") +
      (temAjusteTime ? " ajuste-time" : "") + (oculto ? " oculto-time" : "") +
      (el.id !== layoutElSel && selVarios.includes(el.id) ? " selecionado-junto" : "");
    div.dataset.id = elGeral.id;
    div.dataset.rotulo = rotuloElementoLayout(el) + (oculto ? " (oculto)" : "");
    div.style.left = c.x * s + "px";
    div.style.top = c.y * s + "px";
    div.style.width = c.w * s + "px";
    div.style.height = c.h * s + "px";
    if (ehCaixaImagem(el)) {
      const url = imagemDaCaixa(el, prod, layoutPeca);
      div.innerHTML = url
        ? `<img src="${escAttr(urlPreviaGrande(url))}" alt="" draggable="false" style="object-fit:${EPS.imagemLivre(el) ? "fill" : "contain"}" />`
        : `<span class="arte-el-rotulo">${el.tipo === "logo" ? "Logo<br>(envie em Configurações)" : el.tipo === "detalhe" ? "Detalhe da manga" : el.tipo === "imagem" ? "Imagem" : "Brasão"}</span>`;
    } else if (el.tipo === "forma") {
      div.innerHTML = `<svg class="arte-el-svg" width="${c.w * s}" height="${c.h * s}" overflow="visible">${svgDaForma(el, c, s, true)}</svg>`;
    } else if (fonte) {
      div.innerHTML = svgTextoNoPalco(el, c, s, fonte, amostraComTam(amostraLayout, m.tam, time), el.id === layoutElSel);
    } else {
      div.innerHTML = `<span class="arte-el-rotulo">${escapeHtmlAdmin(rotuloElementoLayout(el))}${time ? "" : "<br>(escolha um time para ver a fonte)"}</span>`;
    }
    // Giro e espelho: a caixa inteira gira (texto, imagem e seleção).
    const rot = Number(el.rotacao) || 0;
    if (rot || el.espelharH || el.espelharV) {
      div.style.transform = `rotate(${rot}deg)`;
      const alvoEsp = div.querySelector("svg, img");
      if (alvoEsp && (el.espelharH || el.espelharV)) alvoEsp.style.transform = `scale(${el.espelharH ? -1 : 1}, ${el.espelharV ? -1 : 1})`;
    }
    if (el.travado) div.classList.add("travado");
    // Girar: logo fora de cada canto (como no BlankBuilder) ou pela bolinha.
    ["nw", "ne", "sw", "se"].forEach((canto) => {
      const z = document.createElement("span");
      z.className = "arte-el-giro-canto giro-" + canto;
      z.dataset.giroCanto = canto;
      z.title = "Arraste para girar (Shift: de 15 em 15°)";
      div.appendChild(z);
    });
    // Cantos: escalam por igual (Shift: livre), o canto oposto fica parado.
    let alca = null;
    ["nw", "ne", "sw", "se"].forEach((canto) => {
      const a = document.createElement("span");
      a.className = "arte-el-alca canto-" + canto;
      a.dataset.canto = canto;
      div.appendChild(a);
      if (canto === "se") alca = a;
    });
    const alcaGiro = document.createElement("span");
    alcaGiro.className = "arte-el-giro";
    alcaGiro.title = "Girar (Shift: de 15 em 15°)";
    div.appendChild(alcaGiro);
    // Alças das bordas: puxar estica ou espreme (distorce) o elemento.
    ["e", "w", "n", "s"].forEach((lado) => {
      const a = document.createElement("span");
      a.className = "arte-el-lado arte-el-lado-" + lado;
      a.dataset.lado = lado;
      a.title = lado === "e" || lado === "w" ? "Puxe para esticar ou espremer na largura" : "Puxe para esticar ou espremer na altura";
      div.appendChild(a);
    });
    posicionarLados(div, el, c, s, amostraComTam(amostraLayout, m.tam, time));
    ligarArrasteLayout(div, alca, elGeral, alcaGiro);
    palco.appendChild(div);
    if (el.id === layoutElSel && selVarios.length <= 1) mostrarMedidaSelecao(c, Number(el.rotacao) || 0, m.s);
  });
  agendar3dEditor();
}

// Medida da seleção embaixo dela (ex.: "26,0 × 13,7 cm"), como no BlankBuilder.
function mostrarMedidaSelecao(c, graus, s, texto) {
  const palco = document.getElementById("layoutPalco");
  if (!palco) return;
  let b = palco.querySelector(".medida-selecao");
  if (!c) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement("div");
    b.className = "medida-selecao";
    palco.appendChild(b);
  }
  const r = (graus * Math.PI) / 180;
  const meiaAltura = (Math.abs(c.w * Math.sin(r)) + Math.abs(c.h * Math.cos(r))) / 2;
  b.style.left = (c.x + c.w / 2) * s + "px";
  b.style.top = ((c.y + c.h / 2 + meiaAltura) * s + 10) + "px";
  b.textContent = texto || medidasTxt(c.w, c.h);
}

// Setas do teclado: movem o elemento selecionado 1 mm (Shift: 10 mm). O
// desenho acompanha na hora; grava uma vez só, quando as teclas param.
let empurraoLayout = null; // { chave, m, caixas: [{ id, c }], timer }

function editorLayoutVisivel() {
  return !!(elEditorLayout && elEditorLayout.isConnected && !elEditorLayout.closest(".oculto") &&
    elEditorLayout.querySelector("#layoutPalco"));
}

function empurrarSelecionado(dx, dy) {
  const els = elementosSelecionados().filter((e) => !elementoNoEditor(e).travado);
  const m = medidasLayout();
  if (!els.length || !m) return;
  const chave = els.map((e) => e.id).join(",");
  if (!empurraoLayout || empurraoLayout.chave !== chave) {
    if (empurraoLayout) { clearTimeout(empurraoLayout.timer); empurraoLayout.gravar(); }
    const novo = { chave, m, caixas: els.map((e) => ({ id: e.id, c: caixaNoEditor(e, m) })) };
    novo.gravar = () => {
      if (empurraoLayout === novo) empurraoLayout = null;
      gravarCaixasEmLote(novo.m, novo.caixas.map((x) => ({ id: x.id, caixa: x.c })));
    };
    empurraoLayout = novo;
  }
  const e = empurraoLayout;
  e.caixas.forEach((x) => {
    x.c = { ...x.c, x: x.c.x + dx, y: x.c.y + dy };
    const div = elEditorLayout.querySelector(`.arte-el[data-id="${CSS.escape(x.id)}"]`);
    if (div) {
      div.style.left = x.c.x * m.s + "px";
      div.style.top = x.c.y * m.s + "px";
    }
  });
  const prim = e.caixas.find((x) => x.id === layoutElSel) || e.caixas[0];
  const campoX = elEditorLayout.querySelector('[data-cx="x"]');
  const campoY = elEditorLayout.querySelector('[data-cx="y"]');
  if (campoX) campoX.value = emUnidade(prim.c.x);
  if (campoY) campoY.value = emUnidade(prim.c.y);
  if (e.caixas.length === 1) mostrarMedidaSelecao(prim.c, Number(elementoNoEditor(elementosNoEditor().find((x) => x.id === prim.id) || {}).rotacao) || 0, m.s);
  clearTimeout(e.timer);
  e.timer = setTimeout(e.gravar, 450);
}

// ---------------- Operações de elemento (atalhos e botões) ----------------
let elementoCopiado = null; // Ctrl+C: lista de elementos copiados

// ---------------- Seleção de vários elementos ----------------
// layoutElSel é o principal (o do painel); layoutSelExtra são os outros. Os
// extras só valem enquanto o principal for o mesmo que os escolheu
// (layoutSelDono): qualquer código que troque layoutElSel direto volta a
// uma seleção simples sem precisar saber disto.
let layoutSelExtra = [];
let layoutSelDono = "";

function idsSelecionados() {
  if (!layoutElSel) return [];
  const existe = new Set(elementosNoEditor().map((e) => e.id));
  const ids = [layoutElSel].concat(layoutSelDono === layoutElSel ? layoutSelExtra : []);
  return ids.filter((id, i) => existe.has(id) && ids.indexOf(id) === i);
}

function elementosSelecionados() {
  const ids = idsSelecionados();
  return elementosNoEditor().filter((e) => ids.includes(e.id));
}

function definirSelecao(ids, principal) {
  const lista = ids.filter((id, i) => id && ids.indexOf(id) === i);
  layoutElSel = principal && lista.includes(principal) ? principal : lista[lista.length - 1] || "";
  layoutSelExtra = lista.filter((id) => id !== layoutElSel);
  layoutSelDono = layoutElSel;
}

function alternarNaSelecao(id) {
  const atuais = idsSelecionados();
  if (atuais.includes(id)) definirSelecao(atuais.filter((x) => x !== id));
  else definirSelecao(atuais.concat(id), id);
}

function redesenharSelecao() {
  renderizarPalcoLayout();
  renderizarPainelLayout();
}

// Caixa (mm) que envolve várias caixas.
function caixaQueEnvolve(caixas) {
  const x1 = Math.min(...caixas.map((c) => c.x)), y1 = Math.min(...caixas.map((c) => c.y));
  const x2 = Math.max(...caixas.map((c) => c.x + c.w)), y2 = Math.max(...caixas.map((c) => c.y + c.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// Grava as caixas novas de vários elementos numa gravação só (um desfazer).
function gravarCaixasEmLote(m, novas) {
  const els = elementosNoEditor();
  return emLoteEditor(() => {
    novas.forEach(({ id, caixa }) => {
      const el = els.find((e) => e.id === id);
      if (el) gravarCaixaLayout(el, m, caixa);
    });
  }).then(redesenharSelecao);
}

// Alinhar ou distribuir os selecionados entre si (ou na peça, com um só).
function alinharSelecionados(como) {
  const m = medidasLayout();
  const els = elementosSelecionados().filter((e) => !elementoNoEditor(e).travado);
  if (!m || !els.length) return;
  const caixas = els.map((e) => ({ id: e.id, c: caixaNoEditor(e, m) }));
  const g = caixas.length > 1 ? caixaQueEnvolve(caixas.map((x) => x.c)) : { x: 0, y: 0, w: m.dim.w, h: m.dim.h };
  let novas;
  if (como === "distribuirH" || como === "distribuirV") {
    if (caixas.length < 3) { estadoSalvarLayout("Distribuir precisa de 3 ou mais elementos"); return; }
    const [p, t] = como === "distribuirH" ? ["x", "w"] : ["y", "h"];
    const ord = caixas.slice().sort((a, b) => (a.c[p] + a.c[t] / 2) - (b.c[p] + b.c[t] / 2));
    const ocupado = ord.reduce((s, x) => s + x.c[t], 0);
    const vao = (g[t] - ocupado) / (ord.length - 1);
    let pos = g[p];
    novas = ord.map((x) => {
      const c = { ...x.c, [p]: pos };
      pos += x.c[t] + vao;
      return { id: x.id, caixa: c };
    });
  } else {
    novas = caixas.map(({ id, c }) => {
      const n = { ...c };
      if (como === "esquerda") n.x = g.x;
      else if (como === "centroH") n.x = g.x + (g.w - c.w) / 2;
      else if (como === "direita") n.x = g.x + g.w - c.w;
      else if (como === "topo") n.y = g.y;
      else if (como === "meio") n.y = g.y + (g.h - c.h) / 2;
      else if (como === "base") n.y = g.y + g.h - c.h;
      return { id, caixa: n };
    });
  }
  gravarCaixasEmLote(m, novas);
}

function excluirSelecionados() {
  const els = elementosSelecionados();
  if (els.length < 2) { if (els[0]) excluirElementoLayout(els[0]); return; }
  layoutElSel = "";
  emLoteEditor(() => els.forEach((e) => excluirElementoLayout(e, true)))
    .then(() => { estadoSalvarLayout(`${els.length} elementos ${layoutModo ? "excluídos/ocultos" : "excluídos"} — Ctrl+Z desfaz`); desenharEditorLayout(); });
}

function duplicarSelecionados(lista, deslocar) {
  const els = lista || elementosSelecionados();
  if (!els.length) return;
  if (els.length === 1) { duplicarElementoLayout(els[0], deslocar); return; }
  const novos = [];
  emLoteEditor(() => els.forEach((e) => novos.push(duplicarElementoLayout(e, deslocar, true))))
    .then(() => { definirSelecao(novos.filter(Boolean)); desenharEditorLayout(); });
}

function travarSelecionados(travar) {
  const els = elementosSelecionados();
  emLoteEditor(() => els.forEach((e) => gravarEstiloElemento(e.id, "travado", travar, true)))
    .then(redesenharSelecao);
}

// Laço: arrastar no fundo do palco desenha um retângulo e seleciona o que
// ele tocar (Shift: soma à seleção). Clique sem arrastar solta a seleção.
function selecionarPorLaco(ev, fundo) {
  const palco = document.getElementById("layoutPalco");
  const m = medidasLayout();
  if (!palco || !m) return;
  const r0 = palco.getBoundingClientRect();
  const somar = ev.shiftKey || ev.ctrlKey || ev.metaKey;
  const antes = somar ? idsSelecionados() : [];
  const p0 = { x: ev.clientX - r0.left, y: ev.clientY - r0.top };
  let laco = null, ids = antes;
  fundo.setPointerCapture(ev.pointerId);
  const mover = (e) => {
    const r = palco.getBoundingClientRect();
    const p1 = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (!laco && Math.hypot(p1.x - p0.x, p1.y - p0.y) < 4) return;
    if (!laco) {
      laco = document.createElement("div");
      laco.className = "laco-selecao";
      palco.appendChild(laco);
    }
    const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y), w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
    Object.assign(laco.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
    const sel = { x: x / m.s, y: y / m.s, w: w / m.s, h: h / m.s };
    const dentro = elementosNoEditor().filter((el) => {
      const c = caixaNoEditor(el, m);
      return c.x < sel.x + sel.w && c.x + c.w > sel.x && c.y < sel.y + sel.h && c.y + c.h > sel.y;
    }).map((el) => el.id);
    ids = antes.concat(dentro.filter((id) => !antes.includes(id)));
    palco.querySelectorAll(".arte-el").forEach((d) => d.classList.toggle("selecionado-junto", ids.includes(d.dataset.id)));
  };
  const soltar = () => {
    fundo.removeEventListener("pointermove", mover);
    fundo.removeEventListener("pointerup", soltar);
    fundo.removeEventListener("pointercancel", soltar);
    if (laco) {
      laco.remove();
      definirSelecao(ids, ids.includes(layoutElSel) ? layoutElSel : undefined);
      if (ids.length > 1) estadoSalvarLayout(`${ids.length} elementos selecionados`);
      redesenharSelecao();
    } else if (layoutElSel && !somar) {
      layoutElSel = "";
      redesenharSelecao();
    }
  };
  fundo.addEventListener("pointermove", mover);
  fundo.addEventListener("pointerup", soltar);
  fundo.addEventListener("pointercancel", soltar);
}

// Zoom do palco: 100% = a peça inteira cabendo na tela. Com `ev` (rodinha),
// o ponto embaixo do mouse fica parado.
let zoomPendente = null;
function mudarZoomLayout(novo, ev) {
  const z = Math.min(8, Math.max(0.25, novo));
  if (!zoomPendente) {
    const palco = document.getElementById("layoutPalco");
    const fundo = palco && palco.closest(".estudio-palco-fundo");
    const r = palco && palco.getBoundingClientRect();
    zoomPendente = { de: layoutZoom, ancora: ev && r ? { x: ev.clientX - r.left, y: ev.clientY - r.top, fundo } : null };
    requestAnimationFrame(() => {
      const pend = zoomPendente;
      zoomPendente = null;
      renderizarPalcoLayout();
      const v = elEditorLayout && elEditorLayout.querySelector(".estudio-zoom-valor");
      if (v) v.textContent = Math.round(layoutZoom * 100) + "%";
      if (pend.ancora && pend.ancora.fundo) {
        const k = layoutZoom / pend.de - 1;
        pend.ancora.fundo.scrollLeft += pend.ancora.x * k;
        pend.ancora.fundo.scrollTop += pend.ancora.y * k;
      }
    });
  }
  layoutZoom = Math.round(z * 100) / 100;
}

// Lista de atalhos (tecla ?).
function mostrarAtalhosEditor() {
  if (document.querySelector(".atalhos-editor")) return;
  const linhas = [
    ["Clique", "Seleciona"], ["Shift + clique", "Põe ou tira da seleção"], ["Arrastar no fundo", "Seleciona vários (laço)"],
    ["Ctrl + A", "Seleciona tudo da peça"], ["Esc", "Solta a seleção"],
    ["← ↑ → ↓", "Move 1 mm (Shift: 10 mm)"], ["Ctrl ao arrastar", "Sem guias magnéticas (ímã)"], ["Alt + arrastar", "Copia (a cópia fica onde soltar)"],
    ["Canto da caixa", "Escala por igual (Shift: livre)"], ["Logo fora do canto", "Gira (gruda em 0/90°; Shift: 15 em 15°)"],
    ["V / H / U", "Selecionar / Mão / Formas"], ["Espaço + arrastar", "Move a tela (ou botão direito)"],
    ["Rodinha", "Zoom no ponto do mouse"], ["Duplo clique no fundo", "Ajusta à tela"], ["Ctrl + V", "Cola uma imagem copiada"],
    ["Ctrl + Z / Ctrl + Y", "Desfaz / refaz"], ["Ctrl + C / Ctrl + V", "Copia / cola"], ["Ctrl + D", "Duplica"],
    ["Delete", "Exclui (no time: oculta)"], ["] / [", "Uma camada para frente / para trás"],
    ["Ctrl + ] / Ctrl + [", "Para a frente de tudo / para trás de tudo"], ["Ctrl + Shift + L", "Trava ou destrava"],
    ["+ / − / 0", "Aumenta / diminui / ajusta à tela"]
  ];
  const caixa = document.createElement("div");
  caixa.className = "atalhos-editor";
  caixa.setAttribute("role", "dialog");
  caixa.setAttribute("aria-label", "Atalhos do editor");
  caixa.innerHTML = `<div class="atalhos-editor-caixa"><h3>Atalhos do editor</h3><dl>${linhas.map(([k, v]) =>
    `<dt>${k.split(" / ").map((t) => `<kbd>${escapeHtmlAdmin(t)}</kbd>`).join(" / ")}</dt><dd>${escapeHtmlAdmin(v)}</dd>`).join("")}</dl>
    <button type="button" class="secundario">Fechar</button></div>`;
  const fechar = () => { caixa.remove(); document.removeEventListener("keydown", tecla, true); };
  const tecla = (e) => { if (e.key === "Escape" || e.key === "?") { e.preventDefault(); e.stopPropagation(); fechar(); } };
  caixa.addEventListener("click", (e) => { if (e.target === caixa || e.target.tagName === "BUTTON") fechar(); });
  document.addEventListener("keydown", tecla, true);
  document.body.appendChild(caixa);
  caixa.querySelector("button").focus();
}

// ---------------- Elementos só do time (no "Editar arte" do pedido) ----------------
// Além de ajustar os do layout geral, o pedido pode ter elementos próprios:
// producao.elementosExtras[pecaId] (numa versão, producao.versoes[id].elementosExtras,
// que substitui a lista da oficial naquela peça).

// Os extras que valem no editor (time e variante abertos), só leitura.
function extrasNoEditor(pecaId) {
  if (!layoutModo) return [];
  const cid = modoCliente();
  if (cid) return ((arteDoCliente(cid) || {}).elementosExtras || {})[pecaId || layoutPeca] || [];
  if (layoutAluno) {
    const tc = estadoTimes[modoTime()] && estadoTimes[modoTime()].time;
    return ((arteIndividual(producaoDoTime(tc), layoutAluno) || {}).elementosExtras || {})[pecaId || layoutPeca] || [];
  }
  const t = timeDaPrevia();
  return ((producaoDoTime(t).elementosExtras) || {})[pecaId || layoutPeca] || [];
}

function ehExtra(elId) {
  return extrasNoEditor().some((e) => e.id === elId);
}

// Todos os elementos da peça aberta no editor: os gerais e, no pedido, os do time.
function elementosNoEditor() {
  return elementosBaseNoEditor(layoutPeca).concat(extrasNoEditor());
}

// Muda a lista de extras da peça aberta e grava no time (com desfazer).
function mudarExtrasTime(mudar) {
  const nivel = abrirNivelEditor();
  if (!nivel) return Promise.resolve();
  const { prod, alvo } = nivel;
  alvo.elementosExtras = alvo.elementosExtras || {};
  if (!alvo.elementosExtras[layoutPeca]) {
    // Versão mexendo pela primeira vez: parte da lista da oficial.
    alvo.elementosExtras[layoutPeca] = layoutVersao
      ? limparParaFirestore(((prod.elementosExtras || {})[layoutPeca]) || []) : [];
  }
  mudar(alvo.elementosExtras[layoutPeca]);
  if (!alvo.elementosExtras[layoutPeca].length && !layoutVersao) delete alvo.elementosExtras[layoutPeca];
  if (!Object.keys(alvo.elementosExtras).length) delete alvo.elementosExtras;
  return nivel.gravar();
}

// Muda um extra (pelo id) e grava.
function mudarExtra(elId, mudar) {
  return mudarExtrasTime((lista) => {
    const e = lista.find((x) => x.id === elId);
    if (e) mudar(e);
  });
}

function elementoSelecionado() {
  return elementosNoEditor().find((e) => e.id === layoutElSel) || null;
}

function duplicarElementoLayout(el, deslocar, semDesenhar) {
  // No pedido, a cópia leva o que vale no time (posição e estilo próprios).
  const base = layoutModo && !ehExtra(el.id) ? elementoNoEditor(el) : el;
  const copia = limparParaFirestore(base);
  copia.id = novoIdLayout("e");
  const d = deslocar == null ? 10 : deslocar;
  const ddx = typeof d === "object" ? d.x : d, ddy = typeof d === "object" ? d.y : d;
  const m = medidasLayout();
  const caixaBase = layoutModo && m && !ehExtra(el.id)
    ? caixaNoEditor(el, { ...m, tam: moldesConfig.tamanhoBase || m.tam, dim: m.base })
    : copia.caixa;
  copia.caixa = { ...caixaBase, x: arred1(caixaBase.x + ddx), y: arred1(caixaBase.y + ddy) };
  delete copia.ajustes;
  delete copia.travado;
  if (semDesenhar) {
    if (layoutModo) mudarExtrasTime((lista) => lista.push(copia));
    else { elementosDaPeca(layoutPeca).push(copia); salvarLayout(true); }
    return copia.id;
  }
  layoutElSel = copia.id;
  if (layoutModo) {
    mudarExtrasTime((lista) => lista.push(copia)).then(() => desenharEditorLayout());
    return copia.id;
  }
  elementosDaPeca(layoutPeca).push(copia);
  salvarLayout(true);
  desenharEditorLayout();
  return copia.id;
}

function excluirElementoLayout(el, semDesenhar) {
  if (layoutModo) {
    if (ehExtra(el.id)) {
      layoutElSel = "";
      const p = mudarExtrasTime((lista) => { const i = lista.findIndex((x) => x.id === el.id); if (i >= 0) lista.splice(i, 1); });
      if (!semDesenhar) p.then(() => { estadoSalvarLayout("Excluído — Ctrl+Z desfaz"); desenharEditorLayout(); });
    } else {
      // Do layout geral não se apaga no pedido: oculta só neste time.
      const p = gravarAjusteTime(el.id, (a) => { a.oculto = true; });
      if (!semDesenhar) {
        p.then(() => { renderizarPalcoLayout(); renderizarPainelLayout(); });
        estadoSalvarLayout("Oculto neste time — Ctrl+Z desfaz");
      }
    }
    return;
  }
  const els = elementosDaPeca(layoutPeca);
  const i = els.indexOf(el);
  if (i < 0) return;
  els.splice(i, 1);
  layoutElSel = "";
  salvarLayout(true);
  if (semDesenhar) return;
  estadoSalvarLayout("Excluído — Ctrl+Z desfaz");
  desenharEditorLayout();
}

// Camadas: arrastar na lista muda a ordem (a de cima da lista fica por cima
// no desenho). No pedido, só entre os elementos do próprio nível.
function ligarArrasteCamadas(painel, els) {
  const podeMover = (id) => !layoutModo || ehExtra(id);
  let origem = "";
  painel.querySelectorAll("li[data-id]").forEach((li) => {
    if (!podeMover(li.dataset.id)) return;
    li.draggable = true;
    li.classList.add("arrastavel");
    li.addEventListener("dragstart", (ev) => {
      origem = li.dataset.id;
      li.classList.add("arrastando");
      ev.dataTransfer.effectAllowed = "move";
      try { ev.dataTransfer.setData("text/plain", origem); } catch (e) { /* ok */ }
    });
    li.addEventListener("dragend", () => {
      origem = "";
      painel.querySelectorAll(".soltar-acima, .soltar-abaixo, .arrastando").forEach((x) => x.classList.remove("soltar-acima", "soltar-abaixo", "arrastando"));
    });
    li.addEventListener("dragover", (ev) => {
      if (!origem || origem === li.dataset.id) return;
      ev.preventDefault();
      const r = li.getBoundingClientRect();
      const acima = ev.clientY < r.top + r.height / 2;
      li.classList.toggle("soltar-acima", acima);
      li.classList.toggle("soltar-abaixo", !acima);
    });
    li.addEventListener("dragleave", () => li.classList.remove("soltar-acima", "soltar-abaixo"));
    li.addEventListener("drop", (ev) => {
      if (!origem || origem === li.dataset.id) return;
      ev.preventDefault();
      const acima = li.classList.contains("soltar-acima");
      reordenarCamada(origem, li.dataset.id, acima);
    });
  });
}

// Põe `id` logo acima (no desenho: na frente) ou abaixo de `alvoId`.
function reordenarCamada(id, alvoId, acima) {
  const mover = (lista) => {
    const i = lista.findIndex((x) => x.id === id);
    if (i < 0 || !lista.some((x) => x.id === alvoId)) return false;
    const [item] = lista.splice(i, 1);
    const j = lista.findIndex((x) => x.id === alvoId);
    lista.splice(acima ? j + 1 : j, 0, item);
    return true;
  };
  if (layoutModo) {
    if (!ehExtra(id) || !ehExtra(alvoId)) return;
    mudarExtrasTime((lista) => mover(lista)).then(() => { renderizarPalcoLayout(); renderizarPainelLayout(); });
    return;
  }
  if (!mover(elementosDaPeca(layoutPeca))) return;
  salvarLayout(true);
  renderizarPalcoLayout();
  renderizarPainelLayout();
}

// Ordem das camadas: o fim da lista fica por cima. `para`: "frente",
// "tras", "topo" ou "fundo".
function moverCamadaLayout(el, para) {
  const mover = (els, i) => {
    const [item] = els.splice(i, 1);
    const j = para === "topo" ? els.length : para === "fundo" ? 0
      : para === "frente" ? Math.min(els.length, i + 1) : Math.max(0, i - 1);
    els.splice(j, 0, item);
  };
  if (layoutModo) {
    // No pedido, a ordem é entre os elementos do time (que ficam por cima).
    if (ehExtra(el.id)) {
      mudarExtrasTime((lista) => mover(lista, lista.findIndex((x) => x.id === el.id)))
        .then(() => { renderizarPalcoLayout(); renderizarPainelLayout(); });
    }
    return;
  }
  const els = elementosDaPeca(layoutPeca);
  const i = els.indexOf(el);
  if (i < 0) return;
  mover(els, i);
  salvarLayout(true);
  renderizarPalcoLayout();
  renderizarPainelLayout();
}

document.addEventListener("keydown", (ev) => {
  if (!editorLayoutVisivel() || ev.altKey) return;
  const alvo = ev.target;
  if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "SELECT" || alvo.tagName === "TEXTAREA" || alvo.isContentEditable)) return;
  if (document.querySelector(".modal-pix:not(.oculto), .lightbox:not(.oculto)")) return;
  const ctrl = ev.ctrlKey || ev.metaKey;
  const tecla = ev.key.toLowerCase();
  const el = elementoSelecionado();
  if (ev.code === "Space" && !ctrl) {
    ev.preventDefault();
    if (!espacoApertado) { espacoApertado = true; atualizarFerramentasUI(); }
    return;
  }

  if (ctrl && tecla === "z") { ev.preventDefault(); (ev.shiftKey ? refazerEditor : desfazerEditor)(); return; }
  if (ctrl && tecla === "y") { ev.preventDefault(); refazerEditor(); return; }
  const sel = elementosSelecionados();
  if (ctrl && tecla === "a") {
    ev.preventDefault();
    definirSelecao(elementosNoEditor().map((e) => e.id), layoutElSel);
    estadoSalvarLayout(`${idsSelecionados().length} elementos selecionados`);
    redesenharSelecao();
    return;
  }
  if (ctrl && tecla === "c" && sel.length) {
    elementoCopiado = sel.map((e) => limparParaFirestore(layoutModo ? elementoNoEditor(e) : e));
    estadoSalvarLayout(sel.length > 1 ? `${sel.length} copiados — Ctrl+V cola` : "Copiado — Ctrl+V cola");
    return;
  }
  if (ctrl && tecla === "v" && elementoCopiado) { ev.preventDefault(); duplicarSelecionados([].concat(elementoCopiado)); return; }
  if (ctrl && tecla === "v") return; // deixa o "paste" (imagem copiada de fora)
  if (ctrl && tecla === "d" && sel.length) { ev.preventDefault(); duplicarSelecionados(); return; }
  if (ctrl && ev.shiftKey && tecla === "l" && sel.length) {
    ev.preventDefault();
    travarSelecionados(!sel.every((e) => elementoNoEditor(e).travado));
    return;
  }
  if ((ev.key === "]" || ev.key === "[") && el && sel.length === 1) {
    ev.preventDefault();
    moverCamadaLayout(el, ev.key === "]" ? (ctrl ? "topo" : "frente") : (ctrl ? "fundo" : "tras"));
    return;
  }
  if (ctrl) return;

  if (ev.key === "?") { ev.preventDefault(); mostrarAtalhosEditor(); return; }
  if (tecla === "v" && !ev.shiftKey) { escolherFerramenta("selecionar"); return; }
  if (tecla === "h" && !ev.shiftKey) { escolherFerramenta("mao"); return; }
  if (tecla === "u" && !ev.shiftKey) { escolherFerramenta("forma"); return; }
  if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); mudarZoomLayout(layoutZoom * 1.25); return; }
  if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); mudarZoomLayout(layoutZoom * 0.8); return; }
  if (ev.key === "0") { ev.preventDefault(); mudarZoomLayout(1); return; }
  if (ev.key === "Escape") {
    if (contaGotasAlvo) { sairContaGotas(); return; }
    if (ferramentaEditor !== "selecionar") { escolherFerramenta("selecionar"); estadoSalvarLayout(""); return; }
    if (layoutElSel) { layoutElSel = ""; renderizarPalcoLayout(); renderizarPainelLayout(); }
    return;
  }
  if ((ev.key === "Delete" || ev.key === "Backspace") && sel.length) {
    ev.preventDefault();
    excluirSelecionados();
    return;
  }
  const passos = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!passos[ev.key] || !sel.length) return;
  ev.preventDefault();
  if (sel.every((e) => elementoNoEditor(e).travado)) { estadoSalvarLayout(sel.length > 1 ? "Elementos travados" : "Elemento travado"); return; }
  const k = ev.shiftKey ? 10 : 1;
  empurrarSelecionado(passos[ev.key][0] * k, passos[ev.key][1] * k);
});

document.addEventListener("keyup", (ev) => {
  if (ev.code === "Space" && espacoApertado) { espacoApertado = false; atualizarFerramentasUI(); }
});
window.addEventListener("blur", () => { if (espacoApertado) { espacoApertado = false; atualizarFerramentasUI(); } });

// Ctrl+V com uma imagem copiada (de outro programa): entra no meio da peça.
document.addEventListener("paste", (ev) => {
  if (!editorLayoutVisivel()) return;
  const alvo = ev.target;
  if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "TEXTAREA" || alvo.isContentEditable)) return;
  const f = [...((ev.clipboardData && ev.clipboardData.files) || [])].find((x) => /^image\//.test(x.type));
  if (!f) return;
  ev.preventDefault();
  const nome = f.name && f.name !== "image.png" ? f.name : "colada-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".png";
  adicionarImagemLayout(new File([f], nome, { type: f.type }));
});

// ---------------- Conta-gotas: pega a cor de um ponto da arte ----------------
// Clique no conta-gotas e depois num ponto do desenho: a cor daquele ponto
// (arte, brasão, logo ou texto, como aparece na prévia) vai para o campo.
let contaGotasAlvo = ""; // estilo que vai receber a cor ("corCmyk", ...)

let contaGotasDesenho = null; // Promise do canvas da peça (alta resolução)

function entrarContaGotas(chave) {
  contaGotasAlvo = chave;
  contaGotasDesenho = desenharPecaParaContaGotas();
  contaGotasDesenho.catch(() => {});
  const fundo = elEditorLayout && elEditorLayout.querySelector(".estudio-palco-fundo");
  if (fundo) fundo.classList.add("modo-conta-gotas");
  document.querySelectorAll("[data-conta-gotas]").forEach((b) => b.classList.toggle("ativo", b.dataset.contaGotas === chave));
  estadoSalvarLayout("Conta-gotas: passe o mouse na arte e clique no pixel (Esc cancela)");
}

function sairContaGotas() {
  contaGotasAlvo = "";
  contaGotasDesenho = null;
  const fundo = elEditorLayout && elEditorLayout.querySelector(".estudio-palco-fundo");
  if (fundo) fundo.classList.remove("modo-conta-gotas");
  const lupa = document.querySelector(".lupa-conta-gotas");
  if (lupa) lupa.remove();
  document.querySelectorAll("[data-conta-gotas]").forEach((b) => b.classList.remove("ativo"));
  estadoSalvarLayout("");
}

// A peça como aparece no palco (arte recortada no molde, brasão, logo e
// textos), desenhada num canvas grande: cada pixel da tela cai num pixel
// próprio do desenho, sem misturar com os vizinhos.
async function desenharPecaParaContaGotas() {
  const m = medidasLayout();
  const time = timeDaPrevia();
  const p = time && m && pecaEmSvg(time, layoutModo || layoutTimePrevia, layoutPeca, m.tam, amostraLayout, false, false);
  if (!p) throw new Error("Escolha um time com arte (\"Prévia com a arte de\") para pegar a cor da arte.");
  const canvas = await pecaEmCanvas(p, 3000);
  return { canvas, ctx: canvas.getContext("2d", { willReadFrequently: true }), k: canvas.width / p.w };
}

// Pixel (hex e alfa) do desenho num ponto da peça, em mm.
function pixelDoDesenho(d, xMm, yMm) {
  const px = Math.min(d.canvas.width - 1, Math.max(0, Math.floor(xMm * d.k)));
  const py = Math.min(d.canvas.height - 1, Math.max(0, Math.floor(yMm * d.k)));
  const v = d.ctx.getImageData(px, py, 1, 1).data;
  return { px, py, alfa: v[3], hex: "#" + [v[0], v[1], v[2]].map((c) => c.toString(16).padStart(2, "0")).join("") };
}

// Ponto do mouse → mm da peça.
function mmDoPonteiro(ev) {
  const palco = document.getElementById("layoutPalco");
  const m = medidasLayout();
  if (!palco || !m) return null;
  const r = palco.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / m.s, y: (ev.clientY - r.top) / m.s };
}

async function corNoPontoDaPeca(xMm, yMm) {
  const d = await (contaGotasDesenho || desenharPecaParaContaGotas());
  const px = pixelDoDesenho(d, xMm, yMm);
  if (px.alfa < 10) throw new Error("Nesse ponto não há arte (é o fundo). Clique em cima do desenho.");
  return px.hex;
}

// Lupa que acompanha o mouse: mostra os pixels em volta, ampliados, com o
// pixel que vai ser pego marcado no meio, e o código da cor.
async function mostrarLupaContaGotas(ev) {
  if (!contaGotasAlvo || !contaGotasDesenho) return;
  const pt = mmDoPonteiro(ev);
  let lupa = document.querySelector(".lupa-conta-gotas");
  if (!lupa) {
    lupa = document.createElement("div");
    lupa.className = "lupa-conta-gotas";
    lupa.innerHTML = '<canvas width="99" height="99"></canvas><span class="lupa-cor"><i></i><b></b></span>';
    document.body.appendChild(lupa);
  }
  lupa.style.left = ev.clientX + 18 + "px";
  lupa.style.top = ev.clientY + 18 + "px";
  let d;
  try { d = await contaGotasDesenho; } catch (e) { lupa.remove(); estadoSalvarLayout(e.message); return; }
  if (!pt || !contaGotasAlvo) return;
  const px = pixelDoDesenho(d, pt.x, pt.y);
  const c = lupa.querySelector("canvas").getContext("2d");
  c.imageSmoothingEnabled = false;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 99, 99);
  // 11 × 11 pixels, cada um com 9 × 9 na lupa.
  c.drawImage(d.canvas, px.px - 5, px.py - 5, 11, 11, 0, 0, 99, 99);
  c.strokeStyle = "#ff5b22";
  c.lineWidth = 2;
  c.strokeRect(45, 45, 9, 9);
  lupa.querySelector("i").style.background = px.alfa < 10 ? "transparent" : px.hex;
  lupa.querySelector("b").textContent = px.alfa < 10 ? "sem arte" : px.hex.toUpperCase();
}

// Réguas em mm em cima e à esquerda do palco (traço a cada 10 mm, número a cada 50).
function desenharReguas(palco, dim, s) {
  const caixa = palco.parentElement;
  const rh = caixa && caixa.querySelector(".regua-h");
  const rv = caixa && caixa.querySelector(".regua-v");
  if (!rh || !rv) return;
  // Marcas na unidade escolhida: mm (10 em 10, número a cada 50), cm (1 em
  // 1, número a cada 5) ou polegada (¼ em ¼, número a cada uma).
  const pol = unidadeEditor === "pol";
  let passo = pol ? 25.4 / 4 : 10;
  let porGrande = pol ? 4 : 5;
  if (s * passo < 6) { passo *= porGrande; porGrande = pol ? 1 : 2; }
  const rotulo = (i) => {
    const mm = i * passo;
    return unidadeEditor === "cm" ? String(Math.round(mm / 10)) : pol ? String(Math.round(mm / 25.4)) : String(Math.round(mm));
  };
  const marcas = (total, vertical) => {
    let out = "";
    for (let i = 0; i * passo <= total + 0.01; i++) {
      const p = (i * passo * s).toFixed(1), grande = i % porGrande === 0;
      const t = grande ? 9 : 5;
      out += vertical
        ? `<line x1="${16 - t}" y1="${p}" x2="16" y2="${p}" />` + (grande && i ? `<text x="2" y="${p}" transform="rotate(-90 7 ${p})">${rotulo(i)}</text>` : "")
        : `<line x1="${p}" y1="${16 - t}" x2="${p}" y2="16" />` + (grande && i ? `<text x="${Number(p) + 2}" y="8">${rotulo(i)}</text>` : "");
    }
    return out;
  };
  rh.setAttribute("width", (dim.w * s).toFixed(0));
  rh.setAttribute("height", "16");
  rh.innerHTML = marcas(dim.w, false);
  rv.setAttribute("width", "16");
  rv.setAttribute("height", (dim.h * s).toFixed(0));
  rv.innerHTML = marcas(dim.h, true);
}

// Arrastar (mover) e a alça do canto (redimensionar). O brasão mantém a
// proporção; as caixas de texto são livres (são o limite do texto).
// SVG do texto de um elemento no palco (sem o giro: quem gira é a div).
// Selecionado, o número com tamanho por dígitos mostra o espaço tracejado.
function svgTextoNoPalco(el, c, s, fonte, amostra, comGuia) {
  const texto = EPS.textoDoCampo(el, amostra);
  const l = EPS.textoDoElemento(fonte, texto, { w: c.w, h: c.h }, el, { semGiro: true });
  const sub = comGuia && EPS.caixaPorDigitos(el, texto, { w: c.w, h: c.h });
  const guia = sub ? `<rect class="arte-el-digitos" x="${(sub.x * s).toFixed(2)}" y="${(sub.y * s).toFixed(2)}" width="${(sub.w * s).toFixed(2)}" height="${(sub.h * s).toFixed(2)}" />` : "";
  return `<svg class="arte-el-svg" width="${c.w * s}" height="${c.h * s}" overflow="visible">${svgDoTexto(l.comandos, el, s)}${guia}</svg>`;
}

// Onde ficam as alças das bordas: na caixa ou, no número com tamanho por
// dígitos, no espaço tracejado daquela quantidade de dígitos.
function areaDasAlcas(el, c, amostra) {
  const sub = ehTextoLayout(el) && EPS.caixaPorDigitos(el, EPS.textoDoCampo(el, amostra), { w: c.w, h: c.h });
  return sub ? { x: sub.x, y: sub.y, w: sub.w, h: sub.h, digitos: true } : { x: 0, y: 0, w: c.w, h: c.h, digitos: false };
}

function posicionarLados(div, el, c, s, amostra) {
  const a = areaDasAlcas(el, c, amostra);
  const pos = { e: [a.x + a.w, a.y + a.h / 2], w: [a.x, a.y + a.h / 2], n: [a.x + a.w / 2, a.y], s: [a.x + a.w / 2, a.y + a.h] };
  div.querySelectorAll("[data-lado]").forEach((al) => {
    const [x, y] = pos[al.dataset.lado];
    al.style.left = x * s + "px";
    al.style.top = y * s + "px";
    al.classList.toggle("no-tracejado", a.digitos);
  });
}

// Redesenha só um elemento do palco com valores provisórios (enquanto se
// puxa uma alça ou um deslizante), sem gravar nada.
function previaElementoNoPalco(elId, elPrev, c) {
  const div = document.querySelector(`#layoutPalco .arte-el[data-id="${elId}"]`);
  const m = medidasLayout();
  if (!div || !m) return;
  const s = m.s;
  div.style.left = c.x * s + "px";
  div.style.top = c.y * s + "px";
  div.style.width = c.w * s + "px";
  div.style.height = c.h * s + "px";
  const time = timeDaPrevia();
  const amostra = amostraComTam(amostraLayout, m.tam, time);
  if (ehCaixaImagem(elPrev)) {
    const img = div.querySelector("img");
    if (img) img.style.objectFit = EPS.imagemLivre(elPrev) ? "fill" : "contain";
  } else if (elPrev.tipo === "forma") {
    const svg = div.querySelector("svg.arte-el-svg");
    if (svg) {
      svg.setAttribute("width", c.w * s);
      svg.setAttribute("height", c.h * s);
      svg.innerHTML = svgDaForma(elPrev, c, s, true);
    }
  } else {
    const fonte = fonteProntaDoTime(time);
    const svg = div.querySelector("svg.arte-el-svg");
    if (fonte && svg) {
      const t = document.createElement("div");
      t.innerHTML = svgTextoNoPalco(elPrev, c, s, fonte, amostra, true);
      const novo = t.firstChild;
      if (svg.style.transform) novo.style.transform = svg.style.transform;
      svg.replaceWith(novo);
    }
  }
  posicionarLados(div, elPrev, c, s, amostra);
}

// Valores do tamanho por dígitos (em %) depois de puxar a borda `lado` do
// tracejado por (dx, dy) mm. Centrado, as duas bordas andam juntas.
function porDigitosPuxado(elT, n, ini, c, lado, dx, dy) {
  const centro = (elT.alinhamento || "centro") === "centro";
  let w = ini.w, h = ini.h;
  if (lado === "e") w += centro ? 2 * dx : (elT.alinhamento === "direita" ? 0 : dx);
  if (lado === "w") w -= centro ? 2 * dx : (elT.alinhamento === "esquerda" ? 0 : dx);
  if (lado === "s") h += 2 * dy;
  if (lado === "n") h -= 2 * dy;
  const pct = (v, t) => Math.round(Math.max(5, Math.min(100, (v / t) * 100)) * 10) / 10;
  return { ...(elT.porDigitos || {}), [n]: { w: pct(w, c.w), h: pct(h, c.h), esticar: true } };
}

// Guias magnéticas: bordas e centro da peça e dos outros elementos (os
// de `fora` não contam — são os que estão sendo mexidos).
function alvosDeEncaixe(m, fora) {
  const alvos = { x: [0, m.dim.w / 2, m.dim.w], y: [0, m.dim.h / 2, m.dim.h] };
  elementosNoEditor().forEach((o) => {
    if (fora.includes(o.id)) return;
    const aj = ajusteNoEditor(layoutPeca, o.id);
    if (!EPS.elementoDoTime(o, aj) || ocultoNoEditor(o, aj)) return;
    const c = caixaNoEditor(o, m);
    alvos.x.push(c.x, c.x + c.w / 2, c.x + c.w);
    alvos.y.push(c.y, c.y + c.h / 2, c.y + c.h);
  });
  return alvos;
}

// Desenha e encaixa nas guias. encaixar(pontos, "x"|"y") devolve o
// deslocamento (mm) até a guia mais perto (ou 0) e desenha a linha.
function guiasDoPalco(m, alvos) {
  const palco = document.getElementById("layoutPalco");
  const tolerancia = 6 / m.s; // 6 px na tela, em mm
  const linhas = [];
  return {
    limpar() { linhas.forEach((g) => g.remove()); linhas.length = 0; },
    encaixar(pontos, eixo) {
      let melhor = null;
      pontos.forEach((p) => alvos[eixo].forEach((l) => {
        const d = l - p;
        if (Math.abs(d) <= tolerancia && (!melhor || Math.abs(d) < Math.abs(melhor.d))) melhor = { d, l };
      }));
      if (!melhor || !palco) return 0;
      const g = document.createElement("div");
      g.className = eixo === "x" ? "guia-v" : "guia-h";
      if (eixo === "x") g.style.left = melhor.l * m.s + "px";
      else g.style.top = melhor.l * m.s + "px";
      palco.appendChild(g);
      linhas.push(g);
      return melhor.d;
    }
  };
}

// Arrastar vários selecionados juntos (os travados ficam). Clique sem
// mover num deles deixa só ele selecionado.
function arrastarGrupo(ev, div, ids, elId) {
  const m = medidasLayout();
  const palco = document.getElementById("layoutPalco");
  if (!m || !palco) return;
  const moveis = elementosNoEditor().filter((e) => ids.includes(e.id) && !elementoNoEditor(e).travado);
  const ini = moveis.map((e) => ({ id: e.id, c: caixaNoEditor(e, m), div: palco.querySelector(`.arte-el[data-id="${CSS.escape(e.id)}"]`) }));
  const g0 = ini.length ? caixaQueEnvolve(ini.map((x) => x.c)) : null;
  const guias = guiasDoPalco(m, alvosDeEncaixe(m, ids));
  const x0 = ev.clientX, y0 = ev.clientY;
  let dx = 0, dy = 0, moveu = false, copiar = ev.altKey;
  layoutArrastando = true;
  div.setPointerCapture(ev.pointerId);
  const mover = (e) => {
    if (!g0) return;
    dx = (e.clientX - x0) / m.s;
    dy = (e.clientY - y0) / m.s;
    if (!moveu && Math.hypot(e.clientX - x0, e.clientY - y0) < 3) return;
    moveu = true;
    guias.limpar();
    copiar = e.altKey;
    if (!(e.ctrlKey || e.metaKey)) {
      dx += guias.encaixar([g0.x + dx, g0.x + dx + g0.w / 2, g0.x + dx + g0.w], "x");
      dy += guias.encaixar([g0.y + dy, g0.y + dy + g0.h / 2, g0.y + dy + g0.h], "y");
    }
    ini.forEach((x) => {
      if (!x.div) return;
      x.div.style.left = (x.c.x + dx) * m.s + "px";
      x.div.style.top = (x.c.y + dy) * m.s + "px";
    });
    estadoSalvarLayout(`${ini.length} elementos${copiar ? " (cópia)" : ""}: ${dx >= 0 ? "+" : ""}${medidaTxt(dx)} × ${dy >= 0 ? "+" : ""}${medidaTxt(dy)} ${unidade().rot}`);
  };
  const soltar = () => {
    div.removeEventListener("pointermove", mover);
    div.removeEventListener("pointerup", soltar);
    div.removeEventListener("pointercancel", soltar);
    guias.limpar();
    layoutArrastando = false;
    if (moveu && (dx || dy) && copiar) {
      // Alt+arrastar: as cópias vão para onde soltou; os originais ficam.
      duplicarSelecionados(null, { x: dx * m.base.w / m.dim.w, y: dy * m.base.h / m.dim.h });
    } else if (moveu && (dx || dy)) {
      gravarCaixasEmLote(m, ini.map((x) => ({ id: x.id, caixa: { ...x.c, x: x.c.x + dx, y: x.c.y + dy } })));
    } else {
      definirSelecao([elId]);
      redesenharSelecao();
    }
  };
  div.addEventListener("pointermove", mover);
  div.addEventListener("pointerup", soltar);
  div.addEventListener("pointercancel", soltar);
}

function ligarArrasteLayout(div, alca, el, alcaGiro) {
  div.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || contaGotasAlvo) return; // conta-gotas: quem trata é o palco
    ev.preventDefault();
    ev.stopPropagation();
    // Shift+clique: põe ou tira da seleção (sem mover).
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
      alternarNaSelecao(el.id);
      redesenharSelecao();
      return;
    }
    const sel = idsSelecionados();
    const dsAlvo = ev.target.dataset || {};
    const ehAlca = ev.target === alca || ev.target === alcaGiro || !!(dsAlvo.lado || dsAlvo.canto || dsAlvo.giroCanto);
    if (sel.length > 1 && sel.includes(el.id) && !ehAlca) {
      arrastarGrupo(ev, div, sel, el.id);
      return;
    }
    if (layoutElSel !== el.id || sel.length > 1) {
      definirSelecao([el.id]);
      document.querySelectorAll("#layoutPalco .arte-el").forEach((d) => {
        d.classList.toggle("selecionado", d === div);
        d.classList.remove("selecionado-junto");
      });
      const palcoSel = document.getElementById("layoutPalco");
      if (palcoSel) palcoSel.classList.remove("varios-selecionados");
      renderizarPainelLayout();
    }
    const elT = elementoNoEditor(el);
    if (elT.travado) {
      estadoSalvarLayout("Elemento travado — destrave no cadeado para mexer");
      return;
    }
    const m = medidasLayout();
    const ini = caixaNoEditor(el, m);
    const x0 = ev.clientX, y0 = ev.clientY;
    const prop = ini.w / ini.h;
    let atual = { ...ini };
    layoutArrastando = true;
    div.setPointerCapture(ev.pointerId);

    // Girar pela alça de cima ou logo fora de um canto: o ângulo do centro
    // até o ponteiro. Gruda em 0/90/180° (Ctrl solta); Shift: de 15 em 15°.
    if (ev.target === alcaGiro || dsAlvo.giroCanto) {
      const r = div.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const graus0 = Number(elT.rotacao) || 0;
      const a0 = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI - graus0;
      let graus = graus0;
      div.classList.add("girando");
      const mover = (e) => {
        graus = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI - a0;
        if (e.shiftKey) graus = Math.round(graus / 15) * 15;
        else if (!(e.ctrlKey || e.metaKey)) {
          const reto = Math.round(graus / 90) * 90;
          if (Math.abs(graus - reto) < 4) graus = reto;
        }
        graus = Math.round(((graus % 360) + 540) % 360 - 180);
        div.style.transform = `rotate(${graus}deg)`;
        mostrarMedidaSelecao(ini, graus, m.s, `${graus}°`);
        estadoSalvarLayout(`Girando: ${graus}°`);
      };
      const soltar = () => {
        div.removeEventListener("pointermove", mover);
        div.removeEventListener("pointerup", soltar);
        div.removeEventListener("pointercancel", soltar);
        layoutArrastando = false;
        div.classList.remove("girando");
        if (graus !== graus0) gravarEstiloElemento(el.id, "rotacao", graus);
        else mostrarMedidaSelecao(ini, graus, m.s);
      };
      div.addEventListener("pointermove", mover);
      div.addEventListener("pointerup", soltar);
      div.addEventListener("pointercancel", soltar);
      return;
    }

    // Alça de uma borda: estica ou espreme só naquela direção (distorce).
    const lado = ev.target.dataset && ev.target.dataset.lado;
    if (lado) {
      const amostra = amostraComTam(amostraLayout, m.tam, timeDaPrevia());
      const area = areaDasAlcas(elT, ini, amostra);
      const n = EPS.digitosDoNumero(EPS.textoDoCampo(elT, amostra));
      let prev = elT;
      const moverLado = (e) => {
        const dx = (e.clientX - x0) / m.s, dy = (e.clientY - y0) / m.s;
        if (area.digitos) {
          prev = { ...elT, porDigitos: porDigitosPuxado(elT, n, area, ini, lado, dx, dy) };
          const d = prev.porDigitos[n];
          estadoSalvarLayout(`${n} dígito${n > 1 ? "s" : ""}: ${d.w}% × ${d.h}% da caixa`);
        } else {
          atual = { ...ini };
          if (lado === "e") atual.w = Math.max(2, ini.w + dx);
          if (lado === "w") { atual.w = Math.max(2, ini.w - dx); atual.x = ini.x + ini.w - atual.w; }
          if (lado === "s") atual.h = Math.max(2, ini.h + dy);
          if (lado === "n") { atual.h = Math.max(2, ini.h - dy); atual.y = ini.y + ini.h - atual.h; }
          prev = ehCaixaImagem(el) ? { ...elT, livre: true } : el.tipo === "forma" ? elT : { ...elT, ajuste: "esticar" };
          mostrarMedidaSelecao(atual, Number(elT.rotacao) || 0, m.s);
          estadoSalvarLayout(medidasTxt(atual.w, atual.h));
        }
        previaElementoNoPalco(el.id, prev, area.digitos ? ini : atual);
      };
      const soltarLado = async () => {
        div.removeEventListener("pointermove", moverLado);
        div.removeEventListener("pointerup", soltarLado);
        div.removeEventListener("pointercancel", soltarLado);
        layoutArrastando = false;
        if (area.digitos) {
          if (prev !== elT) await gravarEstiloElemento(el.id, "porDigitos", prev.porDigitos);
        } else if (atual.w !== ini.w || atual.h !== ini.h) {
          gravarCaixaLayout(el, m, atual);
          if (el.tipo !== "forma" && (ehCaixaImagem(el) ? !EPS.imagemLivre(elT) : elT.ajuste !== "esticar")) {
            await gravarEstiloElemento(el.id, ehCaixaImagem(el) ? "livre" : "ajuste", ehCaixaImagem(el) ? true : "esticar");
          }
        }
        renderizarPalcoLayout();
        renderizarPainelLayout();
      };
      div.addEventListener("pointermove", moverLado);
      div.addEventListener("pointerup", soltarLado);
      div.addEventListener("pointercancel", soltarLado);
      return;
    }

    // Canto: escala com o canto oposto parado (também girado). Por igual;
    // Shift deixa livre (menos imagem com proporção travada).
    const canto = dsAlvo.canto;
    const sinal = { nw: [-1, -1], ne: [1, -1], sw: [-1, 1], se: [1, 1] }[canto] || [1, 1];
    const rad = ((Number(elT.rotacao) || 0) * Math.PI) / 180, cos = Math.cos(rad), sen = Math.sin(rad);
    const [sx, sy] = sinal;
    const c0 = { x: ini.x + ini.w / 2, y: ini.y + ini.h / 2 };
    const ancora = { x: c0.x - cos * sx * ini.w / 2 + sen * sy * ini.h / 2, y: c0.y - sen * sx * ini.w / 2 - cos * sy * ini.h / 2 };
    // Guias magnéticas (ao mover e ao redimensionar; Ctrl desliga).
    const guias = guiasDoPalco(m, alvosDeEncaixe(m, [el.id]));
    const limparGuias = () => guias.limpar();
    let copiar = ev.altKey;

    const mover = (e) => {
      const dx = (e.clientX - x0) / m.s, dy = (e.clientY - y0) / m.s;
      const ima = !(e.ctrlKey || e.metaKey);
      limparGuias();
      if (canto) {
        const dxl = dx * cos + dy * sen, dyl = -dx * sen + dy * cos;
        const travada = ehCaixaImagem(el) && !EPS.imagemLivre(elT);
        const livre = e.shiftKey && !travada;
        let w = ini.w + sx * dxl, h = ini.h + sy * dyl;
        if (!livre) {
          const f = Math.max(0.02, (w * ini.w + h * ini.h) / (ini.w * ini.w + ini.h * ini.h));
          w = ini.w * f;
          h = ini.h * f;
        }
        if (ima && !rad) {
          w += sx * guias.encaixar([ancora.x + sx * w], "x");
          if (livre) h += sy * guias.encaixar([ancora.y + sy * h], "y");
          else h = w / prop;
        }
        w = Math.max(2, w);
        h = Math.max(2, livre ? h : w / prop);
        const c = { x: ancora.x + cos * sx * w / 2 - sen * sy * h / 2, y: ancora.y + sen * sx * w / 2 + cos * sy * h / 2 };
        atual = { x: c.x - w / 2, y: c.y - h / 2, w, h };
        estadoSalvarLayout(medidasTxt(w, h));
      } else {
        copiar = e.altKey;
        atual = { x: ini.x + dx, y: ini.y + dy, w: ini.w, h: ini.h };
        if (ima) {
          atual.x += guias.encaixar([atual.x, atual.x + atual.w / 2, atual.x + atual.w], "x");
          atual.y += guias.encaixar([atual.y, atual.y + atual.h / 2, atual.y + atual.h], "y");
        }
        if (copiar) estadoSalvarLayout("Soltando, faz uma cópia aqui (Alt)");
        else marcarPecaDeDestino(m, atual);
      }
      mostrarMedidaSelecao(atual, Number(elT.rotacao) || 0, m.s);
      div.style.left = atual.x * m.s + "px";
      div.style.top = atual.y * m.s + "px";
      div.style.width = atual.w * m.s + "px";
      div.style.height = atual.h * m.s + "px";
    };
    const soltar = () => {
      div.removeEventListener("pointermove", mover);
      div.removeEventListener("pointerup", soltar);
      div.removeEventListener("pointercancel", soltar);
      limparGuias();
      layoutArrastando = false;
      const mudou = atual.x !== ini.x || atual.y !== ini.y || atual.w !== ini.w || atual.h !== ini.h;
      const destino = !canto && !copiar && mudou ? pecaDeDestino(m, atual) : null;
      marcarPecaDeDestino(null);
      if (destino) {
        moverElementoParaPeca(el, m, atual, destino);
        return;
      }
      if (mudou && copiar && !canto) {
        // Alt+arrastar: a cópia fica onde soltou; o original não sai do lugar.
        duplicarElementoLayout(el, { x: (atual.x - ini.x) * m.base.w / m.dim.w, y: (atual.y - ini.y) * m.base.h / m.dim.h });
        return;
      }
      if (mudou) gravarCaixaLayout(el, m, atual);
      renderizarPalcoLayout();
      renderizarPainelLayout();
    };
    div.addEventListener("pointermove", mover);
    div.addEventListener("pointerup", soltar);
    div.addEventListener("pointercancel", soltar);
  });
}

// O elemento como vale no editor (no time: com o estilo próprio dele).
function elementoNoEditor(el) {
  return layoutModo ? (EPS.elementoDoTime(el, ajusteNoEditor(layoutPeca, el.id)) || el) : el;
}

// Grava um estilo (cor, giro, efeito, travado...) de um elemento da peça
// aberta: no layout geral muda o elemento; no time, o estilo próprio dele.
function gravarEstiloElemento(elId, k, v, semDesenhar) {
  const el = elementosNoEditor().find((e) => e.id === elId);
  if (!el) return Promise.resolve();
  const redesenhar = semDesenhar ? () => {} : () => { renderizarPalcoLayout(); renderizarPainelLayout(); };
  if (layoutModo && ehExtra(elId)) {
    return mudarExtra(elId, (e) => { e[k] = v; }).then(redesenhar);
  }
  if (layoutModo) {
    return gravarAjusteTime(el.id, (a) => { a.estilo = { ...(a.estilo || {}), [k]: v }; }).then(redesenhar);
  }
  el[k] = v;
  salvarLayout();
  redesenhar();
  return Promise.resolve();
}

// Grava a caixa onde ela deve ir: no layout geral (tamanho base = posição do
// elemento; outro tamanho = ajuste daquele tamanho) ou no ajuste do time.
function gravarCaixaLayout(el, m, caixa) {
  const c0 = { x: arred1(caixa.x), y: arred1(caixa.y), w: arred1(caixa.w), h: arred1(caixa.h) };
  // Em todos os tamanhos: a caixa vai para o base (convertida pela proporção
  // das peças) e os ajustes por tamanho saem, para todos seguirem o base.
  const todos = editarTodosTamanhos;
  const noBase = m.ehBase || todos;
  const c = m.ehBase ? c0 : todos ? caixaParaBase(c0, m) : c0;
  if (layoutModo && ehExtra(el.id)) {
    // Elemento só do time: muda a caixa dele mesmo (base ou o tamanho).
    mudarExtra(el.id, (e) => {
      if (noBase) {
        e.caixa = c;
        if (todos) delete e.ajustes;
      } else {
        e.ajustes = e.ajustes || {};
        e.ajustes[m.tam] = c;
      }
    });
    return;
  }
  if (layoutModo) {
    const nivel = abrirNivelEditor();
    if (!nivel) return;
    const { prod, alvo } = nivel;
    alvo.layoutAjustes = alvo.layoutAjustes || {};
    const porPeca = alvo.layoutAjustes[layoutPeca] = alvo.layoutAjustes[layoutPeca] || {};
    const aj = porPeca[el.id] = porPeca[el.id] || {};
    // Primeira mudança de posição da versão: parte da posição da oficial (a
    // posição vale inteira de um ou do outro — ver mesclarAjusteVersao).
    if ((layoutVersao || layoutAluno) && !aj.base && !aj.tamanhos) {
      const daComum = ajusteDaProducao(layoutAluno ? producaoBaseDaCamiseta(prod, versaoDoAlunoNoEditor()) : prod, layoutPeca, el.id) || {};
      if (daComum.base) aj.base = limparParaFirestore(daComum.base);
      if (daComum.tamanhos) aj.tamanhos = limparParaFirestore(daComum.tamanhos);
    }
    if (noBase) {
      aj.base = c;
      if (todos) delete aj.tamanhos;
    } else {
      aj.tamanhos = aj.tamanhos || {};
      aj.tamanhos[m.tam] = c;
    }
    nivel.gravar();
    return;
  }
  if (noBase) {
    el.caixa = c;
    if (todos) delete el.ajustes;
  } else {
    el.ajustes = el.ajustes || {};
    el.ajustes[m.tam] = c;
  }
  salvarLayout();
}

// Imagem própria de um elemento: PNG (600 dpi) ou EPS, enviado ao Drive.
// `larguraMm(wPx, hPx)`: largura (mm) em que o PNG vai ser impresso no
// maior tamanho. Tirar o fundo e ampliar com IA (abaixo de 400 dpi) são
// opcionais: perguntarTratamentoImagem pergunta na hora de subir.
async function escolherImagemDeElemento(progresso, arquivoDado, larguraMm) {
  if (!exigirDriveProducao()) return null;
  const file = arquivoDado || await escolherArquivos(".png,image/png,.jpg,.jpeg,image/jpeg,.webp,image/webp,.tif,.tiff,image/tiff,.eps,.ps,application/postscript");
  if (!file) return null;
  if (arquivoDado && !/\.(png|jpe?g|webp|tiff?|eps|ps)$/i.test(file.name || "") && !/^image\/(png|jpeg|webp|tiff)$|postscript/.test(file.type || "")) {
    alert("Para a impressão, a imagem precisa ser PNG, JPG, TIFF CMYK ou EPS.");
    return null;
  }
  const pref = "elemento-" + (slugify(file.name.replace(/\.[^.]+$/, "")) || "imagem");
  try {
    if (/\.(eps|ps)$/i.test(file.name) || file.type === "application/postscript") {
      const d = await enviarEpsComPrevia(file, pref, 600);
      if (d.semPrevia) alert("A imagem foi enviada, mas a prévia não pôde ser desenhada. Ela aparece como uma caixa no editor.");
      return { formato: "eps", partes: d.partes, epsId: d.epsId, bbox: d.bbox, previaUrl: d.previaUrl, nomeArquivo: d.nomeArquivo };
    }
    const marcar = progresso || ((t) => estadoSalvarLayout(t ? "Imagem: " + t : ""));
    // Tirar o fundo e ampliar com IA são opcionais: pergunta na hora, só o
    // que se aplica a esta imagem. JPG vira PNG; o fundo sai antes de ampliar
    // (a IA amplia o desenho e a transparência juntos).
    const an = await FerramentasImagem.analisarEntrada(file, larguraMm);
    const escolha = an && (an.fundoLiso || an.temPreto || an.abaixoDpi) ? await perguntarTratamentoImagem(an, file.name || "") : {};
    if (!escolha) return null;
    const prep = await FerramentasImagem.prepararEntrada(file, { semFundo: escolha.semFundo || false, tolPreto: escolha.tolPreto, tolFundo: escolha.tolFundo, frestas: escolha.frestas, progresso: marcar });
    const entrada = prep ? prep.file : file;
    let hd = null;
    if (larguraMm && escolha.ampliar) {
      try {
        hd = await FerramentasImagem.garantirDpi(entrada, { larguraMm, progresso: marcar });
      } catch (e) {
        console.warn("Não foi possível ampliar a imagem:", e);
      }
    }
    const d = await enviarPngProducao(hd ? hd.file : entrada, pref, marcar);
    if (!d) return null;
    if (prep && prep.fundoTirado) d.fundoTirado = { nomeOriginal: file.name || "" };
    if (prep && prep.fundoTirado) avisoSemFundo(prep);
    if (hd) {
      d.ampliada = { dpiAntes: hd.dpiAntes, dpiDepois: hd.dpiDepois, metodo: hd.metodo, nomeOriginal: file.name || "" };
      avisoAmpliada(d.ampliada);
    }
    return { formato: "png", ...d };
  } catch (e) {
    console.error(e);
    alert(e.message || "Não foi possível enviar a imagem.");
    return null;
  } finally {
    avisoProducao("");
  }
}

// ---------------- Ferramentas de imagem (js/imagem-ferramentas.js) ----------------
// Parte da caixa (mm) que a imagem ocupa: a caixa toda (esticada) ou a
// imagem encaixada no meio, na proporção do arquivo.
function areaDaImagemNaCaixa(el, c) {
  if (EPS.imagemLivre(el)) return { x: c.x, y: c.y, w: c.w, h: c.h };
  const prop = proporcaoDoArquivo(el.arquivo);
  let w = c.w, h = c.w * prop;
  if (h > c.h) { h = c.h; w = h / prop; }
  return { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
}

function htmlFerramentasImagem(el, c) {
  const a = el.arquivo || {};
  if (a.formato === "eps") {
    return `<p class="pix-ajuda">${icone("pen-tool")} Esta imagem já é vetorial (EPS). Recortar, tirar fundo, meio-tom e ampliar valem para PNG e TIFF.</p>`;
  }
  if (!a.partes && !a.previaUrl) return "";
  const area = areaDaImagemNaCaixa(el, c);
  const dpi = a.larguraPx && area.w ? Math.round(a.larguraPx / (area.w / 25.4)) : 0;
  const nivel = !dpi ? "" : dpi >= FerramentasImagem.DPI_MINIMO ? "bom" : dpi >= 200 ? "medio" : "ruim";
  const amp = a.ampliada;
  return `<div class="ferr-img-botoes" role="group" aria-label="Ferramentas da imagem">${Object.keys(FerramentasImagem.TITULOS).map((k) =>
    `<button type="button" class="secundario" data-ferr-img="${k}">${icone(FerramentasImagem.ICONES[k])} ${FerramentasImagem.TITULOS[k]}</button>`).join("")}</div>
    ${dpi ? `<p class="pix-ajuda ferr-dpi ${nivel}">Resolução na peça: <strong>${dpi} dpi</strong>${nivel === "ruim" ? " — baixa para imprimir; use Ampliar (IA) ou Vetorizar" : nivel === "medio" ? ` — abaixo de ${FerramentasImagem.DPI_MINIMO}; use Ampliar (IA)` : ""}</p>` : ""}
    ${amp ? `<p class="pix-ajuda ferr-ampliada">${icone("sparkles")} ${amp.metodo === "ia" ? "Ampliada com IA" : "Ampliada"} ao subir: ${amp.dpiAntes} → ${amp.dpiDepois} dpi</p>` : ""}
    ${a.original ? `<div class="arte-botoes-el"><button type="button" class="secundario" data-ferr-original>${icone("undo-2")} Voltar ao original</button></div>` : ""}`;
}

// Caixa depois de recortar a imagem (frações `rec` da imagem), com o giro
// e o espelho do elemento: a arte não muda de escala nem de lugar.
function caixaRecortada(el, c, rec) {
  const area = areaDaImagemNaCaixa(el, c);
  const sub = { x: area.x + rec.x * area.w, y: area.y + rec.y * area.h, w: rec.w * area.w, h: rec.h * area.h };
  let dx = sub.x + sub.w / 2 - (c.x + c.w / 2), dy = sub.y + sub.h / 2 - (c.y + c.h / 2);
  if (el.espelharH) dx = -dx;
  if (el.espelharV) dy = -dy;
  const rad = ((Number(el.rotacao) || 0) * Math.PI) / 180;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad), ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  const cx = c.x + c.w / 2 + rx, cy = c.y + c.h / 2 + ry;
  return { x: arred1(cx - sub.w / 2), y: arred1(cy - sub.h / 2), w: arred1(sub.w), h: arred1(sub.h) };
}

async function usarFerramentaImagem(qual, el, elT, c, m) {
  if (!exigirDriveProducao()) return;
  const a = elT.arquivo || {};
  const area = areaDaImagemNaCaixa(elT, c);
  const r = await FerramentasImagem.abrir(qual, { arquivo: a, caixaMm: { w: area.w, h: area.h }, nome: a.nomeArquivo || "imagem.png" });
  if (!r) return;
  // O arquivo de antes fica guardado (um só nível: o primeiro original).
  const original = a.original || (() => { const o = limparParaFirestore(a); delete o.original; return o; })();
  const novo = limparParaFirestore({ ...r.arquivo, original });
  const rec = r.recorte;
  await emLoteEditor(() => {
    gravarEstiloElemento(el.id, "arquivo", novo, true);
    if (!rec) return;
    if (!layoutModo) {
      // Layout geral: a posição base e as de cada tamanho.
      el.caixa = caixaRecortada(elT, el.caixa, rec);
      Object.keys(el.ajustes || {}).forEach((t) => { el.ajustes[t] = caixaRecortada(elT, el.ajustes[t], rec); });
      salvarLayout();
    } else if (ehExtra(el.id)) {
      mudarExtra(el.id, (e) => {
        e.caixa = caixaRecortada(elT, e.caixa, rec);
        Object.keys(e.ajustes || {}).forEach((t) => { e.ajustes[t] = caixaRecortada(elT, e.ajustes[t], rec); });
      });
    } else {
      gravarCaixaLayout(el, m, caixaRecortada(elT, c, rec));
    }
  });
  renderizarPalcoLayout();
  renderizarPainelLayout();
  estadoSalvarLayout(FerramentasImagem.TITULOS[qual] + ": aplicado");
}

// Volta ao arquivo enviado antes das ferramentas; a caixa fica na largura
// de agora, com a altura da proporção do original (pelo centro).
async function voltarImagemOriginal(el, elT, c, m) {
  const a = elT.arquivo || {};
  if (!a.original) return;
  const orig = a.original;
  const h = EPS.imagemLivre(elT) ? c.h : c.w * proporcaoDoArquivo(orig);
  await emLoteEditor(() => {
    gravarEstiloElemento(el.id, "arquivo", orig, true);
    gravarCaixaLayout(el, m, { x: c.x, y: c.y + (c.h - h) / 2, w: c.w, h });
  });
  renderizarPalcoLayout();
  renderizarPainelLayout();
}

// Quanto a peça cresce do tamanho `tam` (o base, se não vier) até o maior
// tamanho com molde: os elementos acompanham, e a imagem precisa de dpi lá.
function escalaAteMaiorTamanho(pecaId, tam) {
  const moldes = moldesConfig.pecas[pecaId] || {};
  const ref = moldes[tam || moldesConfig.tamanhoBase];
  if (!ref || !ref.bbox) return 1;
  const r = EPS.tamanhoMmDoBbox(ref.bbox);
  let k = 1;
  Object.values(moldes).forEach((mo) => {
    if (!mo || !mo.bbox) return;
    const d = EPS.tamanhoMmDoBbox(mo.bbox);
    if (r.w > 0) k = Math.max(k, d.w / r.w);
    if (r.h > 0) k = Math.max(k, d.h / r.h);
  });
  return k;
}

// Aviso rápido (canto da tela) de que a imagem subiu ampliada.
// Pergunta, ao subir PNG/JPG, se tira o fundo (o liso em volta ou só o
// preto, o K) e se amplia com IA — só o que se aplica, com prévia. Lembra a
// última escolha. Devolve { semFundo: false | true | "preto", tolPreto, ampliar } ou null.
function perguntarTratamentoImagem(an, nome) {
  return new Promise((resolve) => {
    const fundo = document.createElement("div");
    fundo.className = "modal-pix modal-tratar-imagem";
    let modo = lerPrefEditor("fundoModo", lerPrefEditor("semFundo", "0") === "1" ? "liso" : "");
    if ((modo === "liso" && !an.fundoLiso) || (modo === "preto" && !an.temPreto)) modo = "";
    const tol = Number(lerPrefEditor("tolPreto", "8")) || 0;
    const tolFundo = Number(lerPrefEditor("tolFundo", "16")) || 16;
    const frestas = lerPrefEditor("frestas", "0") === "1";
    const ampliar = lerPrefEditor("ampliarIa", "0") === "1";
    const opcao = (v, txt) => `<label class="checkbox-inline"><input type="radio" name="modo" value="${v}" ${modo === v ? "checked" : ""} /> ${txt}</label>`;
    const temFundo = an.fundoLiso || an.temPreto;
    fundo.innerHTML = `
      <div class="modal-pix-conteudo modal-form-conteudo">
        <button type="button" class="modal-pix-fechar" aria-label="Fechar">×</button>
        <h3>Subir imagem</h3>
        <p class="pix-ajuda">${escapeHtmlAdmin(nome)}</p>
        <form>
          ${temFundo ? `<div class="tratar-previa"><canvas></canvas></div>
          ${opcao("", "Manter como está")}
          ${an.fundoLiso ? opcao("liso", "Tirar o fundo liso (a cor das bordas da imagem)") : ""}
          ${an.fundoLiso ? `<div data-so-liso>
            <label>Força: <output>${tolFundo}</output>%<input type="range" name="tolFundo" min="2" max="60" step="1" value="${tolFundo}" /></label>
            <label class="checkbox-inline"><input type="checkbox" name="frestas" ${frestas ? "checked" : ""} /> Também nas frestas e buracos (a cor do fundo sai em toda a imagem, não só a ligada às bordas)</label>
          </div>` : ""}
          ${an.temPreto ? opcao("preto", "Tirar só o preto (K): todo preto da imagem fica transparente") : ""}
          ${an.temPreto ? `<label data-so-preto>Quanto do escuro sai: <output>${tol}</output>%<input type="range" name="tolPreto" min="0" max="40" step="1" value="${tol}" /></label>` : ""}` : ""}
          ${an.abaixoDpi ? `<label class="checkbox-inline"><input type="checkbox" name="ampliar" ${ampliar ? "checked" : ""} /> Ampliar com IA até ${FerramentasImagem.DPI_MINIMO} dpi (está com ${an.dpi} dpi no tamanho impresso)</label>` : ""}
          <div class="eps-botoes-gerar">
            <button type="submit" class="primario">Subir</button>
            <button type="button" class="secundario" data-cancelar>Cancelar</button>
          </div>
        </form>
      </div>`;
    const form = fundo.querySelector("form");
    const cv = fundo.querySelector(".tratar-previa canvas");
    let vez = 0;
    const previa = async () => {
      const so = fundo.querySelector("[data-so-preto]");
      const m = (form.querySelector("input[name=modo]:checked") || {}).value || "";
      if (so) so.classList.toggle("oculto", m !== "preto");
      const sl = fundo.querySelector("[data-so-liso]");
      if (sl) sl.classList.toggle("oculto", m !== "liso");
      if (form.tolFundo) sl.querySelector("output").textContent = form.tolFundo.value;
      if (!cv || !an.mini) return;
      const v = ++vez;
      const t = form.tolPreto ? Number(form.tolPreto.value) : tol;
      if (form.tolPreto) so.querySelector("output").textContent = t;
      const img = m === "preto" ? await FerramentasImagem.tirarPreto(an.mini, { tol: t, suave: 12 })
        : m === "liso" ? await FerramentasImagem.tirarFundo(an.mini, { tol: Number(form.tolFundo.value), suave: 10, contiguo: !form.frestas.checked, cor: null })
          : an.mini;
      if (v !== vez) return;
      cv.width = img.width; cv.height = img.height;
      cv.getContext("2d").drawImage(img, 0, 0);
    };
    form.addEventListener("input", previa);
    previa();
    const fechar = (valor) => { fundo.remove(); resolve(valor); };
    fundo.querySelector(".modal-pix-fechar").onclick = () => fechar(null);
    fundo.querySelector("[data-cancelar]").onclick = () => fechar(null);
    fundo.addEventListener("click", (ev) => { if (ev.target === fundo) fechar(null); });
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const m = (form.querySelector("input[name=modo]:checked") || {}).value || "";
      const r = {
        semFundo: m === "preto" ? "preto" : m === "liso",
        tolPreto: form.tolPreto ? Number(form.tolPreto.value) : tol,
        tolFundo: form.tolFundo ? Number(form.tolFundo.value) : tolFundo,
        frestas: !!(form.frestas && form.frestas.checked),
        ampliar: !!(form.ampliar && form.ampliar.checked)
      };
      if (temFundo) gravarPrefEditor("fundoModo", m);
      if (form.tolPreto) gravarPrefEditor("tolPreto", String(r.tolPreto));
      if (form.tolFundo) { gravarPrefEditor("tolFundo", String(r.tolFundo)); gravarPrefEditor("frestas", r.frestas ? "1" : "0"); }
      if (form.ampliar) gravarPrefEditor("ampliarIa", r.ampliar ? "1" : "0");
      fechar(r);
    };
    document.body.appendChild(fundo);
    form.querySelector("button[type=submit]").focus();
  });
}

function avisoSemFundo(prep) {
  const txt = prep.fundoTirado
    ? (prep.file && /-sem-preto\.png$/.test(prep.file.name) ? "Preto tirado ao subir." : "Fundo tirado ao subir.")
    : "Esta imagem não tem fundo liso: foi enviada com o fundo. Use Tirar fundo nas ferramentas da imagem.";
  const el = document.createElement("div");
  el.className = "aviso-ampliada";
  el.setAttribute("role", "status");
  el.innerHTML = `${icone("eraser")} <span>${escapeHtmlAdmin(txt)}</span>`;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("saindo"), 6500);
  setTimeout(() => el.remove(), 7000);
}

function avisoAmpliada(info) {
  const txt = info.metodo === "ia"
    ? `Imagem ampliada com IA: ${info.dpiAntes} → ${info.dpiDepois} dpi no tamanho impresso.`
    : `Imagem ampliada (sem IA neste navegador): ${info.dpiAntes} → ${info.dpiDepois} dpi.`;
  estadoSalvarLayout(txt);
  const el = document.createElement("div");
  el.className = "aviso-ampliada";
  el.setAttribute("role", "status");
  el.innerHTML = `${icone("sparkles")} <span>${escapeHtmlAdmin(txt)}</span>`;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("saindo"), 6500);
  setTimeout(() => el.remove(), 7000);
}

// Proporção (altura / largura) do arquivo de uma imagem própria.
function proporcaoDoArquivo(a) {
  if (a && a.formato === "eps" && a.bbox) {
    const d = EPS.tamanhoMmDoBbox(a.bbox);
    return d.w ? d.h / d.w : 1;
  }
  return a && a.larguraPx ? a.alturaPx / a.larguraPx : 1;
}

// Extrator de IA → "Aplicar nos moldes": envia cada PNG e põe na peça dele
// (frente, costas, mangas, gola), na posição que tinha na foto (`rel`:
// frações do lado da camiseta), no tamanho base. Fundos cobrem a peça toda
// (esticados) e vão para baixo dos outros elementos. Vale o nível aberto
// (geral, cliente, time ou versão), como o "+ Imagem".
async function aplicarElementosNosMoldes(itens) {
  const tamBase = moldesConfig.tamanhoBase;
  const semMolde = [];
  const feitos = [];
  const pecaAntes = layoutPeca;
  try {
    for (let n = 0; n < itens.length; n++) {
      const it = itens[n];
      const mb = (moldesConfig.pecas[it.peca] || {})[tamBase];
      if (!mb || !mb.bbox) { semMolde.push(it.nome); continue; }
      const b = EPS.tamanhoMmDoBbox(mb.bbox);
      estadoSalvarLayout(`IA: enviando ${n + 1} de ${itens.length} (${it.nome})…`);
      const k = escalaAteMaiorTamanho(it.peca);
      const r0 = it.rel || { x: 0.3, y: 0.25, w: 0.4, h: 0.4 };
      const arquivo = await escolherImagemDeElemento((t) => estadoSalvarLayout(t ? `IA: ${it.nome}: ${t}` : ""), it.file, (wPx, hPx) => {
        const prop = hPx / wPx;
        if (it.fundo) return k * Math.max(b.w, b.h / prop);
        let w = r0.w * b.w;
        if (r0.h * b.h > 0 && w * prop > r0.h * b.h * 1.3) w = r0.h * b.h / prop;
        return k * w;
      });
      if (!arquivo) continue;
      const prop = proporcaoDoArquivo(arquivo);
      let caixa;
      if (it.fundo) {
        caixa = { x: 0, y: 0, w: b.w, h: b.h };
      } else {
        const r = it.rel || { x: 0.3, y: 0.25, w: 0.4, h: 0.4 };
        // Largura da foto; altura pela proporção do PNG, com o mesmo centro.
        let w = r.w * b.w, h = w * prop;
        if (r.h * b.h > 0 && h > r.h * b.h * 1.3) { h = r.h * b.h; w = h / prop; }
        const cx = (r.x + r.w / 2) * b.w, cy = (r.y + r.h / 2) * b.h;
        caixa = { x: cx - w / 2, y: cy - h / 2, w, h };
      }
      ["x", "y", "w", "h"].forEach((k) => (caixa[k] = arred1(caixa[k])));
      const el = { id: novoIdLayout("e"), tipo: "imagem", caixa, arquivo, ...(it.fundo ? { livre: true } : {}) };
      const por = (lista) => (it.fundo ? lista.unshift(el) : lista.push(el));
      if (layoutModo) {
        layoutPeca = it.peca;
        await mudarExtrasTime(por);
      } else {
        por(elementosDaPeca(it.peca));
        salvarLayout(true);
      }
      feitos.push(it.nome);
    }
  } finally {
    layoutPeca = pecaAntes;
  }
  desenharEditorLayout();
  estadoSalvarLayout(feitos.length ? `IA: ${feitos.length} elemento(s) aplicados nos moldes — confira e ajuste` : "");
  if (semMolde.length) alert(`Sem molde no tamanho base para: ${semMolde.join(", ")}. Envie os moldes na aba Tamanhos ou ponha esses à mão.`);
}

// "+ Imagem": envia o arquivo e põe a caixa no meio da peça, na proporção
// dele — no nível aberto (geral, cliente, time ou versão).
async function adicionarImagemLayout(arquivoDado, ponto) {
  const m = medidasLayout();
  if (!m) {
    alert("Envie o molde de corte desta peça na aba Tamanhos primeiro.");
    return;
  }
  // Um arquivo já no Drive (da biblioteca) entra como está.
  const jaEnviado = arquivoDado && !(arquivoDado instanceof Blob) && arquivoDado.formato;
  const b = m.base;
  const k = escalaAteMaiorTamanho(layoutPeca);
  // Largura na peça: o tamanho real do arquivo (px ÷ dpi gravado nele), sem
  // passar da peça; sem dpi no arquivo, 30% da largura da peça.
  const larguraNaPeca = (wPx, hPx, dpi) => {
    if (!(dpi > 0 && wPx > 0 && hPx > 0)) return b.w * 0.3;
    const real = wPx / dpi * 25.4;
    return Math.min(real, b.w * 0.95, b.h * 0.95 * wPx / hPx);
  };
  let wEscolhida = 0;
  const arquivo = jaEnviado ? arquivoDado : await escolherImagemDeElemento(undefined, arquivoDado,
    (wPx, hPx, dpi) => (wEscolhida = larguraNaPeca(wPx, hPx, dpi)) * k);
  if (!arquivo) return;
  const prop = proporcaoDoArquivo(arquivo);
  // Ampliada: o arquivo novo tem outro dpi; vale a largura calculada antes.
  const w0 = jaEnviado ? b.w * 0.3
    : arquivo.ampliada && wEscolhida ? wEscolhida
      : arquivo.formato === "eps" && arquivo.bbox ? larguraNaPeca(1000, 1000 * prop, 1000 / EPS.tamanhoMmDoBbox(arquivo.bbox).w * 25.4)
        : arquivo.larguraPx && !arquivo.semDpi ? larguraNaPeca(arquivo.larguraPx, arquivo.alturaPx, arquivo.dpi) : b.w * 0.3;
  const w = w0 > 1 ? w0 : b.w * 0.3;
  const caixa = { x: (b.w - w) / 2, y: Math.max(0, Math.min(b.h * 0.3, b.h - w * prop)), w, h: w * prop };
  if (ponto) {
    // Solta/cola: o centro da imagem onde o arquivo caiu.
    caixa.x = ponto.x * b.w / m.dim.w - caixa.w / 2;
    caixa.y = ponto.y * b.h / m.dim.h - caixa.h / 2;
  }
  ["x", "y", "w", "h"].forEach((k) => (caixa[k] = arred1(caixa[k])));
  const el = { id: novoIdLayout("e"), tipo: "imagem", caixa, arquivo };
  layoutElSel = el.id;
  if (layoutModo) {
    await mudarExtrasTime((lista) => lista.push(el));
    desenharEditorLayout();
    return;
  }
  elementosDaPeca(layoutPeca).push(el);
  salvarLayout(true);
  desenharEditorLayout();
}

async function adicionarElementoLayout(tipo) {
  if (tipo === "ia-gerar" || tipo === "ia-extrair") {
    if (!exigirDriveProducao()) return;
    const usar = (file) => adicionarImagemLayout(file);
    if (tipo === "ia-gerar") IAImagem.abrirGerador(usar); else IAImagem.abrirExtrator(usar, aplicarElementosNosMoldes);
    return;
  }
  if (tipo === "biblioteca") {
    const arquivo = await Biblioteca.escolher();
    if (arquivo) adicionarImagemLayout(arquivo);
    return;
  }
  if (tipo === "imagem") {
    adicionarImagemLayout();
    return;
  }
  escolherFerramenta("selecionar");
  const m = medidasLayout();
  if (!m) {
    alert("Envie o molde de corte desta peça na aba Tamanhos primeiro.");
    return;
  }
  const b = m.base;
  // Etiqueta: textos em faixas; logo e brasão num canto.
  const naEtiqueta = layoutPeca === "etiquetaTam";
  const campoEtiqueta = { tamanho: "tamanho", time: "time", fixo: "fixo" }[tipo];
  if (campoEtiqueta) tipo = "texto";
  const caixa = naEtiqueta
    ? (tipo === "logo" || tipo === "brasao"
      ? { x: tipo === "logo" ? b.w * 0.04 : b.w * 0.96 - b.h * 0.36, y: b.h * 0.26, w: b.h * 0.36, h: b.h * 0.36 }
      : campoEtiqueta === "tamanho" ? { x: b.w * 0.3, y: b.h * 0.26, w: b.w * 0.4, h: b.h * 0.34 }
        : campoEtiqueta === "time" ? { x: b.w * 0.08, y: b.h * 0.06, w: b.w * 0.84, h: b.h * 0.13 }
          : campoEtiqueta === "fixo" ? { x: b.w * 0.08, y: b.h * 0.85, w: b.w * 0.84, h: b.h * 0.08 }
            : { x: b.w * 0.08, y: b.h * 0.67, w: b.w * 0.84, h: b.h * 0.12 })
    : tipo === "numero" ? { x: b.w * 0.3, y: b.h * 0.3, w: b.w * 0.4, h: b.h * 0.28 }
    : tipo === "nome" ? { x: b.w * 0.2, y: b.h * 0.18, w: b.w * 0.6, h: b.h * 0.07 }
      : tipo === "logo" ? caixaLogoInicial(b)
        : tipo === "detalhe" ? caixaDetalheInicial(b)
        : { x: b.w * 0.6, y: b.h * 0.15, w: b.w * 0.18, h: b.w * 0.2 };
  ["x", "y", "w", "h"].forEach((k) => (caixa[k] = arred1(caixa[k])));
  const el = { id: novoIdLayout("e"), tipo, caixa };
  if (tipo !== "brasao" && tipo !== "logo" && tipo !== "detalhe") {
    Object.assign(el, {
      campo: campoEtiqueta || (tipo === "nome" ? "nomeCamiseta" : "numero"),
      ...(campoEtiqueta === "fixo" ? { texto: "TEXTO" } : {}),
      corCmyk: [0, 0, 0, 100], contornoMm: 0, contornoCmyk: [0, 0, 0, 0],
      alinhamento: "centro", ajuste: "encolher", maiusculas: true, espacamento: 0, usarNomeSeVazio: true
    });
  }
  layoutElSel = el.id;
  if (layoutModo) {
    mudarExtrasTime((lista) => lista.push(el)).then(() => desenharEditorLayout());
    return;
  }
  elementosDaPeca(layoutPeca).push(el);
  salvarLayout(true);
  desenharEditorLayout();
}

// ---------------- Número: tamanho por quantidade de dígitos ----------------
// Para 1, 2 e 3 dígitos o número pode ter um espaço próprio dentro da caixa
// (gravado em % da caixa, vale em todos os tamanhos) e ser distorcido para
// preenchê-lo — "7" largo e "100" estreito, por exemplo. Três modos:
//   normal    — sem nada (a caixa inteira, como qualquer texto);
//   distorcer — preenche o espaço, largura e altura cada uma no seu;
//   encaixar  — cabe no espaço sem distorcer.
const AMOSTRA_DIGITOS = { 1: "7", 2: "10", 3: "100" };
const ROTULO_DIGITOS = { 1: "1 dígito", 2: "2 dígitos", 3: "3 dígitos" };

function modoDigitos(d) {
  return !d ? "normal" : d.esticar === false ? "encaixar" : "distorcer";
}

function resumoDigitos(d) {
  const m = modoDigitos(d);
  if (m === "normal") return "Caixa inteira";
  return `${m === "distorcer" ? "Distorcido" : "Encaixado"} · ${Math.round(Number(d.w) || 100)}% × ${Math.round(Number(d.h) || 100)}%`;
}

// Miniatura do número com n dígitos dentro da caixa (em mm, com a fonte do time).
function miniaturaDigitos(elT, c, n, fonte) {
  const caixa = { w: c.w, h: c.h };
  const borda = Math.max(c.w, c.h) * 0.015;
  const sub = EPS.caixaPorDigitos(elT, AMOSTRA_DIGITOS[n], caixa);
  const guia = sub ? `<rect x="${sub.x}" y="${sub.y}" width="${sub.w}" height="${sub.h}" class="digitos-mini-area" stroke-width="${borda}" stroke-dasharray="${borda * 4} ${borda * 3}" />` : "";
  const texto = fonte
    ? svgDoTexto(EPS.textoDoElemento(fonte, AMOSTRA_DIGITOS[n], caixa, elT, { semGiro: true }).comandos, elT, 1)
    : `<text x="${c.w / 2}" y="${c.h * 0.7}" text-anchor="middle" font-size="${c.h * 0.6}" class="digitos-mini-sem-fonte">${AMOSTRA_DIGITOS[n]}</text>`;
  return `<svg viewBox="${-borda} ${-borda} ${c.w + 2 * borda} ${c.h + 2 * borda}" preserveAspectRatio="xMidYMid meet" class="digitos-mini-svg">` +
    `<rect x="0" y="0" width="${c.w}" height="${c.h}" class="digitos-mini-caixa" stroke-width="${borda}" />${guia}${texto}</svg>`;
}

function painelPorDigitos(elT, c) {
  const pd = elT.porDigitos || {};
  const fonte = fonteProntaDoTime(timeDaPrevia());
  const atual = EPS.digitosDoNumero(amostraLayout.numero) || 2;
  const d = pd[atual];
  const modo = modoDigitos(d);
  const cartao = (n) => `
      <button type="button" class="digitos-cartao${atual === n ? " ativo" : ""}" data-ver-digitos="${n}" title="Editar e ver no palco o número com ${ROTULO_DIGITOS[n]} (${AMOSTRA_DIGITOS[n]})">
        <span class="digitos-mini" data-mini="${n}">${miniaturaDigitos(elT, c, n, fonte)}</span>
        <strong>${ROTULO_DIGITOS[n]}${n === 3 ? "+" : ""}</strong>
        <small data-resumo="${n}">${resumoDigitos(pd[n])}</small>
      </button>`;
  const deslizante = (eixo, rotulo, total) => {
    const v = d ? Math.round(Number(d[eixo]) || 100) : 100;
    return `<label class="campo-deslizante">${rotulo} <small data-mm="${eixo}">${((total * v) / 100).toFixed(1)} mm</small>
      <span><input type="range" min="5" max="100" step="1" data-dig="${eixo}" value="${v}" /><input type="number" min="5" max="100" step="1" data-dig="${eixo}" value="${v}" /><em>%</em></span></label>`;
  };
  return `
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("hash")} Número por dígitos</h4>
        <p class="pix-ajuda">O número pode ter um espaço próprio para cada quantidade de dígitos. Escolha abaixo qual editar — o palco mostra o mesmo.</p>
        <div class="digitos-cartoes">${[1, 2, 3].map(cartao).join("")}</div>
        <div class="digitos-editar">
          <p class="digitos-editando">Editando: <strong>${ROTULO_DIGITOS[atual]}${atual === 3 ? " ou mais" : ""}</strong> (ex.: ${AMOSTRA_DIGITOS[atual]})</p>
          <div class="segmentado digitos-modo" role="group" aria-label="Modo">
            <button type="button" data-dig-modo="normal" class="${modo === "normal" ? "ativo" : ""}" title="Usa a caixa inteira, sem distorcer (como qualquer texto)">Normal</button>
            <button type="button" data-dig-modo="distorcer" class="${modo === "distorcer" ? "ativo" : ""}" title="Estica ou espreme o número para preencher o espaço">Distorcer</button>
            <button type="button" data-dig-modo="encaixar" class="${modo === "encaixar" ? "ativo" : ""}" title="Cabe no espaço mantendo a proporção das letras">Só encaixar</button>
          </div>
          ${modo === "normal"
            ? `<p class="pix-ajuda">Normal: o número ocupa a caixa inteira sem distorcer. Escolha <strong>Distorcer</strong> para esticar ou espremer.</p>`
            : `${deslizante("w", "Largura", c.w)}${deslizante("h", "Altura", c.h)}
              <p class="pix-ajuda">${modo === "distorcer" ? "O número é esticado ou espremido para preencher exatamente o espaço tracejado." : "O número cabe no espaço tracejado sem distorcer."}
              No palco, puxe as alças das bordas do tracejado para ajustar direto.</p>`}
        </div>
        <p class="pix-ajuda">Vale em todos os tamanhos de camiseta (proporcional à caixa). Na impressão sai igual à prévia.</p>
      </section>`;
}

function ligarPainelPorDigitos(box, el, elT, c) {
  box.querySelectorAll("[data-ver-digitos]").forEach((b) => {
    b.onclick = () => {
      amostraLayout.numero = AMOSTRA_DIGITOS[b.dataset.verDigitos];
      document.querySelectorAll('[data-amostra="numero"]').forEach((inp) => (inp.value = amostraLayout.numero));
      renderizarPalcoLayout();
      renderizarPainelLayout();
    };
  });
  const n = EPS.digitosDoNumero(amostraLayout.numero) || 2;
  const comDigitos = (d) => {
    const pd = { ...(elT.porDigitos || {}) };
    if (d) pd[n] = d; else delete pd[n];
    return Object.keys(pd).length ? pd : null;
  };
  box.querySelectorAll("[data-dig-modo]").forEach((b) => {
    b.onclick = () => {
      const atual = (elT.porDigitos || {})[n];
      const modo = b.dataset.digModo;
      const d = modo === "normal" ? null : { w: 100, h: 100, ...(atual || {}), esticar: modo === "distorcer" };
      gravarEstiloElemento(el.id, "porDigitos", comDigitos(d));
    };
  });
  // Deslizantes: mexendo, o palco e a miniatura mudam na hora; soltando, grava.
  const fonte = fonteProntaDoTime(timeDaPrevia());
  const valores = () => {
    const v = {};
    box.querySelectorAll('input[type="range"][data-dig]').forEach((r) => (v[r.dataset.dig] = Math.max(5, Math.min(100, Number(r.value) || 100))));
    return { ...((elT.porDigitos || {})[n] || {}), ...v };
  };
  const previa = () => {
    const d = valores();
    const elPrev = { ...elT, porDigitos: comDigitos(d) };
    const m = medidasLayout();
    if (m) previaElementoNoPalco(el.id, elPrev, caixaNoEditor(el, m));
    const mini = box.querySelector(`[data-mini="${n}"]`);
    if (mini) mini.innerHTML = miniaturaDigitos(elPrev, c, n, fonte);
    const res = box.querySelector(`[data-resumo="${n}"]`);
    if (res) res.textContent = resumoDigitos(d);
    ["w", "h"].forEach((k) => {
      const mm = box.querySelector(`[data-mm="${k}"]`);
      if (mm) mm.textContent = (((k === "w" ? c.w : c.h) * d[k]) / 100).toFixed(1) + " mm";
    });
  };
  box.querySelectorAll("[data-dig]").forEach((inp) => {
    inp.oninput = () => {
      box.querySelectorAll(`[data-dig="${inp.dataset.dig}"]`).forEach((o) => { if (o !== inp) o.value = inp.value; });
      previa();
    };
    inp.onchange = () => gravarEstiloElemento(el.id, "porDigitos", comDigitos(valores()));
  });
}

// Medidas e fundo da etiqueta de tamanho (layout geral, vale para todos).
function renderizarPainelEtiqueta() {
  const box = document.getElementById("layoutPainelEl");
  if (!box) return;
  const cfg = layoutConfig.pecas.etiquetaTam || {};
  const med = EPS.medidasEtiqueta(layoutConfig);
  const fundo = cfg.fundoCmyk || [0, 0, 0, 0];
  box.innerHTML = `
    <section class="painel-secao" data-etiqueta-config>
      <h4 class="painel-titulo">${icone("tag")} Etiqueta</h4>
      <div class="arte-grade">
        <label>Largura (mm)<input type="number" min="5" max="300" step="0.5" data-etq="larguraMm" value="${med.w}" /></label>
        <label>Altura (mm)<input type="number" min="5" max="300" step="0.5" data-etq="alturaMm" value="${med.h}" /></label>
      </div>
      <p class="pix-ajuda">Cor de fundo (CMYK %; tudo 0 = sem tinta)</p>
      <div class="arte-cor">
        <span class="arte-amostra-cor" style="background:${cmykParaCss(fundo)}"></span>
        ${["C", "M", "Y", "K"].map((l, i) =>
          `<label>${l}<input type="number" min="0" max="100" step="1" data-etq-cor="${i}" value="${Number(fundo[i]) || 0}" /></label>`).join("")}
      </div>
      <p class="pix-ajuda">Sai uma etiqueta por camiseta na folha de impressão, com a faca de 3 mm em volta. Os textos "Tamanho", "Nome do time" e "Nome / apelido" mudam sozinhos em cada uma.</p>
    </section>`;
  const cfgEtq = () => {
    elementosDaPeca("etiquetaTam");
    return layoutConfig.pecas.etiquetaTam;
  };
  box.querySelectorAll("[data-etq]").forEach((inp) => {
    inp.onchange = () => {
      const v = Number(inp.value);
      if (!(v > 0)) return;
      cfgEtq()[inp.dataset.etq] = v;
      salvarLayout(true);
      renderizarPalcoLayout();
    };
  });
  box.querySelectorAll("[data-etq-cor]").forEach((inp) => {
    inp.onchange = () => {
      const c = cfgEtq();
      const cor = (c.fundoCmyk || [0, 0, 0, 0]).slice();
      cor[Number(inp.dataset.etqCor)] = Math.max(0, Math.min(100, Number(inp.value) || 0));
      c.fundoCmyk = cor;
      salvarLayout(true);
      renderizarPalcoLayout();
      box.querySelector(".arte-amostra-cor").style.background = cmykParaCss(cor);
    };
  });
}

// Selos da lista de elementos: o que este time mudou.
function seloAjusteTime(aj) {
  if (!aj) return "";
  const selos = [];
  if (aj.oculto) selos.push('<span class="badge pendente">oculto</span>');
  if (aj.base || aj.tamanhos) selos.push('<span class="badge aguardando">posição do time</span>');
  if (aj.estilo && Object.keys(aj.estilo).length) selos.push('<span class="badge aguardando">estilo do time</span>');
  return selos.length ? " " + selos.join(" ") : "";
}

function renderizarPainelLayout() {
  const painel = document.getElementById("layoutPainel");
  if (!painel) return;
  const els = elementosNoEditor();
  const el = els.find((e) => e.id === layoutElSel);
  // Elemento só do time: no pedido ele se edita inteiro, como no layout geral.
  const extra = !!(el && layoutModo && ehExtra(el.id));
  const edicaoCompleta = !layoutModo || extra;
  const selIds = idsSelecionados();
  painel.innerHTML = `
    <div class="painel-cabecalho"><span class="ativo">Design</span></div>
    <section class="painel-secao">
      <h4 class="painel-titulo">${icone("layers")} Camadas <span>${escapeHtmlAdmin(nomePecaProducao(layoutPeca))}</span></h4>
      <ul class="lista-elementos">${els.slice().reverse().map((e) => {
        const doTime = layoutModo && ehExtra(e.id);
        const ajE = doTime ? undefined : ajusteNoEditor(layoutPeca, e.id);
        const eT = EPS.elementoDoTime(e, ajE) || { ...e, ...((ajE && ajE.estilo) || {}) };
        const ocE = !doTime && ocultoNoEditor(e, ajE);
        return `<li class="${e.id === layoutElSel ? "ativo" : selIds.includes(e.id) ? "ativo junto" : ""}${ocE ? " apagado" : ""}" data-id="${escAttr(e.id)}" tabindex="0" role="button">` +
          `<span class="el-icone">${iconeElementoLayout(e)}</span><span class="el-nome">${escapeHtmlAdmin(rotuloElementoLayout(e))}</span>` +
          `${seloAjusteTime(ajE)}` +
          (doTime ? (layoutAluno ? ' <span class="badge selo-do-time" title="Elemento só desta camiseta">só desta camiseta</span>'
            : modoCliente() ? ' <span class="badge selo-do-time" title="Elemento só deste cliente">só do cliente</span>'
            : ' <span class="badge selo-do-time" title="Elemento só deste time">só do time</span>') : "") +
          (modoTime() && e.clienteArte ? ' <span class="badge selo-do-time" title="Elemento da arte do cliente">do cliente</span>' : "") +
          `${ajusteProprioVersao(layoutPeca, e.id) ? ' <span class="badge goleiro" title="Ajuste só desta versão">' + icone(layoutVersao === VERSAO_GOLEIRO ? "hand" : "shirt") + '</span>' : ""}` +
          `${ajusteProprioIndividual(layoutPeca, e.id) ? ' <span class="badge selo-do-time" title="Ajuste só desta camiseta">' + icone("shirt") + '</span>' : ""}` +
          `<span class="camada-acoes">` +
          (layoutModo && !doTime ? `<button type="button" class="camada-botao" data-camada-olho="${escAttr(e.id)}" title="${ocE ? "Mostrar" : "Ocultar"} ${ondeNoEditor()}">${icone(ocE ? "eye-off" : "eye")}</button>` : "") +
          `<button type="button" class="camada-botao${eT.travado ? " ligado" : ""}" data-camada-trava="${escAttr(e.id)}" title="${eT.travado ? "Destravar" : "Travar (não deixa mover sem querer)"}">${icone(eT.travado ? "lock" : "lock-open")}</button>` +
          `</span></li>`;
      }).join("") ||
        `<li class="lista-elementos-vazia">Nada nesta peça — use as ferramentas à esquerda do desenho para adicionar${layoutModo ? ` (o que adicionar aqui vale só ${ondeNoEditor()})` : ""}. A arte do time entra sozinha, cobrindo o molde.</li>`}</ul>
      ${els.length && !layoutElSel ? '<p class="pix-ajuda">Clique num elemento (aqui ou no desenho) para editar.</p>' : ""}
    </section>
    <div id="layoutPainelEl"></div>`;
  painel.querySelectorAll("[data-camada-trava]").forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const e = els.find((x) => x.id === b.dataset.camadaTrava);
      if (e) gravarEstiloElemento(e.id, "travado", !elementoNoEditor(e).travado);
    };
  });
  painel.querySelectorAll("[data-camada-olho]").forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const aj = ajusteNoEditor(layoutPeca, b.dataset.camadaOlho);
      const e = els.find((x) => x.id === b.dataset.camadaOlho);
      const oculto = e ? ocultoNoEditor(e, aj) : !!(aj && aj.oculto);
      gravarAjusteTime(b.dataset.camadaOlho, (a) => { a.oculto = !oculto; })
        .then(() => { renderizarPalcoLayout(); renderizarPainelLayout(); });
    };
  });
  ligarArrasteCamadas(painel, els);
  painel.querySelectorAll("li[data-id]").forEach((li) => {
    li.onclick = (ev) => {
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) alternarNaSelecao(li.dataset.id);
      else definirSelecao([li.dataset.id]);
      redesenharSelecao();
    };
    li.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); li.click(); } };
  });
  const m = medidasLayout();
  if (!el && layoutPeca === "etiquetaTam" && !layoutModo) renderizarPainelEtiqueta();
  if (!el || !m) return;
  if (selIds.length > 1) { renderizarPainelVarios(selIds); return; }
  const aj = ajusteNoEditor(layoutPeca, el.id);
  // Numa versão, os botões de "voltar" desfazem só o ajuste dela.
  const ajProprio = layoutAluno ? ajusteProprioIndividual(layoutPeca, el.id)
    : layoutVersao ? ajusteProprioVersao(layoutPeca, el.id) : aj;
  const posProprio = !!(ajProprio && (ajProprio.base || ajProprio.tamanhos));
  const estiloProprio = !!(ajProprio && ajProprio.estilo && Object.keys(ajProprio.estilo).length);
  // Valores que valem para o que está sendo editado: no time, o estilo
  // próprio dele por cima do geral.
  const elT = layoutModo ? (EPS.elementoDoTime(el, aj) || el) : el;
  const c = caixaNoEditor(elT, m);
  const box = document.getElementById("layoutPainelEl");
  const temPosicao = !!(aj && (aj.base || aj.tamanhos));
  const temEstilo = !!(aj && aj.estilo && Object.keys(aj.estilo).length);
  const ehForma = el.tipo === "forma";
  const ehTexto = ehTextoLayout(el);
  const u = unidade();

  // "Voltar" desfaz o ajuste do nível aberto: volta ao que vem de cima.
  const cimaEhCliente = modoTime() && !!arteDoCliente(clienteIdDoTime(estadoTimes[modoTime()].time));
  const rotuloVoltar = layoutAluno ? "Voltar ao time" : layoutVersao ? "Voltar à oficial" : cimaEhCliente ? "Voltar à arte do cliente" : "Voltar ao layout geral";
  const estado = extra
    ? layoutAluno ? "Elemento só desta camiseta — as outras do time não têm."
    : modoCliente() ? "Elemento só deste cliente — não aparece para os outros clientes."
      : `Elemento só ${layoutVersao ? "desta versão" : "deste time"} — não aparece nos outros times.`
    : layoutAluno
    ? ajProprio ? `Esta camiseta tem ajuste próprio${posProprio ? " de posição" : ""}${posProprio && estiloProprio ? " e" : ""}${estiloProprio ? " de estilo" : ""}${"oculto" in ajProprio ? (ajProprio.oculto ? " (oculto)" : " (mostrado)") : ""}.`
      : "Igual ao time — mudar qualquer coisa aqui cria um ajuste só para esta camiseta."
    : modoCliente()
    ? aj ? `Ajustado neste cliente${temPosicao ? " (posição)" : ""}${temEstilo ? " (estilo)" : ""}${aj.oculto ? " (oculto)" : ""} — só para os times dele.`
      : "Igual ao layout geral — mudar qualquer coisa aqui cria um ajuste só para os times deste cliente."
    : layoutVersao
    ? ajProprio ? `Esta versão tem ajuste próprio${posProprio ? " de posição" : ""}${posProprio && estiloProprio ? " e" : ""}${estiloProprio ? " de estilo" : ""}${"oculto" in ajProprio ? (ajProprio.oculto ? " (oculto)" : " (mostrado)") : ""}.`
      : "Igual à oficial deste time — mudar qualquer coisa aqui cria um ajuste só para esta versão."
    : layoutModo
    ? aj ? `Este time tem ajuste próprio${temPosicao ? " de posição" : ""}${temPosicao && temEstilo ? " e" : ""}${temEstilo ? " de estilo" : ""}${aj.oculto ? " (oculto)" : ""}.`
      : "Igual ao layout geral — mudar qualquer coisa aqui cria um ajuste só para este time."
    : m.ehBase ? `Posição no tamanho base (${escapeHtmlAdmin(m.tam)}).`
      : el.ajustes && el.ajustes[m.tam] ? `Ajuste próprio do tamanho ${escapeHtmlAdmin(m.tam)}.${editarTodosTamanhos ? " Mexer aqui volta a valer para todos os tamanhos." : ""}`
        : editarTodosTamanhos ? `Tamanho ${escapeHtmlAdmin(m.tam)}: proporcional ao base. Mexer aqui vale para todos os tamanhos, adaptado a cada peça.`
          : `Tamanho ${escapeHtmlAdmin(m.tam)}: proporcional ao base. Mexer aqui cria um ajuste só deste tamanho.`;

  let html = `
    <section class="painel-secao painel-selecionado">
      <div class="painel-el-topo">
        <span class="el-icone">${iconeElementoLayout(el)}</span>
        <strong>${escapeHtmlAdmin(rotuloElementoLayout(el))}</strong>
        <button type="button" class="painel-fechar" data-acao="soltar" title="Soltar a seleção (Esc)" aria-label="Soltar a seleção">${icone("x")}</button>
      </div>
      <p class="pix-ajuda">${estado}</p>
      ${layoutModo && !extra ? `<label class="interruptor"><input type="checkbox" data-oculto ${ocultoNoEditor(el, aj) ? "checked" : ""} /> <span>Ocultar ${ondeNoEditor()}</span></label>` : ""}
      ${layoutModo && ajProprio ? `<div class="arte-botoes-el">
        <button type="button" class="secundario" data-acao="voltarGeral">${icone("undo-2")} ${rotuloVoltar}</button>
        ${posProprio && (estiloProprio || (ajProprio && "oculto" in ajProprio)) ? '<button type="button" class="secundario" data-acao="voltarPosicao">' + icone("undo-2") + ' Só a posição</button>' : ""}
      </div>` : ""}
    </section>

    <section class="painel-secao">
      <h4 class="painel-titulo">${icone("scaling")} Layout <span>${u.rot}</span></h4>
      <div class="arte-grade arte-grade-4">
        <label>X<input type="number" step="${u.passo}" data-cx="x" value="${emUnidade(c.x)}" /></label>
        <label>Y<input type="number" step="${u.passo}" data-cx="y" value="${emUnidade(c.y)}" /></label>
        <label>Largura<input type="number" step="${u.passo}" min="0" data-cx="w" value="${emUnidade(c.w)}" /></label>
        <label>Altura<input type="number" step="${u.passo}" min="0" data-cx="h" value="${emUnidade(c.h)}" /></label>
      </div>
      ${ehTexto ? `<label class="arte-letra">Tamanho da letra <small>(altura das maiúsculas, ${u.rot})</small>
        <input type="number" step="${u.passo}" min="0" data-letra value="${emUnidade(c.h)}" /></label>` : ""}
      ${ehCaixaImagem(el) ? `<label class="interruptor"><input type="checkbox" data-proporcao ${EPS.imagemLivre(elT) ? "" : "checked"} /> <span>Manter proporção</span></label>
        <p class="pix-ajuda">Desmarque para esticar na largura e na altura, cada uma no seu.</p>` : ""}
      ${elT.tipo === "imagem" ? `<p class="pix-ajuda">Arquivo: <strong>${escapeHtmlAdmin((elT.arquivo && elT.arquivo.nomeArquivo) || "—")}</strong>${elT.arquivo && elT.arquivo.formato ? ` (${escapeHtmlAdmin(elT.arquivo.formato.toUpperCase())})` : ""}</p>
        <div class="arte-botoes-el"><button type="button" class="secundario" data-trocar-imagem>${icone("image")} Trocar imagem${layoutModo && !extra ? " " + ondeNoEditor() : ""}</button>
          <button type="button" class="secundario" data-trocar-biblioteca title="Trocar por uma arte da biblioteca">${icone("library")} Da biblioteca</button>
          <button type="button" class="secundario" data-guardar-biblioteca title="Guardar esta imagem para usar em outros times">${icone("bookmark-plus")} Guardar na biblioteca</button></div>
        ${htmlFerramentasImagem(elT, c)}` : ""}
      <div class="arte-botoes-el">
        <button type="button" class="secundario" data-acao="centralizar">${icone("move-horizontal")} Centralizar na largura</button>
        ${edicaoCompleta && !m.ehBase && el.ajustes && el.ajustes[m.tam] ? '<button type="button" class="secundario" data-acao="semAjusteTam">' + icone("undo-2") + ' Voltar ao proporcional</button>' : ""}
      </div>
    </section>`;

  // Organizar: alinhar na peça, ordem das camadas e travar.
  const alinhar = [["esquerda", "align-start-vertical", "Alinhar à esquerda da peça"], ["centroH", "align-center-vertical", "Centralizar na largura"],
    ["direita", "align-end-vertical", "Alinhar à direita da peça"], ["topo", "align-start-horizontal", "Alinhar ao topo da peça"],
    ["meio", "align-center-horizontal", "Centralizar na altura"], ["base", "align-end-horizontal", "Alinhar à base da peça"]];
  html += `
    <section class="painel-secao">
      <h4 class="painel-titulo">${icone("layout-grid")} Organizar</h4>
      <div class="linha-icones" role="group" aria-label="Alinhar na peça">${alinhar.map(([v, ic, t]) =>
        `<button type="button" data-alinhar-peca="${v}" title="${t}" aria-label="${t}">${icone(ic)}</button>`).join("")}</div>
      <p class="arte-rotulo-cor">Posicionar em</p>
      <div class="lugares-peca" role="group" aria-label="Posicionar em">${lugaresDaPeca(layoutPeca).map(([t], i) =>
        `<button type="button" data-lugar="${i}">${escapeHtmlAdmin(t)}</button>`).join("")}</div>
      ${edicaoCompleta ? `<div class="linha-icones" role="group" aria-label="Ordem das camadas">
        <button type="button" data-camada="topo" title="Trazer para a frente de tudo">${icone("chevrons-up")}</button>
        <button type="button" data-camada="frente" title="Trazer uma camada para a frente">${icone("chevron-up")}</button>
        <button type="button" data-camada="tras" title="Enviar uma camada para trás">${icone("chevron-down")}</button>
        <button type="button" data-camada="fundo" title="Enviar para trás de tudo">${icone("chevrons-down")}</button>
      </div>` : ""}
      <label class="interruptor"><input type="checkbox" data-p="travado" ${elT.travado ? "checked" : ""} /> <span>${icone("lock")} Travar (não mexe ao arrastar)</span></label>
    </section>
    <section class="painel-secao">
      <h4 class="painel-titulo">${icone("rotate-cw")} Girar e espelhar</h4>
      <div class="linha-giro">
        <label class="campo-graus"><input type="number" step="1" min="-180" max="180" data-p="rotacao" value="${Number(elT.rotacao) || 0}" /><span>°</span></label>
        <button type="button" class="botao-icone" data-girar="-90" title="Girar 90° para a esquerda">${icone("rotate-ccw")}</button>
        <button type="button" class="botao-icone" data-girar="90" title="Girar 90° para a direita">${icone("rotate-cw")}</button>
        <button type="button" class="botao-icone${elT.espelharH ? " ligado" : ""}" data-espelhar="espelharH" title="Espelhar na horizontal">${icone("flip-horizontal-2")}</button>
        <button type="button" class="botao-icone${elT.espelharV ? " ligado" : ""}" data-espelhar="espelharV" title="Espelhar na vertical">${icone("flip-vertical-2")}</button>
      </div>
      <p class="pix-ajuda">Também dá para girar pela bolinha em cima da caixa (Shift: de 15 em 15°).</p>
    </section>`;

  // Amostra (clique = seletor de cor) + conta-gotas + os 4 campos CMYK.
  const cmyk = (nome, v) => `<div class="arte-cmyk" data-cor="${nome}">` +
      `<label class="arte-amostra-cor" style="background:${cmykParaCss(v)}" title="Escolher a cor">` +
      `<input type="color" data-cor-rgb="${nome}" value="${cmykParaHex(v)}" aria-label="Escolher a cor" /></label>` +
      `<button type="button" class="conta-gotas" data-conta-gotas="${nome}" title="Conta-gotas: clique aqui e depois num ponto da arte" aria-label="Conta-gotas">${icone("pipette")}</button>` +
      ["C", "M", "Y", "K"].map((l, i) =>
        `<label>${l}<input type="number" min="0" max="100" step="1" data-i="${i}" value="${Number((v || [])[i]) || 0}" /></label>`).join("") +
      `</div>`;
  if (ehForma) {
    html += `
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("shapes")} Forma</h4>
        <div class="formas-escolha" role="group" aria-label="Forma">${Object.entries(EPS.FORMAS).map(([v, t]) =>
          `<button type="button" data-p-forma="${v}" class="${(elT.forma || "retangulo") === v ? "ativo" : ""}" title="${escAttr(t)}" aria-label="${escAttr(t)}">${icone(ICONE_FORMA[v])}</button>`).join("")}</div>
        ${(elT.forma || "retangulo") === "retangulo" ? `<label class="arte-contorno">Cantos arredondados <small>(raio, mm)</small><input type="number" step="0.5" min="0" data-p="raioMm" value="${Number(elT.raioMm) || 0}" /></label>` : ""}
        <label class="interruptor"><input type="checkbox" data-p="soContorno" ${elT.soContorno ? "checked" : ""} /> <span>Só o contorno (linha)</span></label>
        ${elT.soContorno ? `<label class="arte-contorno">Espessura da linha <small>(mm)</small><input type="number" step="0.5" min="0.1" data-p="linhaMm" value="${Number(elT.linhaMm) || 2}" /></label>` : ""}
      </section>
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("palette")} Cores <span>CMYK %</span></h4>
        <p class="arte-rotulo-cor">${elT.soContorno ? "Cor da linha" : "Preenchimento"}</p>${cmyk("corCmyk", elT.corCmyk)}
        ${elT.soContorno ? "" : `<label class="arte-contorno">Contorno <small>(mm por fora, 0 = sem)</small><input type="number" step="0.5" min="0" data-p="contornoMm" value="${Number(elT.contornoMm) || 0}" /></label>
        ${Number(elT.contornoMm) > 0 ? `<p class="arte-rotulo-cor">Cor do contorno</p>${cmyk("contornoCmyk", elT.contornoCmyk)}` : ""}
        <label class="interruptor"><input type="checkbox" data-p="sombra" ${elT.sombra ? "checked" : ""} /> <span>Sombra</span></label>
        ${elT.sombra ? `<div class="arte-grade arte-grade-4 efeito-sub">
          <label>Deslocar X<input type="number" step="0.5" data-p="sombraDx" value="${elT.sombraDx == null ? 1.5 : Number(elT.sombraDx)}" /></label>
          <label>Deslocar Y<input type="number" step="0.5" data-p="sombraDy" value="${elT.sombraDy == null ? 1.5 : Number(elT.sombraDy)}" /></label>
        </div>
        <p class="arte-rotulo-cor">Cor da sombra</p>${cmyk("sombraCmyk", elT.sombraCmyk || [0, 0, 0, 60])}` : ""}`}
      </section>`;
  }
  if (ehTexto) {
    html += `
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("type")} Texto</h4>
        <div class="arte-grade">
          ${(el.tipo === "nome" || el.tipo === "texto") && edicaoCompleta ? `<label>Texto
            <select data-p="campo"><option value="nomeCamiseta">Nome na camiseta (apelido)</option><option value="nomeCompleto">Nome completo</option><option value="tamanho">Tamanho da camiseta</option><option value="time">Nome do time</option><option value="fixo">Texto fixo</option></select></label>` : ""}
          ${elT.campo === "fixo" ? `<label>Texto fixo<input type="text" data-p="texto" value="${escAttr(elT.texto || "")}" /></label>` : ""}
          <div class="campo-alinhar"><span>Alinhamento</span><span class="segmentado-icones" role="group" aria-label="Alinhamento">${[["esquerda", "align-left"], ["centro", "align-center"], ["direita", "align-right"]].map(([v, ic]) =>
            `<button type="button" data-alinhar="${v}" class="${(elT.alinhamento || "centro") === v ? "ativo" : ""}" title="${v === "centro" ? "Centro" : v === "esquerda" ? "Esquerda" : "Direita"}" aria-pressed="${(elT.alinhamento || "centro") === v}">${icone(ic)}</button>`).join("")}</span></div>
          <label>Texto maior que a caixa
            <select data-p="ajuste"><option value="encolher">Encolher tudo</option><option value="comprimir">Comprimir na largura</option><option value="esticar">Esticar para preencher a caixa</option></select></label>
          <label>Espaço entre letras<input type="number" step="0.01" data-p="espacamento" value="${Number(elT.espacamento) || 0}" /></label>
        </div>
        <label class="interruptor"><input type="checkbox" data-p="maiusculas" ${elT.maiusculas !== false ? "checked" : ""} /> <span>MAIÚSCULAS</span></label>
        ${el.tipo === "nome" && edicaoCompleta ? `<label class="interruptor"><input type="checkbox" data-p="usarNomeSeVazio" ${el.usarNomeSeVazio !== false ? "checked" : ""} /> <span>Sem apelido, usar o nome</span></label>` : ""}
        <p class="pix-ajuda">A caixa é o limite: nome ou número comprido encolhe (ou é comprimido) para caber — nunca sai dela.</p>
      </section>${EPS.ehElementoNumero(elT) ? painelPorDigitos(elT, c) : ""}
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("palette")} Cores <span>CMYK %</span></h4>
        <p class="arte-rotulo-cor">Preenchimento</p>${cmyk("corCmyk", elT.corCmyk)}
        <label class="arte-contorno">Contorno <small>(mm, 0 = sem)</small><input type="number" step="0.5" min="0" data-p="contornoMm" value="${Number(elT.contornoMm) || 0}" /></label>
        <p class="arte-rotulo-cor">Cor do contorno</p>${cmyk("contornoCmyk", elT.contornoCmyk)}
      </section>
      <section class="painel-secao">
        <h4 class="painel-titulo">${icone("sparkles")} Efeitos</h4>
        <label class="campo-deslizante">Arco <small>(graus; negativo curva para baixo)</small>
          <span><input type="range" min="-180" max="180" step="5" data-p="arco" value="${Number(elT.arco) || 0}" /><input type="number" step="5" min="-300" max="300" data-p="arco" value="${Number(elT.arco) || 0}" /></span></label>
        <label class="campo-deslizante">Itálico <small>(inclinação, graus)</small>
          <span><input type="range" min="-30" max="30" step="1" data-p="inclinacao" value="${Number(elT.inclinacao) || 0}" /><input type="number" step="1" min="-45" max="45" data-p="inclinacao" value="${Number(elT.inclinacao) || 0}" /></span></label>
        <label class="interruptor"><input type="checkbox" data-p="sombra" ${elT.sombra ? "checked" : ""} /> <span>Sombra</span></label>
        ${elT.sombra ? `<div class="arte-grade arte-grade-4 efeito-sub">
          <label>Deslocar X<input type="number" step="0.5" data-p="sombraDx" value="${elT.sombraDx == null ? 1.5 : Number(elT.sombraDx)}" /></label>
          <label>Deslocar Y<input type="number" step="0.5" data-p="sombraDy" value="${elT.sombraDy == null ? 1.5 : Number(elT.sombraDy)}" /></label>
        </div>
        <p class="arte-rotulo-cor">Cor da sombra</p>${cmyk("sombraCmyk", elT.sombraCmyk || [0, 0, 0, 60])}` : ""}
        <label class="arte-contorno">Segundo contorno <small>(mm por fora do primeiro, 0 = sem)</small><input type="number" step="0.5" min="0" data-p="contorno2Mm" value="${Number(elT.contorno2Mm) || 0}" /></label>
        ${Number(elT.contorno2Mm) > 0 ? `<p class="arte-rotulo-cor">Cor do segundo contorno</p>${cmyk("contorno2Cmyk", elT.contorno2Cmyk || [0, 0, 0, 100])}` : ""}
      </section>`;
  }
  // Duplicar vale sempre (no pedido a cópia vira elemento do time); excluir
  // apaga do layout geral ou, no pedido, os elementos do time.
  html += `<section class="painel-secao painel-rodape">
    <button type="button" class="secundario" data-acao="duplicar" title="Ctrl+D">${icone("copy")} Duplicar${layoutModo && !extra ? " (só neste time)" : ""}</button>
    ${edicaoCompleta ? `<button type="button" class="perigo" data-acao="excluir" title="Delete">${icone("trash-2")} Excluir</button>` : ""}</section>`;
  box.innerHTML = html;

  const redesenhar = () => { renderizarPalcoLayout(); renderizarPainelLayout(); };
  // Estilo: no layout geral muda o elemento; no time, o estilo próprio dele.
  const gravarEstilo = (k, v) => gravarEstiloElemento(el.id, k, v);

  box.querySelectorAll("[data-alinhar]").forEach((b) => (b.onclick = () => gravarEstilo("alinhamento", b.dataset.alinhar)));
  box.querySelectorAll("[data-alinhar-peca]").forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.alinharPeca, nova = { ...c };
      if (v === "esquerda") nova.x = 0;
      else if (v === "centroH") nova.x = (m.dim.w - c.w) / 2;
      else if (v === "direita") nova.x = m.dim.w - c.w;
      else if (v === "topo") nova.y = 0;
      else if (v === "meio") nova.y = (m.dim.h - c.h) / 2;
      else nova.y = m.dim.h - c.h;
      gravarCaixaLayout(el, m, nova);
      redesenhar();
    };
  });
  box.querySelectorAll("[data-camada]").forEach((b) => (b.onclick = () => moverCamadaLayout(el, b.dataset.camada)));
  box.querySelectorAll("[data-lugar]").forEach((b) => {
    b.onclick = () => {
      const [, fx, fy] = lugaresDaPeca(layoutPeca)[Number(b.dataset.lugar)] || [];
      if (fx == null) return;
      gravarCaixaLayout(el, m, { ...c, x: m.dim.w * fx - c.w / 2, y: m.dim.h * fy - c.h / 2 });
      redesenhar();
    };
  });
  box.querySelectorAll("[data-p-forma]").forEach((b) => (b.onclick = () => gravarEstilo("forma", b.dataset.pForma)));
  box.querySelectorAll("[data-girar]").forEach((b) => {
    b.onclick = () => {
      let g = (Number(elT.rotacao) || 0) + Number(b.dataset.girar);
      g = ((g % 360) + 540) % 360 - 180;
      gravarEstilo("rotacao", g);
    };
  });
  box.querySelectorAll("[data-espelhar]").forEach((b) => (b.onclick = () => gravarEstilo(b.dataset.espelhar, !elT[b.dataset.espelhar])));
  const chkOculto = box.querySelector("[data-oculto]");
  if (chkOculto) {
    chkOculto.onchange = () => {
      gravarAjusteTime(el.id, (a) => { a.oculto = chkOculto.checked; }).then(redesenhar);
      redesenhar();
    };
  }
  const btTrocar = box.querySelector("[data-trocar-imagem]");
  if (btTrocar) {
    btTrocar.onclick = async () => {
      const k = escalaAteMaiorTamanho(layoutPeca, m.tam);
      const livre = EPS.imagemLivre(elT);
      const arquivo = await escolherImagemDeElemento(undefined, undefined,
        (wPx, hPx) => k * (livre ? Math.max(c.w, c.h * wPx / hPx) : Math.min(c.w, c.h * wPx / hPx)));
      if (arquivo) gravarEstiloElemento(el.id, "arquivo", arquivo);
    };
  }
  const btTrocarBib = box.querySelector("[data-trocar-biblioteca]");
  if (btTrocarBib) {
    btTrocarBib.onclick = async () => {
      const arquivo = await Biblioteca.escolher();
      if (arquivo) gravarEstiloElemento(el.id, "arquivo", limparParaFirestore(arquivo));
    };
  }
  const btGuardarBib = box.querySelector("[data-guardar-biblioteca]");
  if (btGuardarBib) {
    btGuardarBib.onclick = async () => {
      const a = (elementoNoEditor(el) || {}).arquivo;
      if (await Biblioteca.guardar(a)) estadoSalvarLayout("Guardada na biblioteca");
    };
  }
  box.querySelectorAll("[data-ferr-img]").forEach((b) => {
    b.onclick = () => usarFerramentaImagem(b.dataset.ferrImg, el, elementoNoEditor(el), c, m);
  });
  const btOriginal = box.querySelector("[data-ferr-original]");
  if (btOriginal) btOriginal.onclick = () => voltarImagemOriginal(el, elementoNoEditor(el), c, m);
  const chkProp = box.querySelector("[data-proporcao]");
  if (chkProp) chkProp.onchange = () => gravarEstilo("livre", !chkProp.checked);
  box.querySelectorAll("[data-cx]").forEach((inp) => {
    inp.onchange = () => {
      const k = inp.dataset.cx;
      const nova = { ...c, [k]: k === "w" || k === "h" ? Math.max(1, deUnidade(inp.value) || 0) : deUnidade(inp.value) || 0 };
      if (ehCaixaImagem(el) && !EPS.imagemLivre(elT) && (k === "w" || k === "h")) {
        const prop = c.w / c.h;
        if (inp.dataset.cx === "w") nova.h = nova.w / prop; else nova.w = nova.h * prop;
      }
      gravarCaixaLayout(el, m, nova);
      redesenhar();
    };
  });
  const inpLetra = box.querySelector("[data-letra]");
  if (inpLetra) {
    // A altura da caixa é a altura das maiúsculas: muda pelo centro.
    inpLetra.onchange = () => {
      const h = Math.max(1, deUnidade(inpLetra.value) || c.h);
      gravarCaixaLayout(el, m, { ...c, y: c.y + (c.h - h) / 2, h });
      redesenhar();
    };
  }
  box.querySelectorAll("[data-p]").forEach((inp) => {
    if (inp.tagName === "SELECT") inp.value = elT[inp.dataset.p] || inp.options[0].value;
    inp.onchange = () => {
      gravarEstilo(inp.dataset.p, inp.type === "checkbox" ? inp.checked : inp.type === "number" || inp.type === "range" ? Number(inp.value) || 0 : inp.value);
    };
  });
  // Prévia ao vivo: enquanto se arrasta um deslizante ou se digita um número,
  // o desenho acompanha; grava só no "change" (soltar / sair do campo).
  const previaEstilo = (k, v) => {
    if (k === "rotacao") {
      const div = document.querySelector(`#layoutPalco .arte-el[data-id="${CSS.escape(el.id)}"]`);
      if (div) div.style.transform = `rotate(${Number(v) || 0}deg)`;
      return;
    }
    previaElementoNoPalco(el.id, { ...elT, [k]: v }, c);
  };
  box.querySelectorAll('input[data-p]').forEach((inp) => {
    if (inp.type !== "number" && inp.type !== "range") return;
    inp.addEventListener("input", () => {
      const par = inp.parentElement.querySelector(`input[data-p="${inp.dataset.p}"]:not([type="${inp.type}"])`);
      if (par) par.value = inp.value;
      previaEstilo(inp.dataset.p, Number(inp.value) || 0);
    });
  });
  box.querySelectorAll("[data-cx]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const v = deUnidade(inp.value);
      if (!(v > 0) && inp.dataset.cx !== "x" && inp.dataset.cx !== "y") return;
      previaElementoNoPalco(el.id, elT, { ...c, [inp.dataset.cx]: v || 0 });
    });
  });
  box.querySelectorAll("[data-cor-rgb]").forEach((inp) => {
    inp.addEventListener("input", () => {
      previaEstilo(inp.dataset.corRgb, hexParaCmyk(inp.value));
      const amostra = inp.closest(".arte-amostra-cor");
      if (amostra) amostra.style.background = inp.value;
    });
  });
  box.querySelectorAll("[data-cor]").forEach((grupo) => {
    grupo.querySelectorAll("input[data-i]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const v = [0, 1, 2, 3].map((i) => Math.max(0, Math.min(100, Number(grupo.querySelector(`[data-i="${i}"]`).value) || 0)));
        previaEstilo(grupo.dataset.cor, v);
        const amostra = grupo.querySelector(".arte-amostra-cor");
        if (amostra) amostra.style.background = cmykParaCss(v);
      });
    });
  });
  ligarPainelPorDigitos(box, el, elT, c);
  // Amostra: seletor de cor; conta-gotas: pega a cor de um ponto da arte.
  box.querySelectorAll("[data-cor-rgb]").forEach((inp) => {
    inp.onchange = () => gravarEstilo(inp.dataset.corRgb, hexParaCmyk(inp.value));
  });
  box.querySelectorAll("[data-conta-gotas]").forEach((b) => {
    if (b.dataset.contaGotas === contaGotasAlvo) b.classList.add("ativo");
    b.onclick = () => (contaGotasAlvo === b.dataset.contaGotas ? sairContaGotas() : entrarContaGotas(b.dataset.contaGotas));
  });
  box.querySelectorAll("[data-cor]").forEach((grupo) => {
    grupo.querySelectorAll("input[data-i]").forEach((inp) => {
      inp.onchange = () => {
        gravarEstilo(grupo.dataset.cor, [0, 1, 2, 3].map((i) =>
          Math.max(0, Math.min(100, Number(grupo.querySelector(`[data-i="${i}"]`).value) || 0))));
      };
    });
  });
  box.querySelectorAll("[data-acao]").forEach((b) => {
    b.onclick = async () => {
      const a = b.dataset.acao;
      if (a === "soltar") {
        layoutElSel = "";
      } else if (a === "centralizar") {
        gravarCaixaLayout(el, m, { ...c, x: (m.dim.w - c.w) / 2 });
      } else if (a === "voltarGeral") {
        await gravarAjusteTime(el.id, (x) => { Object.keys(x).forEach((k) => delete x[k]); });
      } else if (a === "voltarPosicao") {
        await gravarAjusteTime(el.id, (x) => { delete x.base; delete x.tamanhos; });
      } else if (a === "semAjusteTam") {
        if (extra) {
          await mudarExtra(el.id, (e) => { if (e.ajustes) delete e.ajustes[m.tam]; });
        } else {
          delete el.ajustes[m.tam];
          salvarLayout(true);
        }
      } else if (a === "duplicar") {
        duplicarElementoLayout(el);
        return;
      } else if (a === "excluir") {
        if (!extra && !confirm(`Excluir "${rotuloElementoLayout(el)}" da peça ${nomePecaProducao(layoutPeca)}? Vale para todos os times.`)) return;
        excluirElementoLayout(el);
        return;
      }
      redesenhar();
    };
  });
}

// Painel com vários elementos selecionados: alinhar e distribuir entre si,
// travar, duplicar e excluir todos juntos.
function renderizarPainelVarios(ids) {
  const box = document.getElementById("layoutPainelEl");
  if (!box) return;
  const els = elementosSelecionados();
  const travados = els.filter((e) => elementoNoEditor(e).travado).length;
  const todosTravados = travados === els.length;
  const alinhar = [["esquerda", "align-start-vertical", "Alinhar as bordas esquerdas"], ["centroH", "align-center-vertical", "Centralizar na largura (entre si)"],
    ["direita", "align-end-vertical", "Alinhar as bordas direitas"], ["topo", "align-start-horizontal", "Alinhar os topos"],
    ["meio", "align-center-horizontal", "Centralizar na altura (entre si)"], ["base", "align-end-horizontal", "Alinhar as bases"]];
  const algumExcluivel = !layoutModo || els.some((e) => ehExtra(e.id));
  box.innerHTML = `
    <section class="painel-secao painel-selecionado">
      <div class="painel-el-topo">
        <span class="el-icone">${icone("layers")}</span>
        <strong>${els.length} elementos</strong>
        <button type="button" class="painel-fechar" data-v="soltar" title="Soltar a seleção (Esc)" aria-label="Soltar a seleção">${icone("x")}</button>
      </div>
      <p class="pix-ajuda">Arraste qualquer um para mover todos. Shift+clique põe ou tira um da seleção.${travados ? ` ${travados} travado${travados > 1 ? "s" : ""} não se mexe${travados > 1 ? "m" : ""}.` : ""}</p>
    </section>
    <section class="painel-secao">
      <h4 class="painel-titulo">${icone("layout-grid")} Alinhar entre si</h4>
      <div class="linha-icones" role="group" aria-label="Alinhar entre si">${alinhar.map(([v, ic, t]) =>
        `<button type="button" data-v-alinhar="${v}" title="${t}" aria-label="${t}">${icone(ic)}</button>`).join("")}</div>
      <div class="linha-icones" role="group" aria-label="Distribuir">
        <button type="button" data-v-alinhar="distribuirH" title="Distribuir na largura (mesmo espaço entre eles)" aria-label="Distribuir na largura"${els.length < 3 ? " disabled" : ""}>${icone("align-horizontal-space-around")}</button>
        <button type="button" data-v-alinhar="distribuirV" title="Distribuir na altura (mesmo espaço entre eles)" aria-label="Distribuir na altura"${els.length < 3 ? " disabled" : ""}>${icone("align-vertical-space-around")}</button>
        <button type="button" data-v="centroPeca" title="Centralizar o grupo na largura da peça" aria-label="Centralizar o grupo na peça">${icone("move-horizontal")}</button>
      </div>
      ${els.length < 3 ? '<p class="pix-ajuda">Distribuir precisa de 3 ou mais elementos.</p>' : ""}
      <label class="interruptor"><input type="checkbox" data-v-travar ${todosTravados ? "checked" : ""} /> <span>${icone("lock")} Travar todos</span></label>
    </section>
    <section class="painel-secao painel-rodape">
      <button type="button" class="secundario" data-v="duplicar" title="Ctrl+D">${icone("copy")} Duplicar${layoutModo ? " (só neste time)" : ""}</button>
      ${algumExcluivel || layoutModo ? `<button type="button" class="perigo" data-v="excluir" title="Delete">${icone("trash-2")} ${layoutModo ? "Excluir / ocultar" : "Excluir"}</button>` : ""}
    </section>`;
  box.querySelectorAll("[data-v-alinhar]").forEach((b) => (b.onclick = () => alinharSelecionados(b.dataset.vAlinhar)));
  box.querySelector("[data-v-travar]").onchange = (ev) => travarSelecionados(ev.target.checked);
  box.querySelectorAll("[data-v]").forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.v;
      if (a === "soltar") { layoutElSel = ""; redesenharSelecao(); }
      else if (a === "duplicar") duplicarSelecionados();
      else if (a === "excluir") {
        if (!layoutModo && !confirm(`Excluir ${els.length} elementos da peça ${nomePecaProducao(layoutPeca)}? Vale para todos os times.`)) return;
        excluirSelecionados();
      } else if (a === "centroPeca") {
        const m = medidasLayout();
        const moveis = els.filter((e) => !elementoNoEditor(e).travado);
        if (!m || !moveis.length) return;
        const cx = moveis.map((e) => ({ id: e.id, c: caixaNoEditor(e, m) }));
        const g = caixaQueEnvolve(cx.map((x) => x.c));
        const d = (m.dim.w - g.w) / 2 - g.x;
        gravarCaixasEmLote(m, cx.map((x) => ({ id: x.id, caixa: { ...x.c, x: x.c.x + d } })));
      }
    };
  });
}

// Muda o ajuste próprio do time aberto no editor para um elemento da peça
// mostrada (posição, estilo, oculto) e grava. Ajuste vazio é apagado.
function gravarAjusteTime(elId, mudar) {
  const nivel = abrirNivelEditor();
  if (!nivel) return Promise.resolve();
  const { prod, alvo } = nivel;
  alvo.layoutAjustes = alvo.layoutAjustes || {};
  const porPeca = alvo.layoutAjustes[layoutPeca] = alvo.layoutAjustes[layoutPeca] || {};
  const aj = porPeca[elId] = porPeca[elId] || {};
  mudar(aj);
  if (aj.estilo && !Object.keys(aj.estilo).length) delete aj.estilo;
  // "Mostrar" (oculto: false) só precisa ficar gravado quando o de cima
  // esconde o elemento: a arte do cliente ou, numa versão, a oficial.
  const base = elementosBaseNoEditor(layoutPeca).find((e) => e.id === elId);
  const deCimaOculto = layoutAluno
    ? ocultoNoEditor(base || {}, ajusteDaProducao(producaoBaseDaCamiseta(prod, versaoDoAlunoNoEditor()), layoutPeca, elId))
    : !!(base && base.oculto) || (!!layoutVersao && !!(ajusteDaProducao(prod, layoutPeca, elId) || {}).oculto);
  if (!aj.oculto && !(deCimaOculto && aj.oculto === false)) delete aj.oculto;
  if (!Object.keys(aj).length) delete porPeca[elId];
  if (!Object.keys(porPeca).length) delete alvo.layoutAjustes[layoutPeca];
  return nivel.gravar();
}

// ============================================================
// GERAÇÃO DA FOLHA EPS
// ============================================================

// Carrega o que o time usa: fonte, brasão, moldes dos tamanhos pedidos e as
// artes (convertidas para CMYK na resolução de saída).
// `recBase`: recursos já carregados (outra parte do mesmo arquivo) — o que
// já está nele não é baixado de novo.
async function carregarRecursosDoTime(time, tamanhos, pecasIds, dpiSaida, aviso, recBase) {
  const pako = await carregarLib("pako");
  const prod = producaoDoTime(time);
  const rec = recBase || { eps: {}, imagens: {}, fonte: null, fonteEtiqueta: null };
  // Miniatura (URL da prévia no Drive) de cada arquivo, por chave — para o
  // PNG de conferência das colunas.
  rec.previas = rec.previas || {};
  rec.inflar = pako.inflate; // recorte das imagens com transparência (EPS para o Corel)
  if (prod.fonte && prod.fonte.partes && !rec.fonte && EPS.slotAtivo(prod, "fonte")) {
    aviso("Carregando a fonte…");
    rec.fonte = await obterFonte(prod.fonte.partes);
  }
  // Marcador da costureira: sempre a fonte própria (mesmo sem fonte do time);
  // se ela não carregar, usa a do time.
  if (!rec.fonteEtiqueta) {
    try {
      rec.fonteEtiqueta = await fonteDoMarcador();
    } catch (e) {
      console.warn("Fonte do marcador:", e);
      rec.fonteEtiqueta = rec.fonte;
    }
  }
  const lerEps = async (ref, bbox) => {
    const bytes = await baixarArquivoDrive(driveScriptUrl, ref);
    return { bytes: EPS.extrairPostScript(bytes), bbox: bbox || EPS.lerBoundingBox(bytes) };
  };
  const usaLogo = usaNoTime(time, (e) => e.tipo === "logo");
  if (usaLogo && logoEmpresa && !rec.eps.logo) {
    aviso("Carregando o logo da empresa…");
    rec.eps.logo = await lerEps(logoEmpresa.partes || logoEmpresa.epsId, logoEmpresa.bbox);
  }
  if (logoEmpresa && logoEmpresa.previaUrl) rec.previas.logo = logoEmpresa.previaUrl;
  if (prod.brasao && prod.brasao.previaUrl) rec.previas.brasao = prod.brasao.previaUrl;
  if (prod.brasao && !rec.eps.brasao && EPS.slotAtivo(prod, "brasao")) {
    aviso("Carregando o brasão…");
    rec.eps.brasao = await lerEps(prod.brasao.partes || prod.brasao.epsId, prod.brasao.bbox);
  }
  for (const pecaId of pecasIds) {
    for (const t of tamanhos) {
      const m = moldeDe(pecaId, t);
      if (!m || rec.eps[`molde:${pecaId}:${t}`]) continue;
      aviso(`Carregando o molde ${nomePecaProducao(pecaId)} ${t}…`);
      rec.eps[`molde:${pecaId}:${t}`] = await lerEps(m.partes || m.epsId, m.bbox);
    }
  }
  // Imagens (PNG → CMYK): a arte de cada peça e o detalhe da manga. A mesma
  // arte nas duas mangas é convertida uma vez só (mesma chave).
  // Imagens próprias (elemento "imagem"): PNG vai para a lista, EPS já entra.
  const lay = layoutDoTime(time);
  const imagens = [];
  for (const pecaId of pecasIds) {
    const ad = EPS.arteDaPeca(prod, pecaId);
    if (ad) imagens.push({ chave: ad.chave, img: ad.arte, nome: nomePecaProducao(pecaId) });
    const elementos = EPS.elementosDaPecaNoTime(lay, prod, pecaId)
      .filter((e) => EPS.elementoDoTime(e, ajusteDaProducao(prod, pecaId, e.id)));
    const usaDetalhe = elementos.some((e) => e.tipo === "detalhe");
    const d = usaDetalhe && EPS.detalheDaPeca(prod, pecaId);
    if (d) imagens.push({ chave: d.chave, img: d.img, nome: "detalhe da manga" });
    for (const e of elementos) {
      // O arquivo pode ter sido trocado no time (estilo): vale o do ajuste.
      const el = EPS.elementoDoTime(e, ajusteDaProducao(prod, pecaId, e.id));
      const a = el.tipo === "imagem" && el.arquivo;
      if (!a) continue;
      const chave = EPS.chaveDoElemento(el);
      if (a.formato === "eps") {
        if (rec.eps[chave]) continue;
        aviso(`Carregando a imagem ${a.nomeArquivo || ""}…`);
        rec.eps[chave] = await lerEps(a.partes || a.epsId, a.bbox);
        if (a.previaUrl) rec.previas[chave] = a.previaUrl;
      } else {
        imagens.push({ chave, img: a, nome: a.nomeArquivo || "imagem" });
      }
    }
  }
  // `aviso(texto, fração)`: a fração (0–1) é do carregamento deste time —
  // os arquivos pequenos até 10%, a conversão das artes (a parte demorada) o resto.
  imagens.forEach((x) => { if (x.img && x.img.previaUrl) rec.previas[x.chave] = x.img.previaUrl; });
  const aConverter = imagens.filter((x, i) => !rec.imagens[x.chave] && imagens.findIndex((y) => y.chave === x.chave) === i);
  let feitas = 0;
  const fracao = (f) => 0.1 + 0.9 * ((feitas + f) / Math.max(1, aConverter.length));
  for (const { chave, img, nome } of imagens) {
    if (rec.imagens[chave]) continue;
    aviso(`Baixando a arte ${nome}…`, fracao(0));
    const bytes = await baixarArquivoDrive(driveScriptUrl, img.partes);
    const passo = Math.max(1, Math.round((img.dpi || 600) / (dpiSaida || 600)));
    const leitor = leitorDeBitmap(bytes);
    // PNG / TIFF RGB: com o perfil CMYK (Configurações), se houver.
    const cmykNativo = leitor !== PngStream && leitor.lerCabecalho(bytes).cmyk;
    const lut = cmykNativo ? null : await lutDoPerfil(leitor === PngStream ? bytes : null, (t) => {
      if (!rec.avisoPerfil) { rec.avisoPerfil = t; aviso(t); }
    });
    rec.imagens[chave] = await leitor.converterParaCmyk(bytes, {
      pako, passo, pausa: esperarTela, lut,
      aoProgresso: (f) => aviso(`Convertendo a arte ${nome} ${cmykNativo ? "(TIFF CMYK, sem conversão)" : lut ? "com o perfil " + (perfilCmyk.descricao || perfilCmyk.nome) : "para CMYK"}… ${Math.round(f * 100)}%`, fracao(f * 0.98))
    });
    feitas++;
    // O PNG original não fica guardado na memória (pode ter centenas de MB).
    delete cacheArquivosDrive[chaveArquivoDrive(img.partes)];
  }
  return rec;
}

// Peças que entram: as que o time tem arte ou o layout tem algo.
function pecasDoTime(time) {
  const prod = producaoDoTime(time);
  return PECAS_PRODUCAO.map((p) => p.id).filter((id) =>
    EPS.arteDaPeca(prod, id) || EPS.corBaseDaPeca(prod, id) || EPS.elementosDaPecaNoTime(layoutDoTime(time), prod, id).length)
    .concat(pecasVirtuaisDoTime(time));
}

// Há reforço em algum tamanho? (valor da aba Tamanhos ou automático pelo
// molde das costas)
function temReforcoOmbro() {
  return TODOS_TAMANHOS.some((t) => EPS.comprimentoReforco(moldesConfig, t));
}

// Reforço de ombro (quando há a tabela de comprimentos na aba Tamanhos) e
// etiqueta de tamanho (quando ela tem elementos): um de cada por camiseta.
function pecasVirtuaisDoTime(time) {
  const prod = producaoDoTime(time);
  const ids = [];
  if (temReforcoOmbro()) ids.push("reforcoOmbro");
  if (EPS.elementosDaPecaNoTime(layoutDoTime(time), prod, "etiquetaTam").length) ids.push("etiquetaTam");
  return ids;
}

// Time de cada linha da leva: o do pedido; para o avulso, o time com o
// mesmo modelo que tem arquivos de produção.
function timeDaLinha(item) {
  if (item.origem !== "avulso" && item.timeId && estadoTimes[item.timeId]) return item.timeId;
  const bruto = String(item.modelo || "");
  // O modelo pode vir com a versão no fim ("<modelo> — goleiro").
  const semVersao = bruto.includes(SEPARADOR_MODELO_VERSAO) ? bruto.slice(0, bruto.lastIndexOf(SEPARADOR_MODELO_VERSAO)) : bruto;
  let candidatos = Object.entries(estadoTimes).filter(([, e]) => modeloDoTime(e.time) === bruto);
  if (!candidatos.length) candidatos = Object.entries(estadoTimes).filter(([, e]) => modeloDoTime(e.time) === semVersao);
  const comArte = candidatos.find(([, e]) => pecasDoTime(e.time).length && e.time.producao);
  return (comArte || candidatos[0] || [""])[0];
}

function baixarBlob(nome, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Arquivo gerado: na pasta escolhida (Chrome/Edge, js/pasta-saida.js) ou,
// sem ela, nos Downloads. Devolve onde ficou ("Folhas/leva-3" ou "").
// Com "Guardar uma cópia no Google Drive" (copiaDriveAtual, js/nuvem.js),
// o arquivo também vai para o Drive. opcoes: { previa, semCopia, etapa }.
let copiaDriveAtual = null;
async function salvarArquivoGerado(destino, nome, blob, prog, opcoes) {
  const o = opcoes || {};
  let onde = "";
  let salvo = false;
  if (destino) {
    try {
      await PastaSaida.salvar(destino.handle, destino.subpasta, nome, blob);
      onde = destino.rotulo;
      salvo = true;
    } catch (e) {
      console.error(e);
      if (prog) prog.aviso(`Não consegui salvar ${nome} na pasta ${destino.rotulo} (${e.message || e}); baixei em Downloads.`);
    }
  }
  if (!salvo) baixarBlob(nome, blob);
  if (copiaDriveAtual && !o.semCopia) await copiaDriveAtual.guardar(nome, blob, o.etapa, o.previa);
  return onde;
}

// Linha "Salvar em" dos diálogos de geração. No Firefox (sem a API), só a
// dica de como escolher a pasta a cada download.
function htmlPastaSaida() {
  if (!PastaSaida.suportado) {
    return `<div class="eps-pasta"><span class="pix-ajuda">${icone("folder")} Este navegador salva em Downloads. Para escolher a pasta a cada arquivo: Configurações → Arquivos e aplicativos → Downloads → "Sempre perguntar onde salvar arquivos".</span></div>`;
  }
  return `<div class="eps-pasta"><span class="eps-pasta-titulo">Salvar em</span>
      <span class="eps-pasta-nome" data-pasta="nome"></span>
      <button type="button" class="secundario" data-pasta="escolher">Escolher pasta…</button>
      <button type="button" class="secundario" data-pasta="downloads">Usar Downloads</button>
      <label class="checkbox-inline" data-pasta="sub"><input type="checkbox" name="subpasta" /> Criar uma subpasta com o nome do lote</label></div>`;
}
function ligarPastaSaida(raiz) {
  if (!PastaSaida.suportado) return;
  const q = (k) => raiz.querySelector(`[data-pasta="${k}"]`);
  const desenhar = () => {
    const h = PastaSaida.atual;
    q("nome").textContent = h ? "📁 " + h.name : "Downloads do navegador";
    q("downloads").classList.toggle("oculto", !h);
    q("sub").classList.toggle("oculto", !h);
  };
  const sub = q("sub").querySelector("input");
  sub.checked = PastaSaida.usarSubpasta();
  sub.onchange = () => PastaSaida.definirSubpasta(sub.checked);
  q("escolher").onclick = async () => {
    try { await PastaSaida.escolher(); } catch (e) { if (e.name !== "AbortError") alert("Não foi possível usar essa pasta: " + (e.message || e)); }
    desenhar();
  };
  q("downloads").onclick = async () => { await PastaSaida.esquecer(); desenhar(); };
  PastaSaida.carregar().then(desenhar);
  desenhar();
}

// Diálogo da geração: largura, espaço, giro (depende do fornecedor)...
// `nomeLote`: nome da subpasta, quando os arquivos vão para uma pasta.
function perguntarOpcoesEps(resumo, nomeLote) {
  const f = layoutConfig.folha || {};
  return new Promise((resolve) => {
    const fundo = document.createElement("div");
    fundo.className = "modal-pix modal-eps";
    fundo.innerHTML = `
      <div class="modal-pix-conteudo modal-form-conteudo">
        <button type="button" class="modal-pix-fechar" aria-label="Fechar">×</button>
        <h3>Folhas de impressão (CMYK)</h3>
        <p class="pix-ajuda">${escapeHtmlAdmin(resumo)}</p>
        <p class="pix-ajuda eps-cor">${icone("palette")} ${escapeHtmlAdmin(resumoConversaoCor())}</p>
        <form>
          <label>Largura da folha / rolo (cm)<input type="number" name="larguraCm" min="10" step="0.5" value="${escAttr(f.larguraCm || 150)}" required /></label>
          <label>Distância entre peças (mm)<input type="number" name="espacoMm" min="0" step="0.5" value="${escAttr(f.espacoMm == null ? 10 : f.espacoMm)}" required /></label>
          <label>Sangria para fora da linha de corte (mm)<input type="number" name="sangriaMm" min="0" max="20" step="0.5" value="${escAttr(f.sangriaMm == null ? 2 : f.sangriaMm)}" /></label>
          <label>Girar as peças para aproveitar melhor?
            <select name="rotacao">
              <option value="0">Não girar (fornecedor não permite)</option>
              <option value="90">Girar 90° quando aproveitar melhor</option>
            </select></label>
          <label>Resolução das artes
            <select name="dpi"><option value="600">600 dpi (original)</option><option value="300">300 dpi (arquivo ~4× menor)</option><option value="150">150 dpi (prova)</option></select></label>
          <label>Contorno do molde
            <select name="molde"><option value="frente">Por cima da arte (faca de 3 mm por fora)</option><option value="fundo">Por baixo da arte</option><option value="nenhum">Não incluir</option></select></label>
          <label>Altura máxima por folha (cm, 0 = sem limite)<input type="number" name="alturaMaxCm" min="0" step="1" value="${escAttr(f.alturaMaxCm || 0)}" /></label>
          <label class="checkbox-inline"><input type="checkbox" name="etiqueta" ${f.etiqueta !== false ? "checked" : ""} /> Marcador para a costureira em cada peça ("Time-Tamanho-Peça", 4 mm, dentro da área de impressão)</label>
          <label>Arquivos
            <select name="juntar"><option value="0">Um por time</option><option value="1">Todos os times juntos (peças misturadas)</option><option value="colunas">Colunas — todos os times, EPS ou PDF para o Corel</option></select></label>
          <div class="oculto eps-colunas" data-so-colunas>
            <p class="pix-ajuda">Todos os times juntos, com as peças encaixadas em colunas da largura do rolo. O site calcula todas as colunas e gera os PNGs de conferência; depois você baixa os arquivos (um por coluna) pelos botões, um de cada vez ou todos em sequência. Escolha EPS ou PDF em <strong>Formato do arquivo</strong> (no PDF a coluna tem no máximo 500 cm, limite do formato). Abra no Corel → Salvar como CDR. Prefira 300 dpi.</p>
            <label>Altura da coluna (cm; PDF: até 500)<input type="number" name="alturaColunaCm" min="50" step="10" value="${escAttr(f.alturaColunaCm || 700)}" /></label>
            <label>Colunas por arquivo (1 = um arquivo por coluna, o mais leve para o Corel)<input type="number" name="colunasPorArquivo" min="1" max="30" step="1" value="${escAttr(f.colunasPorEps || 1)}" /></label>
            <label>Espaço entre colunas (cm)<input type="number" name="espacoColunasCm" min="0" step="0.5" value="${escAttr(f.espacoColunasCm == null ? 5 : f.espacoColunasCm)}" /></label>
          </div>
          <p class="pix-ajuda oculto" data-so-juntar>Todos os times nas mesmas folhas, com as peças misturadas para gastar menos tecido (o marcador de cada peça diz o time). PDF: um arquivo com páginas de até 5 m. EPS: folhas de até 45 m (limite do Corel), juntas num .zip.</p>
          <label>Formato do arquivo
            <select name="formato"><option value="pdf">PDF (abre no Corel sem erros; depois Salvar como → CDR)</option><option value="eps">EPS</option></select></label>
          <label class="checkbox-inline" data-so-eps><input type="checkbox" name="corel" ${f.corel !== false ? "checked" : ""} /> Compatível com o Corel (EPS mais simples; a arte que se repete entra no arquivo a cada vez — fica maior)</label>
          ${htmlPastaSaida()}
          <label class="checkbox-inline"><input type="checkbox" name="copiaDrive" ${f.copiaDrive !== false ? "checked" : ""} /> Guardar uma cópia no Google Drive (para baixar depois — fica no card do lote)</label>
          <div class="eps-botoes-gerar">
            <button type="submit" class="primario">Gerar aqui</button>
            <button type="submit" class="secundario" name="nuvem" value="1" title="Roda numa máquina na nuvem (GitHub Actions) e salva os arquivos e as prévias em PNG no seu Google Drive — não trava este computador">☁️ Gerar na nuvem (salva no Drive)</button>
          </div>
        </form>
      </div>`;
    const form = fundo.querySelector("form");
    ligarPastaSaida(fundo);
    form.rotacao.value = f.rotacao || "0";
    form.dpi.value = String(f.dpi || 600);
    form.molde.value = f.molde || "frente";
    form.formato.value = f.formato === "eps" ? "eps" : "pdf";
    form.juntar.value = f.juntar === "colunas" ? "colunas" : f.juntar ? "1" : "0";
    const soJuntar = fundo.querySelector("[data-so-juntar]");
    const soColunas = fundo.querySelector("[data-so-colunas]");
    let antes = form.juntar.value;
    form.juntar.onchange = () => {
      const col = form.juntar.value === "colunas";
      soJuntar.classList.toggle("oculto", form.juntar.value !== "1");
      soColunas.classList.toggle("oculto", !col);
      // Colunas: EPS (sempre compatível com o Corel) ou PDF; 300 dpi sugerido.
      if (col && antes !== "colunas" && form.dpi.value === "600") form.dpi.value = "300";
      mostrarSoEps();
      antes = form.juntar.value;
    };
    const soEps = fundo.querySelector("[data-so-eps]");
    const mostrarSoEps = () => soEps.classList.toggle("oculto", form.formato.value !== "eps" || form.juntar.value === "colunas");
    form.formato.onchange = mostrarSoEps;
    mostrarSoEps();
    form.juntar.onchange();
    const fechar = (valor) => { fundo.remove(); resolve(valor); };
    fundo.querySelector(".modal-pix-fechar").onclick = () => fechar(null);
    fundo.addEventListener("click", (ev) => { if (ev.target === fundo) fechar(null); });
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const nuvem = !!(ev.submitter && ev.submitter.name === "nuvem");
      // A permissão da pasta é pedida aqui, ainda no clique.
      const destino = nuvem ? null : await PastaSaida.destino(nomeLote);
      fechar({
        destino,
        nuvem,
        larguraCm: Number(form.larguraCm.value) || 150,
        espacoMm: Math.max(0, Number(form.espacoMm.value) || 0),
        sangriaMm: Math.max(0, Number(form.sangriaMm.value) || 0),
        rotacao: form.rotacao.value,
        dpi: Number(form.dpi.value) || 600,
        molde: form.molde.value,
        alturaMaxCm: Math.max(0, Number(form.alturaMaxCm.value) || 0),
        etiqueta: form.etiqueta.checked,
        corel: form.juntar.value === "colunas" ? true : form.corel.checked,
        formato: form.formato.value,
        copiaDrive: form.copiaDrive.checked,
        juntar: form.juntar.value === "colunas" ? "colunas" : form.juntar.value === "1",
        alturaColunaCm: Math.max(50, Number(form.alturaColunaCm.value) || 700),
        colunasPorEps: Math.max(1, Math.round(Number(form.colunasPorArquivo.value) || 1)),
        espacoColunasCm: Math.max(0, Number(form.espacoColunasCm.value) || 0)
      });
    };
    document.body.appendChild(fundo);
    form.larguraCm.focus();
  });
}

// Carrega os arquivos de um grupo (time, ou uma versão dele) e monta os
// blocos das peças. Devolve { time, rec, blocos } ou { fora: motivo }.
async function montarBlocosDoGrupo(g, op, etapa, prog, rotulo) {
  // Versão (goleiro, uniforme…): os arquivos e ajustes dela (o que ela não
  // tiver vem da oficial).
  const timeComum = estadoTimes[g.timeId].time;
  const time = timeNaVariante(timeComum, g.versao);
  const falta = pendenciasProducao(time);
  if (falta.some((x) => x.startsWith("arte das peças"))) {
    prog.aviso(`${rotulo}: o time não tem arte enviada — ficou de fora.`);
    return { fora: "sem arte das peças" };
  }
  falta.forEach((x) => prog.aviso(`${rotulo}: falta ${x}.`));
  if (g.versao && !temVersaoPropria(timeComum, g.versao)) {
    prog.aviso(`${rotulo}: a versão “${g.versaoNome}” saiu num arquivo à parte, com a mesma arte da oficial — envie as artes dela em Arquivos de produção → ${g.versaoNome}.`);
  }
  // Camisetas com arte própria saem no mesmo arquivo, cada uma com a
  // sua versão; as outras, com a do time.
  const partes = new Map();
  g.camisetas.forEach((c) => {
    const k = c._alunoId && temArteIndividual(timeComum, c._alunoId) ? c._alunoId : "";
    if (!partes.has(k)) partes.set(k, []);
    partes.get(k).push(c);
  });
  const nInd = [...partes.keys()].filter(Boolean).length;
  if (nInd) prog.aviso(`${rotulo}: ${nInd} camiseta(s) com arte própria.`);
  let rec = null;
  const blocos = [];
  let iParte = 0;
  // Fases do time: carregar/converter 0–80%, montar 80–85%, escrever 85–100%.
  for (const [alunoId, camisetas] of partes) {
    const timeParte = alunoId ? timeDaCamiseta(timeComum, alunoId, g.versao) : time;
    let pecasIds = pecasDoTime(timeParte);
    // Reposição: todas com peças escolhidas → carrega só essas.
    if (camisetas.every((c) => Array.isArray(c._pecas))) {
      const usadas = new Set(camisetas.flatMap((c) => c._pecas));
      pecasIds = pecasIds.filter((p) => usadas.has(p));
    }
    const tamanhos = [...new Set(camisetas.map((c) => c.tamanho))];
    const base = iParte / partes.size;
    rec = await carregarRecursosDoTime(timeParte, tamanhos, pecasIds, op.dpi,
      (t, f) => etapa(t, 0.8 * (base + (f == null ? 0 : f) / partes.size)), rec);
    iParte++;
    etapa("montando a folha…", 0.8 * (iParte / partes.size));
    await esperarTela();
    const r = EPS.montarBlocos(moldesConfig, layoutDoTime(timeParte), timeParte, camisetas, rec,
      { molde: op.molde, etiqueta: op.etiqueta, sangriaMm: op.sangriaMm, pecas: pecasIds, nomePeca: nomePecaProducao, nomeTime: time.nome });
    blocos.push(...r.blocos);
    r.avisos.forEach((a) => prog.aviso(`${rotulo}${alunoId ? ` (${rotuloCamiseta(alunoDoTime(g.timeId, alunoId))})` : ""}: ${a}`));
  }
  return { time, rec, blocos };
}

// "Todos os times juntos": carrega e monta cada grupo, junta os blocos
// (chaves dos arquivos de cada time renomeadas, para a arte de um não valer
// pela do outro — moldes e logo são os mesmos para todos) e encaixa tudo
// nas mesmas folhas. PDF: um arquivo, páginas de até 5 m. EPS: folhas de
// até 45 m (o Corel não abre maior), num .zip se forem várias.
async function gerarFolhasJuntas(lista, op, destino, prog, nomeBase, levaId) {
  const recJunto = { eps: {}, imagens: {}, previas: {}, fonte: null, fonteEtiqueta: null };
  const todos = [];
  const areaModelo = {}; // modelo → mm² das peças (repartir a metragem)
  const prontos = [];
  for (let idx = 0; idx < lista.length; idx++) {
    if (prog.cancelado) {
      for (let k = idx; k < lista.length; k++) prog.time(k, "cancelado");
      break;
    }
    const { g, rotulo } = lista[idx];
    prog.time(idx, "gerando");
    let ultimaEtapa = "";
    const etapa = (t, f) => { ultimaEtapa = t; prog.etapa(idx, `${rotulo}: ${t}`, f == null ? null : f / 0.85); };
    try {
      const r = await montarBlocosDoGrupo(g, op, etapa, prog, rotulo);
      if (r.fora) { prog.time(idx, "fora", r.fora); continue; }
      const pref = `g${idx}|`;
      const nova = (c) => (c.startsWith("molde:") || c === "logo" ? c : pref + c);
      const feitas = new Set();
      r.blocos.forEach((b) => b.ops.forEach((o) => {
        if ((o.tipo !== "eps" && o.tipo !== "imagem") || feitas.has(o)) return;
        feitas.add(o);
        o.chave = nova(String(o.chave));
      }));
      Object.entries(r.rec.eps).forEach(([c, v]) => { if (!recJunto.eps[nova(c)]) recJunto.eps[nova(c)] = v; });
      Object.entries(r.rec.imagens).forEach(([c, v]) => { recJunto.imagens[nova(c)] = v; });
      Object.entries(r.rec.previas || {}).forEach(([c, v]) => { recJunto.previas[nova(c)] = v; });
      const nMods = Object.values(g.modelos).reduce((a, b) => a + b, 0) || 1;
      const area = r.blocos.reduce((t, b) => t + b.w * b.h, 0);
      Object.entries(g.modelos).forEach(([mod, n]) => { areaModelo[mod] = (areaModelo[mod] || 0) + area * (n / nMods); });
      todos.push(...r.blocos);
      prontos.push(idx);
      prog.time(idx, "gerando");
      prog.etapa(idx, `${rotulo}: pronto — esperando os outros times`, 1);
    } catch (e) {
      console.error(e);
      prog.aviso(mensagemDeErroDoTime(rotulo, ultimaEtapa, e));
      prog.time(idx, "erro", e.message || String(e));
    }
  }
  if (!todos.length) {
    prontos.forEach((i) => prog.time(i, "fora", "nenhuma peça para imprimir"));
    prog.fim(0, "Nenhuma peça para imprimir.");
    return;
  }
  const ultimo = prontos[prontos.length - 1];
  const etapaFim = (t, f) => prog.etapa(ultimo, `Todos os times: ${t}`, f);
  try {
    etapaFim("encaixando as peças de todos os times…");
    await esperarTela();
    const colunas = op.juntar === "colunas";
    const pdfFmt = !colunas && op.formato !== "eps";
    const altMax = op.alturaMaxCm > 0 ? op.alturaMaxCm * 10 : Infinity;
    const colPdf = colunas && op.formato === "pdf";
    if (colPdf && (op.alturaColunaCm || 700) * 10 > EPS.PDF_ALTURA_MAX_MM) prog.aviso(`PDF: cada coluna fica com no máximo ${EPS.PDF_ALTURA_MAX_MM / 10} cm de altura (limite da página de PDF). Para colunas mais altas, use EPS.`);
    const limite = colunas ? Math.min((op.alturaColunaCm || 700) * 10, colPdf ? EPS.PDF_ALTURA_MAX_MM : EPS.ALTURA_MAX_COREL_MM)
      : Math.min(altMax, pdfFmt ? EPS.PDF_ALTURA_MAX_MM : EPS.ALTURA_MAX_COREL_MM);
    const { folhas, avisos: avE } = EPS.empacotar(todos, {
      larguraMm: op.larguraCm * 10, espacoMm: op.espacoMm, rotacao: op.rotacao, alturaMaxMm: limite
    });
    avE.forEach((a) => prog.aviso(a));
    const base = slugify(nomeBase + "-todos") || "todos";
    let saida;
    let resumoFim = "";
    if (colunas) {
      const r = await escreverColunas(folhas, recJunto, op, destino, prog, base, etapaFim, limite);
      saida = r.saida;
      resumoFim = r.resumo;
    } else {
    const mb = folhas.reduce((t, f) => t + EPS.estimarTamanho(f, recJunto, { corel: !pdfFmt && op.corel }), 0) / 1e6;
    if (mb > 1500) prog.aviso(`Arquivo muito grande (~${Math.round(mb)} MB) para juntar todos os times. Se o navegador travar, gere em 300 dpi ou "Um por time".`);
    if (pdfFmt) {
      const nome = base + ".pdf";
      etapaFim(`escrevendo o PDF (${folhas.length} página(s))…`);
      await esperarTela();
      if (folhas.length > 1) prog.aviso(`${folhas.length} páginas no PDF (cada página tem no máximo ${Math.round(limite / 10)} cm de altura).`);
      saida = { nome, blob: await arquivoDaFolha(folhas, recJunto, "Todos os times", "pdf", {}, (t) => etapaFim(t)) };
    } else {
      const arquivos = [];
      for (let i = 0; i < folhas.length; i++) {
        const nome = `${base}${folhas.length > 1 ? `-folha${i + 1}` : ""}.eps`;
        etapaFim(`escrevendo o EPS${folhas.length > 1 ? ` (folha ${i + 1} de ${folhas.length})` : ""}…`);
        await esperarTela();
        arquivos.push({ nome, blob: await arquivoDaFolha(folhas[i], recJunto, `Todos os times${folhas.length > 1 ? ` - folha ${i + 1}` : ""}`, "eps", { corel: op.corel }, (t) => etapaFim(t)) });
      }
      if (folhas.length > 1) prog.aviso(`${folhas.length} folhas EPS (cada uma com no máximo ${(limite / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m de altura), juntas num .zip.`);
      saida = arquivos[0];
      if (arquivos.length > 1) {
        etapaFim("compactando as folhas…");
        const JSZip = await carregarLib("JSZip");
        const zip = new JSZip();
        arquivos.forEach((a) => zip.file(a.nome, a.blob));
        saida = { nome: base + "-eps.zip", blob: await zip.generateAsync({ type: "blob", compression: "STORE" }) };
      }
    }
    saida.onde = await salvarArquivoGerado(destino, saida.nome, saida.blob, prog, { etapa: (t) => etapaFim(t) });
    }
    // Cada time: pronto (juntado); o arquivo aparece no último, com "Baixar de novo".
    prontos.forEach((i) => prog.time(i, "pronto", i === ultimo ? saida : "juntado"));
    // Metragem: altura das folhas repartida entre os modelos pela área.
    const metros = folhas.reduce((t, f) => t + f.alturaMm, 0) / 1000;
    const areaTotal = Object.values(areaModelo).reduce((a, b) => a + b, 0) || 1;
    const metragem = {};
    Object.entries(areaModelo).forEach(([mod, a]) => { metragem[mod] = Math.round(metros * (a / areaTotal) * 100) / 100; });
    prog.aviso(`Metragem: ${metros.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m lineares no rolo de ${op.larguraCm} cm.`);
    await gravarMetragemDaLeva(levaId, metragem, op.larguraCm);
    prog.fim(1, resumoFim || `${saida.nome}: ${prontos.length} de ${lista.length} time(s) juntos${saida.onde ? `, salvo em ${saida.onde}` : ""}.`);
  } catch (e) {
    console.error(e);
    const msg = e.message || String(e);
    prog.aviso(`Erro ao juntar os times: ${msg}${/memory|memória|allocation|Array buffer/i.test(msg) ? " — falta de memória: gere em 300 dpi ou \"Um por time\"." : ""}`);
    prontos.forEach((i) => prog.time(i, "erro", "não juntou"));
    prog.fim(0, "Não foi possível gerar o arquivo com todos os times.");
  }
}

// Modo "colunas": cada folha encaixada (até a altura da coluna) é uma
// coluna. Primeiro calcula tudo e gera os PNGs de conferência; os arquivos
// (EPS compatível com o Corel ou PDF; N colunas por arquivo — padrão 1)
// saem pelos botões da janela, um de cada vez, para não pesar a memória nem
// o Corel. Devolve { saida, resumo }.
async function escreverColunas(colunas, rec, op, destino, prog, base, etapaFim, limiteMm) {
  const fmt = op.formato === "pdf" ? "pdf" : "eps";
  const FMT = fmt.toUpperCase();
  const porArq = Math.max(1, op.colunasPorEps || 1);
  const gap = Math.max(0, (op.espacoColunasCm == null ? 5 : op.espacoColunasCm) * 10);
  const L = op.larguraCm * 10;
  const copia = copiaDriveAtual; // a geração termina antes dos cliques
  const grupos = [];
  for (let i = 0; i < colunas.length; i += porArq) grupos.push(colunas.slice(i, i + porArq));
  const altM = ((limiteMm || (op.alturaColunaCm || 700) * 10) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  const fmtM = (mm) => (mm / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " m";
  prog.aviso(`${colunas.length} coluna(s) de até ${altM} m → ${grupos.length} arquivo(s) ${FMT}${porArq > 1 ? ` com até ${porArq} coluna(s) cada` : " (um por coluna)"}.`);

  // 1. PNG de cada coluna (conferência).
  const pngs = [];
  for (let c = 0; c < colunas.length; c++) {
    etapaFim(`prévia PNG da coluna ${c + 1} de ${colunas.length}…`, c / colunas.length);
    await esperarTela();
    try {
      pngs.push({ nome: `${base}-coluna${c + 1}.png`, blob: await previaPngDaColuna(colunas[c], rec) });
    } catch (e) {
      console.error(e);
      prog.aviso(`Prévia da coluna ${c + 1} não gerada: ${e.message || e}`);
    }
  }
  let ondePng = "";
  if (destino) {
    for (const p of pngs) ondePng = await salvarArquivoGerado(destino, p.nome, p.blob, prog, { previa: true, etapa: (t) => etapaFim(t) }) || ondePng;
  } else if (pngs.length) {
    const JSZip = await carregarLib("JSZip");
    const zip = new JSZip();
    pngs.forEach((p) => zip.file(p.nome, p.blob));
    await salvarArquivoGerado(null, `${base}-conferencia-png.zip`, await zip.generateAsync({ type: "blob", compression: "STORE" }), prog, { semCopia: true });
    if (copia) for (const p of pngs) await copia.guardar(p.nome, p.blob, (t) => etapaFim(t), true);
  }

  // 2. Lista dos arquivos para baixar (gerados na hora do clique).
  const arquivos = grupos.map((g, gi) => {
    const n0 = gi * porArq;
    return {
      g, n0,
      nome: porArq === 1 ? `${base}-coluna${n0 + 1}.${fmt}` : `${base}-colunas${n0 + 1}a${n0 + g.length}.${fmt}`,
      rotulo: porArq === 1 ? `Coluna ${n0 + 1}` : `Colunas ${n0 + 1} a ${n0 + g.length}`,
      alturaMm: Math.max(...g.map((f) => f.alturaMm)),
      mb: 0
    };
  });
  const folhaDe = (a) => {
    const folha = { larguraMm: a.g.length * L + (a.g.length - 1) * gap, alturaMm: a.alturaMm, blocos: [] };
    a.g.forEach((f, j) => f.blocos.forEach((b) => folha.blocos.push({ ...b, x: b.x + j * (L + gap) })));
    return folha;
  };
  arquivos.forEach((a) => { a.mb = EPS.estimarTamanho(folhaDe(a), rec, { corel: fmt === "eps" }) / 1e6; });
  const area = prog.extra();
  area.innerHTML = `<div class="colunas-baixar">
      <div class="colunas-baixar-topo"><strong>Arquivos ${FMT} (${arquivos.length})</strong>
        <button type="button" class="primario" data-col="todos">Baixar todos em sequência</button></div>
      <ol>${arquivos.map((a, i) => `<li><span>${escapeHtmlAdmin(a.rotulo)} · ${fmtM(a.alturaMm)} · ~${Math.max(1, Math.round(a.mb))} MB</span>
        <span class="colunas-baixar-st" data-st="${i}"></span>
        <button type="button" class="secundario" data-col="${i}">Baixar ${FMT}</button></li>`).join("")}</ol>
    </div>`;
  let ocupado = false;
  const baixar = async (i) => {
    const a = arquivos[i];
    const st = area.querySelector(`[data-st="${i}"]`);
    const btn = area.querySelector(`[data-col="${i}"]`);
    btn.disabled = true;
    st.textContent = "gerando…";
    await esperarTela();
    try {
      const blob = await arquivoDaFolha(folhaDe(a), rec, `Todos os times - ${a.rotulo}`, fmt, { corel: true }, (t) => (st.textContent = t));
      const onde = await salvarArquivoGerado(destino, a.nome, blob, null, { semCopia: true });
      if (copia) await copia.guardar(a.nome, blob, (t) => (st.textContent = t), false);
      st.textContent = `✓ ${(blob.size / 1e6).toFixed(1)} MB${onde ? ` · salvo em ${onde}` : ""}`;
      btn.textContent = "Baixar de novo";
    } catch (e) {
      console.error(e);
      st.textContent = `erro: ${e.message || e}`;
    } finally {
      btn.disabled = false;
    }
  };
  area.querySelectorAll("[data-col]").forEach((b) => {
    b.onclick = async () => {
      if (ocupado) return;
      ocupado = true;
      area.querySelectorAll("[data-col]").forEach((x) => (x.disabled = true));
      try {
        if (b.dataset.col === "todos") {
          for (let i = 0; i < arquivos.length; i++) await baixar(i);
        } else {
          await baixar(Number(b.dataset.col));
        }
      } finally {
        ocupado = false;
        area.querySelectorAll("[data-col]").forEach((x) => (x.disabled = false));
      }
    };
  });
  return {
    saida: null,
    resumo: `${colunas.length} coluna(s) calculada(s) e ${pngs.length} PNG(s) de conferência${destino && ondePng ? ` salvos em ${ondePng}` : ""}. Baixe os ${FMT} pelos botões abaixo.`
  };
}

// Miniaturas (prévias RGB no Drive) para o PNG de conferência, por URL.
const miniaturasDaPrevia = {};
function miniaturaDaPrevia(url) {
  if (!url) return Promise.resolve(null);
  if (!miniaturasDaPrevia[url]) {
    let id = "";
    try { id = new URL(url).searchParams.get("id") || ""; } catch (e) { id = ""; }
    miniaturasDaPrevia[url] = (id ? baixarArquivoDrive(driveScriptUrl, id) : Promise.reject(new Error("sem id")))
      .then((bytes) => createImageBitmap(new Blob([bytes])))
      .catch((e) => { console.warn("Miniatura não carregou:", url, e); return null; });
  }
  return miniaturasDaPrevia[url];
}

function rgbDoCmyk(cmyk) {
  const [c, m, y, k] = (cmyk || [0, 0, 0, 100]).map((v) => Math.max(0, Math.min(100, Number(v) || 0)) / 100);
  const f = (x) => Math.round(255 * (1 - x) * (1 - k));
  return `rgb(${f(c)},${f(m)},${f(y)})`;
}

// PNG de conferência de uma coluna (folha encaixada): as peças nas mesmas
// posições do EPS, com as miniaturas das artes, nomes, números e marcadores.
async function previaPngDaColuna(folha, rec, larguraPx) {
  const esc = (larguraPx || 1200) / folha.larguraMm;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(folha.larguraMm * esc));
  c.height = Math.max(1, Math.min(32000, Math.round(folha.alturaMm * esc)));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  const previas = rec.previas || {};
  const bmp = {};
  for (const pos of folha.blocos) {
    for (const o of pos.bloco.ops) {
      if ((o.tipo === "imagem" || o.tipo === "eps") && previas[o.chave] && !(o.chave in bmp)) bmp[o.chave] = await miniaturaDaPrevia(previas[o.chave]);
    }
  }
  const caminho = (cmds) => {
    const p = new Path2D();
    (cmds || []).forEach((k) => {
      if (k.type === "M") p.moveTo(k.x, k.y);
      else if (k.type === "L") p.lineTo(k.x, k.y);
      else if (k.type === "C") p.bezierCurveTo(k.x1, k.y1, k.x2, k.y2, k.x, k.y);
      else if (k.type === "Q") p.quadraticCurveTo(k.x1, k.y1, k.x, k.y);
      else if (k.type === "Z") p.closePath();
    });
    return p;
  };
  ctx.scale(esc, esc);
  for (const pos of folha.blocos) {
    const b = pos.bloco;
    ctx.save();
    // Mesmas posições e giros do escreverEps (aqui o y cresce para baixo).
    if (pos.rot === 90) { ctx.translate(pos.x, pos.y + pos.h); ctx.rotate(-Math.PI / 2); }
    else if (pos.rot === 180) { ctx.translate(pos.x + pos.w, pos.y + pos.h); ctx.rotate(Math.PI); }
    else ctx.translate(pos.x, pos.y);
    const contorno = b.contorno && b.contorno.length ? caminho(b.contorno) : null;
    let recortando = false;
    for (const op of b.ops) {
      const quer = !!(op.recortar && contorno);
      if (quer && !recortando) { ctx.save(); ctx.clip(contorno); recortando = true; }
      else if (!quer && recortando) { ctx.restore(); recortando = false; }
      ctx.lineJoin = "round";
      if (op.tipo === "linha") {
        ctx.strokeStyle = rgbDoCmyk(op.cmyk);
        ctx.lineWidth = op.mm || 0.5;
        ctx.stroke(caminho(op.comandos));
      } else if (op.tipo === "caminho") {
        const p = caminho(op.comandos);
        [op.contorno2, op.contorno].forEach((ct) => {
          if (!ct) return;
          ctx.strokeStyle = rgbDoCmyk(ct.cmyk);
          ctx.lineWidth = ct.mm * 2;
          ctx.lineCap = "round";
          ctx.stroke(p);
        });
        ctx.fillStyle = rgbDoCmyk(op.cmyk);
        ctx.fill(p);
      } else if (op.tipo === "imagem" || op.tipo === "eps") {
        const im = bmp[op.chave];
        ctx.save();
        if (op.rot || op.flipH || op.flipV) {
          const cx = op.x + op.w / 2, cy = op.y + op.h / 2;
          ctx.translate(cx, cy);
          ctx.rotate(((op.rot || 0) * Math.PI) / 180);
          ctx.scale(op.flipH ? -1 : 1, op.flipV ? -1 : 1);
          ctx.translate(-cx, -cy);
        }
        if (im) ctx.drawImage(im, op.x, op.y, op.w, op.h);
        else if (String(op.chave).includes("molde:")) {
          ctx.strokeStyle = "#1f2937";
          ctx.lineWidth = 1;
          if (contorno) ctx.stroke(contorno); else ctx.strokeRect(op.x, op.y, op.w, op.h);
        } else {
          ctx.fillStyle = "rgba(148,163,184,0.35)";
          ctx.fillRect(op.x, op.y, op.w, op.h);
        }
        ctx.restore();
      }
    }
    if (recortando) ctx.restore();
    ctx.restore();
  }
  return canvasEmPng(c);
}

// Ponto de entrada da aba Produção. linhas = [{ item, atual }] (itens da
// leva). Sai um EPS por time (e um à parte para cada versão — goleiro,
// uniformes… —, que têm outra cor ou arte), cada um baixado assim que fica
// pronto.
// Erro de um time na geração, dizendo em que etapa parou (ex.: "baixando a
// arte Costas…") e o que fazer quando é falha ao baixar um arquivo.
function mensagemDeErroDoTime(rotulo, etapa, e) {
  const msg = (e && e.message) || String(e);
  const onde = etapa ? ` na etapa "${etapa.replace(/…$/, "").replace(/^\w/, (c) => c.toLowerCase())}"` : "";
  const rede = /baixar do Drive|NetworkError|Failed to fetch|fetch/i.test(msg);
  return `${rotulo}: erro${onde} — ${msg}` +
    (/envie esse arquivo de novo$/.test(msg) ? " nos Arquivos de produção do time."
      : rede ? ". Tente gerar de novo; se repetir, envie de novo esse arquivo nos Arquivos de produção do time." : "");
}

// Linhas da leva agrupadas por time (e cada versão de cada time à parte):
// Map chave → { timeId, versao, versaoNome, camisetas }. Avulsas vão para o time do
// mesmo modelo; sem time, viram aviso.
function agruparLinhasPorTime(linhas) {
  const grupos = new Map();
  const avisos = [];
  linhas.forEach(({ item, atual }) => {
    const timeId = timeDaLinha(item);
    if (!timeId) {
      avisos.push(`"${atual.nomeCamiseta || atual.nome}" (modelo ${item.modelo}): nenhum time com esse modelo — ficou de fora.`);
      return;
    }
    const versao = atual.versao || "";
    const versaoNome = versao ? nomeVersaoDoTime(estadoTimes[timeId].time, versao) : "";
    const chave = timeId + "|" + versao;
    if (!grupos.has(chave)) grupos.set(chave, { timeId, versao, versaoNome, camisetas: [], modelos: {} });
    // Modelo como a aba Produção agrupa (para guardar a metragem nele).
    const mod = modeloComVersao(item.modelo, versao ? atual.versaoNome : "");
    grupos.get(chave).modelos[mod] = (grupos.get(chave).modelos[mod] || 0) + 1;
    // `_alunoId`: para a camiseta com arte própria (producao.individuais).
    grupos.get(chave).camisetas.push({ ...atual, _alunoId: item.origem !== "avulso" ? item.alunoId || "" : "" });
  });
  return { grupos, avisos };
}

// Guarda na leva o comprimento das folhas geradas (metros lineares do
// rolo), por modelo — a aba Produção mostra por modelo e o total do lote.
// `porModelo`: { modelo: metros }.
async function gravarMetragemDaLeva(levaId, porModelo, larguraCm) {
  if (geracaoDeReposicao) return; // peças avulsas: não é o comprimento do lote
  if (!levaId || typeof COL_PRODUCAO === "undefined" || !Object.keys(porModelo).length) return;
  const ref = colOrg(COL_PRODUCAO).doc(levaId);
  const args = [];
  Object.entries(porModelo).forEach(([modelo, m]) => {
    args.push(new firebase.firestore.FieldPath("metragem", modelo),
      { m: Math.round(m * 100) / 100, larguraCm, em: Date.now() });
  });
  try {
    await ref.update(...args);
  } catch (e) {
    console.warn("Metragem não gravada:", e);
  }
}

// `opPronta`: opções já escolhidas (geração na nuvem, js/nuvem.js) — sem
// diálogo; os arquivos saem como downloads.
// Linhas com `atual._pecas` (aba Produção → Peças de reposição): só essas
// peças de cada camiseta entram na folha.
let geracaoDeReposicao = false;
async function gerarFolhasEps(linhas, nomeBase, levaId, opPronta) {
  geracaoDeReposicao = linhas.some((l) => l.atual && Array.isArray(l.atual._pecas));
  try {
    return await gerarFolhasEpsInterno(linhas, nomeBase, levaId, opPronta);
  } finally {
    copiaDriveAtual = null;
    geracaoDeReposicao = false;
  }
}

async function gerarFolhasEpsInterno(linhas, nomeBase, levaId, opPronta) {
  if (!driveScriptUrl) {
    alert("Configure a URL do Apps Script na aba Configurações (é de lá que vêm os arquivos).");
    return;
  }
  const { grupos, avisos } = agruparLinhasPorTime(linhas);
  if (!grupos.size) {
    alert("Nada para gerar.\n\n" + avisos.join("\n"));
    return;
  }
  const nomesTimes = [...new Set([...grupos.values()].map((g) => estadoTimes[g.timeId].time.nome))];
  const nPecasRep = geracaoDeReposicao ? linhas.reduce((t, l) => t + ((l.atual && l.atual._pecas) || []).length, 0) : 0;
  const resumoGer = geracaoDeReposicao
    ? `Reposição: ${nPecasRep} peça(s) de ${linhas.length} camiseta(s) de ${nomesTimes.length} time(s): ${nomesTimes.join(", ")}.`
    : `${linhas.length} camiseta(s) de ${nomesTimes.length} time(s): ${nomesTimes.join(", ")}.`;
  const op = opPronta ? { ...opPronta } : await perguntarOpcoesEps(resumoGer, slugify(nomeBase) || "lote");
  if (!op) return;
  const destino = op.destino || null;
  const nuvem = op.nuvem;
  delete op.destino;
  delete op.nuvem;
  if (!opPronta) {
    layoutConfig.folha = { ...layoutConfig.folha, ...op };
    salvarLayout(true);
  }
  if (nuvem) {
    await pedirGeracaoNaNuvem(linhas, nomeBase, levaId, op);
    return;
  }
  // Cópia no Drive (só gerando aqui; a máquina da nuvem já envia ao Drive).
  copiaDriveAtual = !opPronta && op.copiaDrive && typeof criarRegistroCopia === "function"
    ? criarRegistroCopia(levaId, nomeBase, op, linhas.length, null) : null;

  // Um arquivo por time, baixado assim que fica pronto (não junta tudo num
  // .zip no fim — mais leve para baixar e para a memória do navegador).
  const lista = [...grupos.values()].map((g) => ({
    g, rotulo: estadoTimes[g.timeId].time.nome + (g.versao ? ` (${g.versaoNome})` : ""), n: g.camisetas.length
  }));
  if (op.juntar) {
    const progJ = abrirProgressoEps(lista.map((x) => ({ rotulo: x.rotulo, n: x.n })),
      { dica: "Os times são carregados um a um; no fim sai um arquivo com todos juntos." });
    avisos.forEach((a) => progJ.aviso(a));
    if (copiaDriveAtual) copiaDriveAtual.prog = progJ;
    await gerarFolhasJuntas(lista, op, destino, progJ, nomeBase, levaId);
    return;
  }
  const prog = abrirProgressoEps(lista.map((x) => ({ rotulo: x.rotulo, n: x.n })),
    destino ? { dica: `Cada time é salvo em ${destino.rotulo} assim que fica pronto.` } : undefined);
  avisos.forEach((a) => prog.aviso(a));
  if (copiaDriveAtual) copiaDriveAtual.prog = prog;
  let gerados = 0;
  let ondeSalvou = "";
  const metragem = {}; // modelo → metros lineares das folhas geradas
  for (let idx = 0; idx < lista.length; idx++) {
    if (prog.cancelado) {
      for (let k = idx; k < lista.length; k++) prog.time(k, "cancelado");
      break;
    }
    const { g, rotulo: rotuloTime } = lista[idx];
    prog.time(idx, "gerando");
    let ultimaEtapa = "";
    const etapa = (t, f) => { ultimaEtapa = t; prog.etapa(idx, `${rotuloTime}: ${t}`, f); };
    try {
      const r0 = await montarBlocosDoGrupo(g, op, etapa, prog, rotuloTime);
      if (r0.fora) {
        prog.time(idx, "fora", r0.fora);
        continue;
      }
      const { time, rec, blocos } = r0;
      etapa("encaixando as peças na folha…", 0.82);
      await esperarTela();
      // PDF: página de no máximo ~5 m (limite do formato — acima disso o
      // Corel diz que o arquivo está corrompido); as folhas viram páginas.
      const pdfFmt = op.formato !== "eps";
      const altMax = op.alturaMaxCm * 10;
      const { folhas, avisos: avE } = EPS.empacotar(blocos, {
        larguraMm: op.larguraCm * 10, espacoMm: op.espacoMm, rotacao: op.rotacao,
        alturaMaxMm: pdfFmt ? Math.min(altMax > 0 ? altMax : Infinity, EPS.PDF_ALTURA_MAX_MM) : altMax
      });
      avE.forEach((a) => prog.aviso(`${rotuloTime}: ${a}`));
      if (!folhas.length) {
        prog.time(idx, "fora", "nenhuma peça para imprimir");
        continue;
      }
      // Metros lineares deste time (soma da altura das folhas), repartidos
      // entre os modelos do grupo pelo nº de camisetas.
      const metros = folhas.reduce((t, f) => t + f.alturaMm, 0) / 1000;
      const nMods = Object.values(g.modelos).reduce((a, b) => a + b, 0) || 1;
      Object.entries(g.modelos).forEach(([mod, n]) => { metragem[mod] = (metragem[mod] || 0) + metros * (n / nMods); });
      const arquivos = [];
      if (pdfFmt) {
        // Um PDF só por time, com uma página por folha.
        const nome = `${slugify(nomeBase + "-" + time.nome) || "folha"}${sufixoArquivoVersao(g.versao, g.versaoNome)}.pdf`;
        etapa(`escrevendo o PDF${folhas.length > 1 ? ` (${folhas.length} páginas)` : ""}…`, 0.86);
        await esperarTela();
        const mb = folhas.reduce((t, f) => t + EPS.estimarTamanho(f, rec, {}), 0) / 1e6;
        if (mb > 500) prog.aviso(`${nome}: arquivo grande (~${Math.round(mb)} MB). Se o programa não abrir, gere em 300 dpi.`);
        if (folhas.length > 1) prog.aviso(`${rotuloTime}: ${folhas.length} páginas no PDF (cada página tem no máximo ${Math.round(Math.min(altMax > 0 ? altMax : Infinity, EPS.PDF_ALTURA_MAX_MM) / 10)} cm de altura).`);
        arquivos.push({ nome, blob: await arquivoDaFolha(folhas, rec, rotuloTime, "pdf", {}, (t) => etapa(t)) });
      }
      for (let i = 0; !pdfFmt && i < folhas.length; i++) {
        const f = folhas[i];
        const sufixo = sufixoArquivoVersao(g.versao, g.versaoNome) + (folhas.length > 1 ? `-folha${i + 1}` : "");
        const nome = `${slugify(nomeBase + "-" + time.nome) || "folha"}${sufixo}.eps`;
        etapa(`escrevendo o arquivo${folhas.length > 1 ? ` (folha ${i + 1} de ${folhas.length})` : ""}…`, 0.85 + 0.15 * (i / folhas.length));
        await esperarTela();
        const corel = op.corel;
        const mb = EPS.estimarTamanho(f, rec, { corel }) / 1e6;
        if (mb > 500) prog.aviso(`${nome}: arquivo grande (~${Math.round(mb)} MB). Se o programa não abrir, gere em 300 dpi${corel ? " ou desligue \"Compatível com o Corel\" (a arte repetida entra uma vez só)" : ""}.`);
        arquivos.push({ nome, blob: await arquivoDaFolha(f, rec, `${rotuloTime}${sufixo}`, "eps", { corel }, (t) => etapa(t)) });
      }
      // Várias folhas do mesmo time: um .zip só dele.
      let saida = arquivos[0];
      if (arquivos.length > 1) {
        etapa("compactando as folhas…", 0.99);
        const JSZip = await carregarLib("JSZip");
        const zip = new JSZip();
        arquivos.forEach((a) => zip.file(a.nome, a.blob));
        // STORE: o EPS já vem comprimido por dentro; recomprimir só gasta tempo.
        saida = {
          nome: `${slugify(nomeBase + "-" + time.nome) || "folhas"}${sufixoArquivoVersao(g.versao, g.versaoNome)}-eps.zip`,
          blob: await zip.generateAsync({ type: "blob", compression: "STORE" })
        };
      }
      saida.onde = await salvarArquivoGerado(destino, saida.nome, saida.blob, prog, { etapa: (t) => etapa(t) });
      if (saida.onde) ondeSalvou = saida.onde;
      gerados++;
      prog.time(idx, "pronto", saida);
    } catch (e) {
      console.error(e);
      prog.aviso(mensagemDeErroDoTime(rotuloTime, ultimaEtapa, e));
      prog.time(idx, "erro", e.message || String(e));
    }
  }
  Object.keys(metragem).forEach((k) => (metragem[k] = Math.round(metragem[k] * 100) / 100));
  const totalM = Object.values(metragem).reduce((a, b) => a + b, 0);
  if (totalM > 0) {
    prog.aviso(`Metragem: ${totalM.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m lineares no rolo de ${op.larguraCm} cm.`);
    await gravarMetragemDaLeva(levaId, metragem, op.larguraCm);
  }
  prog.fim(gerados, ondeSalvou ? `${gerados} arquivo(s) de ${lista.length} time(s) salvos em ${ondeSalvou}.` : undefined);
}

// ---------------- PDF da costureira (aba Produção) ----------------
// Um PDF geral da leva, para a montagem: resumo por tamanho, uma página por
// modelo (cada versão à parte) com a cena em cima e as peças sem simulação
// embaixo, e a lista de todas as camisetas no fim. Imagens em JPEG (leve).

const AMOSTRA_COSTURA = { nomeCamiseta: "NOME", nome: "NOME", numero: "00" };

// Canvas → JPEG (data URL) com fundo branco e no máximo `max` px no lado maior.
function canvasParaJpegPdf(canvas, max) {
  const k = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(canvas.width * k));
  c.height = Math.max(1, Math.round(canvas.height * k));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return { url: c.toDataURL("image/jpeg", 0.85), w: c.width, h: c.height };
}

function ordemTamanho(t) {
  const i = TODOS_TAMANHOS.indexOf(t);
  return i < 0 ? 999 : i;
}

// Quantidade por tamanho: [[tam, n], …] na ordem da tabela de tamanhos.
function contarPorTamanho(camisetas) {
  const n = {};
  camisetas.forEach((c) => (n[c.tamanho || "?"] = (n[c.tamanho || "?"] || 0) + 1));
  return Object.entries(n).sort((a, b) => ordemTamanho(a[0]) - ordemTamanho(b[0]));
}

// Tamanho das imagens: o base, se o time tem camisetas nele; senão o mais pedido.
function tamanhoDeReferencia(camisetas) {
  const cont = contarPorTamanho(camisetas);
  if (cont.some(([t]) => t === moldesConfig.tamanhoBase)) return moldesConfig.tamanhoBase;
  return (cont.slice().sort((a, b) => b[1] - a[1])[0] || [""])[0];
}

// O que a costureira precisa saber deste time (só o que vale).
function observacoesDeMontagem(timeComum, time, g) {
  const obs = [];
  const prod = producaoDoTime(timeComum);
  if (g.versao) obs.push(`Camisetas da versão ${String(g.versaoNome).toUpperCase()}: arte/cor própria — não misturar com as do time.`);
  if (prod.mangaDirDiferente) obs.push("Mangas diferentes: a manga direita tem arte própria — confira o lado de cada manga (marcador da peça).");
  if (prod.detalheDirDiferente) obs.push("O detalhe da manga direita é diferente do da esquerda.");
  const virt = pecasVirtuaisDoTime(time);
  if (virt.includes("reforcoOmbro")) {
    const tams = contarPorTamanho(g.camisetas).map(([t]) => t);
    const comp = tams.map((t) => {
      const c = EPS.comprimentoReforco(moldesConfig, t);
      return c ? `${t} ${c.mm} mm` : `${t} (sem medida)`;
    }).join(" · ");
    obs.push(`Reforço de ombro: sai numa tira única de ${EPS.REFORCO_LARGURA_MM} mm, em pé, na lateral direita da folha (a soma dos reforços + 2 m; se não couber, em tiras lado a lado) — cortar por camiseta: ${comp}.`);
  }
  if (virt.includes("etiquetaTam")) {
    const m = EPS.medidasEtiqueta(layoutDoTime(time));
    obs.push(`Etiqueta de tamanho: ${m.w} × ${m.h} mm, 1 por camiseta (já vem impressa com o tamanho e o nome).`);
  }
  const ind = g.camisetas.filter((c) => c._alunoId && temArteIndividual(timeComum, c._alunoId));
  if (ind.length) obs.push(`${ind.length} camiseta(s) com arte própria (diferente das outras): ${ind.map((c) => c.nomeCamiseta || c.nome).join(", ")} — marcadas com * na lista do fim.`);
  const tiradas = g.camisetas.filter((c) => EPS.identificacaoDaCamiseta(c));
  if (tiradas.length) {
    obs.push(`${tiradas.length} camiseta(s) sem nome, número ou brasão: ${tiradas.map((c) => {
      const t = ELEMENTOS_TIRAVEIS.filter((e) => (c.sem || {})[e.id]).map((e) => e.curto).join(", ");
      return `${EPS.identificacaoDaCamiseta(c)} ${c.tamanho || ""} (sem ${t})`;
    }).join("; ")}. A frente e as costas delas trazem o nome e o número no marcador (ex.: Time-Tam-Frente-NOME 10) — junte pelas duas.`);
  }
  return obs;
}

async function gerarPdfCostureira(linhas, nomeBase) {
  if (!driveScriptUrl) {
    alert("Configure a URL do Apps Script na aba Configurações (é de lá que vêm as artes).");
    return;
  }
  const { grupos, avisos } = agruparLinhasPorTime(linhas);
  if (!grupos.size) {
    alert("Nada para gerar.\n\n" + avisos.join("\n"));
    return;
  }
  const lista = [...grupos.values()]
    .map((g) => ({ g, rotulo: estadoTimes[g.timeId].time.nome + (g.versao ? ` (${g.versaoNome})` : ""), n: g.camisetas.length }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"));
  // Pasta escolhida nas folhas de impressão (permissão pedida ainda no clique).
  const destino = await PastaSaida.destino(slugify(nomeBase) || "lote");
  const prog = abrirProgressoEps(lista.map((x) => ({ rotulo: x.rotulo, n: x.n })),
    { titulo: "Gerando o PDF da costureira", tituloFim: "PDF da costureira pronto", dica: "" });
  avisos.forEach((a) => prog.aviso(a));
  let doc;
  try {
    const { jsPDF } = await carregarLib("jspdf");
    doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  } catch (e) {
    prog.aviso(e.message || String(e));
    prog.fim(0, "Não foi possível carregar o gerador de PDF.");
    return;
  }
  // A4 em pé: página 1 com o resumo, uma página por modelo (cena em cima,
  // peças sem simulação embaixo) e, no fim, a lista geral das camisetas.
  const W = 210, H = 297, M = 10;
  const titulo = (txt, y, tam) => { doc.setFont("helvetica", "bold"); doc.setFontSize(tam || 16); doc.text(txt, M, y); };
  const texto = (txt, x, y, op) => { doc.setFont("helvetica", (op && op.bold) ? "bold" : "normal"); doc.setFontSize((op && op.tam) || 10); doc.text(txt, x, y, op && op.align ? { align: op.align } : undefined); };
  const rodape = () => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`${nomeBase} · costura · pág. ${doc.getNumberOfPages()}`, W - M, H - 5, { align: "right" });
    doc.setTextColor(0);
  };
  // Imagem dentro da caixa (x, y, w, h), centralizada e proporcional.
  const imagem = (img, x, y, w, h) => {
    if (img) {
      const k = Math.min(w / img.w, h / img.h);
      const iw = img.w * k, ih = img.h * k;
      doc.addImage(img.url, "JPEG", x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, undefined, "FAST");
    } else {
      doc.setDrawColor(210); doc.rect(x, y, w, h);
      texto("(sem imagem)", x + w / 2, y + h / 2, { align: "center", tam: 9 });
    }
  };

  // Página 1: resumo (modelo × tamanho)
  const todas = lista.flatMap((x) => x.g.camisetas);
  const tamsLeva = contarPorTamanho(todas).map(([t]) => t);
  titulo(`Costura — ${nomeBase}`, 18, 20);
  texto(`${todas.length} camiseta(s) · ${lista.length} modelo(s) · gerado em ${new Date().toLocaleString("pt-BR")}`, M, 26);
  let y = 38;
  const colTime = 78, colW = Math.min(14, (W - 2 * M - colTime - 16) / Math.max(1, tamsLeva.length));
  const cabecalhoResumo = () => {
    doc.setFillColor(235, 240, 250); doc.rect(M, y - 5, W - 2 * M, 7, "F");
    texto("Modelo", M + 2, y, { bold: true });
    tamsLeva.forEach((t, i) => texto(t, M + colTime + i * colW + colW / 2, y, { bold: true, align: "center" }));
    texto("Total", W - M - 2, y, { bold: true, align: "right" });
    y += 7;
  };
  cabecalhoResumo();
  lista.forEach(({ g, rotulo }) => {
    if (y > H - 30) { rodape(); doc.addPage(); y = 20; cabecalhoResumo(); }
    const cont = Object.fromEntries(contarPorTamanho(g.camisetas));
    texto(doc.splitTextToSize(rotulo, colTime - 4)[0], M + 2, y);
    tamsLeva.forEach((t, i) => texto(cont[t] ? String(cont[t]) : "–", M + colTime + i * colW + colW / 2, y, { align: "center" }));
    texto(String(g.camisetas.length), W - M - 2, y, { align: "right", bold: true });
    doc.setDrawColor(230); doc.line(M, y + 2, W - M, y + 2);
    y += 7;
  });
  const contLeva = Object.fromEntries(contarPorTamanho(todas));
  texto("Total", M + 2, y, { bold: true });
  tamsLeva.forEach((t, i) => texto(String(contLeva[t] || 0), M + colTime + i * colW + colW / 2, y, { align: "center", bold: true }));
  texto(String(todas.length), W - M - 2, y, { align: "right", bold: true });
  y += 12;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9);
  doc.text(doc.splitTextToSize("Cada peça impressa traz o marcador Time-Tamanho-Peça perto da borda de baixo. " +
    "Nas páginas seguintes, um modelo por página: a simulação (cena) em cima, como referência de montagem, e as peças " +
    "sem simulação embaixo. A lista de todas as camisetas está no fim.", W - 2 * M), M, y);
  rodape();

  let feitos = 0;
  const noPdf = [];
  for (let idx = 0; idx < lista.length; idx++) {
    if (prog.cancelado) {
      for (let k = idx; k < lista.length; k++) prog.time(k, "cancelado");
      break;
    }
    const { g, rotulo } = lista[idx];
    prog.time(idx, "gerando");
    let ultimaEtapa = "";
    const etapa = (t, f) => { ultimaEtapa = t; prog.etapa(idx, `${rotulo}: ${t}`, f); };
    try {
      const timeComum = estadoTimes[g.timeId].time;
      const time = timeNaVariante(timeComum, g.versao);
      const tam = tamanhoDeReferencia(g.camisetas);
      let cena = null, arte = null;
      etapa("simulando a cena…", 0.1);
      await esperarTela();
      try {
        const pecas = await pecasParaMockup(time, g.timeId, tam, AMOSTRA_COSTURA);
        const c = await renderizarMockup("cena", pecas);
        if (g.versao) carimbarVersao(c, g.versaoNome);
        cena = canvasParaJpegPdf(c, 1600);
      } catch (e) {
        prog.aviso(`${rotulo}: não foi possível simular a cena (${e.message || e}).`);
      }
      etapa("montando a arte plana…", 0.6);
      try {
        const c = await arteDoClienteEmCanvas(time, g.timeId, tam, { amostra: AMOSTRA_COSTURA, extras: true });
        if (c) arte = canvasParaJpegPdf(c, 1600);
      } catch (e) {
        prog.aviso(`${rotulo}: sem a arte plana (${e.message || e}).`);
      }
      etapa("escrevendo a página…", 0.95);

      doc.addPage();
      titulo(rotulo, 16, 16);
      if (g.versao) {
        const larg = doc.getTextWidth(rotulo);
        const etiqueta = String(g.versaoNome).toUpperCase();
        doc.setFont("helvetica", "bold"); doc.setFontSize(9);
        const le = Math.max(24, doc.getTextWidth(etiqueta) + 8);
        doc.setFillColor(20, 83, 45); doc.roundedRect(M + larg + 4, 10.5, le, 7, 2, 2, "F");
        doc.setTextColor(255); texto(etiqueta, M + larg + 4 + le / 2, 15.4, { bold: true, tam: 9, align: "center" }); doc.setTextColor(0);
      }
      const cont = contarPorTamanho(g.camisetas);
      texto(cont.map(([t, n]) => `${t}: ${n}`).join("   ") + `   ·   Total: ${g.camisetas.length}` +
        `   ·   imagens no tamanho ${tam || "—"}`, M, 23, { tam: 10, bold: true });
      let yo = 29;
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
      for (const o of observacoesDeMontagem(timeComum, time, g)) {
        const l = doc.splitTextToSize("• " + o, W - 2 * M);
        if (yo + l.length * 3.6 > 50) break;
        doc.text(l, M, yo);
        yo += l.length * 3.6 + 0.8;
      }
      // Cena em cima (referência de montagem), peças embaixo.
      const yCena = Math.max(yo + 1, 34), hCena = 128;
      imagem(cena, M, yCena, W - 2 * M, hCena);
      const yArte = yCena + hCena + 4;
      doc.setDrawColor(220); doc.line(M, yArte - 2, W - M, yArte - 2);
      texto("Peças (sem simulação)", M, yArte + 3, { tam: 9, bold: true });
      imagem(arte, M, yArte + 5, W - 2 * M, H - 12 - (yArte + 5));
      rodape();
      noPdf.push({ g, rotulo, timeComum });
      feitos++;
      prog.time(idx, "pronto");
    } catch (e) {
      console.error(e);
      prog.aviso(mensagemDeErroDoTime(rotulo, ultimaEtapa, e));
      prog.time(idx, "erro", e.message || String(e));
    }
  }
  if (!feitos) {
    prog.fim(0, "Nenhum modelo entrou no PDF.");
    return;
  }

  // Lista geral das camisetas (por modelo, tamanho e nome).
  const cols = [["Modelo", 0], ["Tam.", 58], ["Nº", 72], ["Apelido", 86], ["Nome", 136]];
  let yl = 0;
  const cabecalhoLista = (cont2) => {
    doc.addPage();
    titulo(`Lista das camisetas${cont2 ? " (continuação)" : ""}`, 16, 14);
    yl = 26;
    doc.setFillColor(235, 240, 250); doc.rect(M, yl - 5, W - 2 * M, 7, "F");
    cols.forEach(([t, x]) => texto(t, M + 2 + x, yl, { bold: true, tam: 9 }));
    yl += 6.5;
  };
  cabecalhoLista(false);
  noPdf.forEach(({ g, rotulo, timeComum }, gi) => {
    const cams = g.camisetas.slice().sort((a, b) => ordemTamanho(a.tamanho) - ordemTamanho(b.tamanho) ||
      String(a.nomeCamiseta || a.nome || "").localeCompare(String(b.nomeCamiseta || b.nome || ""), "pt-BR"));
    cams.forEach((c) => {
      if (yl > H - 14) { rodape(); cabecalhoLista(true); }
      const ind = c._alunoId && temArteIndividual(timeComum, c._alunoId) ? " *" : "";
      // Tirado só desta camiseta (no pedido): a lista avisa a costureira.
      // Ela vem com o nome e o número no marcador da frente e das costas.
      const sem = c.sem || {};
      const tirados = ELEMENTOS_TIRAVEIS.filter((e) => sem[e.id]).map((e) => e.curto);
      const apelido = tirados.length
        ? `${EPS.identificacaoDaCamiseta(c)} (sem ${tirados.join(", ")}) **`
        : c.nomeCamiseta || "";
      const vals = [rotulo, c.tamanho || "", sem.numero ? "sem" : c.numero == null ? "" : String(c.numero), apelido + ind, c.nome || ""];
      const larg = [56, 12, 12, 48, W - 2 * M - 138];
      cols.forEach(([, x], k) => texto(doc.splitTextToSize(vals[k], larg[k])[0] || "", M + 2 + x, yl, { tam: 8.5, bold: k === 1 }));
      yl += 5.5;
    });
    // Linha mais forte entre um modelo e o próximo.
    doc.setDrawColor(gi < noPdf.length - 1 ? 180 : 230); doc.line(M, yl - 3.5, W - M, yl - 3.5);
    yl += 1;
  });
  texto("* camiseta com arte própria (diferente das outras do modelo)   ** sem nome/número/brasão: o nome e o nº vêm no marcador da frente e das costas", M, H - 10, { tam: 7.5 });
  rodape();

  const blob = doc.output("blob");
  const nome = `costura-${slugify(nomeBase) || "leva"}.pdf`;
  const onde = await salvarArquivoGerado(destino, nome, blob, prog);
  prog.fim(1, `${nome}${onde ? ` (salvo em ${onde})` : ""} · ${doc.getNumberOfPages()} página(s) · ${(blob.size / 1e6).toFixed(1)} MB — ${feitos} de ${lista.length} modelo(s).`);
}

// Janela de progresso da geração: barra geral, etapa atual e a lista dos
// times (na fila, gerando, pronto com "Baixar de novo", de fora). `itens` =
// [{ rotulo, n }] (n = camisetas, o peso de cada time na barra geral).
// `op`: { titulo, tituloFim, dica } — a mesma janela serve ao PDF da costureira.
function abrirProgressoEps(itens, op) {
  const o = op || {};
  const total = itens.reduce((s, x) => s + Math.max(1, x.n), 0) || 1;
  const antes = itens.map((_, i) => itens.slice(0, i).reduce((s, x) => s + Math.max(1, x.n), 0));
  const estado = itens.map(() => ({ st: "fila", extra: null, f: 0 }));
  const avisos = [];
  const fundo = document.createElement("div");
  fundo.className = "modal-pix modal-progresso-eps";
  fundo.setAttribute("role", "dialog");
  fundo.setAttribute("aria-label", "Gerando as folhas EPS");
  fundo.innerHTML = `
    <div class="modal-pix-conteudo">
      <h3>${escapeHtmlAdmin(o.titulo || "Gerando as folhas de impressão")}</h3>
      <p class="progresso-eps-resumo" aria-live="polite"></p>
      <div class="progresso-barra geral" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span></span><b></b></div>
      <p class="progresso-eps-etapa"></p>
      <div class="progresso-barra etapa"><span></span></div>
      <ul class="progresso-eps-lista"></ul>
      ${o.dica != null ? (o.dica ? `<p class="pix-ajuda">${escapeHtmlAdmin(o.dica)}</p>` : "")
        : itens.length > 1 ? '<p class="pix-ajuda">Cada time é baixado num arquivo separado assim que fica pronto. Se o navegador perguntar, permita vários downloads.</p>' : ""}
      <div class="progresso-eps-extra"></div>
      <details class="progresso-eps-avisos oculto"><summary></summary><ul></ul></details>
      <div class="progresso-eps-botoes">
        <button type="button" class="secundario" data-prog="cancelar">Cancelar</button>
        <button type="button" class="primario oculto" data-prog="fechar">Fechar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const q = (sel) => fundo.querySelector(sel);
  const ICONE = { fila: "⏳", gerando: "⚙️", pronto: "✓", fora: "⚠️", erro: "⚠️", cancelado: "—" };
  const TEXTO = { fila: "na fila", gerando: "gerando…", pronto: "pronto", fora: "ficou de fora", erro: "erro", cancelado: "cancelado" };
  const desenharLista = () => {
    q(".progresso-eps-lista").innerHTML = itens.map((x, i) => {
      const e = estado[i];
      const arq = e.st === "pronto" && e.extra && e.extra.blob ? e.extra : null;
      return `<li class="st-${e.st}"><span class="progresso-eps-icone">${ICONE[e.st]}</span>` +
        `<span class="progresso-eps-time">${escapeHtmlAdmin(x.rotulo)} <small>${x.n} camiseta(s)</small></span>` +
        `<span class="progresso-eps-st">${arq
          ? `${escapeHtmlAdmin(arq.nome)} · ${(arq.blob.size / 1e6).toFixed(1)} MB${arq.onde ? ` · salvo em ${escapeHtmlAdmin(arq.onde)}` : ""} <button type="button" class="secundario" data-baixar="${i}">Baixar de novo</button>`
          : escapeHtmlAdmin(TEXTO[e.st] + (e.extra && typeof e.extra === "string" ? ` (${e.extra})` : ""))}</span></li>`;
    }).join("");
    fundo.querySelectorAll("[data-baixar]").forEach((b) => {
      b.onclick = () => { const a = estado[Number(b.dataset.baixar)].extra; baixarBlob(a.nome, a.blob); };
    });
  };
  const barra = (sel, f) => {
    const pct = Math.round(Math.max(0, Math.min(1, f)) * 100);
    q(sel + " span").style.width = pct + "%";
    const b = q(sel + " b");
    if (b) b.textContent = pct + "%";
    q(sel).setAttribute("aria-valuenow", pct);
  };
  const geral = () => {
    const feito = itens.reduce((s, x, i) => s + Math.max(1, x.n) * (["pronto", "fora", "erro", "cancelado"].includes(estado[i].st) ? 1 : estado[i].f), 0);
    barra(".progresso-barra.geral", feito / total);
    const atual = estado.findIndex((e) => e.st === "gerando");
    q(".progresso-eps-resumo").textContent = atual >= 0
      ? `Time ${atual + 1} de ${itens.length}: ${itens[atual].rotulo}`
      : `${itens.length} time(s)`;
  };
  const ctl = {
    cancelado: false,
    etapa(i, texto, f) {
      if (f != null) estado[i].f = Math.max(estado[i].f, Math.min(1, f));
      q(".progresso-eps-etapa").textContent = texto;
      barra(".progresso-barra.etapa", estado[i].f);
      geral();
    },
    time(i, st, extra) {
      estado[i].st = st;
      estado[i].extra = extra == null ? null : extra;
      if (st === "gerando") estado[i].f = 0;
      desenharLista();
      geral();
    },
    aviso(t) {
      avisos.push(t);
      const d = q(".progresso-eps-avisos");
      d.classList.remove("oculto");
      d.querySelector("summary").textContent = `${avisos.length} aviso(s)`;
      d.querySelector("ul").insertAdjacentHTML("beforeend", `<li>${escapeHtmlAdmin(t)}</li>`);
    },
    // Área livre na janela (ex.: botões para baixar as colunas).
    extra() { return q(".progresso-eps-extra"); },
    fim(gerados, resumo) {
      barra(".progresso-barra.geral", 1);
      barra(".progresso-barra.etapa", 1);
      q("h3").textContent = ctl.cancelado ? "Geração cancelada" : o.tituloFim || "Folhas prontas";
      q(".progresso-eps-resumo").textContent = resumo || `${gerados} arquivo(s) baixado(s) de ${itens.length} time(s).`;
      q(".progresso-eps-etapa").textContent = avisos.length ? "Confira os avisos abaixo." : "";
      if (avisos.length) q(".progresso-eps-avisos").open = true;
      q('[data-prog="cancelar"]').classList.add("oculto");
      q('[data-prog="fechar"]').classList.remove("oculto");
      q('[data-prog="fechar"]').focus();
    }
  };
  q('[data-prog="cancelar"]').onclick = (ev) => {
    ctl.cancelado = true;
    ev.target.disabled = true;
    ev.target.textContent = "Cancelando depois deste time…";
  };
  q('[data-prog="fechar"]').onclick = () => fundo.remove();
  desenharLista();
  geral();
  return ctl;
}

// A folha no formato escolhido: PDF (os EPS — brasão, logo, molde — viram
// PDF pelo Ghostscript e entram como forma vetorial) ou EPS.
async function arquivoDaFolha(folha, rec, titulo, formato, opEps, aviso) {
  if (formato === "eps") {
    return new Blob(EPS.escreverEps(folha, rec, titulo, opEps), { type: "application/postscript" });
  }
  const pako = await carregarLib("pako");
  rec.inflar = pako.inflate;
  rec.deflar = (u) => pako.deflate(u);
  rec.pdfs = rec.pdfs || {};
  const usados = new Set();
  (Array.isArray(folha) ? folha : [folha]).forEach((fl) => fl.blocos.forEach(({ bloco }) => bloco.ops.forEach((o) => {
    if (o.tipo === "eps" && rec.eps[o.chave]) usados.add(o.chave);
  })));
  for (const chave of usados) {
    if (rec.pdfs[chave]) continue;
    if (aviso) aviso(`convertendo ${chave.startsWith("molde:") ? "o molde" : chave === "logo" ? "o logo" : chave === "brasao" ? "o brasão" : "uma imagem EPS"} para PDF…`);
    rec.pdfs[chave] = await PreviaEps.paraPdf(rec.eps[chave].bytes);
  }
  return new Blob(EPS.escreverPdf(folha, rec, titulo), { type: "application/pdf" });
}

// "⬇ EPS de teste" do editor: a peça aberta, no tamanho mostrado, com o
// apelido e o número de teste e os arquivos do time da prévia.
async function baixarEpsDeTesteLayout() {
  const time = timeDaPrevia();
  const m = medidasLayout();
  if (!m) { alert("Envie o molde de corte desta peça primeiro (aba Tamanhos)."); return; }
  if (!time) { alert("Escolha um time (com os arquivos de produção enviados) para o teste."); return; }
  if (!exigirDriveProducao()) return;
  try {
    const rec = await carregarRecursosDoTime(time, [m.tam], [layoutPeca], 150, avisoProducao);
    // No modo cliente, o teste mostra a arte do cliente sem os ajustes do time.
    const cid = modoCliente();
    const timeTeste = cid ? { ...time, producao: { ...producaoDoTime(time), layoutAjustes: {}, elementosExtras: {} } } : time;
    const layTeste = cid ? layoutDoCliente(cid) : modoTime() ? layoutDoTime(time) : layoutConfig;
    const { blocos, avisos } = EPS.montarBlocos(moldesConfig, layTeste, timeTeste,
      [{ ...amostraLayout, tamanho: m.tam }], rec, { molde: "frente", etiqueta: true, sangriaMm: (layoutConfig.folha || {}).sangriaMm, pecas: [layoutPeca], nomePeca: nomePecaProducao, nomeTime: time.nome });
    const { folhas } = EPS.empacotar(blocos, { larguraMm: m.dim.w + 26, espacoMm: 10, rotacao: "0" });
    avisoProducao("");
    if (!folhas.length) { alert(avisos.join("\n") || "Nada para gerar."); return; }
    const formato = (layoutConfig.folha || {}).formato === "eps" ? "eps" : "pdf";
    baixarBlob(slugify(`teste-${time.nome}-${nomePecaProducao(layoutPeca)}-${m.tam}`) + "." + formato,
      await arquivoDaFolha(folhas[0], rec, "Teste", formato, { corel: (layoutConfig.folha || {}).corel !== false }, avisoProducao));
    avisoProducao("");
    if (avisos.length) alert(avisos.join("\n"));
  } catch (e) {
    console.error(e);
    avisoProducao("");
    alert("Não foi possível gerar o arquivo de teste: " + (e.message || e));
  }
}
