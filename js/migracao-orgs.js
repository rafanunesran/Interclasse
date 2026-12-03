// ============================================================
// MIGRAÇÃO PARA EMPRESAS (Super Admin → Configurações, só a conta master)
// Copia os dados que estão na raiz do banco (o jeito antigo, de uma empresa
// só) para orgs/{ORG_PADRAO}/... — o jeito novo, uma pasta por empresa.
//
// - Só COPIA: nada da raiz é apagado. Se algo der errado, o site continua
//   lendo a raiz até PRODUCAO_EM_ORGS virar true (js/firebase-config.js).
// - Pode rodar mais de uma vez: cada cópia sobrescreve a anterior com o que
//   está na raiz agora. Rode de novo logo antes de ligar, para pegar o que
//   mudou desde a primeira vez.
// - Não copia: sessoes dos times (são refeitas ao digitar a senha) e
//   cobrancas (só o backend lê; o webhook acha as antigas na raiz e marca o
//   pagamento na empresa padrão — ORG_PADRAO na Vercel).
// ============================================================

const MIGRACAO_COLECOES = [
  // [coleção na raiz, subcoleções a copiar junto]
  ["turmas", ["alunos", "privado"]],
  ["clientes", []],
  ["config", []],
  ["precos", []],
  ["producao", ["itens"]],
  ["movimentacoes", []],
  ["trabalhos", []],
  ["biblioteca", []]
];

const elCardMigracao = document.getElementById("cardMigracaoOrgs");
const elBtnMigrar = document.getElementById("btnMigrarOrgs");
const elRelMigracao = document.getElementById("relatorioMigracao");

function logMigracao(texto) {
  if (!elRelMigracao) return;
  elRelMigracao.textContent += texto + "\n";
  elRelMigracao.scrollTop = elRelMigracao.scrollHeight;
}

// Grava em lotes de até 400 (o limite do Firestore é 500 por lote). Se um
// lote falha, tenta documento por documento, para um só não levar os outros.
function criarGravador() {
  let pendentes = [];
  let total = 0;
  const falhas = [];
  async function enviar() {
    if (pendentes.length === 0) return;
    const atuais = pendentes;
    pendentes = [];
    const lote = db.batch();
    atuais.forEach(([ref, dados]) => lote.set(ref, dados));
    try {
      await lote.commit();
      total += atuais.length;
      return;
    } catch (e) {
      logMigracao(`  … um lote falhou (${e.code || e.message}); tentando um por um`);
    }
    for (const [ref, dados] of atuais) {
      try {
        await ref.set(dados);
        total++;
      } catch (e) {
        falhas.push(e);
        logMigracao(`  ✗ ${ref.path}: ${e.code || e.message}`);
      }
    }
  }
  return {
    async set(ref, dados) {
      pendentes.push([ref, dados]);
      if (pendentes.length >= 400) await enviar();
    },
    enviar,
    get total() { return total; },
    falhas
  };
}

async function copiarColecao(origem, destino, subs, gravador, contagem) {
  const snap = await origem.get();
  for (const doc of snap.docs) {
    await gravador.set(destino.doc(doc.id), doc.data());
    contagem.n++;
    for (const sub of subs) {
      await copiarColecao(origem.doc(doc.id).collection(sub), destino.doc(doc.id).collection(sub), [], gravador, contagem);
    }
  }
}

async function rodarMigracaoOrgs() {
  const org = ORG_PADRAO;
  const base = db.collection("orgs").doc(org);
  elRelMigracao.textContent = "";
  logMigracao(`Copiando a raiz para orgs/${org}/ — ${new Date().toLocaleString("pt-BR")}`);
  const gravador = criarGravador();
  const resumo = [];

  const empresa = await base.get();
  await gravador.set(base, {
    nome: (empresa.exists && empresa.data().nome) || "Interkicks",
    ...(empresa.exists ? {} : { criadoEm: firebase.firestore.FieldValue.serverTimestamp() })
  });

  for (const [nome, subs] of MIGRACAO_COLECOES) {
    const contagem = { n: 0 };
    try {
      await copiarColecao(db.collection(nome), base.collection(nome), subs, gravador, contagem);
      await gravador.enviar();
      logMigracao(`  ✓ ${nome}: ${contagem.n} documento(s)`);
      resumo.push([nome, contagem.n]);
    } catch (e) {
      logMigracao(`  ✗ ${nome}: ${e.code || e.message}`);
      gravador.falhas.push(e);
    }
  }

  // Equipe: membros da raiz viram membros da empresa (e cada um aponta para ela).
  try {
    const membros = await db.collection("membros").get();
    for (const m of membros.docs) {
      await gravador.set(base.collection("membros").doc(m.id), m.data());
      await gravador.set(db.collection("usuarios").doc(m.id), { org, email: m.data().email || "" });
    }
    // Convites ainda não aceitos passam a ser para a empresa padrão.
    const convites = await db.collection("convites").get();
    for (const c of convites.docs) {
      if (!c.data().org) await gravador.set(c.ref, { ...c.data(), org });
    }
    await gravador.enviar();
    logMigracao(`  ✓ equipe: ${membros.size} membro(s), ${convites.docs.filter((c) => !c.data().org).length} convite(s)`);
  } catch (e) {
    logMigracao(`  ✗ equipe: ${e.code || e.message}`);
    gravador.falhas.push(e);
  }

  // Créditos de IA: o saldo da raiz vai para a empresa.
  try {
    const raiz = await db.collection("creditosIa").doc("raiz").get();
    if (raiz.exists) {
      await gravador.set(db.collection("creditosIa").doc(org), raiz.data());
      await gravador.enviar();
      logMigracao(`  ✓ créditos de IA: ${raiz.data().saldo || 0}`);
    }
  } catch (e) {
    logMigracao(`  ✗ créditos de IA: ${e.code || e.message}`);
    gravador.falhas.push(e);
  }

  // Conferência: conta o que ficou do lado de lá.
  logMigracao("Conferindo…");
  let confere = true;
  for (const [nome, n] of resumo) {
    const dest = await base.collection(nome).get();
    const raiz = await db.collection(nome).get();
    const ok = dest.size >= raiz.size;
    if (!ok) confere = false;
    logMigracao(`  ${ok ? "✓" : "✗"} ${nome}: raiz ${raiz.size} → empresa ${dest.size}`);
  }

  const tudoCerto = confere && gravador.falhas.length === 0;
  logMigracao(tudoCerto
    ? `Pronto: ${gravador.total} documento(s) copiados, nada falhou. Pode ligar a empresa na produção.`
    : `Terminou com ${gravador.falhas.length} falha(s). Nada foi apagado; o site continua na raiz. Mande este relatório.`);
  return tudoCerto;
}

if (elBtnMigrar) {
  elBtnMigrar.addEventListener("click", async () => {
    if (!confirm(`Copiar todos os dados atuais para a empresa "${ORG_PADRAO}"? Nada é apagado e o site continua igual até ligarmos a empresa.`)) return;
    elBtnMigrar.disabled = true;
    try {
      await rodarMigracaoOrgs();
    } catch (e) {
      console.error(e);
      logMigracao("Erro: " + (e.code || e.message));
    } finally {
      elBtnMigrar.disabled = false;
    }
  });
}

// Só aparece para a conta master, com os dados ainda na raiz.
auth.onAuthStateChanged((user) => {
  if (elCardMigracao && !MODO_ORGS && user && !user.isAnonymous && user.email === MASTER_EMAIL) {
    elCardMigracao.classList.remove("oculto");
  }
});
