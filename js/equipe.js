// ============================================================
// EQUIPE (Super Admin → Configurações → Equipe)
// Quem entra no painel além da conta master: convites por e-mail e membros
// com papel (dono, admin, produção). Só o dono vê e mexe aqui; as mesmas
// regras estão no firestore.rules (membros, convites).
// ============================================================

const elCardEquipe = document.getElementById("cardEquipe");
const elListaEquipe = document.getElementById("listaEquipe");
const elFormConvite = document.getElementById("formConviteEquipe");
const elMsgEquipe = document.getElementById("msgEquipe");

let membrosEquipe = [];
let convitesEquipe = [];
let equipeIniciada = false;

function nomePapel(p) {
  return PAPEIS_EQUIPE[p] || p || "—";
}

function renderizarEquipe() {
  if (!elListaEquipe) return;
  const eu = auth.currentUser;
  const linhas = [];
  if (!MODO_ORGS || ORG_ID === ORG_PADRAO) linhas.push(`<tr><td>${escaparHtml(MASTER_EMAIL)}</td><td>Dono (conta principal)</td><td></td></tr>`);
  membrosEquipe.forEach((m) => {
    const opcoes = Object.keys(PAPEIS_EQUIPE).map((p) =>
      `<option value="${p}"${m.papel === p ? " selected" : ""}>${escaparHtml(nomePapel(p))}</option>`).join("");
    const souEu = eu && eu.uid === m.id;
    linhas.push(`<tr>
      <td>${escaparHtml(m.email || m.id)}${souEu ? " (você)" : ""}</td>
      <td><select data-membro="${escaparHtml(m.id)}"${souEu ? " disabled" : ""}>${opcoes}</select></td>
      <td>${souEu ? "" : `<button type="button" class="secundario" data-remover-membro="${escaparHtml(m.id)}">Remover</button>`}</td>
    </tr>`);
  });
  convitesEquipe.forEach((c) => {
    linhas.push(`<tr>
      <td>${escaparHtml(c.id)} <em>(convite pendente)</em></td>
      <td>${escaparHtml(nomePapel(c.papel))}</td>
      <td><button type="button" class="secundario" data-cancelar-convite="${escaparHtml(c.id)}">Cancelar</button></td>
    </tr>`);
  });
  elListaEquipe.innerHTML = `<table class="tabela-equipe"><thead><tr><th>E-mail</th><th>Papel</th><th></th></tr></thead><tbody>${linhas.join("")}</tbody></table>`;

  elListaEquipe.querySelectorAll("select[data-membro]").forEach((sel) => {
    sel.onchange = async () => {
      try {
        await colMembros().doc(sel.dataset.membro).update({ papel: sel.value });
        mostrarMensagem(elMsgEquipe, "Papel atualizado.", "aviso");
      } catch (e) {
        console.error(e);
        mostrarMensagem(elMsgEquipe, "Não foi possível mudar o papel (publique o firestore.rules atualizado).", "erro");
      }
    };
  });
  elListaEquipe.querySelectorAll("[data-remover-membro]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm("Remover esta pessoa da equipe? Ela perde o acesso ao painel na hora.")) return;
      try {
        await colMembros().doc(b.dataset.removerMembro).delete();
      } catch (e) {
        console.error(e);
        mostrarMensagem(elMsgEquipe, "Não foi possível remover.", "erro");
      }
    };
  });
  elListaEquipe.querySelectorAll("[data-cancelar-convite]").forEach((b) => {
    b.onclick = async () => {
      try {
        await db.collection("convites").doc(b.dataset.cancelarConvite).delete();
      } catch (e) {
        console.error(e);
        mostrarMensagem(elMsgEquipe, "Não foi possível cancelar o convite.", "erro");
      }
    };
  });
}

function iniciarEquipe() {
  if (equipeIniciada) return;
  equipeIniciada = true;
  if (elCardEquipe) elCardEquipe.classList.remove("oculto");
  renderizarEquipe();
  const erroLeitura = (e) => {
    console.warn("Equipe:", e);
    mostrarMensagem(elMsgEquipe, "Não foi possível ler a equipe. Publique o firestore.rules atualizado no Firebase.", "erro");
  };
  colMembros().onSnapshot((snap) => {
    membrosEquipe = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.email).localeCompare(String(b.email)));
    renderizarEquipe();
  }, erroLeitura);
  const convites = MODO_ORGS ? db.collection("convites").where("org", "==", ORG_ID) : db.collection("convites");
  convites.onSnapshot((snap) => {
    convitesEquipe = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderizarEquipe();
  }, erroLeitura);
}

if (elFormConvite) {
  elFormConvite.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    esconderMensagem(elMsgEquipe);
    const email = document.getElementById("emailConvite").value.trim().toLowerCase();
    const papel = document.getElementById("papelConvite").value;
    if (!email || !PAPEIS_EQUIPE[papel]) return;
    try {
      await db.collection("convites").doc(email).set({
        papel,
        ...(MODO_ORGS ? { org: ORG_ID } : {}),
        convidadoPor: (auth.currentUser && auth.currentUser.email) || "",
        criadoEm: firebase.firestore.FieldValue.serverTimestamp()
      });
      elFormConvite.reset();
      const link = new URL(comOrg(PAGINA_LOGIN), window.location.href).href;
      mostrarMensagem(elMsgEquipe, `Convite criado. Mande para ${email} este link: ${link} — lá a pessoa clica em "Criar conta (convite)" com este e-mail e confirma o e-mail.`, "aviso");
    } catch (e) {
      console.error(e);
      mostrarMensagem(elMsgEquipe, "Não foi possível criar o convite (publique o firestore.rules atualizado).", "erro");
    }
  });
}

auth.onAuthStateChanged(async (user) => {
  if (!user || user.isAnonymous) return;
  const papel = await carregarPapelDaConta(user);
  if (papel === "dono") iniciarEquipe();
});

// ============================================================
// EMPRESAS (só a conta master, modo orgs)
// Cada empresa é uma org com os próprios times, clientes, preços e equipe.
// Criar uma empresa grava orgs/{id} e um convite de Dono para o e-mail dado.
// ============================================================

const elCardEmpresas = document.getElementById("cardEmpresas");
const elListaEmpresas = document.getElementById("listaEmpresas");
const elFormEmpresa = document.getElementById("formNovaEmpresa");
const elMsgEmpresas = document.getElementById("msgEmpresas");

function iniciarEmpresas() {
  if (!elCardEmpresas || !MODO_ORGS) return;
  elCardEmpresas.classList.remove("oculto");
  let orgsSnap = null;
  let creditos = {};
  let assinaturasEmp = {};
  const desenhar = () => {
    if (!orgsSnap) return;
    const celCreditos = (id) => {
      const c = creditos[id];
      const txt = c && typeof c.saldo === "number" ? `<strong>${c.saldo}</strong>` : "sem limite";
      return `<td>${txt} <button type="button" class="secundario botao-pequeno" data-creditos="${escaparHtml(id)}">Créditos</button></td>`;
    };
    const celPlano = (id, dados) => {
      if (typeof situacaoDaEmpresa !== "function") return "<td></td>";
      const sit = situacaoDaEmpresa(id, dados, assinaturasEmp[id]);
      return `<td>${escaparHtml(sit.texto)}${id === ORG_PADRAO ? "" :
        ` <button type="button" class="secundario botao-pequeno" data-prazo="${escaparHtml(id)}">+30 dias</button>` +
        ` <button type="button" class="secundario botao-pequeno" data-isentar="${escaparHtml(id)}">${dados.isenta ? "Cobrar" : "Isentar"}</button>`}</td>`;
    };
    const linhas = orgsSnap.docs.map((d) => {
      const atual = d.id === ORG_ID;
      return `<tr><td>${escaparHtml(d.data().nome || d.id)}</td><td><code>${escaparHtml(d.id)}</code></td>${celPlano(d.id, d.data())}${celCreditos(d.id)}
        <td>${atual ? "<strong>aberta agora</strong>" : `<a href="superadmin.html?org=${encodeURIComponent(d.id)}">Abrir painel</a>`}</td></tr>`;
    });
    if (!orgsSnap.docs.some((d) => d.id === ORG_ID)) {
      linhas.unshift(`<tr><td><em>(ainda sem cadastro)</em></td><td><code>${escaparHtml(ORG_ID)}</code></td><td></td>${celCreditos(ORG_ID)}<td><strong>aberta agora</strong></td></tr>`);
    }
    elListaEmpresas.innerHTML = `<table class="tabela-equipe"><thead><tr><th>Empresa</th><th>Id</th><th>Plano</th><th>Créditos de IA</th><th></th></tr></thead><tbody>${linhas.join("")}</tbody></table>
      <p class="ajuda">Cada imagem gerada ou extraída pela IA gasta 1 crédito da empresa. "Sem limite": a empresa não paga por crédito (vale só o limite do dia do servidor).</p>`;
    elListaEmpresas.querySelectorAll("[data-creditos]").forEach((b) => (b.onclick = () => mudarCreditosIa(b.dataset.creditos, creditos[b.dataset.creditos])));
    elListaEmpresas.querySelectorAll("[data-prazo]").forEach((b) => (b.onclick = () => estenderTesteEmpresa(b.dataset.prazo)));
    elListaEmpresas.querySelectorAll("[data-isentar]").forEach((b) => (b.onclick = () => {
      const d = orgsSnap.docs.find((x) => x.id === b.dataset.isentar);
      db.collection("orgs").doc(b.dataset.isentar).update({ isenta: !(d && d.data().isenta) })
        .catch((e) => { console.error(e); alert("Não foi possível gravar."); });
    }));
  };
  db.collection("assinaturas").onSnapshot((snap) => {
    assinaturasEmp = {};
    snap.forEach((d) => { assinaturasEmp[d.id] = d.data(); });
    desenhar();
  }, (e) => console.warn("Assinaturas:", e));
  db.collection("creditosIa").onSnapshot((snap) => {
    creditos = {};
    snap.forEach((d) => { creditos[d.id] = d.data(); });
    desenhar();
  }, (e) => console.warn("Créditos de IA:", e));
  db.collection("orgs").onSnapshot((snap) => {
    orgsSnap = snap;
    desenhar();
  }, (e) => {
    console.warn("Empresas:", e);
    mostrarMensagem(elMsgEmpresas, "Não foi possível ler as empresas. Publique o firestore.rules atualizado.", "erro");
  });
}

// Estende o teste grátis de uma empresa em 30 dias (a partir de hoje ou do
// fim do teste atual, o que for depois).
async function estenderTesteEmpresa(org) {
  try {
    const ref = db.collection("orgs").doc(org);
    const d = await ref.get();
    const atual = d.exists && d.data().testeAte ? d.data().testeAte.toDate().getTime() : 0;
    const novo = new Date(Math.max(Date.now(), atual) + 30 * 864e5);
    await ref.update({ testeAte: firebase.firestore.Timestamp.fromDate(novo) });
  } catch (e) {
    console.error(e);
    alert("Não foi possível gravar o prazo.");
  }
}

// Dá (ou tira) créditos de IA de uma empresa. Vazio = sem limite.
async function mudarCreditosIa(org, atual) {
  const saldo = atual && typeof atual.saldo === "number" ? atual.saldo : null;
  const r = prompt(`Créditos de IA de "${org}" (agora: ${saldo === null ? "sem limite" : saldo}).\n` +
    "Digite +100 para somar, -20 para tirar, 500 para definir o saldo, ou deixe vazio para \"sem limite\".", "+100");
  if (r === null) return;
  const t = r.trim();
  const ref = db.collection("creditosIa").doc(org);
  try {
    if (!t) {
      await ref.delete();
      return;
    }
    const n = Number(t.replace(",", "."));
    if (!Number.isFinite(n)) { alert("Número inválido."); return; }
    const novo = /^[+-]/.test(t) ? Math.max(0, (saldo || 0) + n) : Math.max(0, n);
    await ref.set({ saldo: Math.round(novo), atualizadoEm: firebase.firestore.FieldValue.serverTimestamp(),
      atualizadoPor: (auth.currentUser && auth.currentUser.email) || "" }, { merge: true });
  } catch (e) {
    console.error(e);
    alert("Não foi possível gravar os créditos (publique o firestore.rules atualizado).");
  }
}

if (elFormEmpresa) {
  elFormEmpresa.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    esconderMensagem(elMsgEmpresas);
    const nome = document.getElementById("nomeNovaEmpresa").value.trim();
    const email = document.getElementById("emailDonoEmpresa").value.trim().toLowerCase();
    const id = slugify(nome).slice(0, 40);
    if (!nome || !id || id.length < 2) {
      mostrarMensagem(elMsgEmpresas, "Informe um nome com pelo menos 2 letras.", "erro");
      return;
    }
    try {
      const ref = db.collection("orgs").doc(id);
      if ((await ref.get()).exists) {
        mostrarMensagem(elMsgEmpresas, `Já existe uma empresa com o id "${id}". Use outro nome.`, "erro");
        return;
      }
      // Teste grátis (js/assinatura.js): conta a partir de hoje.
      const testeAte = new Date(Date.now() + DIAS_TESTE_PADRAO * 864e5);
      await ref.set({ nome, criadoEm: firebase.firestore.FieldValue.serverTimestamp(),
        testeAte: firebase.firestore.Timestamp.fromDate(testeAte) });
      if (email) {
        await db.collection("convites").doc(email).set({
          papel: "dono",
          org: id,
          convidadoPor: (auth.currentUser && auth.currentUser.email) || "",
          criadoEm: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
      elFormEmpresa.reset();
      const login = new URL(comOrg(PAGINA_LOGIN), window.location.href).href;
      mostrarMensagem(elMsgEmpresas, `Empresa "${nome}" criada (id ${id}).` +
        (email ? ` Mande para ${email} o link ${login}: lá a pessoa clica em "Criar conta (convite)" e entra como Dono.` : ""), "aviso");
    } catch (e) {
      console.error(e);
      mostrarMensagem(elMsgEmpresas, "Não foi possível criar a empresa (publique o firestore.rules atualizado).", "erro");
    }
  });
}

auth.onAuthStateChanged((user) => {
  if (user && !user.isAnonymous && user.email === MASTER_EMAIL) {
    // Espera o papel (que escolhe a org do painel) antes de desenhar.
    carregarPapelDaConta(user).then(iniciarEmpresas);
  }
});
