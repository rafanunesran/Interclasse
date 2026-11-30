// ============================================================
// PÁGINA DE LOGIN (admin.html)
// Autentica com o Firebase Authentication (e-mail/senha) e, ao entrar
// com uma conta da equipe (master ou membros/{uid}), redireciona para o
// Super Admin. Quem recebeu um convite cria a conta aqui mesmo.
// ============================================================

const DESTINO_SUPER_ADMIN = "superadmin.html";

const elFormLogin = document.getElementById("formLogin");
const elMsgLogin = document.getElementById("msgLogin");
const elBtnCriarConta = document.getElementById("btnCriarConta");
const elBtnEsqueciSenha = document.getElementById("btnEsqueciSenha");

let tratandoLogin = false; // o submit cuida da mensagem; o listener não repete

// Confere o papel da conta logada e leva ao painel (ou explica por que não).
async function seguirSeForDaEquipe(user, { avisar } = {}) {
  if (!user || user.isAnonymous) return false;
  const papel = await carregarPapelDaConta(user);
  if (papel) {
    registrarAtividadeAdmin();
    window.location.replace(DESTINO_SUPER_ADMIN);
    return true;
  }
  if (avisar) {
    const msg = user.emailVerified
      ? "Esta conta não faz parte da equipe. Peça um convite ao dono do painel."
      : "Confirme o seu e-mail pelo link que enviamos (veja também o spam) e entre de novo.";
    await auth.signOut();
    mostrarMensagem(elMsgLogin, msg, "erro");
  }
  return false;
}

// Se já houver uma sessão salva da equipe, pula o formulário.
auth.onAuthStateChanged(async (user) => {
  if (tratandoLogin || !user || user.isAnonymous) return;
  // Sessão salva, mas parada há mais de 24h: sai e pede a senha de novo.
  if (sessaoAdminExpirada()) {
    auth.signOut();
    mostrarMensagem(elMsgLogin, "Sua sessão expirou depois de 24h sem uso. Entre de novo.", "aviso");
    return;
  }
  seguirSeForDaEquipe(user);
});

function lerCredenciais() {
  return {
    email: document.getElementById("emailAdmin").value.trim(),
    senha: document.getElementById("senhaAdmin").value
  };
}

function textoErroLogin(erro) {
  const code = (erro && erro.code) || "";
  if (code === "auth/operation-not-allowed") return "O login por e-mail/senha ainda não foi ativado no Firebase (Authentication > Sign-in method).";
  if (code === "auth/too-many-requests") return "Muitas tentativas seguidas. Aguarde um pouco e tente novamente.";
  if (code === "auth/email-already-in-use") return "Já existe uma conta com este e-mail. Use Entrar (ou Esqueci a senha).";
  if (code === "auth/weak-password") return "Senha fraca: use pelo menos 8 caracteres.";
  if (code === "auth/invalid-email") return "E-mail inválido.";
  return "Não foi possível entrar. Confira o e-mail e a senha.";
}

elFormLogin.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  esconderMensagem(elMsgLogin);
  const { email, senha } = lerCredenciais();
  const botao = elFormLogin.querySelector("button[type=submit]");
  botao.disabled = true;
  tratandoLogin = true;
  try {
    const cred = await auth.signInWithEmailAndPassword(email, senha);
    await seguirSeForDaEquipe(cred.user, { avisar: true });
  } catch (erro) {
    console.error(erro);
    mostrarMensagem(elMsgLogin, textoErroLogin(erro), "erro");
  } finally {
    tratandoLogin = false;
    botao.disabled = false;
  }
});

// Criar conta (para quem recebeu convite): cria, manda o e-mail de
// confirmação e sai — o acesso vale depois de confirmar o e-mail.
if (elBtnCriarConta) {
  elBtnCriarConta.addEventListener("click", async () => {
    esconderMensagem(elMsgLogin);
    const { email, senha } = lerCredenciais();
    if (!email || !senha) {
      mostrarMensagem(elMsgLogin, "Preencha o e-mail do convite e escolha uma senha (mínimo 8 caracteres).", "erro");
      return;
    }
    if (senha.length < 8) {
      mostrarMensagem(elMsgLogin, "Senha fraca: use pelo menos 8 caracteres.", "erro");
      return;
    }
    elBtnCriarConta.disabled = true;
    tratandoLogin = true;
    try {
      const cred = await auth.createUserWithEmailAndPassword(email, senha);
      await cred.user.sendEmailVerification();
      await auth.signOut();
      mostrarMensagem(elMsgLogin, "Conta criada. Enviamos um link de confirmação para " + email +
        ". Confirme o e-mail e depois entre com a sua senha.", "aviso");
    } catch (erro) {
      console.error(erro);
      mostrarMensagem(elMsgLogin, textoErroLogin(erro), "erro");
    } finally {
      tratandoLogin = false;
      elBtnCriarConta.disabled = false;
    }
  });
}

if (elBtnEsqueciSenha) {
  elBtnEsqueciSenha.addEventListener("click", async () => {
    esconderMensagem(elMsgLogin);
    const { email } = lerCredenciais();
    if (!email) {
      mostrarMensagem(elMsgLogin, "Digite o seu e-mail no campo acima e clique de novo.", "erro");
      return;
    }
    try {
      await auth.sendPasswordResetEmail(email);
      mostrarMensagem(elMsgLogin, "Se houver uma conta com este e-mail, chega um link para trocar a senha.", "aviso");
    } catch (erro) {
      mostrarMensagem(elMsgLogin, textoErroLogin(erro), "erro");
    }
  });
}
