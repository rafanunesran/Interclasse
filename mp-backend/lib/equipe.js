// Confere quem chama uma função da equipe (IA): o site manda o ID token do
// Firebase em "Authorization: Bearer <token>". Vale a conta master ou um
// membro dono/admin/producao da empresa (orgs/{org}/membros) ou da raiz.
const { admin, baseDaOrg } = require("./firebase");

const MASTER_EMAIL = "rafaelnf93@gmail.com"; // igual a js/auth-admin.js
const PAPEIS = ["dono", "admin", "producao"];

async function membroDaEquipe(req, org) {
  const cab = req.headers.authorization || req.headers.Authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(cab);
  if (!m) return { erro: "Faça login no painel.", status: 401 };
  let dec;
  try {
    dec = await admin.auth().verifyIdToken(m[1]);
  } catch (e) {
    return { erro: "Sessão expirada: entre de novo no painel.", status: 401 };
  }
  if (dec.email === MASTER_EMAIL) return { uid: dec.uid, email: dec.email, papel: "dono" };
  const snap = await baseDaOrg(org).collection("membros").doc(dec.uid).get();
  const papel = snap.exists ? snap.data().papel : "";
  if (!PAPEIS.includes(papel)) return { erro: "Sua conta não é da equipe desta empresa.", status: 403 };
  return { uid: dec.uid, email: dec.email || "", papel };
}

module.exports = { membroDaEquipe };
