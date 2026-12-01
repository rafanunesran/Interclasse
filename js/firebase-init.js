// ============================================================
// INICIALIZAÇÃO DO FIREBASE
// Carregado depois de firebase-config.js e dos scripts do SDK
// (ver tags <script> no <head> de cada página HTML).
// ============================================================

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();

// Emulador local (?ambiente=emulador): testes automáticos sem internet.
if (typeof AMBIENTE !== "undefined" && AMBIENTE === "emulador") {
  db.useEmulator("127.0.0.1", 8085);
  auth.useEmulator("http://127.0.0.1:9099");
}

// Google Analytics (opcional). Só é inicializado se o SDK de analytics
// estiver carregado na página. Em ambientes sem suporte (ex.: abrir o
// arquivo via file://) ele pode falhar, então protegemos com try/catch.
let analytics = null;
if (typeof firebase.analytics === "function") {
  try {
    analytics = firebase.analytics();
  } catch (erro) {
    console.warn("Firebase Analytics não pôde ser inicializado:", erro);
  }
}

// Login anônimo para as PÁGINAS PÚBLICAS (início e time): necessário para
// gravar dados (ver firestore.rules). É automático e silencioso, não pede
// nada ao usuário. Retorna uma Promise que resolve quando há sessão.
//
// A página de administração NÃO usa isto: ela faz login com e-mail/senha
// pelo Firebase Authentication (ver js/admin.js).
//
// Espera o Firebase recuperar o login salvo antes de decidir: logo que a
// página abre, auth.currentUser ainda é null mesmo com alguém logado, e um
// login anônimo nessa hora trocaria a sessão do admin (em todas as abas)
// pela anônima — o Super Admin caía sempre que se abria a loja ou um pedido.
function entrarAnonimo() {
  return new Promise((resolve, reject) => {
    const parar = auth.onAuthStateChanged((user) => {
      parar();
      if (user) {
        resolve(user);
        return;
      }
      auth.signInAnonymously()
        .then((cred) => resolve(cred.user))
        .catch((erro) => {
          console.error("Erro no login anônimo do Firebase:", erro);
          reject(erro);
        });
    });
  });
}
