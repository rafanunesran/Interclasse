// ============================================================
// IDENTIDADE DA CONTA ADMINISTRADORA (compartilhado)
// ============================================================
// E-mail da conta "super admin" (master). É apenas um identificador; a
// segurança vem da senha, guardada no Firebase Authentication (não no
// código). Deve ser o mesmo e-mail usado na função ehAdmin() de
// firestore.rules.
const MASTER_EMAIL = "rafaelnf93@gmail.com";

// Conta da máquina da geração na nuvem (tools/nuvem/worker.js, GitHub
// Actions). Igual a ehMaquina() em firestore.rules: só lê os lotes, grava a
// metragem e o andamento dos trabalhos.
const MAQUINA_EMAIL = "maquina.interclasse@gmail.com";
function ehContaMaquina(user) {
  return !!user && !user.isAnonymous && user.email === MAQUINA_EMAIL;
}

// ---------------- Equipe e papéis ----------------
// Além da conta master, a equipe fica em membros/{uid} com um papel:
//   dono     — tudo, inclusive convidar e remover pessoas da equipe;
//   admin    — tudo, menos gerenciar a equipe;
//   producao — só Produção e Kanban (levas, folhas, PDFs).
// Quem é convidado (convites/{email}) cria a conta no login, confirma o
// e-mail e, no primeiro acesso, vira membro com o papel do convite.
// As mesmas regras valem no firestore.rules (papel(), ehAdmin()).

const PAPEIS_EQUIPE = {
  dono: "Dono",
  admin: "Administrador",
  producao: "Produção"
};

let papelDaContaAtual = { uid: "", papel: "" };

// Papel já carregado (síncrono) — "" se ainda não carregou ou não é da equipe.
function papelConhecido(user) {
  if (!user || user.isAnonymous) return "";
  if (user.email === MASTER_EMAIL) return "dono";
  return papelDaContaAtual.uid === user.uid ? papelDaContaAtual.papel : "";
}

// Onde ficam os membros: por empresa (orgs/{org}/membros) no modo orgs, ou
// na raiz (membros) antes da migração. Os convites ficam sempre na raiz
// (convites/{email}), com o campo `org` dizendo para qual empresa são.
function colMembros() {
  return MODO_ORGS ? db.collection("orgs").doc(ORG_ID).collection("membros") : db.collection("membros");
}

const CHAVE_ORG_PAINEL = "interkicks.orgPainel";

// Carrega o papel do usuário (e aceita o convite pendente, se houver). No
// modo orgs também escolhe a empresa do painel (ORG_ID): a da pessoa, ou,
// para a conta master, a do ?org= (guardada) ou a padrão.
// Uma carga por conta: o painel e a equipe pedem ao mesmo tempo, e dois
// aceites do mesmo convite em paralelo brigariam.
const cargasDePapel = {};
function carregarPapelDaConta(user) {
  if (!user || user.isAnonymous) return Promise.resolve("");
  const chave = user.uid + "|" + (user.emailVerified ? 1 : 0);
  if (!cargasDePapel[chave]) cargasDePapel[chave] = carregarPapelDaContaAgora(user);
  return cargasDePapel[chave];
}

async function carregarPapelDaContaAgora(user) {
  if (user.email === MASTER_EMAIL) {
    if (MODO_ORGS) {
      try {
        if (orgDoEndereco) localStorage.setItem(CHAVE_ORG_PAINEL, ORG_ID);
        else ORG_ID = localStorage.getItem(CHAVE_ORG_PAINEL) || ORG_PADRAO;
      } catch (e) { /* fica a do endereço */ }
    }
    return "dono";
  }
  let papel = "";
  try {
    if (MODO_ORGS) {
      const u = await db.collection("usuarios").doc(user.uid).get();
      if (u.exists && u.data().org) ORG_ID = u.data().org;
    }
    const snap = await colMembros().doc(user.uid).get();
    if (snap.exists) papel = String(snap.data().papel || "");
  } catch (e) {
    console.warn("Não foi possível ler o papel da conta:", e);
  }
  if (!papel && user.email && user.emailVerified) {
    const email = user.email.toLowerCase();
    try {
      const convite = await db.collection("convites").doc(email).get();
      const dados = convite.exists ? convite.data() : null;
      if (dados && PAPEIS_EQUIPE[dados.papel] && (!MODO_ORGS || dados.org)) {
        if (MODO_ORGS) ORG_ID = dados.org;
        papel = dados.papel;
        await colMembros().doc(user.uid).set({
          email: user.email,
          papel,
          nome: user.displayName || "",
          criadoEm: firebase.firestore.FieldValue.serverTimestamp()
        });
        if (MODO_ORGS) await db.collection("usuarios").doc(user.uid).set({ org: ORG_ID, email: user.email });
        await db.collection("convites").doc(email).delete().catch(() => {});
      }
    } catch (e) {
      console.warn("Não foi possível aceitar o convite:", e);
      papel = "";
    }
  }
  papelDaContaAtual = { uid: user.uid, papel };
  return papel;
}

// Verdadeiro quando o usuário logado tem administração completa: a conta
// master ou um membro dono/admin (papel já carregado).
function ehContaAdmin(user) {
  const p = papelConhecido(user);
  return p === "dono" || p === "admin";
}

// Pode entrar no painel (qualquer papel da equipe).
function ehContaEquipe(user) {
  return !!papelConhecido(user);
}

// Sessão do admin: continua logada enquanto houver uso e cai depois de 24h
// sem nenhuma atividade (clique, tecla, rolagem) em nenhuma aba do Super
// Admin. A última atividade fica no localStorage, compartilhada entre abas.
const LIMITE_INATIVIDADE_ADMIN_MS = 24 * 60 * 60 * 1000;
const CHAVE_ATIVIDADE_ADMIN = "interclasse.adminUltimaAtividade";

function registrarAtividadeAdmin() {
  try {
    localStorage.setItem(CHAVE_ATIVIDADE_ADMIN, String(Date.now()));
  } catch (e) { /* sem localStorage: vale só o login do Firebase */ }
}

// Verdadeiro quando a última atividade registrada passou do limite.
function sessaoAdminExpirada() {
  try {
    const ultima = Number(localStorage.getItem(CHAVE_ATIVIDADE_ADMIN));
    return ultima > 0 && Date.now() - ultima > LIMITE_INATIVIDADE_ADMIN_MS;
  } catch (e) {
    return false;
  }
}
