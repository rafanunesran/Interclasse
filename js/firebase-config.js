// ============================================================
// CONFIGURAÇÃO DO FIREBASE
// ============================================================
// Preencha com os dados do SEU projeto Firebase.
// Onde encontrar: Firebase Console > Configurações do projeto
// > Seus aplicativos > app da Web > SDK setup and configuration.
//
// Veja o passo a passo completo no README.md deste projeto.
// ============================================================

// Dois projetos:
// - PRODUÇÃO (interclasse-e2854): os pedidos de verdade.
// - TESTE (interkicks-teste): para experimentar mudanças sem risco.
// O site usa produção por padrão. Abrir qualquer página com
// ?ambiente=teste liga o teste neste navegador (fica guardado, com uma faixa
// amarela no topo); ?ambiente=producao (ou o botão da faixa) volta.

const FIREBASE_PRODUCAO = {
  apiKey: "AIzaSyDK-jn3ksbaJiKrI6b_i0Yl0OUzSzBX2AY",
  authDomain: "interclasse-e2854.firebaseapp.com",
  projectId: "interclasse-e2854",
  storageBucket: "interclasse-e2854.firebasestorage.app",
  messagingSenderId: "105896880573",
  appId: "1:105896880573:web:977ee0d3708902f2d40ad4",
  measurementId: "G-7YVLTJBSF7"
};

const FIREBASE_TESTE = {
  apiKey: "AIzaSyBXsnBG1EG08SvpMCY79ErG_iHmPgMkJ8I",
  authDomain: "interkicks-teste.firebaseapp.com",
  projectId: "interkicks-teste",
  storageBucket: "interkicks-teste.firebasestorage.app",
  messagingSenderId: "230835516789",
  appId: "1:230835516789:web:d6d1bda26245c405450f3c",
  measurementId: "G-R90S6S2X6R"
};

const CHAVE_AMBIENTE = "interkicks.ambiente";

// "teste" ou "producao", conforme o endereço e o que ficou guardado.
const AMBIENTE = (function () {
  let escolhido = "";
  try {
    escolhido = new URLSearchParams(window.location.search).get("ambiente") || "";
  } catch (e) { /* sem URLSearchParams: segue o guardado */ }
  try {
    if (escolhido === "teste" || escolhido === "emulador") localStorage.setItem(CHAVE_AMBIENTE, escolhido);
    else if (escolhido === "producao") localStorage.removeItem(CHAVE_AMBIENTE);
    const guardado = localStorage.getItem(CHAVE_AMBIENTE);
    return guardado === "teste" || guardado === "emulador" ? guardado : "producao";
  } catch (e) {
    return escolhido === "teste" || escolhido === "emulador" ? escolhido : "producao";
  }
})();

// Dados separados por empresa (orgs/{orgId}/...). Ligado no teste e no
// emulador. Na produção, liga quando PRODUCAO_EM_ORGS vira true — depois de
// rodar a migração (Super Admin → Configurações → Migrar para empresas,
// js/migracao-orgs.js). Fora da produção, ?orgs=0 desliga (para testar a
// própria migração a partir dos dados na raiz).
const PRODUCAO_EM_ORGS = false;
const MODO_ORGS = (function () {
  if (AMBIENTE === "producao") return PRODUCAO_EM_ORGS;
  try {
    return new URLSearchParams(window.location.search).get("orgs") !== "0";
  } catch (e) {
    return true;
  }
})();

// "emulador" = Firebase rodando no próprio computador (firebase emulators),
// usado nos testes automáticos; usa os dados do projeto de teste como base.
const firebaseConfig = AMBIENTE === "producao" ? FIREBASE_PRODUCAO : FIREBASE_TESTE;

// Faixa amarela no topo enquanto o teste estiver ligado.
if (AMBIENTE !== "producao") {
  const mostrarFaixaTeste = () => {
    const faixa = document.createElement("div");
    faixa.setAttribute("role", "status");
    faixa.style.cssText = "position:sticky;top:0;z-index:99999;background:#facc15;color:#111;" +
      "font:600 14px/1.4 system-ui,sans-serif;padding:6px 12px;text-align:center";
    faixa.textContent = (AMBIENTE === "emulador" ? "EMULADOR LOCAL" : "AMBIENTE DE TESTE (interkicks-teste)") +
      ": nada aqui afeta os pedidos reais. ";
    const sair = document.createElement("a");
    sair.href = "?ambiente=producao";
    sair.textContent = "Voltar para produção";
    sair.style.color = "#111";
    faixa.appendChild(sair);
    document.body.prepend(faixa);
  };
  if (document.body) mostrarFaixaTeste();
  else document.addEventListener("DOMContentLoaded", mostrarFaixaTeste);
}
