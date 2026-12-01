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
    const base = urlBackend();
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
  async function resultado(j) {
    const c = await canvasDeBase64(j.imagem, j.mime);
    if (!j.fundoLiso) return c;
    return FerramentasImagem.tirarFundo(c, { tol: 16, suave: 10, contiguo: true, cor: null });
  }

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
    if (bmp.close) bmp.close();
    return { canvas: c, b64: c.toDataURL("image/jpeg", 0.9).split(",")[1] };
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
  function cartao(nome, canvas, usar) {
    const div = document.createElement("div");
    div.className = "ia-cartao";
    const img = document.createElement("img");
    img.src = canvas.toDataURL("image/png");
    img.alt = nome;
    div.innerHTML = `<div class="ia-cartao-img"></div><span class="ia-cartao-nome">${esc(nome)}</span>
      <span class="ia-cartao-meta">${canvas.width} × ${canvas.height} px</span>
      <div class="ia-cartao-botoes">
        ${usar ? `<button type="button" class="botao-acento" data-usar>${icone("plus")} Pôr na peça</button>` : ""}
        <button type="button" class="secundario" data-baixar title="Baixar PNG">${icone("download")}</button></div>`;
    div.querySelector(".ia-cartao-img").appendChild(img);
    div.querySelector("[data-baixar]").onclick = async () => baixar(await arquivoDe(canvas, nome));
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
        const c = await resultado(r);
        const vazio = lista.querySelector(".ia-vazio");
        if (vazio) vazio.remove();
        lista.prepend(cartao(prompt.slice(0, 40), c, usar ? async (f) => { j.fechar(); await usar(f); } : null));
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
  function abrirExtrator(usar) {
    let foto = null;       // { canvas, b64, nome }
    let elementos = [];    // [{ nome, tipo, descricao, marcado }]
    const prontos = [];    // [{ nome, canvas }]
    const j = janela("Extrair artes de uma foto (IA)", "scan", `
      <div class="ferr-img-corpo">
        <div class="ia-resultados"><p class="ia-vazio">Escolha a foto de uma peça pronta (camiseta, uniforme, caneca…) — ou solte/cole a foto aqui. A IA lista os elementos da arte e recria cada um que você marcar como arquivo separado.</p></div>
        <div class="ferr-img-ajustes">
          <button type="button" class="secundario" data-foto>${icone("image")} Escolher a foto</button>
          <div class="ia-foto oculto"></div>
          <button type="button" class="botao-acento oculto" data-analisar>${icone("scan")} Ver os elementos</button>
          <div class="ia-elementos"></div>
          <button type="button" class="botao-acento oculto" data-extrair>${icone("sparkles")} Extrair os marcados</button>
          <button type="button" class="secundario oculto" data-zip>${icone("download")} Baixar todos (ZIP)</button>
          <p class="ia-msg" aria-live="polite"></p>
          <p class="ia-saldo"></p>
          <p class="pix-ajuda">Ver os elementos não conta no limite; cada elemento extraído conta uma imagem. A IA recria o desenho a partir da foto: confira os detalhes antes de imprimir. ${AVISO_RESOLUCAO}</p>
        </div>
      </div>`);
    const $ = (s) => j.el.querySelector(s);
    const msg = $(".ia-msg"), lista = $(".ia-resultados"), caixaEl = $(".ia-elementos"), saldo = $(".ia-saldo");
    mostrarSaldo(saldo);
    const btAnalisar = $("[data-analisar]"), btExtrair = $("[data-extrair]"), btZip = $("[data-zip]");

    const desenharElementos = () => {
      caixaEl.innerHTML = elementos.length ? elementos.map((e, i) => `
        <div class="ia-elemento">
          <input type="checkbox" data-i="${i}" ${e.marcado ? "checked" : ""} aria-label="Extrair ${esc(e.nome)}" />
          <input type="text" data-nome="${i}" value="${esc(e.nome)}" maxlength="60" />
          <select data-tipo="${i}">${Object.keys(TIPOS).map((k) => `<option value="${k}"${k === e.tipo ? " selected" : ""}>${TIPOS[k]}</option>`).join("")}</select>
        </div>`).join("") : "";
      caixaEl.querySelectorAll("[data-i]").forEach((c) => (c.onchange = () => { elementos[c.dataset.i].marcado = c.checked; }));
      caixaEl.querySelectorAll("[data-nome]").forEach((c) => (c.oninput = () => { elementos[c.dataset.nome].nome = c.value; }));
      caixaEl.querySelectorAll("[data-tipo]").forEach((c) => (c.onchange = () => { elementos[c.dataset.tipo].tipo = c.value; }));
      btExtrair.classList.toggle("oculto", !elementos.length);
    };

    const receberFoto = async (f) => {
      if (!f) return;
      msg.textContent = "Abrindo a foto…";
      try {
        const p = await fotoParaEnviar(f);
        foto = { ...p, nome: (f.name || "foto").replace(/\.[^.]+$/, "") };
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
        desenharElementos();
        msg.textContent = elementos.length ? (r.peca ? r.peca + " · " : "") + elementos.length + " elementos. Desmarque o que não quiser." : "A IA não achou elementos nesta foto.";
      } catch (e) {
        console.error(e);
        msg.textContent = e.message || "Não foi possível analisar.";
      } finally {
        btAnalisar.disabled = false;
      }
    };

    btExtrair.onclick = async () => {
      const marcados = elementos.filter((e) => e.marcado && e.nome.trim());
      if (!marcados.length) { msg.textContent = "Marque pelo menos um elemento."; return; }
      btExtrair.disabled = true;
      btAnalisar.disabled = true;
      const vazio = lista.querySelector(".ia-vazio");
      if (vazio) vazio.remove();
      let falhas = 0;
      for (let i = 0; i < marcados.length; i++) {
        const e = marcados[i];
        msg.textContent = `Extraindo ${i + 1} de ${marcados.length}: ${e.nome}…`;
        try {
          const r = await chamar({ acao: "extrair", imagem: foto.b64, elemento: { nome: e.nome, tipo: e.tipo, descricao: e.descricao } });
          if (typeof r.saldo === "number") mostrarSaldo(saldo, r.saldo);
          const c = await resultado(r);
          const nome = (foto.nome ? foto.nome + " - " : "") + e.nome;
          prontos.push({ nome, canvas: c });
          lista.appendChild(cartao(nome, c, usar));
          btZip.classList.remove("oculto");
        } catch (err) {
          console.error(err);
          falhas++;
          msg.textContent = e.nome + ": " + (err.message || "falhou");
          if (/limite|créditos|chave|servidor|login|equipe/i.test(err.message || "")) break;
        }
      }
      if (!falhas) msg.textContent = "Pronto. Use Pôr na peça em cada um, ou baixe todos.";
      btExtrair.disabled = false;
      btAnalisar.disabled = false;
    };

    btZip.onclick = async () => {
      if (!prontos.length) return;
      btZip.disabled = true;
      try {
        const JSZip = await carregarLib("JSZip");
        const zip = new JSZip();
        const usados = {};
        for (const p of prontos) {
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
