// Planos da assinatura do sistema (o que cada empresa paga por mês) e os
// pacotes avulsos de créditos de IA. Fonte única: o painel pede esta lista
// ao backend (POST /api/assinatura { acao: "planos" }).
// Para mudar preço ou limite, mude aqui e republique o backend. Quem já
// assina continua com o valor antigo até trocar de plano (regra do MP).

const DIAS_TESTE = 14;

const PLANOS = {
  inicial: {
    nome: "Inicial",
    preco: 80,
    descricao: "Para começar: até 10 pedidos abertos ao mesmo tempo e 2 pessoas na equipe.",
    pedidosAbertos: 10,
    equipe: 2,
    creditosMes: 10
  },
  profissional: {
    nome: "Profissional",
    preco: 150,
    descricao: "Até 40 pedidos abertos, 5 pessoas na equipe e mais créditos de IA.",
    pedidosAbertos: 40,
    equipe: 5,
    creditosMes: 30
  },
  fabrica: {
    nome: "Fábrica",
    preco: 250,
    descricao: "Pedidos sem limite, 15 pessoas na equipe e geração na nuvem.",
    pedidosAbertos: null,
    equipe: 15,
    creditosMes: 70
  }
};

// Créditos de IA avulsos (1 crédito = 1 imagem gerada ou extraída). Cada
// imagem custa ao sistema uns R$ 0,25 no Gemini; o crédito sai entre
// R$ 0,60 e R$ 0,75, para cobrir a taxa do Mercado Pago e as falhas refeitas.
const PACOTES_CREDITOS = {
  c20: { creditos: 20, preco: 15 },
  c60: { creditos: 60, preco: 39 },
  c150: { creditos: 150, preco: 89 }
};

module.exports = { DIAS_TESTE, PLANOS, PACOTES_CREDITOS };
