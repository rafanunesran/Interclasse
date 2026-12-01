// ============================================================
// BIBLIOTECA DE ARTES DA EMPRESA (fundos, logos, figuras, textos)
// ============================================================
// Imagens já enviadas ao Drive (PNG, TIFF ou EPS de um elemento do editor)
// guardadas para usar de novo em outros times: no painel de uma imagem,
// "Guardar na biblioteca"; na barra do editor, o botão Biblioteca põe uma
// delas na peça. Os arquivos não são copiados: o item guarda a mesma
// referência do Drive (`arquivo`) que o elemento usa.
//
// Firestore: colOrg("biblioteca")/{id} = { nome, categoria, arquivo,
// criadoEm, criadoPor }. Só a equipe de produção lê e grava (regras).

const Biblioteca = (function () {
  const CATEGORIAS = { fundo: "Fundos", logo: "Logos", figura: "Figuras", texto: "Textos", outro: "Outros" };
  const SINGULAR = { fundo: "Fundo", logo: "Logo", figura: "Figura", texto: "Texto", outro: "Outro" };

  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const col = () => colOrg("biblioteca");

  async function listar() {
    const snap = await col().orderBy("criadoEm", "desc").limit(1000).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  // Janela escura simples (mesmo visual das ferramentas de imagem).
  function janela(titulo, ic, html, largura) {
    const fundo = document.createElement("div");
    fundo.className = "ferr-img-fundo";
    fundo.innerHTML = `
      <div class="ferr-img bib-janela" role="dialog" aria-modal="true" aria-label="${esc(titulo)}" style="${largura ? `width:min(${largura}px,100%);height:auto;max-height:100%` : ""}">
        <header class="ferr-img-topo"><strong>${icone(ic)} ${esc(titulo)}</strong><span class="ferr-img-nome"></span>
          <button type="button" class="ferr-img-fechar" data-fechar aria-label="Fechar">${icone("x")}</button></header>
        ${html}
      </div>`;
    document.body.appendChild(fundo);
    let aoFechar = null;
    const fechar = () => {
      document.removeEventListener("keydown", tecla, true);
      fundo.remove();
      if (aoFechar) aoFechar();
    };
    const tecla = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); fechar(); } };
    document.addEventListener("keydown", tecla, true);
    fundo.addEventListener("pointerdown", (ev) => { if (ev.target === fundo) fechar(); });
    fundo.querySelectorAll("[data-fechar]").forEach((b) => (b.onclick = fechar));
    return { el: fundo, fechar, aoFechar: (f) => { aoFechar = f; } };
  }

  // Pergunta o nome e a categoria e grava. Resolve true se guardou.
  function guardar(arquivo, nomeSugerido) {
    return new Promise((resolve) => {
      if (!arquivo || (!arquivo.partes && !arquivo.previaUrl)) { alert("Esta imagem ainda não foi enviada."); resolve(false); return; }
      const nome = String(nomeSugerido || arquivo.nomeArquivo || "Imagem").replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
      const j = janela("Guardar na biblioteca", "bookmark-plus", `
        <form class="bib-form">
          ${arquivo.previaUrl ? `<div class="bib-form-previa"><img src="${esc(arquivo.previaUrl)}" alt="" /></div>` : ""}
          <label class="ferr-campo">Nome<input type="text" name="nome" maxlength="80" required value="${esc(nome)}" /></label>
          <label class="ferr-campo">Categoria<select name="categoria">${Object.keys(SINGULAR).map((k) =>
            `<option value="${k}"${k === "figura" ? " selected" : ""}>${SINGULAR[k]}</option>`).join("")}</select></label>
          <p class="pix-ajuda">Fica disponível para toda a equipe, no botão Biblioteca da barra do editor. O arquivo é o mesmo do Drive (não é copiado).</p>
          <p class="bib-erro"></p>
          <footer class="ferr-img-rodape"><span class="ferr-img-info"></span>
            <button type="button" class="secundario" data-fechar>Cancelar</button>
            <button type="submit" class="botao-acento">Guardar</button></footer>
        </form>`, 460);
      let ok = false;
      j.aoFechar(() => resolve(ok));
      j.el.querySelectorAll("[data-fechar]").forEach((b) => (b.onclick = j.fechar));
      const form = j.el.querySelector("form");
      form.nome.focus();
      form.nome.select();
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const bt = form.querySelector("[type=submit]");
        bt.disabled = true;
        try {
          const a = JSON.parse(JSON.stringify(arquivo));
          delete a.original;
          const u = firebase.auth().currentUser;
          await col().add({
            nome: form.nome.value.trim() || "Imagem",
            categoria: CATEGORIAS[form.categoria.value] ? form.categoria.value : "outro",
            arquivo: a,
            criadoEm: firebase.firestore.FieldValue.serverTimestamp(),
            criadoPor: (u && u.email) || ""
          });
          ok = true;
          j.fechar();
        } catch (e) {
          console.error(e);
          form.querySelector(".bib-erro").textContent = /permission/i.test(e.code || e.message || "")
            ? "Sem permissão para gravar na biblioteca (as regras do Firestore precisam ser publicadas)."
            : e.message || "Não foi possível guardar.";
          bt.disabled = false;
        }
      };
    });
  }

  // Abre a biblioteca para escolher um item. Resolve o `arquivo` dele ou null.
  function escolher() {
    return new Promise((resolve) => {
      let escolhido = null;
      const j = janela("Biblioteca", "library", `
        <div class="bib-barra">
          <div class="ferr-opcoes" data-cat><button type="button" data-val="" class="ativo">Tudo</button>${Object.keys(CATEGORIAS).map((k) =>
            `<button type="button" data-val="${k}">${CATEGORIAS[k]}</button>`).join("")}</div>
          <input type="search" placeholder="Buscar pelo nome" data-busca />
        </div>
        <div class="bib-grade"><p class="bib-vazio">Carregando…</p></div>
        <footer class="ferr-img-rodape"><span class="ferr-img-info">Clique numa arte para pôr na peça. Para guardar uma, selecione a imagem no desenho e use "Guardar na biblioteca".</span>
          <button type="button" class="secundario" data-fechar>Fechar</button></footer>`);
      j.aoFechar(() => resolve(escolhido));
      const grade = j.el.querySelector(".bib-grade");
      const busca = j.el.querySelector("[data-busca]");
      let itens = [];
      let cat = "";
      const desenhar = () => {
        const termo = (busca.value || "").trim().toLowerCase();
        const lista = itens.filter((i) => (!cat || i.categoria === cat) && (!termo || String(i.nome || "").toLowerCase().includes(termo)));
        if (!lista.length) {
          grade.innerHTML = `<p class="bib-vazio">${itens.length ? "Nada encontrado." : "A biblioteca está vazia. Selecione uma imagem no desenho e use \"Guardar na biblioteca\"."}</p>`;
          return;
        }
        grade.innerHTML = lista.map((i) => `
          <div class="bib-item" data-id="${esc(i.id)}" tabindex="0" role="button" title="Pôr na peça">
            <div class="bib-miniatura">${i.arquivo && i.arquivo.previaUrl ? `<img src="${esc(i.arquivo.previaUrl)}" alt="" loading="lazy" />` : icone("image")}</div>
            <span class="bib-nome">${esc(i.nome)}</span>
            <span class="bib-meta">${esc(SINGULAR[i.categoria] || "Outro")} · ${esc(((i.arquivo && i.arquivo.formato) || "").toUpperCase())}</span>
            <button type="button" class="bib-apagar" data-apagar title="Tirar da biblioteca (o arquivo continua no Drive e nos desenhos)" aria-label="Tirar da biblioteca">${icone("trash-2")}</button>
          </div>`).join("");
      };
      j.el.querySelectorAll("[data-cat] [data-val]").forEach((b) => {
        b.onclick = () => {
          cat = b.dataset.val;
          j.el.querySelectorAll("[data-cat] [data-val]").forEach((x) => x.classList.toggle("ativo", x === b));
          desenhar();
        };
      });
      busca.oninput = desenhar;
      grade.addEventListener("click", async (ev) => {
        const item = ev.target.closest(".bib-item");
        if (!item) return;
        const i = itens.find((x) => x.id === item.dataset.id);
        if (!i) return;
        if (ev.target.closest("[data-apagar]")) {
          if (!confirm(`Tirar "${i.nome}" da biblioteca? Os desenhos que já usam a arte não mudam.`)) return;
          try {
            await col().doc(i.id).delete();
            itens = itens.filter((x) => x !== i);
            desenhar();
          } catch (e) {
            alert(e.message || "Não foi possível tirar da biblioteca.");
          }
          return;
        }
        escolhido = i.arquivo;
        j.fechar();
      });
      grade.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && ev.target.classList.contains("bib-item")) ev.target.click();
      });
      listar().then((l) => { itens = l; desenhar(); }).catch((e) => {
        console.error(e);
        grade.innerHTML = `<p class="bib-vazio">${/permission/i.test(e.code || e.message || "")
          ? "Sem permissão para ler a biblioteca (as regras do Firestore precisam ser publicadas)."
          : esc(e.message || "Não foi possível abrir a biblioteca.")}</p>`;
      });
      busca.focus();
    });
  }

  return { CATEGORIAS, listar, guardar, escolher };
})();
