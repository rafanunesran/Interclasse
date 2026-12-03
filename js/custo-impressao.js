// ============================================================
// FINANCEIRO → CUSTOS POR LOTE: impressão por METRO LINEAR
// ============================================================
// A impressão é cobrada por metro linear do rolo. Para chegar ao custo real
// de um lote (uma leva da aba Produção), o site junta TODAS as peças das
// camisetas do lote — os moldes de verdade de cada tamanho (aba Tamanhos),
// reforço de ombro e etiqueta — e encaixa tudo num rolo só, com a largura do
// rolo e o espaço entre as peças, igual ao que a folha EPS faz (EPS.empacotar).
// Daí saem:
//   - o comprimento do encaixe (metros lineares) e o aproveitamento;
//   - a área perdida (rolo usado − área das peças);
//   - o mínimo teórico (área das peças ÷ largura, 100% de aproveitamento).
// Como o arquivo final costuma ser reorganizado à mão para aproveitar melhor
// o espaço, dá para informar os METROS REAIS do arquivo final: o custo usa
// esses metros, e a simulação fica como referência.
//
// O custo de impressão de um lote é rateado pela ÁREA das peças de cada
// camiseta (um GG paga mais que um P, e a perda se divide na mesma
// proporção) — ver areaDaCamisetaMm2(), usada em custosDosLotes().
//
// Carregado depois de js/artes.js (pecasDoTime, timeDaLinha, moldesConfig,
// layoutConfig) e de js/movimentacoes.js.

const CI_PRECO_KEY = "interclasse.precoMetroImpressao";
const CI_TECIDO_KEY = "interclasse.tecidoFornecedor";

// ------------------------------------------------------------
// Tabela do fornecedor (tecido + impressão + calandra + corte).
// MEDIDA = largura do tecido (m): vira a largura do rolo no encaixe.
// "valor" é o preço do tecido por metro linear na tabela padrão (acima de
// 30 m). Abaixo disso, impressão/calandra/corte mudam de preço e o tecido
// ganha acréscimo. Tecido e calandra cobram +2 m por pedido (1 de entrada e
// 1 de saída). A faixa é decidida pelos metros impressos do pedido.
// ------------------------------------------------------------
const CI_FORNECEDOR = {
  extraM: 2,
  tecidos: [
    { id: "helanquinha", nome: "Helanquinha", medida: 1.76, valor: 10 },
    { id: "dry-premium", nome: "Dry Premium", medida: 1.76, valor: 12 },
    { id: "asteca", nome: "Asteca", medida: 1.70, valor: 14 },
    { id: "dubai", nome: "Dubai", medida: 1.76, valor: 14 },
    { id: "dry-manchester", nome: "Dry Manchester", medida: 1.76, valor: 14 },
    { id: "dry-copa", nome: "Dry Copa", medida: 1.75, valor: 14 },
    { id: "aero-dry", nome: "Aero-Dry", medida: 1.57, valor: 20 },
    { id: "dry-elastano", nome: "Dry com Elastano", medida: null, valor: 20 },
    { id: "malha-print", nome: "Malha Print", medida: 1.75, valor: 16 },
    { id: "ribana", nome: "Ribana", medida: 1.30, valor: 26 },
    { id: "chimpa", nome: "Chimpa", medida: 1.52, valor: 21 },
    { id: "oxford", nome: "Oxford", medida: 1.50, valor: 9 },
    { id: "microfibra", nome: "Microfibra", medida: 1.56, valor: 8 },
    { id: "microfibra-elastano", nome: "Microfibra c/ Elastano", medida: 1.46, valor: 14 },
    { id: "aspen", nome: "Aspen", medida: 1.46, valor: 11 },
    { id: "memory", nome: "Memory", medida: 1.45, valor: 15 },
    { id: "nylon", nome: "Nylon (bolsa)", medida: 1.45, valor: 18 }
  ],
  // "ate": limite de metros impressos da faixa (inclusive).
  faixas: [
    { nome: "1 a 10 m", ate: 10, impressao: 15, calandra: 5, corte: 5, acrescimoTecido: 0.5 },
    { nome: "11 a 20 m", ate: 20, impressao: 13.5, calandra: 4, corte: 4, acrescimoTecido: 0.4 },
    { nome: "21 a 30 m", ate: 30, impressao: 12, calandra: 3.5, corte: 3.5, acrescimoTecido: 0.3 },
    { nome: "Acima de 30 m", ate: Infinity, impressao: 8.5, calandra: 2.3, corte: 2.3, acrescimoTecido: 0 }
  ]
};

function ciTecido(id) {
  return CI_FORNECEDOR.tecidos.find((t) => t.id === id) || null;
}

function ciIndiceFaixa(metros) {
  const i = CI_FORNECEDOR.faixas.findIndex((f) => metros <= f.ate);
  return i < 0 ? CI_FORNECEDOR.faixas.length - 1 : i;
}

// Custo do pedido no fornecedor para "metros" impressos.
// Impressão e corte: metros impressos. Tecido e calandra: metros + 2.
function ciCustoFornecedor(metros, tecido) {
  const iFaixa = ciIndiceFaixa(metros);
  const f = CI_FORNECEDOR.faixas[iFaixa];
  const mTecido = metros > 0 ? metros + CI_FORNECEDOR.extraM : 0;
  const precoTecido = tecido.valor * (1 + f.acrescimoTecido);
  const partes = {
    impressao: metros * f.impressao,
    corte: metros * f.corte,
    calandra: mTecido * f.calandra,
    tecido: mTecido * precoTecido
  };
  const r2 = (v) => Math.round(v * 100) / 100;
  Object.keys(partes).forEach((k) => { partes[k] = r2(partes[k]); });
  return {
    iFaixa, faixa: f, mTecido, precoTecido, partes,
    total: r2(partes.impressao + partes.corte + partes.calandra + partes.tecido)
  };
}
const ciAreaCache = new WeakMap(); // molde -> área (mm²)

// Área de uma peça: a do contorno do molde (o formato de verdade); sem
// contorno lido, a do retângulo do molde.
function ciAreaMoldeMm2(molde) {
  if (!molde || !molde.bbox) return 0;
  if (ciAreaCache.has(molde)) return ciAreaCache.get(molde);
  const t = EPS.tamanhoMmDoBbox(molde.bbox);
  let area = t.w * t.h;
  if (molde.contorno) {
    const polis = EPS.poligonosDoContorno(EPS.comandosDoContorno(molde.contorno));
    let maior = 0;
    polis.forEach((p) => {
      let a = 0;
      for (let i = 0; i < p.length; i++) {
        const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
        a += x1 * y2 - x2 * y1;
      }
      maior = Math.max(maior, Math.abs(a) / 2);
    });
    if (maior > 0) area = maior;
  }
  ciAreaCache.set(molde, area);
  return area;
}

// Peças que uma camiseta da leva leva para a folha: [{ pecaId, molde }].
// null quando não dá para saber (sem time com esse modelo).
function ciPecasDaCamiseta(item, atual, cache) {
  if (typeof timeDaLinha !== "function" || typeof pecasDoTime !== "function") return null;
  const timeId = timeDaLinha(item);
  if (!timeId || !estadoTimes[timeId]) return null;
  const chave = timeId + "|" + (atual.versao || "");
  const time = typeof timeNaVariante === "function"
    ? timeNaVariante(estadoTimes[timeId].time, atual.versao) : estadoTimes[timeId].time;
  let ids = cache && cache.get(chave);
  if (!ids) {
    ids = pecasDoTime(time);
    if (cache) cache.set(chave, ids);
  }
  // Sem brasão/nome/número nesta camiseta: a peça que só tinha isso (sem
  // arte) não vai para a folha, então também não entra no custo.
  if (atual.sem && Object.keys(atual.sem).length && typeof producaoDoTime === "function") {
    const prod = producaoDoTime(time);
    const lay = layoutDoTime(time);
    ids = ids.filter((pecaId) => EPS.PECAS_VIRTUAIS[pecaId] || EPS.arteDaPeca(prod, pecaId) || EPS.corBaseDaPeca(prod, pecaId) ||
      EPS.elementosDaCamiseta(EPS.elementosDaPecaNoTime(lay, prod, pecaId), atual).length);
  }
  return ids.map((pecaId) => ({
    pecaId,
    molde: EPS.PECAS_VIRTUAIS[pecaId]
      ? EPS.moldeVirtual(moldesConfig, layoutConfig, pecaId, atual.tamanho)
      : ((moldesConfig.pecas || {})[pecaId] || {})[atual.tamanho] || null
  }));
}

// Área (mm²) das peças de uma camiseta da leva; 0 quando falta molde.
function areaDaCamisetaMm2(item, atual, cache) {
  const pecas = ciPecasDaCamiseta(item, atual, cache);
  if (!pecas || !pecas.length) return 0;
  let total = 0;
  for (const p of pecas) {
    const a = ciAreaMoldeMm2(p.molde);
    if (!(a > 0)) return 0;
    total += a;
  }
  return total;
}

// Encaixe de todas as peças do lote num rolo só.
// op: { larguraCm, espacoMm, rotacao: "0" | "90" }
function simularEncaixeLote(levaId, op) {
  const e = estadoLevas[levaId];
  return simularEncaixeItens(e ? e.itens : [], op);
}

// Mesmo encaixe para uma lista qualquer de itens (ex.: camisetas marcadas na
// aba Produção, antes de virar lote).
function simularEncaixeItens(itens, op) {
  const larguraMm = (Number(op.larguraCm) || 150) * 10;
  const comFaca = ((layoutConfig && layoutConfig.folha) || {}).molde !== "nenhum";
  const cache = new Map();
  const blocos = [];
  const porTamanho = {};
  const semMolde = new Set();
  let camisetas = 0;
  let areaPecas = 0;

  (itens || []).forEach((item) => {
    const atual = itemAtual(item);
    const pecas = ciPecasDaCamiseta(item, atual, cache);
    if (!pecas || !pecas.length) {
      semMolde.add(`${atual.nomeCamiseta || atual.nome || "camiseta"} (${atual.tamanho || "sem tamanho"}): sem time/arte para saber as peças`);
      return;
    }
    camisetas++;
    const tam = atual.tamanho || "—";
    const pt = porTamanho[tam] || (porTamanho[tam] = { qtd: 0, area: 0 });
    pt.qtd++;
    pecas.forEach(({ pecaId, molde }) => {
      if (!molde || !molde.bbox) {
        semMolde.add(`Sem molde de ${typeof nomePecaProducao === "function" ? nomePecaProducao(pecaId) : pecaId} no tamanho ${tam}`);
        return;
      }
      const t = EPS.tamanhoMmDoBbox(molde.bbox);
      const area = ciAreaMoldeMm2(molde);
      areaPecas += area;
      pt.area += area;
      blocos.push({ w: t.w, h: t.h, borda: comFaca && molde.contorno ? 3 : 0, rotulo: `${pecaId} ${tam}`,
        tira: pecaId === "reforcoOmbro" ? { faca: comFaca } : undefined });
    });
  });

  const { folhas, avisos } = EPS.empacotar(blocos, {
    larguraMm, espacoMm: Math.max(0, Number(op.espacoMm) || 0), rotacao: op.rotacao
  });
  const comprimentoMm = folhas.reduce((s, f) => s + f.alturaMm, 0);
  const areaRolo = comprimentoMm * larguraMm;
  return {
    camisetas,
    pecas: blocos.length,
    larguraMm,
    comprimentoM: comprimentoMm / 1000,
    minimoM: larguraMm > 0 ? areaPecas / larguraMm / 1000 : 0,
    areaPecasM2: areaPecas / 1e6,
    areaRoloM2: areaRolo / 1e6,
    aproveitamento: areaRolo > 0 ? (areaPecas / areaRolo) * 100 : 0,
    porTamanho,
    avisos: [...semMolde, ...avisos]
  };
}

// Custo pela tabela do fornecedor + quantas camisetas faltam para cada faixa.
function ciHtmlFornecedor(metros, qtd, tec) {
  const fmtM = ciFmtM;
  const c = ciCustoFornecedor(metros, tec);
  const mPorCam = qtd > 0 ? metros / qtd : 0;
  const extra = CI_FORNECEDOR.extraM;
  const linhas = CI_FORNECEDOR.faixas.map((fx, i) => {
    let alvo, falta;
    if (i < c.iFaixa) return `<tr class="ci-faixa-passada"><td>${fx.nome}</td><td colspan="4">já passou</td></tr>`;
    if (i === c.iFaixa) { alvo = qtd; falta = 0; }
    else {
      // Menor nº de camisetas cuja metragem passa do limite da faixa anterior.
      alvo = mPorCam > 0 ? Math.floor(CI_FORNECEDOR.faixas[i - 1].ate / mPorCam) + 1 : 0;
      falta = alvo - qtd;
    }
    const m = alvo * mPorCam;
    const cx = ciCustoFornecedor(m, tec);
    return `<tr class="${i === c.iFaixa ? "ci-faixa-atual" : ""}"><td>${fx.nome}${i === c.iFaixa ? " <strong>(este lote)</strong>" : ""}</td>
      <td>${i === c.iFaixa ? "—" : `+${falta} (total ${alvo})`}</td><td>${fmtM(m)}</td>
      <td>${formatarReais(cx.total)}</td><td><strong>${formatarReais(alvo > 0 ? cx.total / alvo : 0)}</strong></td></tr>`;
  }).join("");
  return `
    <p><strong>Estimativa no fornecedor (${escapeHtmlAdmin(tec.nome)}, faixa ${c.faixa.nome}): ${formatarReais(c.total)}</strong>
      ${qtd > 0 ? ` · ${formatarReais(c.total / qtd)} por camiseta` : ""}</p>
    <div class="fin-tabela-wrap"><table class="fin-tabela">
      <thead><tr><th>Item</th><th>Metros</th><th>Preço / m</th><th>Total</th></tr></thead>
      <tbody>
        <tr><td>Impressão</td><td>${fmtM(metros)}</td><td>${formatarReais(c.faixa.impressao)}</td><td>${formatarReais(c.partes.impressao)}</td></tr>
        <tr><td>Corte</td><td>${fmtM(metros)}</td><td>${formatarReais(c.faixa.corte)}</td><td>${formatarReais(c.partes.corte)}</td></tr>
        <tr><td>Calandra (+${extra} m)</td><td>${fmtM(c.mTecido)}</td><td>${formatarReais(c.faixa.calandra)}</td><td>${formatarReais(c.partes.calandra)}</td></tr>
        <tr><td>Tecido (+${extra} m${c.faixa.acrescimoTecido ? `, +${Math.round(c.faixa.acrescimoTecido * 100)}%` : ""})</td><td>${fmtM(c.mTecido)}</td><td>${formatarReais(c.precoTecido)}</td><td>${formatarReais(c.partes.tecido)}</td></tr>
      </tbody>
    </table></div>
    ${qtd > 0 ? `<p><strong>Camisetas para cada faixa de preço</strong> (≈ ${fmtM(mPorCam)} por camiseta neste lote)</p>
    <div class="fin-tabela-wrap"><table class="fin-tabela">
      <thead><tr><th>Faixa</th><th>Camisetas a mais</th><th>Metros</th><th>Custo do pedido</th><th>Por camiseta</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
    <p class="pix-ajuda">A faixa vale pelos metros impressos do pedido. Camisetas a mais é uma estimativa: usa a média de metros por camiseta deste lote, e o encaixe real pode variar.</p>` : ""}`;
}

function ciFmtM(v) {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " m";
}

// Último preço por metro usado (neste navegador ou no último lançamento).
function ciPrecoPadrao() {
  try {
    const v = localStorage.getItem(CI_PRECO_KEY);
    if (v) return v;
  } catch (e) { /* sem localStorage */ }
  const ultimo = movimentacoes
    .filter((m) => Number(m.precoMetro) > 0)
    .sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")))[0];
  return ultimo ? String(ultimo.precoMetro) : "";
}

// Pop-up da calculadora (botão "Calcular por metro" na visão Custos por lote).
function abrirCalculadoraMetro(levaId) {
  const e = estadoLevas[levaId];
  if (!e) return;
  const f = (layoutConfig && layoutConfig.folha) || {};
  const nomeLote = e.leva.nome || "Leva sem nome";
  let sim = null;

  const fundo = document.createElement("div");
  fundo.className = "modal-pix modal-eps";
  fundo.innerHTML = `
    <div class="modal-pix-conteudo modal-form-conteudo ci-modal">
      <button type="button" class="modal-pix-fechar" aria-label="Fechar">×</button>
      <h3>Custo do lote por metro linear — ${escapeHtmlAdmin(nomeLote)}</h3>
      <p class="pix-ajuda">Encaixa num rolo só as peças de todas as ${e.itens.length} camiseta(s) do lote (moldes reais de cada tamanho + espaço entre peças), como na folha EPS.</p>
      <form novalidate>
        <label>Tecido (tabela do fornecedor)<select name="tecido">
          <option value="">Preço por metro manual (sem tabela)</option>
          ${CI_FORNECEDOR.tecidos.map((t) => `<option value="${t.id}">${escapeHtmlAdmin(t.nome)} — ${t.medida ? t.medida.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) + " m" : "largura ?"} · ${formatarReais(t.valor)}/m</option>`).join("")}
        </select></label>
        <p class="pix-ajuda ci-aviso-largura"></p>
        <div class="grade-2">
          <label>Largura útil do rolo (cm)<input type="number" name="larguraCm" min="10" step="0.5" value="${escAttr(f.larguraCm || 150)}" /></label>
          <label>Espaço entre peças (mm)<input type="number" name="espacoMm" min="0" step="0.5" value="${escAttr(f.espacoMm == null ? 10 : f.espacoMm)}" /></label>
        </div>
        <label>Girar as peças?
          <select name="rotacao">
            <option value="0">Não girar</option>
            <option value="90">Girar 90° quando aproveitar melhor</option>
          </select></label>
        <button type="button" class="secundario" data-ci="simular">Simular encaixe</button>
        <div class="ci-resultado"></div>
        <div class="grade-2">
          <label class="ci-campo-preco">Preço por metro linear (R$)<input type="number" name="precoMetro" min="0" step="0.01" inputmode="decimal" value="${escAttr(ciPrecoPadrao())}" /></label>
          <label>Metros do arquivo final (opcional)<input type="number" name="metrosReais" min="0" step="0.01" inputmode="decimal" placeholder="usa a simulação" /></label>
        </div>
        <p class="pix-ajuda">Reorganizou o arquivo para aproveitar melhor o espaço? Informe o comprimento final: o custo usa ele, e a perda é recalculada.</p>
        <div class="ci-custo"></div>
        <div class="grade-2">
          <label>Data<input type="date" name="data" value="${escAttr(movHojeIso())}" /></label>
          <label>Situação<select name="situacao">
            <option value="pago">Pago (sai do caixa)</option>
            <option value="apagar">A pagar (conta em aberto)</option>
          </select></label>
        </div>
        <label>Forma<select name="forma">${Object.entries(MOV_FORMAS).map(([id, n]) => `<option value="${id}">${n}</option>`).join("")}</select></label>
        <button type="submit" class="primario">Lançar como custo de impressão do lote</button>
        <p class="msg-mov oculto"></p>
      </form>
    </div>`;
  const form = fundo.querySelector("form");
  form.rotacao.value = f.rotacao || "0";
  const num = (v) => Number(String(v || "").replace(",", ".")) || 0;
  const fmtM = (v) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " m";
  try {
    const salvo = localStorage.getItem(CI_TECIDO_KEY);
    if (salvo && ciTecido(salvo)) form.tecido.value = salvo;
  } catch (er) { /* sem localStorage */ }
  // Metragem das folhas já geradas (aba Produção) como "metros do arquivo final".
  let gerada = null; // metragem das folhas já geradas: { total, larguras }
  if (typeof metragemTotalDaLeva === "function" && typeof agruparPorModelo === "function") {
    const r = metragemTotalDaLeva(e.leva, agruparPorModelo(e.itens));
    if (r.total > 0 && !r.faltam) {
      gerada = r;
      form.metrosReais.value = (Math.round(r.total * 100) / 100).toFixed(2);
    }
  }
  const elAvisoLargura = fundo.querySelector(".ci-aviso-largura");
  const tecidoAtual = () => ciTecido(form.tecido.value);
  // Escolher o tecido põe a largura dele no rolo. As folhas geradas só valem
  // como "metros do arquivo final" se foram geradas nessa mesma largura.
  const aplicarTecido = (primeiraVez) => {
    const t = tecidoAtual();
    fundo.querySelector(".ci-campo-preco").classList.toggle("oculto", !!t);
    try { localStorage.setItem(CI_TECIDO_KEY, form.tecido.value); } catch (er) { /* sem localStorage */ }
    elAvisoLargura.textContent = "";
    if (!t) return;
    if (t.medida) form.larguraCm.value = String(Math.round(t.medida * 1000) / 10);
    else elAvisoLargura.textContent = "A tabela do fornecedor não informa a largura deste tecido: confira a largura do rolo abaixo.";
    if (gerada) {
      const larg = num(form.larguraCm.value);
      const mesma = gerada.larguras.length === 1 && Math.abs(Number(gerada.larguras[0]) - larg) < 0.5;
      if (mesma) form.metrosReais.value = (Math.round(gerada.total * 100) / 100).toFixed(2);
      else {
        form.metrosReais.value = "";
        elAvisoLargura.textContent += (elAvisoLargura.textContent ? " " : "") +
          `As folhas geradas são do rolo de ${gerada.larguras.join(" / ")} cm; a estimativa usa o encaixe simulado em ${larg} cm.`;
      }
    }
    if (!primeiraVez) simular();
  };
  const elRes = fundo.querySelector(".ci-resultado");
  const elCusto = fundo.querySelector(".ci-custo");
  const fechar = () => fundo.remove();
  fundo.querySelector(".modal-pix-fechar").onclick = fechar;
  fundo.addEventListener("click", (ev) => { if (ev.target === fundo) fechar(); });

  const metrosUsados = () => num(form.metrosReais.value) || (sim ? sim.comprimentoM : 0);
  const custoTotal = () => {
    const t = tecidoAtual();
    if (t) return ciCustoFornecedor(metrosUsados(), t).total;
    return Math.round(metrosUsados() * num(form.precoMetro.value) * 100) / 100;
  };

  const simular = () => {
    elRes.innerHTML = '<p class="pix-ajuda">Encaixando…</p>';
    // Deixa a tela mostrar o "Encaixando…" antes da conta (lotes grandes demoram).
    setTimeout(() => {
      try {
        sim = simularEncaixeLote(levaId, {
          larguraCm: num(form.larguraCm.value), espacoMm: num(form.espacoMm.value), rotacao: form.rotacao.value
        });
      } catch (erro) {
        console.error(erro);
        sim = null;
        elRes.innerHTML = '<p class="erro">Não foi possível simular o encaixe.</p>';
        return;
      }
      elRes.innerHTML = sim.pecas === 0
        ? '<p class="erro">Nenhuma peça com molde neste lote. Confira os moldes (aba Tamanhos) e as artes dos times.</p>'
        : `<div class="fin-destaques fin-destaques-4">
            <div class="fin-card"><span class="fin-rotulo">Encaixe simulado</span><span class="fin-valor fin-valor-md">${fmtM(sim.comprimentoM)}</span><span class="fin-sub">${sim.pecas} peça(s) de ${sim.camisetas} camiseta(s)</span></div>
            <div class="fin-card"><span class="fin-rotulo">Aproveitamento</span><span class="fin-valor fin-valor-md">${sim.aproveitamento.toFixed(0)}%</span><span class="fin-sub">peças ${sim.areaPecasM2.toFixed(2)} m² de ${sim.areaRoloM2.toFixed(2)} m²</span></div>
            <div class="fin-card"><span class="fin-rotulo">Mínimo teórico</span><span class="fin-valor fin-valor-md">${fmtM(sim.minimoM)}</span><span class="fin-sub">100% de aproveitamento (só a área das peças)</span></div>
          </div>
          ${sim.avisos.length ? `<p class="aviso">${sim.avisos.slice(0, 6).map(escapeHtmlAdmin).join("<br>")}${sim.avisos.length > 6 ? `<br>… e mais ${sim.avisos.length - 6}` : ""}</p>` : ""}`;
      atualizarCusto();
    }, 20);
  };

  const atualizarCusto = () => {
    if (!sim || sim.pecas === 0) {
      elCusto.innerHTML = "";
      return;
    }
    const metros = metrosUsados();
    const total = custoTotal();
    const areaRolo = metros * sim.larguraMm / 1000; // m²
    const perda = Math.max(0, areaRolo - sim.areaPecasM2);
    const linhas = Object.entries(sim.porTamanho)
      .sort((a, b) => a[1].area / a[1].qtd - b[1].area / b[1].qtd)
      .map(([tam, d]) => {
        const un = sim.areaPecasM2 > 0 ? total * (d.area / 1e6 / sim.areaPecasM2) / d.qtd : 0;
        return `<tr><td>${escapeHtmlAdmin(tam)}</td><td>${d.qtd}</td><td>${(d.area / d.qtd / 100).toFixed(0)} cm²</td><td><strong>${formatarReais(un)}</strong></td></tr>`;
      }).join("");
    const tec = tecidoAtual();
    elCusto.innerHTML = `
      ${tec ? ciHtmlFornecedor(metros, sim.camisetas, tec) : `<p><strong>${fmtM(metros)}</strong> × ${formatarReais(num(form.precoMetro.value))}/m = <strong>${formatarReais(total)}</strong></p>`}
      <p>Área perdida ${perda.toFixed(2)} m² (${areaRolo > 0 ? ((perda / areaRolo) * 100).toFixed(0) : 0}%) no rolo de ${(sim.larguraMm / 10).toLocaleString("pt-BR")} cm.</p>
      <div class="fin-tabela-wrap"><table class="fin-tabela">
        <thead><tr><th>Tamanho</th><th>Qtd</th><th>Área / un.</th><th>${tec ? "Fornecedor / un." : "Impressão / un."}</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table></div>
      <p class="pix-ajuda">Cada camiseta paga pela área das suas peças; o espaço entre elas e a sobra do rolo se dividem na mesma proporção.</p>`;
  };

  fundo.querySelector('[data-ci="simular"]').onclick = simular;
  [form.precoMetro, form.metrosReais].forEach((el) => el.addEventListener("input", atualizarCusto));
  form.tecido.addEventListener("change", () => aplicarTecido(false));

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const msg = form.querySelector(".msg-mov");
    const total = custoTotal();
    if (!sim) return mostrarMensagem(msg, "Simule o encaixe primeiro.", "erro");
    if (!(total > 0)) return mostrarMensagem(msg, "Informe o preço por metro.", "erro");
    const metros = Math.round(metrosUsados() * 100) / 100;
    const tec = tecidoAtual();
    const forn = tec ? ciCustoFornecedor(metros, tec) : null;
    const preco = forn ? Math.round(total / metros * 100) / 100 : num(form.precoMetro.value);
    if (!forn) try { localStorage.setItem(CI_PRECO_KEY, String(preco)); } catch (e) { /* sem localStorage */ }
    const botao = form.querySelector('button[type="submit"]');
    botao.disabled = true;
    try {
      await colOrg(COL_MOVIMENTACOES).add({
        tipo: "pagamento",
        valor: total,
        data: form.data.value || movHojeIso(),
        descricao: forn
          ? `Fornecedor (${tec.nome}, ${forn.faixa.nome}) — ${metros.toLocaleString("pt-BR")} m impressos + ${CI_FORNECEDOR.extraM} m de tecido/calandra`
          : `Impressão — ${metros.toLocaleString("pt-BR")} m × ${formatarReais(preco)}/m`,
        forma: MOV_FORMAS[form.forma.value] ? form.forma.value : "pix",
        categoria: "Impressão",
        timeId: "",
        timeNome: "",
        clienteId: clienteFiltro && clienteFiltro !== SEM_CLIENTE ? clienteFiltro : "",
        levaId,
        levaNome: nomeLote,
        aPagar: form.situacao.value === "apagar",
        // Memória do cálculo (para conferir depois).
        metrosLineares: metros,
        metrosSimulados: Math.round(sim.comprimentoM * 100) / 100,
        precoMetro: preco,
        larguraRoloCm: sim.larguraMm / 10,
        aproveitamento: Math.round(sim.aproveitamento),
        ...(forn ? { tecido: tec.nome, faixaFornecedor: forn.faixa.nome, custoFornecedor: forn.partes } : {}),
        cancelado: false,
        criadoEm: firebase.firestore.FieldValue.serverTimestamp()
      });
      fechar();
    } catch (erro) {
      console.error(erro);
      botao.disabled = false;
      mostrarMensagem(msg, "Erro ao lançar. Confira se o firestore.rules atualizado foi publicado no Firebase.", "erro");
    }
  };

  aplicarTecido(true);
  document.body.appendChild(fundo);
  simular();
}

// ------------------------------------------------------------
// Estimativa do fornecedor ANTES de criar o lote: na barra da aba Produção,
// com as camisetas marcadas (mais as que já estão na leva de destino).
// Dá para trocar a seleção e ver o custo e a faixa mudarem na hora.
// ------------------------------------------------------------
let ciEstSelTimer = null;
let ciEstSelCache = {}; // chave (itens + rolo) -> encaixe simulado
let ciEstSelAberta = false; // detalhes abertos (a barra é redesenhada a cada clique)

function ciLarguraDoTecido(tec) {
  const f = (layoutConfig && layoutConfig.folha) || {};
  return tec && tec.medida ? Math.round(tec.medida * 1000) / 10 : Number(f.larguraCm) || 150;
}

function htmlEstimativaSelecao() {
  let salvo = "";
  try { salvo = localStorage.getItem(CI_TECIDO_KEY) || ""; } catch (er) { /* sem localStorage */ }
  if (!ciTecido(salvo)) salvo = CI_FORNECEDOR.tecidos[0].id;
  return `<div class="ci-estimativa-sel">
    <label>Tecido do fornecedor <select data-ci-tecido-sel>
      ${CI_FORNECEDOR.tecidos.map((t) => `<option value="${t.id}"${t.id === salvo ? " selected" : ""}>${escapeHtmlAdmin(t.nome)}</option>`).join("")}
    </select></label>
    <span class="ci-estimativa-resumo pix-ajuda">Calculando a estimativa…</span>
    <details class="ci-estimativa-detalhe"${ciEstSelAberta ? " open" : ""}><summary>Ver detalhes e faixas</summary>
      <div class="ci-estimativa-corpo"></div></details>
  </div>`;
}

// el: o bloco de htmlEstimativaSelecao(); itens: itens no formato da leva
// (os que já estão na leva de destino vêm com _naLeva: true).
function preencherEstimativaSelecao(el, itens, levaId) {
  if (!el) return;
  const sel = el.querySelector("[data-ci-tecido-sel]");
  const corpo = el.querySelector(".ci-estimativa-corpo");
  const resumo = el.querySelector(".ci-estimativa-resumo");
  const det = el.querySelector(".ci-estimativa-detalhe");
  det.addEventListener("toggle", () => { ciEstSelAberta = det.open; });
  const naLeva = itens.filter((i) => i._naLeva);
  const novas = itens.length - naLeva.length;
  const simCache = (lista, op) => {
    const chave = op.larguraCm + "|" + op.espacoMm + "|" + op.rotacao + "|" + lista.map((i) => i.id + ":" + (i.tamanho || "")).sort().join(",");
    if (!ciEstSelCache[chave]) {
      if (Object.keys(ciEstSelCache).length > 30) ciEstSelCache = {};
      ciEstSelCache[chave] = simularEncaixeItens(lista, op);
    }
    return ciEstSelCache[chave];
  };
  const calcular = () => {
    const tec = ciTecido(sel.value);
    if (!tec) return;
    const f = (layoutConfig && layoutConfig.folha) || {};
    const op = { larguraCm: ciLarguraDoTecido(tec), espacoMm: f.espacoMm == null ? 10 : f.espacoMm, rotacao: f.rotacao || "0" };
    let sim, simBase = null;
    try {
      sim = simCache(itens, op);
      if (naLeva.length && novas) simBase = simCache(naLeva, op);
    } catch (erro) {
      console.error(erro);
      resumo.textContent = "Não foi possível simular o encaixe.";
      corpo.innerHTML = "";
      return;
    }
    if (!sim.pecas) {
      resumo.textContent = "Sem moldes/arte para estas camisetas: não dá para estimar a metragem.";
      corpo.innerHTML = "";
      return;
    }
    const c = ciCustoFornecedor(sim.comprimentoM, tec);
    const prox = CI_FORNECEDOR.faixas[c.iFaixa + 1];
    let txtProx = "";
    if (prox && sim.camisetas > 0) {
      const mPorCam = sim.comprimentoM / sim.camisetas;
      const alvo = Math.floor(c.faixa.ate / mPorCam) + 1;
      txtProx = ` · faltam <strong>+${alvo - sim.camisetas}</strong> camiseta(s) para a faixa ${prox.nome}`;
    }
    // Leva de destino com camisetas: o pedido ao fornecedor é o lote inteiro.
    let txtLote = "", txtAcrescimo = "";
    if (naLeva.length) {
      txtLote = `<br><span class="pix-ajuda">Lote inteiro: ${naLeva.length} já na leva + ${novas} marcada(s) nova(s) = ${sim.camisetas} camiseta(s) com molde.</span>`;
      if (simBase && simBase.pecas) {
        const cb = ciCustoFornecedor(simBase.comprimentoM, tec);
        const dm = sim.comprimentoM - simBase.comprimentoM;
        const dc = c.total - cb.total;
        txtAcrescimo = `<br>As ${novas} marcada(s) acrescentam <strong>${ciFmtM(Math.max(0, dm))}</strong> e <strong>${formatarReais(dc)}</strong> ao lote` +
          ` (a leva sozinha: ${ciFmtM(simBase.comprimentoM)}, ${formatarReais(cb.total)}).`;
      }
      // Folhas já geradas da leva: metragem real para comparar com o encaixe.
      const e = levaId && estadoLevas[levaId];
      if (e && typeof metragemTotalDaLeva === "function" && typeof agruparPorModelo === "function") {
        const r = metragemTotalDaLeva(e.leva, agruparPorModelo(e.itens));
        if (r.total > 0) txtLote += `<br><span class="pix-ajuda">Folhas já geradas desta leva: ${ciFmtM(r.total)} no rolo de ${r.larguras.join(" / ")} cm${r.faltam ? ` (faltam ${r.faltam} modelo(s))` : ""}.</span>`;
      }
    }
    resumo.classList.remove("pix-ajuda");
    resumo.innerHTML = `Fornecedor: <strong>${formatarReais(c.total)}</strong> (${formatarReais(c.total / Math.max(1, sim.camisetas))}/un.)` +
      ` · ${ciFmtM(sim.comprimentoM)} · faixa ${c.faixa.nome}${txtProx}${txtAcrescimo}${txtLote}`;
    corpo.innerHTML = `<p class="pix-ajuda">Encaixe simulado no rolo de ${op.larguraCm.toLocaleString("pt-BR")} cm${tec.medida ? "" : " (largura deste tecido não informada; usei a da folha)"}: ${ciFmtM(sim.comprimentoM)}, ${sim.aproveitamento.toFixed(0)}% de aproveitamento, ${sim.camisetas} camiseta(s).</p>
      ${ciHtmlFornecedor(sim.comprimentoM, sim.camisetas, tec)}
      ${sim.avisos.length ? `<p class="aviso">${sim.avisos.slice(0, 3).map(escapeHtmlAdmin).join("<br>")}${sim.avisos.length > 3 ? `<br>… e mais ${sim.avisos.length - 3}` : ""}</p>` : ""}`;
  };
  sel.onchange = () => {
    try { localStorage.setItem(CI_TECIDO_KEY, sel.value); } catch (er) { /* sem localStorage */ }
    resumo.textContent = "Calculando a estimativa…";
    setTimeout(calcular, 20);
  };
  // Espera a seleção parar de mudar (cliques seguidos) antes de encaixar.
  clearTimeout(ciEstSelTimer);
  ciEstSelTimer = setTimeout(() => { if (el.isConnected) calcular(); }, 250);
}
