// Planos da assinatura do sistema (o que cada empresa paga por mês) e os
// pacotes avulsos de créditos de IA. Fonte única: o painel pede esta lista
// ao backend (POST /api/assinatura { acao: "planos" }).
// Para mudar preço ou limite, mude aqui e republique o backend. Quem já
// assina continua com o valor antigo até trocar de plano (regra do MP).

const DIAS_TESTE = 14;

const PLANOS = {
  inicial: {
    nome: "Inicial",
    preco: 199,
    descricao: "Para começar: até 10 pedidos abertos ao mesmo tempo e 2 pessoas na equipe.",
    pedidosAbertos: 10,
    equipe: 2,
    creditosMes: 20
  },
  profissional: {
    nome: "Profissional",
    preco: 349,
    descricao: "Até 40 pedidos abertos, 5 pessoas na equipe e mais créditos de IA.",
    pedidosAbertos: 40,
    equipe: 5,
    creditosMes: 80
  },
  fabrica: {
    nome: "Fábrica",
    preco: 499,
    descricao: "Pedidos sem limite, 15 pessoas na equipe e geração na nuvem.",
    pedidosAbertos: null,
    equipe: 15,
    creditosMes: 200
  }
};

// Créditos de IA avulsos (1 crédito = 1 imagem gerada ou extraída).
const PACOTES_CREDITOS = {
  c50: { creditos: 50, preco: 39 },
  c200: { creditos: 200, preco: 129 },
  c500: { creditos: 500, preco: 279 }
};

module.exports = { DIAS_TESTE, PLANOS, PACOTES_CREDITOS };
