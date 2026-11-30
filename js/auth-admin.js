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

// Carrega o papel do usuário (e aceita o convite pendente, se houver).
async function carregarPapelDaConta(user) {
  if (!user || user.isAnonymous) return "";
  if (user.email === MASTER_EMAIL) return "dono";
  let papel = "";
  try {
    const snap = await db.collection("membros").doc(user.uid).get();
    if (snap.exists) papel = String(snap.data().papel || "");
  } catch (e) {
    console.warn("Não foi possível ler o papel da conta:", e);
  }
  if (!papel && user.email && user.emailVerified) {
    const email = user.email.toLowerCase();
    try {
      const convite = await db.collection("convites").doc(email).get();
      if (convite.exists && PAPEIS_EQUIPE[convite.data().papel]) {
        papel = convite.data().papel;
        await db.collection("membros").doc(user.uid).set({
          email: user.email,
          papel,
          nome: user.displayName || "",
          criadoEm: firebase.firestore.FieldValue.serverTimestamp()
        });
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
