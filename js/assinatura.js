// ============================================================
// ASSINATURA DO SISTEMA (Super Admin → Configurações → Assinatura)
// Cada empresa (org) paga uma mensalidade pelo Mercado Pago e pode comprar
// créditos de IA avulsos. Os planos vêm do backend (mp-backend/lib/planos.js);
// o resultado dos pagamentos chega pelo webhook, que grava assinaturas/{org}
// e creditosIa/{org}. Aqui o painel só lê e manda para a página do MP.
//
// Situação da empresa (situacaoDaEmpresa): isenta (a empresa padrão, ou
// marcada pelo master), ativa (assinatura paga), teste (até orgs/{org}.testeAte,
// 14 dias depois de criada) ou vencida. Vencida: o painel avisa no topo e
// não deixa criar time novo; o que já existe continua funcionando.
// ============================================================

const DIAS_TESTE_PADRAO = 14;
const TOLERANCIA_PAGAMENTO_DIAS = 5;

// Endereço do backend (Vercel): o da empresa, ou o da plataforma (config da
// raiz ou da empresa padrão), para empresas novas que ainda não configuraram.
async function urlDoBackend() {
  const daOrg = String(((typeof configGeralAtual !== "undefined" && configGeralAtual) || {}).mpBackendUrl || "");
  if (daOrg) return daOrg.replace(/\/$/, "");
  for (const ref of [db.collection("config").doc("geral"), db.collection("orgs").doc(ORG_PADRAO).collection("config").doc("geral")]) {
    try {
      const d = await ref.get();
      if (d.exists && d.data().mpBackendUrl) return String(d.data().mpBackendUrl).replace(/\/$/, "");
    } catch (e) { /* tenta a próxima */ }
  }
  return "";
}

function dataDe(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  const d = new Date(v);
  return isNaN(d) ? null : d;
}

// { tipo: "isenta"|"ativa"|"teste"|"vencida", texto, diasRestantes? }
function situacaoDaEmpresa(orgId, orgDoc, assinatura) {
  const o = orgDoc || {};
  const a = assinatura || {};
  if (orgId === ORG_PADRAO || o.isenta === true) return { tipo: "isenta", texto: "Isenta de mensalidade" };
  const agora = Date.now();
  if (a.status === "ativa") {
    const pagoAte = dataDe(a.pagoAte);
    if (!pagoAte || pagoAte.getTime() + TOLERANCIA_PAGAMENTO_DIAS * 864e5 > agora) {
      return { tipo: "ativa", texto: `Plano ${nomeDoPlano(a.plano)} ativo` };
    }
  }
  const criada = dataDe(o.criadoEm);
  const testeAte = dataDe(o.testeAte) || (criada ? new Date(criada.getTime() + DIAS_TESTE_PADRAO * 864e5) : null);
  if (testeAte && testeAte.getTime() > agora) {
    const dias = Math.ceil((testeAte.getTime() - agora) / 864e5);
    return { tipo: "teste", texto: `Teste grátis: ${dias} dia(s) restante(s)`, diasRestantes: dias };
  }
  if (!testeAte && !a.status) return { tipo: "teste", texto: "Teste grátis", diasRestantes: DIAS_TESTE_PADRAO };
  return {
    tipo: "vencida",
    texto: a.status === "pausada" || a.status === "cancelada" ? `Assinatura ${a.status}` : "Teste grátis encerrado"
  };
}

let planosDoSistema = null; // { planos, pacotes, diasTeste }
function nomeDoPlano(id) {
  return (planosDoSistema && planosDoSistema.planos[id] && planosDoSistema.planos[id].nome) || id || "";
}

async function chamarAssinatura(corpo) {
  const base = await urlDoBackend();
  if (!base) throw new Error("O servidor de pagamentos ainda não está configurado (URL do backend na Vercel).");
  const u = auth.currentUser;
  const headers = { "Content-Type": "application/json" };
  if (u && corpo.acao !== "planos") headers.Authorization = "Bearer " + (await u.getIdToken());
  const r = await fetch(base + "/api/assinatura", { method: "POST", headers, body: JSON.stringify({ ...corpo, org: ORG_ID }) });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(dados.erro || "Falha no servidor de pagamentos.");
  return dados;
}

const reais = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ---------------- Card e aviso ----------------

const elCardAssinatura = document.getElementById("cardAssinatura");
const elConteudoAssinatura = document.getElementById("conteudoAssinatura");
const elMsgAssinatura = document.getElementById("msgAssinatura");
let estadoAssinatura = { org: null, assinatura: null, creditos: null, papel: "" };
window.EMPRESA_VENCIDA = false;

function mostrarAvisoAssinatura(sit) {
  let aviso = document.getElementById("avisoAssinatura");
  const mostrar = sit.tipo === "vencida" || (sit.tipo === "teste" && sit.diasRestantes <= 3);
  if (!mostrar) { if (aviso) aviso.remove(); return; }
  if (!aviso) {
    aviso = document.createElement("p");
    aviso.id = "avisoAssinatura";
    aviso.style.cssText = "margin:8px 12px;padding:8px 12px;border-radius:8px;font-weight:600";
    const painel = document.getElementById("painelAdmin") || document.body;
    painel.prepend(aviso);
  }
  aviso.className = sit.tipo === "vencida" ? "erro" : "aviso";
  aviso.textContent = sit.tipo === "vencida"
    ? `${sit.texto}. Os pedidos que já existem continuam funcionando, mas não dá para criar times novos. Assine em Configurações → Assinatura.`
    : `${sit.texto}. Assine em Configurações → Assinatura para não parar.`;
}

function desenharAssinatura() {
  const { org, assinatura, creditos, papel } = estadoAssinatura;
  const sit = situacaoDaEmpresa(ORG_ID, org, assinatura);
  window.EMPRESA_VENCIDA = sit.tipo === "vencida";
  mostrarAvisoAssinatura(sit);
  if (!elConteudoAssinatura) return;
  const dono = papel === "dono";
  const a = assinatura || {};
  const saldo = creditos && typeof creditos.saldo === "number" ? creditos.saldo : null;
  const pagoAte = dataDe(a.pagoAte);
  let html = `<p><strong>${escaparHtml(sit.texto)}</strong>${pagoAte && sit.tipo === "ativa" ? ` · pago até ${pagoAte.toLocaleDateString("pt-BR")}` : ""}` +
    `${a.proximaCobranca && sit.tipo === "ativa" ? ` · próxima cobrança ${new Date(a.proximaCobranca).toLocaleDateString("pt-BR")}` : ""}</p>` +
    `<p>Créditos de IA: <strong>${saldo === null ? "sem limite" : saldo}</strong></p>`;
  if (sit.tipo === "isenta") {
    elConteudoAssinatura.innerHTML = html;
    return;
  }
  if (!planosDoSistema) {
    html += "<p class=\"ajuda\">Carregando os planos…</p>";
  } else {
    html += '<div class="planos-grade" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:12px 0">';
    Object.entries(planosDoSistema.planos).forEach(([id, p]) => {
      const atual = a.status === "ativa" && a.plano === id;
      html += `<div class="card" style="margin:0">
        <h3 style="margin-top:0">${escaparHtml(p.nome)}</h3>
        <p style="font-size:1.4em;margin:4px 0"><strong>${reais(p.preco)}</strong>/mês</p>
        <p class="ajuda">${escaparHtml(p.descricao)} ${p.creditosMes} créditos de IA por mês.</p>
        ${atual ? "<p><strong>Seu plano</strong></p>" : dono ? `<button type="button" class="primario" data-assinar="${escaparHtml(id)}">${a.status === "ativa" ? "Trocar para este" : "Assinar"}</button>` : ""}
      </div>`;
    });
    html += "</div>";
    if (dono) {
      html += `<label for="emailPagadorMp">E-mail da conta do Mercado Pago que vai pagar</label>
        <input type="email" id="emailPagadorMp" value="${escaparHtml((auth.currentUser && auth.currentUser.email) || "")}" />
        <p class="ajuda">A mensalidade é cobrada todo mês no cartão, pelo Mercado Pago. Dá para cancelar quando quiser.</p>`;
      if (a.status === "ativa") html += '<button type="button" class="secundario" id="btnCancelarAssinatura">Cancelar assinatura</button>';
    } else {
      html += '<p class="ajuda">Só o dono da empresa assina ou troca o plano.</p>';
    }
    if (dono || papel === "admin") {
      html += "<h3>Créditos de IA avulsos</h3><p>";
      Object.entries(planosDoSistema.pacotes).forEach(([id, p]) => {
        html += `<button type="button" class="secundario" data-pacote="${escaparHtml(id)}">${p.creditos} créditos · ${reais(p.preco)}</button> `;
      });
      html += "</p>";
    }
  }
  elConteudoAssinatura.innerHTML = html;

  const irPara = async (corpo, botao) => {
    esconderMensagem(elMsgAssinatura);
    botao.disabled = true;
    try {
      const r = await chamarAssinatura({ ...corpo, retornoUrl: window.location.href.split("#")[0] });
      if (r.url) window.location.href = r.url;
    } catch (e) {
      mostrarMensagem(elMsgAssinatura, e.message, "erro");
      botao.disabled = false;
    }
  };
  elConteudoAssinatura.querySelectorAll("[data-assinar]").forEach((b) => (b.onclick = () => {
    const email = (document.getElementById("emailPagadorMp") || {}).value || "";
    irPara({ acao: "assinar", plano: b.dataset.assinar, emailPagador: email.trim() }, b);
  }));
  elConteudoAssinatura.querySelectorAll("[data-pacote]").forEach((b) => (b.onclick = () => irPara({ acao: "comprarCreditos", pacote: b.dataset.pacote }, b)));
  const btnCancelar = document.getElementById("btnCancelarAssinatura");
  if (btnCancelar) btnCancelar.onclick = async () => {
    if (!confirm("Cancelar a assinatura? A cobrança mensal para; o acesso fica até o fim do período pago.")) return;
    btnCancelar.disabled = true;
    try {
      await chamarAssinatura({ acao: "cancelar" });
      mostrarMensagem(elMsgAssinatura, "Assinatura cancelada.", "aviso");
    } catch (e) {
      mostrarMensagem(elMsgAssinatura, e.message, "erro");
      btnCancelar.disabled = false;
    }
  };
}

function iniciarAssinatura(papel) {
  if (!MODO_ORGS || !["dono", "admin"].includes(papel)) return;
  estadoAssinatura.papel = papel;
  if (elCardAssinatura) elCardAssinatura.classList.remove("oculto");
  db.collection("orgs").doc(ORG_ID).onSnapshot((d) => { estadoAssinatura.org = d.exists ? d.data() : {}; desenharAssinatura(); },
    (e) => console.warn("Empresa:", e));
  db.collection("assinaturas").doc(ORG_ID).onSnapshot((d) => { estadoAssinatura.assinatura = d.exists ? d.data() : null; desenharAssinatura(); },
    (e) => console.warn("Assinatura:", e));
  db.collection("creditosIa").doc(ORG_ID).onSnapshot((d) => { estadoAssinatura.creditos = d.exists ? d.data() : null; desenharAssinatura(); },
    (e) => console.warn("Créditos:", e));
  chamarAssinatura({ acao: "planos" })
    .then((p) => { planosDoSistema = p; desenharAssinatura(); })
    .catch((e) => {
      console.warn("Planos:", e);
      if (elMsgAssinatura) mostrarMensagem(elMsgAssinatura, "Não foi possível carregar os planos: " + e.message, "erro");
    });
}

auth.onAuthStateChanged(async (user) => {
  if (!user || user.isAnonymous) return;
  const papel = await carregarPapelDaConta(user);
  iniciarAssinatura(papel);
});
