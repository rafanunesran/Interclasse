// ============================================================
// MOCKUP 3D (modelos gerados no Tripo + a arte do time)
// ============================================================
// A camiseta gola V "fantasma" (img/mockup3d/camiseta-v.glb, sem manequim)
// veio do Tripo e foi simplificada (ver tools/simplificar-glb.mjs): só a
// forma, sem a textura/UV do Tripo.
//
// A arte entra por PROJEÇÃO, calculada uma vez por modelo:
//   • cada triângulo da camiseta vai para uma região — frente, costas,
//     manga direita/esquerda ou gola — pela posição dele;
//   • frente e costas: projeção plana (de frente / de trás, sem espelhar);
//   • mangas: cilindro em volta do eixo do braço (a copa no ombro, a barra
//     na barra, o meio do molde na linha de fora do braço);
//   • gola: a cor média da arte da gola (como no mockup em foto).
// As peças planas são as mesmas do mockup em foto (pecasParaMockup).
//
// Na Cena ficam duas camisetas fantasma: uma de frente e outra de costas.
//
// Coordenadas do modelo da camiseta: y para cima (barra em 0, topo da gola
// ≈ 0,98), frente para +z, direita de quem veste para −x.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const BASE = new URL("../img/mockup3d/", import.meta.url).href;

// Calibração (unidades do modelo). Ajuste aqui se trocar os modelos.
const CAL = {
  camisa: {
    arquivo: "camiseta-v.glb",
    topo: 0.95,          // altura do topo do molde da frente/costas (ombro)
    meiaLargura: 0.27,   // metade da largura do molde da frente/costas
    // Mangas: eixo do ombro à barra (lado +x = manga esquerda de quem veste).
    manga: { ombro: [0.30, 0.86], barra: [0.405, 0.555] },
    // Onde começa a manga: |x| maior que isto na altura y (linear entre os
    // pontos) — a cava, do sovaco até o ombro.
    cava: [[0.50, 0.255], [0.68, 0.262], [0.80, 0.285], [0.88, 0.30], [1.0, 0.30]],
    gola: { raio: 0.17, faixa: 0.028, yMin: 0.74 }
  },
  // Oversize: a mesma malha da gola V deformada (mais larga e funda, ombro
  // caído e manga mais comprida). A arte entra pela mesma projeção — as UVs
  // são calculadas antes de deformar. Para trocar por um modelo próprio,
  // ponha o .glb em img/mockup3d/ e o nome dele em `arquivo` (e calibre).
  // Gola careca (redonda; careca e oversize): a borda do V sobe até `fundo`
  // abaixo do ombro da gola, com o meio a `frente` do centro do pescoço; a
  // frente estica a partir de `yBase`.
  careca: { meiaLargura: 0.11, fundo: 0.06, frente: 0.115, yBase: 0.55 },
  // Proporções da faca para a qual a malha foi feita (frente: largura ÷
  // altura; manga: altura da manga ÷ altura da frente).
  facaReferencia: { frente: 0.69, manga: 0.28 },
  // Altura em que a camiseta "flutua" acima do chão (a sombra fica embaixo).
  flutua: 0.05
};

// Modelos de camiseta do mockup (time.producao.modelo3d).
const MODELOS = { golaV: "Gola V", careca: "Gola careca", oversize: "Oversize" };
const modeloValido = (m) => (MODELOS[m] ? m : "golaV");

// Forma de cada modelo, a partir da malha da gola V. As proporções do corpo
// e da manga vêm da faca cadastrada (aba Tamanhos) quando ela é passada em
// `pecas.molde` — assim o 3D acompanha o molde (gola V, oversize ou outro).
const FORMAS = {
  golaV: { careca: false, largura: 1, profundidade: 1, comprimento: 1, mangaComprimento: 1, ombroCaido: [0, 0] },
  careca: { careca: true, largura: 1, profundidade: 1, comprimento: 1, mangaComprimento: 1, ombroCaido: [0, 0] },
  oversize: { careca: true, largura: 1.14, profundidade: 1.08, comprimento: 1.05, mangaComprimento: 1.4, ombroCaido: [0.035, 0.05] }
};

// Forma final: a do modelo ajustada às medidas da faca (mm do molde da
// frente e da manga). Sem faca, a forma padrão do modelo.
function formaDoModelo(tipo, molde) {
  const c = CAL.camisa;
  const f = { ...FORMAS[modeloValido(tipo)] };
  const fr = molde && molde.frente;
  if (fr && fr.w > 0 && fr.h > 0) {
    // A malha foi feita para uma faca comum (frente ~0,69 de largura por
    // altura; manga ~0,28 da altura da frente). A diferença da faca
    // cadastrada vira largura E volume (a camiseta não fica só "gorda" de
    // lado: parte vai para a profundidade).
    const k = Math.max(0.8, Math.min(1.5, fr.w / fr.h / CAL.facaReferencia.frente));
    // No oversize um pouco mais de folga, por causa do ombro caído.
    f.largura = Math.pow(k, 0.6) * (modeloValido(tipo) === "oversize" ? 1.04 : 1);
    f.profundidade = f.profundidade * Math.pow(k, 0.4);
    const mg = molde.manga;
    if (mg && mg.h > 0) {
      f.mangaComprimento = Math.max(0.7, Math.min(1.8, mg.h / fr.h / CAL.facaReferencia.manga));
    }
  }
  return f;
}

// Chave do modelo pronto (tipo + medidas da faca, arredondadas).
function chaveDoModelo(tipo, molde) {
  const f = formaDoModelo(tipo, molde);
  return [modeloValido(tipo), f.largura.toFixed(3), f.mangaComprimento.toFixed(3)].join(":");
}

const MAT = { frente: 0, costas: 1, mangaDir: 2, mangaEsq: 3, gola: 4 };

let cacheModelos = null;

function carregarGlb(nome) {
  return new GLTFLoader().loadAsync(BASE + nome).then((g) => {
    let geo = null;
    g.scene.traverse((o) => { if (o.isMesh && !geo) geo = o.geometry; });
    if (!geo) throw new Error("Modelo 3D sem malha: " + nome);
    return geo;
  });
}

function interpolar(tabela, y) {
  if (y <= tabela[0][0]) return tabela[0][1];
  for (let i = 1; i < tabela.length; i++) {
    if (y <= tabela[i][0]) {
      const [y0, v0] = tabela[i - 1], [y1, v1] = tabela[i];
      return v0 + ((v1 - v0) * (y - y0)) / (y1 - y0);
    }
  }
  return tabela[tabela.length - 1][1];
}

// Camiseta: regiões (grupos de material) e UV por projeção.
function prepararCamisa(geoOrig) {
  const c = CAL.camisa;
  const geo = geoOrig.index ? geoOrig.toNonIndexed() : geoOrig.clone();
  geo.computeVertexNormals();
  const P = geo.attributes.position;
  const n = P.count;

  // Centro do pescoço (z) e contorno da gola: para cada ângulo em volta do
  // pescoço, o ponto mais alto perto dele é a borda da gola (no V, desce).
  let zSoma = 0, zN = 0;
  for (let i = 0; i < n; i++) if (P.getY(i) > 0.9) { zSoma += P.getZ(i); zN++; }
  const zc = zN ? zSoma / zN : 0;
  const BINS = 90;
  const topoGola = new Float32Array(BINS).fill(-1);
  const bin = (x, z) => Math.floor(((Math.atan2(z - zc, x) + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
  for (let i = 0; i < n; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    if (y < c.gola.yMin || Math.hypot(x, z - zc) > c.gola.raio) continue;
    const b = bin(x, z);
    if (y > topoGola[b]) topoGola[b] = y;
  }
  // Suaviza os buracos (ângulos sem pontos).
  for (let b = 0; b < BINS; b++) {
    if (topoGola[b] < 0) topoGola[b] = Math.max(topoGola[(b + BINS - 1) % BINS], topoGola[(b + 1) % BINS]);
  }

  // Costura lateral: em cada altura, o z dos pontos mais de fora do tronco
  // (a frente e as costas se dividem ali, e não no meio do volume).
  const FAIXAS = 60;
  const lateral = Array.from({ length: FAIXAS }, () => ({ ax: -1, z: 0, n: 0 }));
  const faixa = (y) => Math.max(0, Math.min(FAIXAS - 1, Math.floor((y / 1.0) * FAIXAS)));
  for (let i = 0; i < n; i++) {
    const x = Math.abs(P.getX(i)), y = P.getY(i);
    if (y > 0.45 && x > interpolar(c.cava, y) - 0.01) continue; // manga
    const f = lateral[faixa(y)];
    if (x > f.ax + 0.004) { f.ax = x; f.z = P.getZ(i); f.n = 1; }
    else if (x > f.ax - 0.004) { f.z += P.getZ(i); f.n++; }
  }
  const zLateral = lateral.map((f) => (f.n ? f.z / f.n : zc));
  for (let k = 0; k < FAIXAS; k++) if (!lateral[k].n) zLateral[k] = k ? zLateral[k - 1] : zc;

  const ombro = new THREE.Vector2(...c.manga.ombro), barra = new THREE.Vector2(...c.manga.barra);
  const eixo = new THREE.Vector2().subVectors(barra, ombro);
  const compr = eixo.length();
  eixo.normalize();

  const uv = new Float32Array(n * 2);
  const regiao = new Uint8Array(n / 3);
  const ctr = new THREE.Vector3(), vt = new THREE.Vector3();
  for (let t = 0; t < n / 3; t++) {
    ctr.set(0, 0, 0);
    for (let k = 0; k < 3; k++) ctr.add(vt.fromBufferAttribute(P, t * 3 + k));
    ctr.multiplyScalar(1 / 3);
    const ax = Math.abs(ctr.x);
    let r;
    const rPesc = Math.hypot(ctr.x, ctr.z - zc);
    if (ctr.y > c.gola.yMin && rPesc < c.gola.raio + 0.01 && ctr.y > topoGola[bin(ctr.x, ctr.z)] - c.gola.faixa) r = MAT.gola;
    else if (ctr.y > 0.45 && ax > interpolar(c.cava, ctr.y)) r = ctr.x < 0 ? MAT.mangaDir : MAT.mangaEsq;
    else r = ctr.z >= zLateral[faixa(ctr.y)] ? MAT.frente : MAT.costas;
    regiao[t] = r;
  }

  const p = new THREE.Vector3(), q = new THREE.Vector2();
  for (let t = 0; t < n / 3; t++) {
    const r = regiao[t];
    if (r === MAT.gola) {
      // Gola: a tira do molde dá a volta no pescoço. u = 0,5 no meio da
      // frente e a emenda (0/1) no meio das costas; v = da borda de cima
      // (o alto do molde) até a largura da faixa.
      const us = [];
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(P, t * 3 + k);
        us.push(0.5 + Math.atan2(p.x, p.z - zc) / (2 * Math.PI));
      }
      // Triângulo na emenda: todos do mesmo lado (a textura repete em u).
      if (Math.max(...us) - Math.min(...us) > 0.5) for (let k = 0; k < 3; k++) if (us[k] < 0.5) us[k] += 1;
      for (let k = 0; k < 3; k++) {
        const i = t * 3 + k;
        p.fromBufferAttribute(P, i);
        const v = Math.max(0, Math.min(1, (topoGola[bin(p.x, p.z)] - p.y) / c.gola.faixa));
        uv[i * 2] = us[k];
        uv[i * 2 + 1] = 1 - v;
      }
      continue;
    }
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      p.fromBufferAttribute(P, i);
      let u, v;
      if (r === MAT.frente || r === MAT.costas || r === MAT.gola) {
        u = (p.x + c.meiaLargura) / (2 * c.meiaLargura);
        if (r !== MAT.frente) u = 1 - u; // costas vistas de trás
        v = (c.topo - p.y) / c.topo;
      } else {
        const lado = r === MAT.mangaDir ? -1 : 1;
        // No plano (|x|, y): distância ao longo do eixo do braço.
        q.set(Math.abs(p.x), p.y).sub(ombro);
        const ao = q.dot(eixo);
        v = Math.max(0, Math.min(1, ao / compr));
        // Ângulo em volta do eixo: 0 na linha de fora; para a frente (+z) na
        // manga direita e para trás na esquerda — assim, visto de fora com a
        // copa para cima, o molde não fica espelhado.
        const fora = q.x * -eixo.y + q.y * eixo.x; // componente perpendicular (para fora)
        const ang = Math.atan2((p.z - zc) * (lado < 0 ? 1 : -1), fora);
        u = 0.5 + ang / (2 * Math.PI);
      }
      uv[i * 2] = u;
      uv[i * 2 + 1] = 1 - v;
    }
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  // Grupos contínuos por região (ordena os triângulos por região).
  // (contagem por região: estável e sem o sort de ~40 mil triângulos)
  const cont = new Uint32Array(8);
  for (let t = 0; t < n / 3; t++) cont[regiao[t] + 1]++;
  for (let r = 1; r < 8; r++) cont[r] += cont[r - 1];
  const ordem = new Uint32Array(n / 3);
  for (let t = 0; t < n / 3; t++) ordem[cont[regiao[t]]++] = t;
  const novo = new THREE.BufferGeometry();
  for (const nome of ["position", "normal", "uv"]) {
    const a = geo.attributes[nome], tam = a.itemSize;
    const arr = new Float32Array(a.array.length);
    ordem.forEach((t, j) => arr.set(a.array.subarray(t * 3 * tam, (t + 1) * 3 * tam), j * 3 * tam));
    novo.setAttribute(nome, new THREE.BufferAttribute(arr, tam));
  }
  let ini = 0;
  for (let j = 1; j <= ordem.length; j++) {
    if (j === ordem.length || regiao[ordem[j]] !== regiao[ordem[ini]]) {
      novo.addGroup(ini * 3, (j - ini) * 3, regiao[ordem[ini]]);
      ini = j;
    }
  }
  novo.computeBoundingBox();
  return novo;
}

// Gola careca (redonda) a partir do V: a borda do V na frente sobe até uma
// curva redonda perto do pescoço, e a frente embaixo dela estica junto (a
// faixa da gola vai com a borda). Devolve (x, y, z) → [y, z], ou null.
function golaCareca(P) {
  const d = CAL.careca;
  // Borda do V na frente: em cada x, o ponto mais alto da frente.
  let zs = 0, zn = 0;
  for (let i = 0; i < P.count; i++) if (P.getY(i) > 0.9) { zs += P.getZ(i); zn++; }
  const zc = zn ? zs / zn : 0;
  const PASSO = 0.005, N = Math.round(d.meiaLargura / PASSO) + 2;
  const borda = Array.from({ length: 2 * N + 1 }, () => null);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    if (z < zc + 0.03 || y < 0.75 || Math.abs(x) > d.meiaLargura + PASSO * 2) continue;
    const k = Math.round(x / PASSO) + N;
    if (!borda[k] || y > borda[k][0]) borda[k] = [y, z];
  }
  for (let k = 0; k < borda.length; k++) if (!borda[k]) borda[k] = borda[k - 1] || borda[k + 1] || [0.9, 0];
  // Média com os vizinhos: a borda sem dentes (a malha não é regular).
  const bruta = borda.map((b) => b.slice());
  for (let k = 1; k < borda.length - 1; k++) {
    borda[k] = [0, 1].map((j) => (bruta[k - 1][j] + 2 * bruta[k][j] + bruta[k + 1][j]) / 4);
  }
  const naBorda = (x) => {
    const f = x / PASSO + N, k0 = Math.max(0, Math.min(borda.length - 2, Math.floor(f))), t = f - k0;
    const a = borda[k0], b = borda[k0 + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const W = d.meiaLargura;
  const [yOmbro, zOmbro] = naBorda(W);
  return (x, y, z) => {
    const ax = Math.abs(x);
    if (ax >= W || z < zc + 0.02 || y < d.yBase) return [y, z];
    const [ht, zt] = naBorda(x);
    // Curva redonda: do ombro do V (|x| = W) até o meio da frente.
    const e = Math.sqrt(1 - (ax / W) ** 2);
    const hc = yOmbro - d.fundo * e;
    const zAlvo = zOmbro + (d.frente + zc - zOmbro) * e;
    if (hc <= ht) return [y, z];
    // Acima da borda (o avesso da faixa): sobe junto, sem esticar.
    if (y >= ht) return [y + (hc - ht), z + (zAlvo - zt)];
    const t = (y - d.yBase) / (ht - d.yBase);
    const ny = d.yBase + t * (hc - d.yBase);
    return [ny, z + (zAlvo - zt) * t * t * t];
  };
}

// Oversize a partir da gola V já preparada (regiões e UVs prontas): a
// deformação é contínua (depende só da posição), então não rasga nas
// costuras entre tronco e manga.
function deformarModelo(geoBase, d) {
  const c = CAL.camisa;
  const geo = geoBase.clone();
  const P = geo.attributes.position;
  const ombro = new THREE.Vector2(...c.manga.ombro), barra = new THREE.Vector2(...c.manga.barra);
  const eixo = new THREE.Vector2().subVectors(barra, ombro).normalize();
  const suave = (t) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
  const careca = d.careca ? golaCareca(P) : null;
  const alisar = new Uint8Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i);
    let y = P.getY(i), z = P.getZ(i);
    if (careca) {
      const y0 = y;
      [y, z] = careca(x, y, z);
      // A frente que subiu (perto do antigo bico do V) é alisada depois.
      if (y - y0 > 0.012 && y0 > 0.8) alisar[i] = 1;
    }
    const ax = Math.abs(x), lado = x < 0 ? -1 : 1;
    // Peso da manga: 0 no tronco, 1 na manga (passa suave pela cava).
    const w = y > 0.4 ? suave((ax - (interpolar(c.cava, y) - 0.05)) / 0.09) * suave((y - 0.4) / 0.08) : 0;
    let nx = x * d.largura, ny = y * d.comprimento;
    const nz = z * d.profundidade;
    if (w > 0) {
      const ao = Math.max(0, (ax - ombro.x) * eixo.x + (y - ombro.y) * eixo.y);
      const ext = ao * (d.mangaComprimento - 1) * w;
      nx += lado * (eixo.x * ext + d.ombroCaido[0] * w);
      ny += eixo.y * ext - d.ombroCaido[1] * w;
    }
    P.setXYZ(i, nx, ny, nz);
  }
  if (careca) alisarMalha(P, alisar, 8);
  P.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

// Alisa (média com os vizinhos) os vértices marcados. A malha não tem
// índice: os vértices no mesmo lugar são o mesmo ponto.
function alisarMalha(P, marcados, voltas) {
  const n = P.count;
  const id = new Int32Array(n);
  const mapa = new Map();
  const pts = [];
  for (let i = 0; i < n; i++) {
    const k = Math.round(P.getX(i) * 1e5) + "," + Math.round(P.getY(i) * 1e5) + "," + Math.round(P.getZ(i) * 1e5);
    let u = mapa.get(k);
    if (u === undefined) { u = pts.length; mapa.set(k, u); pts.push([P.getX(i), P.getY(i), P.getZ(i)]); }
    id[i] = u;
  }
  const m = pts.length;
  const marc = new Uint8Array(m);
  for (let i = 0; i < n; i++) if (marcados[i]) marc[id[i]] = 1;
  const viz = Array.from({ length: m }, () => null);
  for (let t = 0; t < n; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = id[t + k];
      if (!marc[a]) continue;
      const lista = viz[a] || (viz[a] = new Set());
      lista.add(id[t + (k + 1) % 3]);
      lista.add(id[t + (k + 2) % 3]);
    }
  }
  for (let v = 0; v < voltas; v++) {
    const novos = [];
    for (let a = 0; a < m; a++) {
      if (!marc[a] || !viz[a]) continue;
      let sx = 0, sy = 0, sz = 0;
      viz[a].forEach((b) => { sx += pts[b][0]; sy += pts[b][1]; sz += pts[b][2]; });
      const q = viz[a].size;
      novos.push([a, pts[a][0] * 0.5 + (sx / q) * 0.5, pts[a][1] * 0.5 + (sy / q) * 0.5, pts[a][2] * 0.5 + (sz / q) * 0.5]);
    }
    novos.forEach(([a, x, y, z]) => { pts[a] = [x, y, z]; });
  }
  for (let i = 0; i < n; i++) if (marc[id[i]]) P.setXYZ(i, ...pts[id[i]]);
}

const cacheModelosPorTipo = {};
async function modelos(tipo, molde) {
  if (!cacheModelos) {
    cacheModelos = carregarGlb(CAL.camisa.arquivo)
      .then((camisa) => ({ camisa: prepararCamisa(camisa) }))
      .catch((e) => { cacheModelos = null; throw e; });
  }
  const chave = chaveDoModelo(tipo, molde);
  if (chave === chaveDoModelo("golaV")) return cacheModelos; // a malha como veio
  if (!cacheModelosPorTipo[chave]) {
    const forma = formaDoModelo(tipo, molde);
    cacheModelosPorTipo[chave] = cacheModelos.then((m) => ({ camisa: deformarModelo(m.camisa, forma) }))
      .catch((e) => { delete cacheModelosPorTipo[chave]; throw e; });
  }
  return cacheModelosPorTipo[chave];
}

// ---------------- Materiais ----------------

const CORES_DEBUG = [0x2e7dd7, 0xd7432e, 0x2ea84f, 0xe0b400, 0x8a2be2];

function texturaDe(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// pecas = { frente: { canvas }, costas, mangaEsq, mangaDir, gola: { cor } }
// (a manga que faltar usa a outra — uma arte para as duas).
function materiais(pecas, opcoes) {
  const op = opcoes || {};
  const tecido = (props) => new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide, ...props });
  if (op.debug) return CORES_DEBUG.map((cor) => tecido({ color: cor }));
  const p = pecas || {};
  const tex = (id) => {
    const alvo = p[id] && p[id].canvas ? p[id] : id === "mangaDir" ? p.mangaEsq : id === "mangaEsq" ? p.mangaDir : null;
    return alvo && alvo.canvas ? tecido({ map: texturaDe(alvo.canvas) }) : tecido({ color: 0xf3f3f3 });
  };
  const golaCor = (p.gola && p.gola.cor) || "#f3f3f3";
  // Gola com estampa: a arte da tira do molde; sem ela, a cor.
  const gola = p.gola && p.gola.canvas ? tecido({ map: texturaDe(p.gola.canvas) }) : tecido({ color: new THREE.Color(golaCor) });
  return [tex("frente"), tex("costas"), tex("mangaDir"), tex("mangaEsq"), gola];
}

// ---------------- Cena ----------------

function fundoBege() {
  const c = document.createElement("canvas");
  c.width = 16; c.height = 512;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#efe2cc");
  grad.addColorStop(0.55, "#d9c09a");
  grad.addColorStop(1, "#c7a57a");
  g.fillStyle = grad; g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function luzes(cena) {
  cena.add(new THREE.HemisphereLight(0xffffff, 0x9b8466, 1.25));
  const chave = new THREE.DirectionalLight(0xffffff, 1.9);
  chave.position.set(1.6, 2.6, 3);
  chave.castShadow = true;
  chave.shadow.mapSize.set(1024, 1024);
  chave.shadow.camera.left = -2; chave.shadow.camera.right = 2;
  chave.shadow.camera.top = 2; chave.shadow.camera.bottom = -2;
  chave.shadow.radius = 6;
  cena.add(chave);
  const recorte = new THREE.DirectionalLight(0xffffff, 0.7);
  recorte.position.set(-2.5, 1.5, -2.5);
  cena.add(recorte);
}

function chao(cena) {
  const plano = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.18 }));
  plano.rotation.x = -Math.PI / 2;
  plano.receiveShadow = true;
  cena.add(plano);
}

// Uma camiseta fantasma (acima do chão, com sombra).
function boneco(mod, mats) {
  const g = new THREE.Group();
  const camisa = new THREE.Mesh(mod.camisa, mats);
  camisa.castShadow = true;
  camisa.position.y = CAL.flutua;
  g.add(camisa);
  return g;
}

// Monta a cena de uma vista: { cena, camera }.
function montar(vista, mod, mats) {
  const cena = new THREE.Scene();
  cena.background = fundoBege();
  luzes(cena);
  chao(cena);
  const camera = new THREE.PerspectiveCamera(26, 1024 / 1536, 0.05, 50);
  if (vista === "cena") {
    const frente = boneco(mod, mats);
    frente.rotation.y = -0.35;
    frente.position.set(-0.3, 0, 0.35);
    const tras = boneco(mod, mats);
    tras.rotation.y = Math.PI + 0.35;
    tras.position.set(0.5, 0, -0.8);
    cena.add(frente, tras);
    camera.position.set(0.08, 0.95, 5.6);
    camera.lookAt(0.08, 0.55, 0);
  } else {
    const camisa = boneco(mod, mats);
    if (vista === "costas") camisa.rotation.y = Math.PI;
    cena.add(camisa);
    camera.position.set(0, 0.52, 3.2);
    camera.lookAt(0, 0.49, 0);
  }
  return { cena, camera };
}

let rendererCompartilhado = null;
function renderer(w, h) {
  if (!rendererCompartilhado) {
    rendererCompartilhado = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    rendererCompartilhado.outputColorSpace = THREE.SRGBColorSpace;
    rendererCompartilhado.shadowMap.enabled = true;
    rendererCompartilhado.shadowMap.type = THREE.PCFSoftShadowMap;
    rendererCompartilhado.toneMapping = THREE.ACESFilmicToneMapping;
    rendererCompartilhado.toneMappingExposure = 1.05;
  }
  rendererCompartilhado.setPixelRatio(1);
  rendererCompartilhado.setSize(w, h, false);
  return rendererCompartilhado;
}

function suportado() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch (e) {
    return false;
  }
}

// Cenas da renderização (uma por vista), montadas uma vez: a cada mockup só
// trocam os materiais das camisetas. Os materiais (e as texturas, que vão
// para a placa de vídeo) valem para o mesmo objeto `pecas` — as três vistas
// da prévia usam as mesmas texturas, enviadas uma vez só.
const cenasProntas = {};
let matsEmUso = null; // { pecas, debug, mats }

function materiaisDaRenderizacao(pecas, opcoes) {
  const debug = !!(opcoes && opcoes.debug);
  if (matsEmUso && matsEmUso.pecas === pecas && matsEmUso.debug === debug) return matsEmUso.mats;
  if (matsEmUso) matsEmUso.mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
  matsEmUso = { pecas, debug, mats: materiais(pecas, opcoes) };
  return matsEmUso.mats;
}

function cenaDaVista(vista, mod, chaveModelo) {
  const chave = vista + ":" + chaveModelo;
  if (!cenasProntas[chave]) {
    const { cena, camera } = montar(vista, mod, []);
    const camisas = [];
    cena.traverse((o) => { if (o.isMesh && o.geometry === mod.camisa) camisas.push(o); });
    cenasProntas[chave] = { cena, camera, camisas };
  }
  return cenasProntas[chave];
}

// Mesma assinatura do mockup em foto: devolve um canvas 1024 × 1536.
async function renderizar(vista, pecas, opcoes) {
  if (!suportado()) throw new Error("Sem WebGL neste navegador.");
  const tipo = (opcoes && opcoes.modelo) || (pecas && pecas.modelo);
  const molde = pecas && pecas.molde;
  const mod = await modelos(tipo, molde);
  const mats = materiaisDaRenderizacao(pecas, opcoes);
  const { cena, camera, camisas } = cenaDaVista(vista, mod, chaveDoModelo(tipo, molde));
  camisas.forEach((m) => { m.material = mats; });
  const r = renderer(1024, 1536);
  r.render(cena, camera);
  const saida = document.createElement("canvas");
  saida.width = 1024; saida.height = 1536;
  saida.getContext("2d").drawImage(r.domElement, 0, 0);
  return saida;
}

// Adianta o download do three.js e do modelo (e o preparo da malha).
function preparar() {
  return suportado() ? modelos().then(() => true) : Promise.resolve(false);
}

// Visualizador que gira (arrastar) e aproxima (roda/pinça). Devolve { destruir }.
async function visualizador(container, pecas, opcoes) {
  if (!suportado()) throw new Error("Sem WebGL neste navegador.");
  const op = opcoes || {};
  const tipoDe = (p) => modeloValido(op.modelo || (p && p.modelo));
  let chave = chaveDoModelo(tipoDe(pecas), pecas && pecas.molde);
  const mod = await modelos(tipoDe(pecas), pecas && pecas.molde);
  let mats = materiais(pecas, op);
  const cena = new THREE.Scene();
  cena.background = fundoBege();
  luzes(cena);
  chao(cena);
  const obj = boneco(mod, mats);
  cena.add(obj);
  const r = new THREE.WebGLRenderer({ antialias: true });
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.shadowMap.enabled = true;
  // A camiseta e a luz não se mexem (só a câmera gira): a sombra é
  // calculada uma vez, não a cada quadro.
  r.shadowMap.autoUpdate = false;
  r.shadowMap.needsUpdate = true;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  // Telas de densidade 2–3 (celular): 1,5 já fica nítido com antialias e
  // desenha bem menos pixels por quadro.
  r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  container.appendChild(r.domElement);
  r.domElement.style.width = "100%";
  r.domElement.style.height = "100%";
  r.domElement.style.touchAction = "none";
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  const alvoY = 0.5;
  camera.position.set(0, alvoY + 0.05, 2.6);
  const controles = new OrbitControls(camera, r.domElement);
  controles.target.set(0, alvoY, 0);
  controles.enablePan = false;
  controles.minDistance = 1.1;
  controles.maxDistance = 4;
  controles.minPolarAngle = 0.6;
  controles.maxPolarAngle = 1.75;
  controles.autoRotate = op.girar !== false;
  controles.autoRotateSpeed = 1.2;
  let ativo = true;
  let visivel = true;
  let pedido = 0;
  let gravando = false; // foto/vídeo: o laço normal não desenha
  // Desenha só quando precisa: girando sozinho, ao arrastar/aproximar ou ao
  // mudar de tamanho — e nada com a aba escondida ou o palco fora da tela.
  const quadro = () => {
    pedido = 0;
    if (!ativo || !visivel || document.hidden || gravando) return;
    controles.update();
    r.render(cena, camera);
    if (controles.autoRotate) pedir();
  };
  const pedir = () => { if (!pedido && ativo) pedido = requestAnimationFrame(quadro); };
  controles.addEventListener("start", () => (controles.autoRotate = false));
  controles.addEventListener("change", pedir);
  const ajustar = () => {
    if (gravando) return;
    const w = container.clientWidth || 400, h = container.clientHeight || 500;
    r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    r.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    pedir();
  };
  ajustar();
  const obs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(ajustar) : null;
  if (obs) obs.observe(container);
  const io = typeof IntersectionObserver !== "undefined"
    ? new IntersectionObserver((ents) => { visivel = ents.some((e) => e.isIntersecting); pedir(); })
    : null;
  if (io) io.observe(container);
  const aba = () => pedir();
  document.addEventListener("visibilitychange", aba);
  pedir();
  // Vistas prontas (câmera em volta do alvo, na mesma distância).
  const VISTAS = { frente: [0, 1], costas: [Math.PI, 1], mangaDir: [-Math.PI / 2, 1], mangaEsq: [Math.PI / 2, 1], gola: [0, 0.75] };
  let animacao = 0;
  return {
    // Troca a arte da camiseta (o editor manda as peças novas a cada mudança).
    async atualizar(novas) {
      const novaChave = chaveDoModelo(tipoDe(novas), novas && novas.molde);
      if (novaChave !== chave) {
        chave = novaChave;
        const m = await modelos(tipoDe(novas), novas && novas.molde);
        if (!ativo) return;
        obj.traverse((o) => { if (o.isMesh) o.geometry = m.camisa; });
      }
      const antigos = mats;
      mats = materiais(novas, op);
      obj.traverse((o) => { if (o.isMesh) o.material = mats; });
      antigos.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      r.shadowMap.needsUpdate = true;
      pedir();
    },
    // Gira a câmera (animado) para mostrar uma peça: frente, costas, mangas.
    olhar(vista) {
      const v = VISTAS[vista] || VISTAS.frente;
      controles.autoRotate = false;
      const dist = camera.position.distanceTo(controles.target);
      const rel = camera.position.clone().sub(controles.target);
      const a0 = Math.atan2(rel.x, rel.z), y0 = rel.y;
      let a1 = v[0];
      while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
      while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
      const y1 = vista === "gola" ? dist * 0.55 : 0.05;
      const t0 = performance.now();
      cancelAnimationFrame(animacao);
      const passo = (t) => {
        const k = Math.min(1, (t - t0) / 450), e = 1 - Math.pow(1 - k, 3);
        const a = a0 + (a1 - a0) * e, y = y0 + (y1 - y0) * e;
        const hz = Math.sqrt(Math.max(0.01, dist * dist - y * y));
        camera.position.set(controles.target.x + hz * Math.sin(a), controles.target.y + y, controles.target.z + hz * Math.cos(a));
        camera.lookAt(controles.target);
        pedir();
        if (k < 1 && ativo) animacao = requestAnimationFrame(passo);
      };
      animacao = requestAnimationFrame(passo);
    },
    girar(ligar) { controles.autoRotate = !!ligar; pedir(); },
    // Foto em alta da vista atual (canvas `largura` × `altura`).
    foto(largura, altura) {
      const W = largura || 2160, H = altura || 2700;
      controles.autoRotate = false;
      gravando = true;
      try {
        r.setPixelRatio(1);
        r.setSize(W, H, false);
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        r.render(cena, camera);
        const c = document.createElement("canvas");
        c.width = W; c.height = H;
        c.getContext("2d").drawImage(r.domElement, 0, 0);
        return c;
      } finally {
        gravando = false;
        ajustar();
      }
    },
    // Vídeo de uma volta inteira (360°) em `segundos`, `largura` × `altura`
    // (padrão 1080 × 1350). Grava o próprio canvas (MediaRecorder): MP4
    // quando o navegador sabe, senão WebM. Resolve { blob, extensao }.
    async video(o) {
      const op2 = o || {};
      if (typeof MediaRecorder === "undefined" || !r.domElement.captureStream) throw new Error("Este navegador não grava vídeo.");
      const W = op2.largura || 1080, H = op2.altura || 1350, seg = op2.segundos || 8;
      const tipos = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
      const tipo = tipos.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      controles.autoRotate = false;
      controles.enabled = false;
      cancelAnimationFrame(animacao);
      gravando = true;
      const dist = camera.position.distanceTo(controles.target);
      const rel = camera.position.clone().sub(controles.target);
      const a0 = Math.atan2(rel.x, rel.z), y = rel.y;
      const hz = Math.sqrt(Math.max(0.01, dist * dist - y * y));
      const posAntes = camera.position.clone();
      const pos = (a) => {
        camera.position.set(controles.target.x + hz * Math.sin(a), controles.target.y + y, controles.target.z + hz * Math.cos(a));
        camera.lookAt(controles.target);
      };
      try {
        r.setPixelRatio(1);
        r.setSize(W, H, false);
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        pos(a0);
        r.render(cena, camera);
        const fluxo = r.domElement.captureStream(30);
        const rec = new MediaRecorder(fluxo, { ...(tipo ? { mimeType: tipo } : {}), videoBitsPerSecond: 10e6 });
        const pedacos = [];
        rec.ondataavailable = (e) => { if (e.data && e.data.size) pedacos.push(e.data); };
        const fim = new Promise((ok) => (rec.onstop = ok));
        rec.start(500);
        await new Promise((ok) => {
          const t0 = performance.now();
          const passo = (t) => {
            if (!ativo) return ok();
            const k = Math.min(1, (t - t0) / (seg * 1000));
            pos(a0 + k * Math.PI * 2);
            r.render(cena, camera);
            if (op2.progresso) op2.progresso(k);
            if (k < 1) requestAnimationFrame(passo);
            else setTimeout(ok, 120);
          };
          requestAnimationFrame(passo);
        });
        rec.stop();
        await fim;
        fluxo.getTracks().forEach((t) => t.stop());
        const mime = (rec.mimeType || tipo || "video/webm").split(";")[0];
        return { blob: new Blob(pedacos, { type: mime }), extensao: /mp4/.test(mime) ? "mp4" : "webm" };
      } finally {
        gravando = false;
        controles.enabled = true;
        camera.position.copy(posAntes);
        camera.lookAt(controles.target);
        if (ativo) ajustar();
      }
    },
    destruir() {
      cancelAnimationFrame(animacao);
      ativo = false;
      if (pedido) cancelAnimationFrame(pedido);
      if (obs) obs.disconnect();
      if (io) io.disconnect();
      document.removeEventListener("visibilitychange", aba);
      controles.dispose();
      mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      r.dispose();
      r.domElement.remove();
    }
  };
}

// Baixa um arquivo gerado (foto ou vídeo do 3D).
function baixar(nome, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Botões "Foto" e "Vídeo 360°" para um visualizador: `obter()` devolve o
// visualizador vivo (ou null), `nome` é o começo do nome dos arquivos e
// `aviso(texto)` mostra o andamento.
function ligarBotoesCaptura(btFoto, btVideo, obter, nome, aviso) {
  const msg = aviso || (() => {});
  if (btFoto) btFoto.onclick = () => {
    const v = obter();
    if (!v) return;
    try {
      v.foto().toBlob((b) => { if (b) baixar(nome + "-3d.png", b); }, "image/png");
    } catch (e) {
      console.error(e);
      msg(e.message || "Não foi possível tirar a foto.");
    }
  };
  if (btVideo) btVideo.onclick = async () => {
    const v = obter();
    if (!v || btVideo.disabled) return;
    btVideo.disabled = true;
    try {
      const { blob, extensao } = await v.video({ progresso: (k) => msg(`Gravando o vídeo 360°… ${Math.round(k * 100)}%`) });
      baixar(nome + "-360." + extensao, blob);
      msg("Vídeo pronto (baixado)." + (extensao === "webm" ? " Este navegador grava em WebM; o WhatsApp do celular pode pedir MP4 — no Chrome atualizado ou no Safari sai MP4." : ""));
    } catch (e) {
      console.error(e);
      msg(e.message || "Não foi possível gravar o vídeo.");
    } finally {
      btVideo.disabled = false;
    }
  };
}

const Mockup3D = { renderizar, visualizador, suportado, preparar, baixar, ligarBotoesCaptura, CAL, MODELOS };
window.Mockup3D = Mockup3D;
export default Mockup3D;
