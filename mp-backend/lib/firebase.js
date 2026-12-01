// Inicializa o Firebase Admin SDK com as credenciais da service account,
// lidas das variáveis de ambiente da Vercel. O Admin SDK grava no Firestore
// com privilégios totais (ignora firestore.rules) — por isso as credenciais
// ficam SÓ aqui no backend, nunca no site.
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // A chave privada vem com "\n" escapados nas env vars; desfazemos aqui.
      privateKey: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n")
    })
  });
}

const db = admin.firestore();

// Nome da coleção dos times. O produto chama de "time" o que antes se
// chamava "turma"; a coleção continua "turmas" para não quebrar os dados
// já cadastrados no Firestore.
const COL_TIMES = "turmas";

// Empresa (org): com o site em modo orgs, os dados de cada empresa ficam em
// orgs/{org}/turmas, /config, /precos, /cobrancas... O site manda `org` no
// corpo da cobrança; sem ele (site antigo), vale a raiz do banco.
// Devolve onde chamar .collection(): o banco (raiz) ou o documento da org.
function orgValida(org) {
  return typeof org === "string" && /^[a-z0-9-]{2,40}$/.test(org) ? org : "";
}
function baseDaOrg(org) {
  const o = orgValida(org);
  return o ? db.collection("orgs").doc(o) : db;
}

module.exports = { admin, db, COL_TIMES, orgValida, baseDaOrg };
