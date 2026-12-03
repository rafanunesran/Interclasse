// ============================================================
// IA DE IMAGEM NO EDITOR: GERAR E EXTRAIR (backend /api/ia-imagem)
// ============================================================
// • Gerar: um texto + estilo vira uma imagem (figura sem fundo ou arte
//   inteira), que entra na peça como imagem própria.
// • Extrair: a foto de uma peça pronta (camiseta, uniforme...) é analisada,
//   a IA lista os elementos (fundo, mascote, escudo, logo, textos) e recria
//   cada um escolhido como arte plana, para baixar (um a um ou em ZIP) ou pôr
//   na peça.
// A IA roda no backend da Vercel (mp-backend/api/ia-imagem.js, chave do
// Gemini lá); o site manda o login (ID token) e a empresa. O Gemini não faz
// fundo transparente: a figura vem num fundo liso e o site tira esse fundo
// com o mesmo "Tirar fundo" do editor (js/imagem-ferramentas.js).

const IAImagem = (function () {
  const ESTILOS = { emblema: "Emblema / mascote", vetor: "Vetor", cartoon: "Cartoon", realista: "Realista", anime: "Anime",
    aquarela: "Aquarela", "3d": "3D", cinematico: "Cinemático", grafismo: "Grafismo / fundo", livre: "Livre" };
  const FORMATOS = { quadrado: "Quadrado", retrato: "Em pé", paisagem: "Deitado" };
  const TIPOS = { fundo: "Fundo", figura: "Figura", logo: "Logo", texto: "Texto", outro: "Outro" };

  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const slug = (t) => (typeof slugify === "function" ? slugify(t) : String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-")) || "imagem";

  function urlBackend() {
    const cfg = (typeof configGeralAtual !== "undefined" && configGeralAtual) || {};
    return String(cfg.mpBackendUrl || "").replace(/\/$/, "");
  }

  async function chamar(corpo) {
    const base = urlBackend() || (typeof urlDoBackend === "function" ? await urlDoBackend() : "");
    if (!base) throw new Error("Falta a URL do servidor (Vercel): cadastre em Super Admin → Pagamentos (o mesmo backend do Mercado Pago).");
    const u = firebase.auth().currentUser;
    if (!u) throw new Error("Entre no painel de novo.");
    const token = await u.getIdToken();
    let r;
    try {
      r = await fetch(base + "/api/ia-imagem", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ ...corpo, org: typeof MODO_ORGS !== "undefined" && MODO_ORGS ? ORG_ID : undefined })
      });
    } catch (e) {
      throw new Error("Sem resposta do servidor da IA (internet, ou o backend da Vercel ainda não foi republicado).");
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error("O servidor da Vercel ainda não tem a IA: republique o mp-backend.");
    if (!r.ok) throw new Error(j.erro || "Erro na IA (" + r.status + ").");
    return j;
  }

  function canvasDeBase64(b64, mime) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext("2d").drawImage(img, 0, 0);
        ok(c);
      };
      img.onerror = () => falha(new Error("A imagem da IA veio com defeito."));
      img.src = "data:" + (mime || "image/png") + ";base64," + b64;
    });
  }

  // Resposta da IA → canvas pronto (sem o fundo liso, quando houver).
  // Quanto da borda tem a mesma cor (0..1): perto de 1 = fundo liso.
  function bordaLisa(c) {
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const { width: w, height: h } = c;
    const d = ctx.getImageData(0, 0, w, h).data;
    const cor = FerramentasImagem.corDasBordas(c);
    if (!cor) return 1;
    let ok = 0, n = 0;
    const ver = (x, y) => {
      const i = (y * w + x) * 4;
      n++;
      if (Math.abs(d[i] - cor[0]) + Math.abs(d[i + 1] - cor[1]) + Math.abs(d[i + 2] - cor[2]) < 60) ok++;
    };
    for (let x = 0; x < w; x += 2) { ver(x, 0); ver(x, h - 1); }
    for (let y = 0; y < h; y += 2) { ver(0, y); ver(w - 1, y); }
    return n ? ok / n : 1;
  }

  // Resposta da IA → { canvas, aviso? } (sem o fundo liso e sem a sobra
  // transparente, quando a arte veio num fundo liso).
  async function resultado(j) {
    const c = await canvasDeBase64(j.imagem, j.mime);
    if (!j.fundoLiso) return { canvas: c };
    const lisa = bordaLisa(c);
    const sem = await FerramentasImagem.tirarFundo(c, { tol: 16, suave: 10, contiguo: true, cor: null });
    const l = FerramentasImagem.limitesVisiveis(sem);
    let out = sem;
    if (l.w > 4 && l.h > 4 && (l.w < sem.width - 2 || l.h < sem.height - 2)) {
      const m = 4;
      const x0 = Math.max(0, l.x - m), y0 = Math.max(0, l.y - m);
      const w = Math.min(sem.width - x0, l.w + 2 * m), h = Math.min(sem.height - y0, l.h + 2 * m);
      out = document.createElement("canvas");
      out.width = w; out.height = h;
      out.getContext("2d").drawImage(sem, x0, y0, w, h, 0, 0, w, h);
    }
    return { canvas: out, transparente: true, aviso: lisa < 0.6 ? "A IA não deixou o fundo liso: pode ter sobrado fundo. Use Refazer ou o Tirar fundo do editor." : "" };
  }

  // Proporção aceita pelo Gemini mais perto de largura ÷ altura.
  const PROPORCOES = [["1:1", 1], ["2:3", 2 / 3], ["3:2", 1.5], ["3:4", 0.75], ["4:3", 4 / 3], ["4:5", 0.8], ["5:4", 1.25], ["9:16", 9 / 16], ["16:9", 16 / 9], ["21:9", 21 / 9]];
  const proporcaoPerto = (r) => PROPORCOES.reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a))[0];

  const blobDe = (c) => new Promise((ok, falha) => c.toBlob((b) => (b ? ok(b) : falha(new Error("Imagem grande demais."))), "image/png"));
  async function arquivoDe(c, nome) {
    return new File([await blobDe(c)], slug(nome) + ".png", { type: "image/png" });
  }

  function baixar(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url; a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Foto escolhida → JPEG de no máximo 1600 px (o servidor aceita até ~4 MB).
  async function abrirBitmap(file) {
    try {
      return await createImageBitmap(file);
    } catch (e) {
      // Alguns formatos (HEIC no Safari) só abrem por <img>.
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        await new Promise((ok, falha) => { img.onload = ok; img.onerror = () => falha(e); img.src = url; });
        return img;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  }

  async function fotoParaEnviar(file) {
    const bmp = await abrirBitmap(file);
    const bw = bmp.naturalWidth || bmp.width, bh = bmp.naturalHeight || bmp.height;
    const k = Math.min(1, 1600 / Math.max(bw, bh));
    const c = document.createElement("canvas");
    c.width = Math.round(bw * k); c.height = Math.round(bh * k);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    // Cópia maior (até 3200 px) só para os recortes que vão para a IA.
    const kg = Math.min(1, 3200 / Math.max(bw, bh));
    let grande = c;
    if (kg > k) {
      grande = document.createElement("canvas");
      grande.width = Math.round(bw * kg); grande.height = Math.round(bh * kg);
      const g = grande.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, grande.width, grande.height);
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, grande.width, grande.height);
    }
    if (bmp.close) bmp.close();
    return { canvas: c, grande, b64: c.toDataURL("image/jpeg", 0.9).split(",")[1] };
  }

  // Saldo de créditos de IA da empresa (creditosIa/{org}); sem documento,
  // não mostra nada (sem limite).
  function mostrarSaldo(el, saldo) {
    if (!el) return;
    if (typeof saldo === "number") { el.textContent = "Créditos de IA da empresa: " + saldo; return; }
    try {
      const id = typeof MODO_ORGS !== "undefined" && MODO_ORGS ? ORG_ID : "raiz";
      db.collection("creditosIa").doc(id).get().then((d) => {
        const s = d.exists ? d.data().saldo : undefined;
        el.textContent = typeof s === "number" ? "Créditos de IA da empresa: " + s : "";
      }).catch(() => {});
    } catch (e) { /* sem banco (teste) */ }
  }

  function janela(titulo, ic, html) {
    const fundo = document.createElement("div");
    fundo.className = "ferr-img-fundo";
    fundo.innerHTML = `
      <div class="ferr-img ia-janela" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
        <header class="ferr-img-topo"><strong>${icone(ic)} ${esc(titulo)}</strong><span class="ferr-img-nome"></span>
          <button type="button" class="ferr-img-fechar" data-fechar aria-label="Fechar">${icone("x")}</button></header>
        ${html}
      </div>`;
    document.body.appendChild(fundo);
    const fechar = () => { document.removeEventListener("keydown", tecla, true); fundo.remove(); };
    const tecla = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); fechar(); } };
    document.addEventListener("keydown", tecla, true);
    fundo.querySelectorAll("[data-fechar]").forEach((b) => (b.onclick = fechar));
    return { el: fundo, fechar };
  }

  // Cartão de um resultado: prévia + Pôr na peça / Biblioteca / Baixar.
  // `extra`: { refazer() — botão Refazer; aviso — texto de alerta no cartão }.
  function cartao(nome, canvas, usar, extra) {
    const x = extra || {};
    const div = document.createElement("div");
    div.className = "ia-cartao";
    const img = document.createElement("img");
    img.src = canvas.toDataURL("image/png");
    img.alt = nome;
    div.innerHTML = `<div class="ia-cartao-img"></div><span class="ia-cartao-nome">${esc(nome)}</span>
      <span class="ia-cartao-meta">${canvas.width} × ${canvas.height} px · PNG${x.transparente ? " sem fundo" : ""}</span>
      ${x.aviso ? `<span class="ia-cartao-aviso">${esc(x.aviso)}</span>` : ""}
      <div class="ia-cartao-botoes">
        ${usar ? `<button type="button" class="botao-acento" data-usar>${icone("plus")} Pôr na peça</button>` : ""}
        <button type="button" class="secundario" data-baixar title="Baixar este elemento em PNG">${icone("download")} Baixar</button>
        ${x.refazer ? `<button type="button" class="secundario" data-refazer title="Pedir de novo à IA (gasta 1 crédito)">${icone("rotate-ccw")}</button>` : ""}</div>`;
    div.querySelector(".ia-cartao-img").appendChild(img);
    div.querySelector("[data-baixar]").onclick = async () => baixar(await arquivoDe(canvas, nome));
    if (x.refazer) div.querySelector("[data-refazer]").onclick = x.refazer;
    const bt = div.querySelector("[data-usar]");
    if (bt) bt.onclick = async () => { bt.disabled = true; try { await usar(await arquivoDe(canvas, nome)); } finally { bt.disabled = false; } };
    return div;
  }

  const AVISO_RESOLUCAO = "A IA entrega cerca de 1024 px: para imprimir grande, use Ampliar ou Vetorizar na imagem depois de pôr na peça.";

  // ---------------- Gerar ----------------
  // `usar(file)`: põe o PNG na peça (o editor envia ao Drive).
  function abrirGerador(usar) {
    const op = { estilo: "emblema", formato: "quadrado", semFundo: true };
    const j = janela("Gerar imagem com IA", "sparkles", `
      <div class="ferr-img-corpo">
        <div class="ia-resultados"><p class="ia-vazio">Descreva a imagem e toque em Gerar. Cada imagem gerada conta no limite do dia da empresa.</p></div>
        <div class="ferr-img-ajustes">
          <label class="ferr-campo">O que desenhar
            <textarea data-prompt rows="5" maxlength="2000" placeholder="Ex.: mascote de lobo bravo para o uniforme do time, olhando de frente"></textarea></label>
          <div class="ferr-campo">Estilo<div class="ferr-opcoes" data-grupo="estilo">${Object.keys(ESTILOS).map((k) =>
            `<button type="button" data-val="${k}" class="${k === op.estilo ? "ativo" : ""}">${ESTILOS[k]}</button>`).join("")}</div></div>
          <div class="ferr-campo">Formato<div class="ferr-opcoes" data-grupo="formato">${Object.keys(FORMATOS).map((k) =>
            `<button type="button" data-val="${k}" class="${k === op.formato ? "ativo" : ""}">${FORMATOS[k]}</button>`).join("")}</div></div>
          <label class="interruptor"><input type="checkbox" data-sem-fundo checked /> <span>Figura sem fundo (desligue para uma arte inteira, como um fundo de camiseta)</span></label>
          <button type="button" class="botao-acento" data-gerar>${icone("sparkles")} Gerar</button>
          <p class="ia-msg" aria-live="polite"></p>
          <p class="ia-saldo"></p>
          <p class="pix-ajuda">${AVISO_RESOLUCAO}</p>
        </div>
      </div>`);
    const $ = (s) => j.el.querySelector(s);
    j.el.querySelectorAll("[data-grupo]").forEach((g) => g.querySelectorAll("[data-val]").forEach((b) => {
      b.onclick = () => { g.querySelectorAll("[data-val]").forEach((x) => x.classList.toggle("ativo", x === b)); op[g.dataset.grupo] = b.dataset.val; };
    }));
    const msg = $(".ia-msg"), lista = $(".ia-resultados"), btGerar = $("[data-gerar]"), txt = $("[data-prompt]"), saldo = $(".ia-saldo");
    mostrarSaldo(saldo);
    txt.focus();
    btGerar.onclick = async () => {
      const prompt = txt.value.trim();
      if (!prompt) { msg.textContent = "Descreva a imagem."; txt.focus(); return; }
      btGerar.disabled = true;
      msg.textContent = "Gerando… (pode levar até um minuto)";
      try {
        const r = await chamar({ acao: "gerar", prompt, estilo: op.estilo, formato: op.formato, semFundo: $("[data-sem-fundo]").checked });
        if (typeof r.saldo === "number") mostrarSaldo(saldo, r.saldo);
        const res = await resultado(r);
        const vazio = lista.querySelector(".ia-vazio");
        if (vazio) vazio.remove();
        lista.prepend(cartao(prompt.slice(0, 40), res.canvas, usar ? async (f) => { j.fechar(); await usar(f); } : null, { aviso: res.aviso, transparente: res.transparente }));
        msg.textContent = "";
      } catch (e) {
        console.error(e);
        msg.textContent = e.message || "Não foi possível gerar.";
      } finally {
        btGerar.disabled = false;
      }
    };
  }

  // ---------------- Extrair ----------------
  const PECAS = { frente: "Frente", costas: "Costas", mangaEsq: "Manga esq.", mangaDir: "Manga dir.", gola: "Gola" };

  // `usar(file)`: põe um PNG na peça aberta. `aplicar(itens)`: põe vários nas
  // peças certas, já posicionados — itens [{ file, peca, rel: {x, y, w, h}
  // (frações do lado da camiseta na foto), fundo }].
  function abrirExtrator(usar, aplicar) {
    let foto = null;       // { canvas, b64, nome }
    let elementos = [];    // [{ nome, tipo, descricao, caixa, peca, marcado }]
    let lados = {};        // peça → caixa do lado da camiseta na foto
    const prontos = [];    // [{ nome, canvas }]
    const extraidos = {};  // índice do elemento → { nome, canvas }
    const j = janela("Extrair artes de uma foto (IA)", "scan", `
      <div class="ferr-img-corpo">
        <div class="ia-resultados"><p class="ia-vazio">Escolha a foto de uma peça pronta (camiseta, uniforme, caneca…) — ou solte/cole a foto aqui. A IA lista os elementos da arte e recria cada um que você marcar como arquivo separado.</p></div>
        <div class="ferr-img-ajustes">
          <button type="button" class="secundario" data-foto>${icone("image")} Escolher a foto</button>
          <div class="ia-foto oculto"></div>
          <button type="button" class="botao-acento oculto" data-analisar>${icone("scan")} Ver os elementos</button>
          <div class="ia-elementos"></div>
          <button type="button" class="botao-acento oculto" data-extrair>${icone("sparkles")} Extrair os marcados</button>
          <button type="button" class="botao-acento oculto" data-aplicar-moldes title="Põe cada elemento extraído na peça dele, na posição da foto">${icone("shirt")} Aplicar nos moldes</button>
          <button type="button" class="secundario oculto" data-zip>${icone("download")} Baixar os extraídos (ZIP)</button>
          <p class="ia-msg" aria-live="polite"></p>
          <p class="ia-saldo"></p>
          <p class="pix-ajuda">Ver os elementos não conta no limite; cada elemento extraído conta uma imagem. A IA recria o desenho a partir da foto: confira os detalhes antes de imprimir. ${AVISO_RESOLUCAO}</p>
        </div>
      </div>`);
    const $ = (s) => j.el.querySelector(s);
    const msg = $(".ia-msg"), lista = $(".ia-resultados"), caixaEl = $(".ia-elementos"), saldo = $(".ia-saldo");
    mostrarSaldo(saldo);
    const btAnalisar = $("[data-analisar]"), btExtrair = $("[data-extrair]"), btZip = $("[data-zip]"), btAplicar = $("[data-aplicar-moldes]");

    // Pedaço da foto onde a IA viu o elemento (prévia grátis, antes de extrair).
    // `caixaUsada`: outra caixa (o lado inteiro, para um fundo); `fonte`: a
    // foto grande (para a IA) ou a pequena (prévia).
    const recorteDe = (e, lado, caixaUsada, grande) => {
      const c0 = grande && foto.grande ? foto.grande : foto.canvas;
      const cx = caixaUsada || e.caixa || [0, 0, 1000, 1000];
      const folga = 0.04;
      let y0 = cx[0] / 1000, x0 = cx[1] / 1000, y1 = cx[2] / 1000, x1 = cx[3] / 1000;
      const fy = (y1 - y0) * folga, fx = (x1 - x0) * folga;
      y0 = Math.max(0, y0 - fy); x0 = Math.max(0, x0 - fx); y1 = Math.min(1, y1 + fy); x1 = Math.min(1, x1 + fx);
      const sx = x0 * c0.width, sy = y0 * c0.height, sw = Math.max(1, (x1 - x0) * c0.width), sh = Math.max(1, (y1 - y0) * c0.height);
      const k = Math.min(1, (lado || 360) / Math.max(sw, sh));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
      const ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(c0, sx, sy, sw, sh, 0, 0, c.width, c.height);
      return c;
    };

    const realcar = (i, sim) => {
      lista.querySelectorAll(`[data-c="${i}"]`).forEach((b) => b.classList.toggle("ativa", sim));
      lista.querySelectorAll(`[data-p="${i}"]`).forEach((b) => b.classList.toggle("ativa", sim));
      caixaEl.querySelectorAll(`[data-linha="${i}"]`).forEach((b) => b.classList.toggle("ativa", sim));
    };

    // Lado esquerdo: a foto com as caixas numeradas e um cartão por elemento
    // (o recorte da foto até extrair; depois, o resultado da IA).
    const desenharPrevias = () => {
      lista.innerHTML = "";
      if (!foto || !elementos.length) {
        lista.innerHTML = `<p class="ia-vazio">${prontos.length ? "" : "Escolha a foto de uma peça pronta (camiseta, uniforme, caneca…) — ou solte/cole a foto aqui. A IA lista os elementos da arte e recria cada um que você marcar como arquivo separado."}</p>`;
        return;
      }
      const mapa = document.createElement("div");
      mapa.className = "ia-mapa";
      const quadro = document.createElement("div");
      quadro.className = "ia-mapa-quadro";
      const img = document.createElement("img");
      img.src = foto.url;
      img.alt = "Foto";
      quadro.appendChild(img);
      elementos.forEach((e, i) => {
        if (!e.caixa) return;
        const b = document.createElement("div");
        b.className = "ia-caixa" + (e.marcado ? "" : " desmarcada");
        b.dataset.c = i;
        b.style.top = e.caixa[0] / 10 + "%";
        b.style.left = e.caixa[1] / 10 + "%";
        b.style.height = (e.caixa[2] - e.caixa[0]) / 10 + "%";
        b.style.width = (e.caixa[3] - e.caixa[1]) / 10 + "%";
        b.innerHTML = `<span>${i + 1}</span>`;
        b.title = e.nome;
        b.onmouseenter = () => realcar(i, true);
        b.onmouseleave = () => realcar(i, false);
        quadro.appendChild(b);
      });
      mapa.appendChild(quadro);
      lista.appendChild(mapa);
      elementos.forEach((e, i) => {
        let d;
        if (extraidos[i]) {
          d = cartao(extraidos[i].nome, extraidos[i].canvas, usar, {
            aviso: extraidos[i].aviso, transparente: extraidos[i].transparente,
            refazer: () => { if (extraindo) return; if (confirm(`Pedir "${e.nome}" de novo à IA? Gasta 1 crédito.`)) { delete extraidos[i]; extrairLista([i]); } }
          });
          d.querySelector(".ia-cartao-nome").insertAdjacentHTML("afterbegin", `<b class="ia-num">${i + 1}</b> `);
        } else {
          d = document.createElement("div");
          d.className = "ia-cartao ia-previa" + (e.marcado ? "" : " desmarcada");
          d.innerHTML = `<div class="ia-cartao-img" title="${e.marcado ? "Marcado para extrair (toque para desmarcar)" : "Toque para marcar"}"></div>
            <span class="ia-cartao-nome"><b class="ia-num">${i + 1}</b> ${esc(e.nome)}</span>
            <span class="ia-cartao-meta">${esc(TIPOS[e.tipo] || "Outro")} · ${e.caixa ? "só a posição na foto — ainda não extraído" : "sem posição na foto"}</span>
            <div class="ia-cartao-botoes"><button type="button" class="secundario" data-um>${icone("sparkles")} Extrair este</button></div>`;
          d.querySelector(".ia-cartao-img").appendChild(recorteDe(e));
          d.querySelector(".ia-cartao-img").insertAdjacentHTML("beforeend", '<span class="ia-selo-foto">Foto original</span>');
          d.querySelector(".ia-cartao-img").onclick = () => { e.marcado = !e.marcado; desenharElementos(); };
          d.querySelector("[data-um]").onclick = () => extrairLista([i]);
        }
        const sel = document.createElement("select");
        sel.className = "ia-peca";
        sel.title = "Em que peça do molde este elemento vai";
        sel.innerHTML = `<option value="">Sem peça</option>` + Object.keys(PECAS).map((k) => `<option value="${k}"${k === e.peca ? " selected" : ""}>${PECAS[k]}</option>`).join("");
        sel.onchange = () => { e.peca = sel.value; };
        d.querySelector(".ia-cartao-nome").after(sel);
        d.dataset.p = i;
        d.onmouseenter = () => realcar(i, true);
        d.onmouseleave = () => realcar(i, false);
        lista.appendChild(d);
      });
    };

    // "Aplicar nos moldes" aparece logo depois da análise: se faltar extrair
    // algum marcado, extrai antes de aplicar.
    const faltaExtrair = () => elementos.map((e, i) => (e.marcado && !extraidos[i] ? i : -1)).filter((i) => i >= 0);
    const atualizarBotaoAplicar = () => {
      if (!btAplicar) return;
      const n = faltaExtrair().length;
      btAplicar.innerHTML = `${icone("shirt")} ${n ? `Extrair ${n} e aplicar nos moldes` : "Aplicar nos moldes"}`;
    };

    const desenharElementos = () => {
      caixaEl.innerHTML = elementos.length ? elementos.map((e, i) => `
        <div class="ia-elemento" data-linha="${i}">
          <b class="ia-num">${i + 1}</b>
          <input type="checkbox" data-i="${i}" ${e.marcado ? "checked" : ""} aria-label="Extrair ${esc(e.nome)}" />
          <input type="text" data-nome="${i}" value="${esc(e.nome)}" maxlength="60" />
          <select data-tipo="${i}">${Object.keys(TIPOS).map((k) => `<option value="${k}"${k === e.tipo ? " selected" : ""}>${TIPOS[k]}</option>`).join("")}</select>
        </div>`).join("") : "";
      caixaEl.querySelectorAll("[data-i]").forEach((c) => (c.onchange = () => { elementos[c.dataset.i].marcado = c.checked; atualizarBotaoAplicar(); desenharPrevias(); }));
      caixaEl.querySelectorAll("[data-nome]").forEach((c) => (c.oninput = () => {
        elementos[c.dataset.nome].nome = c.value;
        const n = lista.querySelector(`.ia-previa[data-p="${c.dataset.nome}"] .ia-cartao-nome`);
        if (n) n.innerHTML = `<b class="ia-num">${Number(c.dataset.nome) + 1}</b> ${esc(c.value)}`;
      }));
      caixaEl.querySelectorAll("[data-tipo]").forEach((c) => (c.onchange = () => { elementos[c.dataset.tipo].tipo = c.value; desenharPrevias(); }));
      caixaEl.querySelectorAll("[data-linha]").forEach((l) => {
        l.onmouseenter = () => realcar(l.dataset.linha, true);
        l.onmouseleave = () => realcar(l.dataset.linha, false);
      });
      btExtrair.classList.toggle("oculto", !elementos.length);
      if (aplicar) btAplicar.classList.toggle("oculto", !elementos.length);
      atualizarBotaoAplicar();
      desenharPrevias();
    };

    const receberFoto = async (f) => {
      if (!f) return;
      msg.textContent = "Abrindo a foto…";
      try {
        const p = await fotoParaEnviar(f);
        foto = { ...p, url: p.canvas.toDataURL("image/jpeg", 0.85), nome: (f.name || "foto").replace(/\.[^.]+$/, "") };
        Object.keys(extraidos).forEach((k) => delete extraidos[k]);
        const box = $(".ia-foto");
        box.innerHTML = "";
        const img = document.createElement("img");
        img.src = p.canvas.toDataURL("image/jpeg", 0.8);
        box.appendChild(img);
        box.classList.remove("oculto");
        btAnalisar.classList.remove("oculto");
        elementos = [];
        desenharElementos();
        msg.textContent = "Agora toque em Ver os elementos.";
      } catch (e) {
        console.error(e);
        msg.textContent = /heic|heif/i.test((f.type || "") + (f.name || ""))
          ? "Este navegador não abre fotos HEIC (iPhone). Salve a foto como JPG ou PNG e tente de novo."
          : "Não foi possível abrir esta foto. Use JPG, PNG ou WEBP.";
      }
    };
    $("[data-foto]").onclick = async () => receberFoto(await escolherArquivos("image/*,.jpg,.jpeg,.png,.webp,.heic"));
    // Também dá para soltar a foto na janela ou colar (Ctrl+V).
    j.el.addEventListener("dragover", (ev) => { ev.preventDefault(); });
    j.el.addEventListener("drop", (ev) => {
      ev.preventDefault();
      const f = [...((ev.dataTransfer && ev.dataTransfer.files) || [])].find((x) => /^image\//.test(x.type) || /\.(jpe?g|png|webp|heic)$/i.test(x.name));
      if (f) receberFoto(f);
    });
    const colar = (ev) => {
      if (!j.el.isConnected) { document.removeEventListener("paste", colar); return; }
      const f = [...((ev.clipboardData && ev.clipboardData.files) || [])].find((x) => /^image\//.test(x.type));
      if (f) { ev.preventDefault(); receberFoto(f); }
    };
    document.addEventListener("paste", colar);

    btAnalisar.onclick = async () => {
      if (!foto) return;
      btAnalisar.disabled = true;
      msg.textContent = "Olhando a foto…";
      try {
        const r = await chamar({ acao: "analisar", imagem: foto.b64 });
        elementos = (r.elementos || []).map((e) => ({ ...e, marcado: true }));
        lados = r.lados || {};
        Object.keys(extraidos).forEach((k) => delete extraidos[k]);
        desenharElementos();
        msg.textContent = elementos.length ? (r.peca ? r.peca + " · " : "") + elementos.length + " elementos. Confira na prévia à esquerda e desmarque o que não quiser." : "A IA não achou elementos nesta foto.";
      } catch (e) {
        console.error(e);
        msg.textContent = e.message || "Não foi possível analisar.";
      } finally {
        btAnalisar.disabled = false;
      }
    };

    // Extrai os elementos dos índices `indices`, um de cada vez.
    let extraindo = false;
    const extrairLista = async (indices) => {
      if (extraindo || !foto) return;
      const fila = indices.filter((i) => elementos[i] && elementos[i].nome.trim());
      if (!fila.length) { msg.textContent = "Marque pelo menos um elemento."; return; }
      extraindo = true;
      btExtrair.disabled = true;
      btAnalisar.disabled = true;
      if (btAplicar) btAplicar.disabled = true;
      let falhas = 0;
      for (let n = 0; n < fila.length; n++) {
        const i = fila[n], e = elementos[i];
        msg.textContent = `Extraindo ${n + 1} de ${fila.length}: ${e.nome}…`;
        const cartaoAtual = lista.querySelector(`.ia-previa[data-p="${i}"]`);
        if (cartaoAtual) cartaoAtual.classList.add("extraindo");
        try {
          // Fundo: o lado inteiro da camiseta; outro elemento: a caixa dele.
          const ehFundo = e.tipo === "fundo";
          const area = (ehFundo && lados[e.peca]) || e.caixa;
          const recC = area ? recorteDe(e, 1536, area, true) : null;
          const rec = recC ? recC.toDataURL("image/jpeg", 0.92).split(",")[1] : undefined;
          const formato = recC ? proporcaoPerto(recC.width / recC.height) : undefined;
          const outros = ehFundo ? elementos.filter((o) => o !== e && o.tipo !== "fundo" && (!e.peca || o.peca === e.peca)).map((o) => o.nome) : undefined;
          const r = await chamar({ acao: "extrair", imagem: foto.b64, recorte: rec, formato, outros, elemento: { nome: e.nome, tipo: e.tipo, descricao: e.descricao, caixa: area } });
          if (typeof r.saldo === "number") mostrarSaldo(saldo, r.saldo);
          const res = await resultado(r);
          const nome = (foto.nome ? foto.nome + " - " : "") + e.nome;
          prontos.push({ nome, canvas: res.canvas });
          extraidos[i] = { nome, canvas: res.canvas, aviso: res.aviso, transparente: res.transparente };
          desenharPrevias();
          atualizarBotaoAplicar();
          btZip.classList.remove("oculto");
        } catch (err) {
          console.error(err);
          falhas++;
          if (cartaoAtual) cartaoAtual.classList.remove("extraindo");
          msg.textContent = e.nome + ": " + (err.message || "falhou");
          if (/limite|créditos|chave|servidor|login|equipe/i.test(err.message || "")) break;
        }
      }
      if (!falhas) msg.textContent = aplicar ? "Pronto. Confira a peça de cada um e toque em Aplicar nos moldes (ou ponha um por um)." : "Pronto. Use Pôr na peça em cada um, ou baixe todos.";
      extraindo = false;
      if (btAplicar) btAplicar.disabled = false;
      btExtrair.disabled = false;
      btAnalisar.disabled = false;
    };
    btExtrair.onclick = () => extrairLista(elementos.map((e, i) => (e.marcado && !extraidos[i] ? i : -1)).filter((i) => i >= 0));

    // Posição do elemento dentro do lado da camiseta (frações), pela foto.
    const posicaoNoLado = (e) => {
      const l = lados[e.peca], c = e.caixa;
      if (!l || !c) return null;
      const lh = l[2] - l[0], lw = l[3] - l[1];
      const lim = (v) => Math.max(-0.2, Math.min(1.2, v));
      return { x: lim((c[1] - l[1]) / lw), y: lim((c[0] - l[0]) / lh), w: Math.min(1.4, (c[3] - c[1]) / lw), h: Math.min(1.4, (c[2] - c[0]) / lh) };
    };
    btAplicar.onclick = async () => {
      const falta = faltaExtrair();
      if (falta.length) {
        if (!confirm(`Extrair ${falta.length} elemento(s) marcados (gasta ${falta.length} crédito(s)) e depois aplicar nos moldes?`)) return;
        await extrairLista(falta);
        if (faltaExtrair().length) return; // algum falhou: a mensagem já diz qual
      }
      const itens = [];
      const semPeca = [];
      for (const i of Object.keys(extraidos)) {
        const e = elementos[i];
        if (!e || !e.peca) { if (e) semPeca.push(e.nome); continue; }
        itens.push({ file: await arquivoDe(extraidos[i].canvas, extraidos[i].nome), peca: e.peca, rel: posicaoNoLado(e), fundo: e.tipo === "fundo", nome: e.nome });
      }
      if (!itens.length) { msg.textContent = "Escolha a peça de cada elemento (Frente, Costas…) no cartão dele."; return; }
      if (semPeca.length && !confirm(`Sem peça escolhida (ficam de fora): ${semPeca.join(", ")}. Aplicar os outros?`)) return;
      btAplicar.disabled = true;
      try {
        j.fechar();
        await aplicar(itens);
      } finally {
        btAplicar.disabled = false;
      }
    };

    btZip.onclick = async () => {
      const lista2 = Object.keys(extraidos).map((k) => extraidos[k]);
      if (!lista2.length) return;
      btZip.disabled = true;
      try {
        const JSZip = await carregarLib("JSZip");
        const zip = new JSZip();
        const usados = {};
        for (const p of lista2) {
          let n = slug(p.nome);
          usados[n] = (usados[n] || 0) + 1;
          if (usados[n] > 1) n += "-" + usados[n];
          zip.file(n + ".png", await blobDe(p.canvas));
        }
        baixar(new File([await zip.generateAsync({ type: "blob" })], slug((foto && foto.nome) || "elementos") + "-elementos.zip", { type: "application/zip" }));
      } catch (e) {
        msg.textContent = e.message || "Não foi possível montar o ZIP.";
      } finally {
        btZip.disabled = false;
      }
    };
  }

  return { abrirGerador, abrirExtrator, chamar };
})();
