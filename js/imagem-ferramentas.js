// ============================================================
// FERRAMENTAS DE IMAGEM DO EDITOR (tudo no navegador)
// ============================================================
// Recortar, tirar o fundo, meio-tom, vetorizar e ampliar uma imagem própria (PNG/TIFF) de
// um elemento. Cada uma abre uma janela com a prévia ao vivo; ao aplicar,
// o resultado vira um arquivo novo no Drive (PNG, ou EPS no vetorizar) e o
// elemento passa a usá-lo. O arquivo de antes fica guardado em
// `arquivo.original` para "Voltar ao original".
//
// Vetorizar usa o ImageTracer (domínio público), carregado só quando usado.

const FerramentasImagem = (function () {
  const MAX_LADO = 9000;          // maior lado do resultado (px)
  const MAX_PIXELS = 48e6;        // e o total de pixels (memória do navegador)
  const PREVIA_LADO = 720;        // prévia ao vivo

  const pausa = () => new Promise((r) => setTimeout(r, 0));

  function novoCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  async function canvasDeBlob(blob) {
    const bmp = await createImageBitmap(blob);
    const c = novoCanvas(bmp.width, bmp.height);
    c.getContext("2d").drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    return c;
  }

  function canvasDeUrl(url) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const c = novoCanvas(img.naturalWidth, img.naturalHeight);
        c.getContext("2d").drawImage(img, 0, 0);
        ok(c);
      };
      img.onerror = () => falha(new Error("Não foi possível abrir a imagem."));
      img.src = url;
    });
  }

  // Pixels do arquivo inteiro (resolução de impressão).
  async function canvasDoArquivo(a) {
    if (a && a.partes && typeof partesValidas === "function" && partesValidas(a.partes) && driveScriptUrl) {
      const bytes = await baixarArquivoDrive(driveScriptUrl, a.partes);
      const leitor = leitorDeBitmap(bytes);
      if (leitor === PngStream) return canvasDeBlob(new Blob([bytes], { type: "image/png" }));
      const info = leitor.lerCabecalho(bytes);
      return canvasDeBlob(await miniaturaDaArte(bytes, info, 1));
    }
    if (a && a.previaUrl) return canvasDeUrl(urlPreviaGrande(a.previaUrl));
    throw new Error("O arquivo desta imagem não foi encontrado.");
  }

  // Cópia reduzida (para a prévia e para medir), no máximo `lado` px.
  function reduzir(src, lado) {
    const k = Math.min(1, lado / Math.max(src.width, src.height));
    if (k >= 1) return src;
    const c = novoCanvas(src.width * k, src.height * k);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  // ---------------- Recortar ----------------
  function recortar(src, r) {
    const c = novoCanvas(r.w, r.h);
    c.getContext("2d").drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    return c;
  }

  // Menor retângulo com algum pixel visível (corta a sobra transparente).
  function limitesVisiveis(src) {
    const ctx = src.getContext("2d", { willReadFrequently: true });
    const { width: w, height: h } = src;
    const d = ctx.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
    if (x1 < 0) return { x: 0, y: 0, w, h };
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  // ---------------- Meio-tom ----------------
  // Pontos numa grade girada; o tamanho de cada ponto vem do escuro (ou do
  // claro, invertido) da imagem naquela célula. Fundo transparente.
  //   o.lpi: linhas por polegada no tamanho impresso; o.angulo (graus);
  //   o.forma: "circulo" | "quadrado" | "linha"; o.cor: "imagem" | "#rrggbb";
  //   o.inverter; o.contraste (-50..50).
  // `pxPorMm`: pixels do `src` por mm impresso; `escala`: tamanho do resultado.
  async function meioTom(src, o, pxPorMm, escala, progresso) {
    const W = src.width, H = src.height;
    const cel = Math.max(2, (25.4 / o.lpi) * pxPorMm); // célula, px do src
    // Média de cada meia-célula: a imagem reduzida (a suavização faz a média).
    const k = Math.max(1, cel / 2);
    const mw = Math.max(1, Math.ceil(W / k)), mh = Math.max(1, Math.ceil(H / k));
    const mc = novoCanvas(mw, mh);
    const mctx = mc.getContext("2d", { willReadFrequently: true });
    mctx.imageSmoothingQuality = "high";
    mctx.drawImage(src, 0, 0, mw, mh);
    const md = mctx.getImageData(0, 0, mw, mh).data;
    const amostra = (x, y) => {
      const ix = Math.min(mw - 1, Math.max(0, Math.floor(x / k)));
      const iy = Math.min(mh - 1, Math.max(0, Math.floor(y / k)));
      const i = (iy * mw + ix) * 4;
      return [md[i], md[i + 1], md[i + 2], md[i + 3]];
    };
    const ct = 1 + (Number(o.contraste) || 0) / 50;
    const umaCor = o.cor !== "imagem";
    const out = novoCanvas(W * escala, H * escala);
    const ctx = out.getContext("2d");
    ctx.scale(out.width / W, out.height / H);
    if (umaCor) ctx.fillStyle = o.cor;
    const ang = ((Number(o.angulo) || 0) * Math.PI) / 180;
    const cos = Math.cos(ang), sen = Math.sin(ang);
    // Grade no sistema girado: cobre o retângulo da imagem inteira.
    const cantos = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => [x * cos + y * sen, -x * sen + y * cos]);
    const u0 = Math.floor(Math.min(...cantos.map((c) => c[0])) / cel) - 1;
    const u1 = Math.ceil(Math.max(...cantos.map((c) => c[0])) / cel) + 1;
    const v0 = Math.floor(Math.min(...cantos.map((c) => c[1])) / cel) - 1;
    const v1 = Math.ceil(Math.max(...cantos.map((c) => c[1])) / cel) + 1;
    let caminho = umaCor ? new Path2D() : null;
    const total = v1 - v0;
    for (let j = v0; j <= v1; j++) {
      for (let i = u0; i <= u1; i++) {
        const u = (i + 0.5) * cel, v = (j + 0.5) * cel;
        const x = u * cos - v * sen, y = u * sen + v * cos;
        if (x < -cel || y < -cel || x > W + cel || y > H + cel) continue;
        const [r, g, b, a] = amostra(x, y);
        if (a < 4) continue;
        let claro = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        claro = Math.min(1, Math.max(0, (claro - 0.5) * ct + 0.5));
        let d = o.inverter ? claro : 1 - claro;
        if (!umaCor) d = 0.25 + 0.75 * d; // na cor da imagem, o claro ainda aparece
        d *= a / 255;
        if (d < 0.02) continue;
        const p = caminho || new Path2D();
        if (o.forma === "quadrado") {
          const l = cel * Math.sqrt(d);
          // Quadrado girado junto com a grade.
          const hx = (l / 2) * cos, hy = (l / 2) * sen;
          p.moveTo(x - hx + hy, y - hy - hx);
          p.lineTo(x + hx + hy, y + hy - hx);
          p.lineTo(x + hx - hy, y + hy + hx);
          p.lineTo(x - hx - hy, y - hy + hx);
          p.closePath();
        } else if (o.forma === "linha") {
          const hw = cel * 0.52, hh = (cel * d) / 2;
          const ax = hw * cos, ay = hw * sen, bx = -hh * sen, by = hh * cos;
          p.moveTo(x - ax - bx, y - ay - by);
          p.lineTo(x + ax - bx, y + ay - by);
          p.lineTo(x + ax + bx, y + ay + by);
          p.lineTo(x - ax + bx, y - ay + by);
          p.closePath();
        } else {
          const raio = Math.min(cel * 0.71, (cel / 2) * Math.sqrt(d) * 1.42);
          p.moveTo(x + raio, y);
          p.arc(x, y, raio, 0, Math.PI * 2);
        }
        if (!umaCor) {
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fill(p);
        }
      }
      if (progresso && (j - v0) % 40 === 0) {
        progresso((j - v0) / total);
        await pausa();
      }
    }
    if (umaCor) ctx.fill(caminho);
    return out;
  }

  // ---------------- Ampliar ----------------
  // Aumenta a resolução (2×, 3× ou 4×): reamostragem suave do navegador e
  // depois nitidez (máscara de nitidez) por faixas, para não travar a tela.
  // No modo "desenho" a borda (transparência) também fica nítida.
  async function ampliar(src, fator, modo, progresso) {
    let f = fator;
    f = Math.min(f, MAX_LADO / Math.max(src.width, src.height), Math.sqrt(MAX_PIXELS / (src.width * src.height)));
    const W = Math.round(src.width * f), H = Math.round(src.height * f);
    const out = novoCanvas(W, H);
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // Em passos de 2× fica mais suave do que de uma vez.
    let atual = src;
    while (atual.width * 2 < W) {
      const c = novoCanvas(atual.width * 2, atual.height * 2);
      const cx = c.getContext("2d");
      cx.imageSmoothingQuality = "high";
      cx.drawImage(atual, 0, 0, c.width, c.height);
      atual = c;
    }
    ctx.drawImage(atual, 0, 0, W, H);
    const desenho = modo === "desenho";
    const raio = Math.max(1, Math.round(f * (desenho ? 0.9 : 0.6)));
    const qtd = desenho ? 1.1 : 0.55;
    const qtdAlfa = desenho ? 1.6 : 0;
    const FAIXA = 256;
    const margem = raio * 3;
    for (let y0 = 0; y0 < H; y0 += FAIXA) {
      const ya = Math.max(0, y0 - margem), yb = Math.min(H, y0 + FAIXA + margem);
      const h = yb - ya;
      const img = ctx.getImageData(0, ya, W, h);
      const d = img.data;
      const n = W * h;
      // Canais pré-multiplicados (sem halo escuro na borda transparente).
      const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < n; i++) {
        const a = d[i * 4 + 3] / 255;
        ch[0][i] = d[i * 4] * a; ch[1][i] = d[i * 4 + 1] * a; ch[2][i] = d[i * 4 + 2] * a; ch[3][i] = d[i * 4 + 3];
      }
      const bl = ch.map((c) => desfocar(c, W, h, raio));
      const linhaIni = y0 - ya, linhaFim = Math.min(h, linhaIni + FAIXA);
      const saida = ctx.createImageData(W, linhaFim - linhaIni);
      const s = saida.data;
      for (let yy = linhaIni; yy < linhaFim; yy++) {
        for (let x = 0; x < W; x++) {
          const i = yy * W + x, o = ((yy - linhaIni) * W + x) * 4;
          let a = ch[3][i] + qtdAlfa * (ch[3][i] - bl[3][i]);
          a = Math.min(255, Math.max(0, a));
          if (a < 1) { s[o + 3] = 0; continue; }
          // Cor: o pré-multiplicado com nitidez, dividido pela transparência.
          // Na borda (quase transparente) vale a cor média em volta: sem
          // franja escura quando a borda fica mais nítida.
          const aOrig = ch[3][i] / 255, aBl = bl[3][i] / 255;
          for (let c = 0; c < 3; c++) {
            const v = aOrig > 0.5
              ? (ch[c][i] + qtd * (ch[c][i] - bl[c][i])) / aOrig
              : bl[c][i] / Math.max(0.004, aBl);
            s[o + c] = Math.min(255, Math.max(0, v));
          }
          s[o + 3] = Math.round(a);
        }
      }
      ctx.putImageData(saida, 0, y0);
      if (progresso) progresso(Math.min(1, (y0 + FAIXA) / H));
      await pausa();
    }
    return out;
  }

  // ---------------- Ampliar com IA (super-resolução) ----------------
  // Rede ESRGAN/RDN (UpscalerJS, licença MIT) rodando no navegador com o
  // TensorFlow.js (WebGL): recria bordas e texturas em vez de só esticar os
  // pixels. A imagem passa em pedaços de 128 px (com margem, sem emendas).
  // A transparência é ampliada à parte (bordas nítidas) e juntada no fim.
  // Sem WebGL (ou sem internet para baixar o modelo), cai no `ampliar` comum.
  const IA_TFJS = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
  const IA_MODELO = (tipo, s) => `https://cdn.jsdelivr.net/npm/@upscalerjs/esrgan-${tipo}@1.0.0/models/x${s}/model.json`;
  const IA_PEDACO = 128, IA_MARGEM = 8;
  const modelosIa = {};

  function carregarTf() {
    if (window.tf) return Promise.resolve(window.tf);
    if (!carregarTf.p) {
      carregarTf.p = new Promise((ok, falha) => {
        const s = document.createElement("script");
        s.src = IA_TFJS;
        s.onload = () => (window.tf ? ok(window.tf) : falha(new Error("TensorFlow.js não carregou.")));
        s.onerror = () => { carregarTf.p = null; falha(new Error("Não foi possível baixar a IA de ampliar (sem internet?).")); };
        document.head.appendChild(s);
      });
    }
    return carregarTf.p;
  }

  // O modelo fica guardado no navegador (IndexedDB) depois da 1ª vez.
  async function modeloIa(tf, tipo, s) {
    const k = tipo + s;
    if (!modelosIa[k]) {
      modelosIa[k] = (async () => {
        const local = "indexeddb://interkicks-esrgan-" + tipo + "-x" + s;
        try { return await tf.loadLayersModel(local); } catch (e) { /* ainda não guardado */ }
        const m = await tf.loadLayersModel(IA_MODELO(tipo, s));
        try { await m.save(local); } catch (e) { /* sem espaço: baixa de novo da próxima vez */ }
        return m;
      })().catch((e) => { delete modelosIa[k]; throw e; });
    }
    return modelosIa[k];
  }

  async function iaDisponivel() {
    try {
      const tf = await carregarTf();
      await tf.ready();
      if (tf.getBackend() !== "webgl") {
        try { await tf.setBackend("webgl"); await tf.ready(); } catch (e) { /* fica no que tiver */ }
      }
      return tf.getBackend() === "webgl" ? tf : null;
    } catch (e) {
      console.warn(e);
      return null;
    }
  }

  function temTransparencia(src) {
    const d = src.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, src.width, src.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
    return false;
  }

  // Cor opaca para a rede: a cor da borda do desenho "escorre" para as áreas
  // transparentes (sem halo preto ou branco em volta depois de ampliar).
  function semTransparencia(src) {
    const c = novoCanvas(src.width, src.height);
    const ctx = c.getContext("2d");
    const [r, g, b] = corMedia(src);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, c.width, c.height);
    if ("filter" in ctx) {
      [32, 16, 8, 4, 2].forEach((px) => {
        ctx.filter = `blur(${px}px)`;
        ctx.drawImage(src, 0, 0);
        ctx.drawImage(src, 0, 0);
      });
      ctx.filter = "none";
    }
    ctx.drawImage(src, 0, 0);
    return c;
  }

  function corMedia(src) {
    const d = reduzir(src, 64).getContext("2d", { willReadFrequently: true }).getImageData(0, 0, Math.min(64, src.width), Math.min(64, src.height)).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      r += d[i] * a; g += d[i + 1] * a; b += d[i + 2] * a; n += a;
    }
    return n ? [r / n, g / n, b / n].map(Math.round) : [255, 255, 255];
  }

  // A transparência como imagem cinza (opaca), para ampliar igual à cor.
  function canalAlfa(src) {
    const c = novoCanvas(src.width, src.height);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const d = src.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, src.width, src.height);
    const p = d.data;
    for (let i = 0; i < p.length; i += 4) { p[i] = p[i + 1] = p[i + 2] = p[i + 3]; p[i + 3] = 255; }
    ctx.putImageData(d, 0, 0);
    return c;
  }

  // Passa a imagem opaca `src` pela rede (escala inteira `s`: 2, 3 ou 4).
  async function rodarRede(tf, modelo, src, s, progresso) {
    const W = src.width * s, H = src.height * s;
    const out = novoCanvas(W, H);
    const octx = out.getContext("2d");
    const sctx = src.getContext("2d", { willReadFrequently: true });
    const nx = Math.ceil(src.width / IA_PEDACO), ny = Math.ceil(src.height / IA_PEDACO);
    let feitos = 0;
    for (let ty = 0; ty < ny; ty++) {
      for (let tx = 0; tx < nx; tx++) {
        const x0 = tx * IA_PEDACO, y0 = ty * IA_PEDACO;
        const w = Math.min(IA_PEDACO, src.width - x0), h = Math.min(IA_PEDACO, src.height - y0);
        const xa = Math.max(0, x0 - IA_MARGEM), ya = Math.max(0, y0 - IA_MARGEM);
        const xb = Math.min(src.width, x0 + w + IA_MARGEM), yb = Math.min(src.height, y0 + h + IA_MARGEM);
        const img = sctx.getImageData(xa, ya, xb - xa, yb - ya);
        const t = tf.tidy(() => {
          const ent = tf.browser.fromPixels(img).toFloat().expandDims(0);
          const sai = modelo.predict(ent).clipByValue(0, 255).squeeze();
          return sai.slice([(y0 - ya) * s, (x0 - xa) * s, 0], [h * s, w * s, 3]).round().toInt();
        });
        const px = await t.data();
        t.dispose();
        const pedaco = new ImageData(w * s, h * s);
        const d = pedaco.data;
        for (let i = 0, j = 0; i < px.length; i += 3, j += 4) {
          d[j] = px[i]; d[j + 1] = px[i + 1]; d[j + 2] = px[i + 2]; d[j + 3] = 255;
        }
        octx.putImageData(pedaco, x0 * s, y0 * s);
        feitos++;
        if (progresso) progresso(feitos / (nx * ny));
        await pausa();
      }
    }
    return out;
  }

  // Redimensiona com suavização alta (para o tamanho exato pedido).
  function redimensionar(src, W, H) {
    if (src.width === W && src.height === H) return src;
    let atual = src;
    // Reduzir muito de uma vez serrilha: em passos de metade.
    while (atual.width / 2 > W && atual.height / 2 > H) {
      const c = novoCanvas(atual.width / 2, atual.height / 2);
      const cx = c.getContext("2d");
      cx.imageSmoothingQuality = "high";
      cx.drawImage(atual, 0, 0, c.width, c.height);
      atual = c;
    }
    const c = novoCanvas(W, H);
    const cx = c.getContext("2d");
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(atual, 0, 0, W, H);
    return c;
  }

  // Amplia `src` pelo `fator` (qualquer, > 1) com a IA. Devolve
  // { canvas, metodo: "ia" | "comum" }. Fatores acima de 4: a IA faz 4× e o
  // resto é reamostragem com nitidez.
  async function ampliarIa(src, fator, progresso) {
    let f = Math.min(fator, MAX_LADO / Math.max(src.width, src.height), Math.sqrt(MAX_PIXELS / (src.width * src.height)));
    const W = Math.round(src.width * f), H = Math.round(src.height * f);
    const tf = await iaDisponivel();
    if (!tf) {
      const c = await ampliar(src, f, "desenho", progresso);
      return { canvas: c, metodo: "comum" };
    }
    const s = f <= 2 ? 2 : f <= 3 ? 3 : 4;
    // Imagem grande: o modelo mais leve (bem mais rápido, quase igual).
    const tipo = src.width * src.height > 2.5e6 ? "slim" : "medium";
    const avisar = (ini, peso) => (x) => progresso && progresso(ini + x * peso);
    try {
      const modelo = await modeloIa(tf, tipo, s);
      const alfa = temTransparencia(src);
      // Até 4×: reduz o resultado da rede para o tamanho exato; acima, fica no 4×.
      const wi = f > s ? src.width * s : W, hi = f > s ? src.height * s : H;
      const cor = await rodarRede(tf, modelo, alfa ? semTransparencia(src) : src, s, avisar(0, alfa ? 0.7 : 1));
      let res = redimensionar(cor, wi, hi);
      if (alfa) {
        const a = await rodarRede(tf, modelo, canalAlfa(src), s, avisar(0.7, 0.3));
        res = juntarAlfa(res, redimensionar(a, wi, hi));
      }
      if (f > s) {
        // O que passa de 4×: reamostragem com nitidez por cima da IA.
        res = await ampliar(res, W / res.width, alfa ? "desenho" : "foto");
      }
      return { canvas: res, metodo: "ia" };
    } catch (e) {
      console.warn("IA de ampliar falhou; usando a ampliação comum.", e);
      const c = await ampliar(src, f, "desenho", progresso);
      return { canvas: c, metodo: "comum" };
    }
  }

  // Põe o cinza de `alfa` como transparência de `cor` (mesmo tamanho).
  function juntarAlfa(cor, alfa) {
    const ctx = cor.getContext("2d", { willReadFrequently: true });
    const d = ctx.getImageData(0, 0, cor.width, cor.height);
    const a = alfa.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, cor.width, cor.height).data;
    const p = d.data;
    for (let i = 0; i < p.length; i += 4) p[i + 3] = a[i];
    ctx.putImageData(d, 0, 0);
    return cor;
  }

  // Ao acrescentar uma imagem: se ela fica com menos de `dpiMin` no tamanho
  // em que vai ser impressa, amplia com a IA até chegar lá. `larguraMm(w, h, dpiDoArquivo)`
  // diz a largura impressa (mm) para a imagem de w × h px. Só PNG (TIFF CMYK
  // e EPS ficam como estão). Devolve null (não precisou) ou
  // { file, dpiAntes, dpiDepois, metodo }.
  const DPI_MINIMO = 400;
  async function garantirDpi(file, opcoes) {
    const o = opcoes || {};
    const dpiMin = o.dpiMin || DPI_MINIMO;
    if (!file || !(/\.png$/i.test(file.name || "") || file.type === "image/png")) return null;
    let bmp;
    try { bmp = await createImageBitmap(file); } catch (e) { return null; }
    const w = bmp.width, h = bmp.height;
    const mm = typeof o.larguraMm === "function" ? o.larguraMm(w, h, await dpiDoArquivo(file)) : Number(o.larguraMm);
    if (!(mm > 0)) { if (bmp.close) bmp.close(); return null; }
    const dpiDe = (px) => Math.round(px / (mm / 25.4));
    const dpiAntes = dpiDe(w);
    if (dpiAntes >= dpiMin) { if (bmp.close) bmp.close(); return null; }
    const src = novoCanvas(w, h);
    src.getContext("2d").drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const fator = (dpiMin / dpiAntes) * 1.01; // folga para o arredondamento
    const andamento = o.progresso || (() => {});
    andamento("aumentando a resolução com IA (" + dpiAntes + " → " + dpiMin + " dpi)…");
    const r = await ampliarIa(src, fator, (x) => andamento(`aumentando a resolução com IA ${Math.round(x * 100)}%…`));
    if (r.canvas.width <= w) return null; // já no limite de tamanho
    andamento("gravando o PNG ampliado…");
    const dpiDepois = dpiDe(r.canvas.width);
    const blob = await pngComDpi(await canvasParaBlob(r.canvas), dpiDepois);
    const nome = (file.name || "imagem.png").replace(/\.png$/i, "") + "-hd.png";
    return { file: new File([blob], nome, { type: "image/png" }), dpiAntes, dpiDepois, metodo: r.metodo, larguraPx: r.canvas.width, alturaPx: r.canvas.height };
  }

  // ---------------- Entrada de imagem (subir JPG/PNG sem fundo) ----------------
  // dpi gravado no cabeçalho JFIF do JPG (0 se não tiver).
  function dpiDoJpeg(bytes) {
    let i = 2;
    while (i + 4 < bytes.length && bytes[i] === 0xff) {
      const marca = bytes[i + 1], tam = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marca === 0xe0 && bytes[i + 4] === 0x4a && bytes[i + 5] === 0x46 && bytes[i + 6] === 0x49 && bytes[i + 7] === 0x46) {
        const un = bytes[i + 11], x = (bytes[i + 12] << 8) | bytes[i + 13];
        return un === 1 ? x : un === 2 ? Math.round(x * 2.54) : 0;
      }
      if (marca === 0xda) break;
      i += 2 + tam;
    }
    return 0;
  }

  // Parte da borda (0..1) que tem a mesma cor do fundo: perto de 1 = fundo liso.
  function bordaLisa(c) {
    const { width: w, height: h } = c;
    const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const cor = corDasBordas(c);
    if (!cor) return 1;
    let ok = 0, n = 0;
    const ver = (x, y) => {
      const i = (y * w + x) * 4;
      n++;
      if (Math.abs(d[i] - cor[0]) + Math.abs(d[i + 1] - cor[1]) + Math.abs(d[i + 2] - cor[2]) < 60) ok++;
    };
    for (let x = 0; x < w; x += 2) { ver(x, 0); ver(x, h - 1); }
    for (let y = 0; y < h; y += 2) { ver(0, y); ver(w - 1, y); }
    return n ? ok / n : 1;
  }

  // dpi gravado no arquivo (PNG pHYs ou JPG JFIF); 0 se não tiver.
  async function dpiDoArquivo(file) {
    try {
      const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
      if (bytes[0] === 0xff && bytes[1] === 0xd8) return dpiDoJpeg(bytes);
      if (bytes[0] === 0x89 && bytes[1] === 0x50) return PngStream.lerCabecalho(new Uint8Array(await file.arrayBuffer())).dpi || 0;
    } catch (e) { /* sem dpi */ }
    return 0;
  }

  const ehJpeg = (f) => /\.jpe?g$/i.test(f.name || "") || f.type === "image/jpeg";
  const ehWebp = (f) => /\.webp$/i.test(f.name || "") || f.type === "image/webp";
  const ehPng = (f) => /\.png$/i.test(f.name || "") || f.type === "image/png";

  // Antes de subir: o que dá para oferecer. `larguraMm(w, h, dpiDoArquivo)`: largura
  // impressa (mm) no maior tamanho. Devolve null (EPS/TIFF/ilegível) ou
  // { transparente, fundoLiso, dpi, abaixoDpi }.
  async function analisarEntrada(file, larguraMm) {
    if (!file || !(ehPng(file) || ehJpeg(file) || ehWebp(file))) return null;
    let c;
    try { c = await canvasDeBlob(file); } catch (e) { return null; }
    const transparente = temTransparencia(c);
    const fundoLiso = !transparente && bordaLisa(c) >= 0.6;
    const temPreto = parteEscura(c) > 0.02;
    const mm = typeof larguraMm === "function" ? larguraMm(c.width, c.height, await dpiDoArquivo(file)) : Number(larguraMm);
    const dpi = mm > 0 ? Math.round(c.width / (mm / 25.4)) : 0;
    const r = Math.min(1, 240 / Math.max(c.width, c.height));
    const mini = novoCanvas(c.width * r, c.height * r);
    mini.getContext("2d").drawImage(c, 0, 0, mini.width, mini.height);
    return { transparente, fundoLiso, temPreto, dpi, abaixoDpi: dpi > 0 && dpi < DPI_MINIMO, mini };
  }

  // Parte (0..1) da imagem que é preta ou quase (amostrada).
  function parteEscura(c) {
    const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    const passo = Math.max(4, Math.floor(d.length / 4 / 200000) * 4);
    let n = 0, esc = 0;
    for (let i = 0; i < d.length; i += passo) {
      if (d[i + 3] < 128) continue;
      n++;
      if (Math.max(d[i], d[i + 1], d[i + 2]) < 40) esc++;
    }
    return n ? esc / n : 0;
  }

  // Tirar só o preto (o K): todo pixel escuro vira transparente, em qualquer
  // lugar da imagem (não só o fundo). O alfa acompanha o brilho (o canal mais
  // claro), com `o.tol` (0..60, % do brilho que vira 0) e `o.suave` (faixa de
  // transição); na transição a cor perde o preto que tinha misturado
  // (sem franja escura).
  async function tirarPreto(src, o, progresso) {
    const { width: w, height: h } = src;
    const out = novoCanvas(w, h);
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const lim = (Math.max(0, o.tol) / 100) * 255;
    const faixa = Math.max(1, (Math.max(0, o.suave) / 100) * 255);
    for (let p = 0, i = 0; p < d.length; p += 4, i++) {
      const v = Math.max(d[p], d[p + 1], d[p + 2]);
      if (v >= lim + faixa) continue;
      if (v <= lim) { d[p + 3] = 0; continue; }
      const f = (v - lim) / faixa;
      // Cor sem o preto misturado: o canal mais claro vai para o topo da faixa.
      const k = (lim + faixa) / v;
      d[p] = Math.min(255, d[p] * k);
      d[p + 1] = Math.min(255, d[p + 1] * k);
      d[p + 2] = Math.min(255, d[p + 2] * k);
      d[p + 3] = Math.round(d[p + 3] * f);
      if (progresso && (i & 0xfffff) === 0) { progresso(i / (w * h)); await pausa(); }
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  // Corta a sobra transparente em volta (margem de 4 px).
  function cortarSobra(c) {
    const l = limitesVisiveis(c);
    if (!(l.w > 4 && l.h > 4)) return null;
    if (l.w >= c.width - 2 && l.h >= c.height - 2) return c;
    const m = 4;
    const x0 = Math.max(0, l.x - m), y0 = Math.max(0, l.y - m);
    const w = Math.min(c.width - x0, l.w + 2 * m), h = Math.min(c.height - y0, l.h + 2 * m);
    const out = novoCanvas(w, h);
    out.getContext("2d").drawImage(c, x0, y0, w, h, 0, 0, w, h);
    return out;
  }

  // Ao subir uma imagem: JPG/WebP viram PNG e, com `o.semFundo`, o fundo liso
  // em volta do desenho sai (a cor das bordas, só o que se liga às bordas) e
  // a sobra transparente é cortada. PNG que já tem transparência fica como
  // está. Foto sem fundo liso também fica (avisa em `motivo`).
  // Devolve null (nada mudou) ou { file, convertido, fundoTirado, motivo }.
  async function prepararEntrada(file, opcoes) {
    const o = opcoes || {};
    if (!file || !(ehPng(file) || ehJpeg(file) || ehWebp(file))) return null;
    const convertido = !ehPng(file);
    if (!convertido && !o.semFundo) return null;
    const andamento = o.progresso || (() => {});
    let c;
    try { c = await canvasDeBlob(file); } catch (e) {
      if (convertido) throw new Error("Não foi possível ler esta imagem.");
      return null;
    }
    let dpi = 0;
    if (ehJpeg(file)) dpi = dpiDoJpeg(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
    else if (!convertido) {
      try { const info = PngStream.lerCabecalho(new Uint8Array(await file.arrayBuffer())); dpi = info.dpi || 0; } catch (e) { /* sem dpi */ }
    }
    let fundoTirado = false, motivo = "";
    if (o.semFundo === "preto") {
      andamento("tirando o preto…");
      const sem = cortarSobra(await tirarPreto(c, { tol: o.tolPreto == null ? 8 : o.tolPreto, suave: o.suavePreto == null ? 12 : o.suavePreto },
        (f) => andamento(`tirando o preto ${Math.round(f * 100)}%…`)));
      if (sem) { c = sem; fundoTirado = true; } else motivo = "o desenho sumiria junto";
    } else if (o.semFundo) {
      if (temTransparencia(c)) motivo = "já transparente";
      else if (bordaLisa(c) < 0.6) motivo = "sem fundo liso";
      else {
        andamento("tirando o fundo…");
        const sem = await tirarFundo(c, { tol: o.tolFundo == null ? 16 : o.tolFundo, suave: 10, contiguo: o.frestas ? false : true, cor: null },
          (f) => andamento(`tirando o fundo ${Math.round(f * 100)}%…`));
        const l = limitesVisiveis(sem);
        if (l.w > 4 && l.h > 4) {
          fundoTirado = true;
          c = sem;
          if (l.w < sem.width - 2 || l.h < sem.height - 2) {
            const m = 4;
            const x0 = Math.max(0, l.x - m), y0 = Math.max(0, l.y - m);
            const w = Math.min(sem.width - x0, l.w + 2 * m), h = Math.min(sem.height - y0, l.h + 2 * m);
            c = novoCanvas(w, h);
            c.getContext("2d").drawImage(sem, x0, y0, w, h, 0, 0, w, h);
          }
        } else motivo = "o desenho sumiria junto";
      }
    }
    if (!convertido && !fundoTirado) return motivo ? { file, convertido, fundoTirado, motivo } : null;
    andamento("gravando o PNG…");
    let blob = await canvasParaBlob(c);
    if (dpi > 0) blob = await pngComDpi(blob, dpi);
    const nome = (file.name || "imagem").replace(/\.(png|jpe?g|webp)$/i, "") + (fundoTirado ? (o.semFundo === "preto" ? "-sem-preto" : "-sem-fundo") : "") + ".png";
    return { file: new File([blob], nome, { type: "image/png" }), convertido, fundoTirado, motivo };
  }

  // Desfoque de caixa em 2 passadas (perto de um gaussiano), separável.
  function desfocar(src, w, h, r) {
    let a = src, b = new Float32Array(src.length);
    for (let passo = 0; passo < 2; passo++) {
      // Horizontal: a → b
      for (let y = 0; y < h; y++) {
        const base = y * w;
        let soma = 0;
        for (let x = -r; x <= r; x++) soma += a[base + Math.min(w - 1, Math.max(0, x))];
        for (let x = 0; x < w; x++) {
          b[base + x] = soma / (2 * r + 1);
          soma += a[base + Math.min(w - 1, x + r + 1)] - a[base + Math.max(0, x - r)];
        }
      }
      // Vertical: b → c
      const c = new Float32Array(src.length);
      for (let x = 0; x < w; x++) {
        let soma = 0;
        for (let y = -r; y <= r; y++) soma += b[Math.min(h - 1, Math.max(0, y)) * w + x];
        for (let y = 0; y < h; y++) {
          c[y * w + x] = soma / (2 * r + 1);
          soma += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
        }
      }
      a = c;
    }
    return a;
  }

  // ---------------- Tirar o fundo ----------------
  // Apaga a cor de fundo: a cor média das bordas (ou a que for clicada).
  // `o.tol` (1..60, % da maior diferença de cor), `o.suave` (0..40, faixa de
  // transição: a borda fica meio transparente e perde o tom do fundo),
  // `o.contiguo`: só o fundo ligado às bordas (ou ao ponto clicado) sai; as
  // áreas da mesma cor dentro do desenho ficam. `o.cor`: [r, g, b] ou null.
  function corDasBordas(src) {
    const ctx = src.getContext("2d", { willReadFrequently: true });
    const { width: w, height: h } = src;
    const d = ctx.getImageData(0, 0, w, h).data;
    const contagem = new Map();
    const somar = (x, y) => {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 128) return;
      const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
      const c = contagem.get(k) || [0, 0, 0, 0];
      c[0]++; c[1] += d[i]; c[2] += d[i + 1]; c[3] += d[i + 2];
      contagem.set(k, c);
    };
    for (let x = 0; x < w; x++) { somar(x, 0); somar(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { somar(0, y); somar(w - 1, y); }
    let melhor = null;
    contagem.forEach((c) => { if (!melhor || c[0] > melhor[0]) melhor = c; });
    if (!melhor) return null; // bordas já transparentes
    return [melhor[1] / melhor[0], melhor[2] / melhor[0], melhor[3] / melhor[0]].map(Math.round);
  }

  async function tirarFundo(src, o, progresso) {
    const { width: w, height: h } = src;
    const out = novoCanvas(w, h);
    const octx = out.getContext("2d", { willReadFrequently: true });
    octx.drawImage(src, 0, 0);
    const cor = o.cor || corDasBordas(src);
    if (!cor) return out;
    const img = octx.getImageData(0, 0, w, h);
    const d = img.data;
    const n = w * h;
    const lim = (Math.max(1, o.tol) / 100) * 441.7;
    const faixa = Math.max(0.5, (o.suave / 100) * 441.7);
    // Alfa pela diferença de cor: 0 = fundo, 255 = desenho.
    const alfa = new Uint8Array(n);
    const [br, bg, bb] = cor;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const dr = d[p] - br, dg = d[p + 1] - bg, db = d[p + 2] - bb;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      alfa[i] = dist <= lim ? 0 : dist >= lim + faixa ? 255 : Math.round(((dist - lim) / faixa) * 255);
      if (progresso && (i & 0xfffff) === 0) { progresso(0.4 * i / n); await pausa(); }
    }
    // Contíguo: só o que se liga às bordas (ou ao ponto clicado) por pixels
    // de fundo (alfa < 255). Preenchimento por linhas (pilha pequena).
    let dentro = null;
    if (o.contiguo) {
      dentro = new Uint8Array(n);
      const pilha = [];
      const semente = (x, y) => { if (alfa[y * w + x] < 255) pilha.push(x, y); };
      for (let x = 0; x < w; x++) { semente(x, 0); semente(x, h - 1); }
      for (let y = 0; y < h; y++) { semente(0, y); semente(w - 1, y); }
      if (o.ponto) semente(Math.min(w - 1, Math.floor(o.ponto[0] * w)), Math.min(h - 1, Math.floor(o.ponto[1] * h)));
      const passa = (i) => !dentro[i] && alfa[i] < 255;
      let voltas = 0;
      while (pilha.length) {
        const y = pilha.pop(), x = pilha.pop();
        const base = y * w;
        if (!passa(base + x)) continue;
        let xa = x, xb = x;
        while (xa > 0 && passa(base + xa - 1)) xa--;
        while (xb < w - 1 && passa(base + xb + 1)) xb++;
        for (let xx = xa; xx <= xb; xx++) dentro[base + xx] = 1;
        for (const yy of [y - 1, y + 1]) {
          if (yy < 0 || yy >= h) continue;
          const b2 = yy * w;
          let antes = false;
          for (let xx = xa; xx <= xb; xx++) {
            const ok = passa(b2 + xx);
            if (ok && !antes) pilha.push(xx, yy);
            antes = ok;
          }
        }
        if (progresso && (++voltas & 0x3fff) === 0) { progresso(0.4 + 0.3 * Math.min(1, voltas / h)); await pausa(); }
      }
    }
    // Aplica: o alfa novo multiplica o de antes; na borda meio transparente
    // tira o tom do fundo da cor (sem franja da cor do fundo).
    for (let i = 0; i < n; i++) {
      let a = alfa[i];
      if (a === 255 || (dentro && !dentro[i])) continue;
      const p = i * 4;
      if (a === 0) { d[p + 3] = 0; continue; }
      const f = a / 255;
      d[p] = Math.max(0, Math.min(255, (d[p] - (1 - f) * br) / f));
      d[p + 1] = Math.max(0, Math.min(255, (d[p + 1] - (1 - f) * bg) / f));
      d[p + 2] = Math.max(0, Math.min(255, (d[p + 2] - (1 - f) * bb) / f));
      d[p + 3] = Math.round((d[p + 3] * a) / 255);
      if (progresso && (i & 0xfffff) === 0) { progresso(0.7 + 0.3 * i / n); await pausa(); }
    }
    octx.putImageData(img, 0, 0);
    return out;
  }

  // ---------------- Vetorizar ----------------
  // Cores reduzidas e contornos em curvas (ImageTracer). `o.cores` (2..16),
  // `o.detalhe` ("baixo" | "medio" | "alto"), `o.semBranco`: tira o fundo branco.
  async function tracar(src, o) {
    const IT = await carregarLib("ImageTracer");
    const det = { baixo: { ltres: 2, qtres: 2, pathomit: 24 }, medio: { ltres: 1, qtres: 1, pathomit: 8 }, alto: { ltres: 0.5, qtres: 0.5, pathomit: 2 } }[o.detalhe] || {};
    const ctx = src.getContext("2d", { willReadFrequently: true });
    const imgd = ctx.getImageData(0, 0, src.width, src.height);
    const dados = IT.imagedataToTracedata(imgd, {
      numberofcolors: Math.max(2, Math.min(16, Number(o.cores) || 4)), colorquantcycles: 3,
      colorsampling: 2, mincolorratio: 0, blurradius: o.suavizar ? 2 : 0, blurdelta: 20,
      rightangleenhance: true, ...det
    });
    // Camadas que não entram: cor transparente e, se pedido, o branco.
    dados.usar = dados.palette.map((c) => {
      if (c.a < 128) return false;
      if (o.semBranco && c.r > 238 && c.g > 238 && c.b > 238) return false;
      return true;
    });
    return dados;
  }

  // Caminhos de uma camada: o contorno e os buracos dele (par/ímpar).
  function caminhosDaCamada(camada) {
    const lista = [];
    camada.forEach((p) => {
      if (p.isholepath) return;
      const partes = [p];
      (p.holechildren || []).forEach((i) => camada[i] && partes.push(camada[i]));
      lista.push(partes);
    });
    return lista;
  }

  function desenharTracado(dados, larg) {
    const k = larg / dados.width;
    const c = novoCanvas(larg, dados.height * k);
    const ctx = c.getContext("2d");
    ctx.scale(k, k);
    dados.layers.forEach((camada, ci) => {
      if (!dados.usar[ci]) return;
      const cor = dados.palette[ci];
      ctx.fillStyle = `rgb(${cor.r},${cor.g},${cor.b})`;
      caminhosDaCamada(camada).forEach((partes) => {
        const p = new Path2D();
        partes.forEach((pt) => {
          const seg = pt.segments;
          if (!seg.length) return;
          p.moveTo(seg[0].x1, seg[0].y1);
          seg.forEach((s) => (s.type === "L" ? p.lineTo(s.x2, s.y2) : p.quadraticCurveTo(s.x2, s.y2, s.x3, s.y3)));
          p.closePath();
        });
        ctx.fill(p, "evenodd");
      });
    });
    return c;
  }

  // EPS (CMYK) do traçado, com `wMm` × `hMm` de tamanho.
  function epsDoTracado(dados, wMm) {
    const pt = (mm) => (mm * 72) / 25.4;
    const W = pt(wMm), k = W / dados.width, H = dados.height * k;
    const n = (v) => (Math.round(v * 100) / 100).toString();
    const X = (x) => n(x * k), Y = (y) => n(H - y * k);
    const linhas = [
      "%!PS-Adobe-3.0 EPSF-3.0",
      `%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`,
      `%%HiResBoundingBox: 0 0 ${n(W)} ${n(H)}`,
      "%%Creator: Interclasse (vetorizar)",
      "%%LanguageLevel: 2",
      "%%EndComments",
      "gsave"
    ];
    dados.layers.forEach((camada, ci) => {
      if (!dados.usar[ci]) return;
      const c = dados.palette[ci];
      const r = c.r / 255, g = c.g / 255, b = c.b / 255;
      const K = 1 - Math.max(r, g, b);
      const cmy = K >= 1 ? [0, 0, 0] : [r, g, b].map((v) => (1 - v - K) / (1 - K));
      linhas.push(`${cmy.map(n).join(" ")} ${n(K)} setcmykcolor`);
      caminhosDaCamada(camada).forEach((partes) => {
        const cmds = ["newpath"];
        partes.forEach((p) => {
          const seg = p.segments;
          if (!seg.length) return;
          cmds.push(`${X(seg[0].x1)} ${Y(seg[0].y1)} moveto`);
          seg.forEach((s) => {
            if (s.type === "L") cmds.push(`${X(s.x2)} ${Y(s.y2)} lineto`);
            else {
              // Quadrática → cúbica.
              const c1x = s.x1 + (2 / 3) * (s.x2 - s.x1), c1y = s.y1 + (2 / 3) * (s.y2 - s.y1);
              const c2x = s.x3 + (2 / 3) * (s.x2 - s.x3), c2y = s.y3 + (2 / 3) * (s.y2 - s.y3);
              cmds.push(`${X(c1x)} ${Y(c1y)} ${X(c2x)} ${Y(c2y)} ${X(s.x3)} ${Y(s.y3)} curveto`);
            }
          });
          cmds.push("closepath");
        });
        cmds.push("eofill");
        linhas.push(cmds.join(" "));
      });
    });
    linhas.push("grestore", "showpage", "%%EOF", "");
    return linhas.join("\n");
  }

  // SVG (RGB) do traçado, com `wMm` de largura (viewBox nos pixels do traçado).
  function svgDoTracado(dados, wMm) {
    const hMm = (wMm * dados.height) / dados.width;
    const n = (v) => (Math.round(v * 100) / 100).toString();
    const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
    const caminhos = [];
    dados.layers.forEach((camada, ci) => {
      if (!dados.usar[ci]) return;
      const cor = hex(dados.palette[ci]);
      caminhosDaCamada(camada).forEach((partes) => {
        const d = [];
        partes.forEach((p) => {
          const seg = p.segments;
          if (!seg.length) return;
          d.push(`M${n(seg[0].x1)} ${n(seg[0].y1)}`);
          seg.forEach((sg) => d.push(sg.type === "L" ? `L${n(sg.x2)} ${n(sg.y2)}` : `Q${n(sg.x2)} ${n(sg.y2)} ${n(sg.x3)} ${n(sg.y3)}`));
          d.push("Z");
        });
        if (d.length) caminhos.push(`<path fill="${cor}" fill-rule="evenodd" d="${d.join("")}"/>`);
      });
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n(wMm)}mm" height="${n(hMm)}mm" viewBox="0 0 ${dados.width} ${dados.height}">\n${caminhos.join("\n")}\n</svg>\n`;
  }

  // ---------------- PNG com dpi ----------------
  const TABELA_CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = TABELA_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  // Põe o bloco pHYs (dpi) logo depois do IHDR.
  async function pngComDpi(blob, dpi) {
    const b = new Uint8Array(await blob.arrayBuffer());
    const ppm = Math.round(dpi / 0.0254);
    const corpo = new Uint8Array(13);
    const dv = new DataView(corpo.buffer);
    corpo.set([0x70, 0x48, 0x59, 0x73]); // "pHYs"
    dv.setUint32(4, ppm);
    dv.setUint32(8, ppm);
    corpo[12] = 1; // metro
    const bloco = new Uint8Array(4 + 13 + 4);
    const bv = new DataView(bloco.buffer);
    bv.setUint32(0, 9);
    bloco.set(corpo, 4);
    bv.setUint32(17, crc32(corpo));
    const fimIhdr = 8 + 4 + 4 + 13 + 4;
    const out = new Uint8Array(b.length + bloco.length);
    out.set(b.subarray(0, fimIhdr), 0);
    out.set(bloco, fimIhdr);
    out.set(b.subarray(fimIhdr), fimIhdr + bloco.length);
    return new Blob([out], { type: "image/png" });
  }

  function canvasParaBlob(c) {
    return new Promise((ok, falha) => c.toBlob((b) => (b ? ok(b) : falha(new Error("A imagem ficou grande demais para o navegador."))), "image/png"));
  }

  // ---------------- Janela ----------------
  const TITULOS = { recortar: "Recortar", semFundo: "Tirar fundo", meioTom: "Meio-tom", vetorizar: "Vetorizar", ampliar: "Ampliar" };
  const ICONES = { recortar: "crop", semFundo: "eraser", meioTom: "meio-tom", vetorizar: "pen-tool", ampliar: "scaling" };

  function esc(t) {
    return String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  // Abre a ferramenta. `ctx`: { arquivo, caixaMm: {w, h} (tamanho impresso
  // da imagem), nome }. Resolve com null (cancelou) ou
  // { arquivo, recorte?: {x, y, w, h} em frações da imagem }.
  function abrir(qual, ctxEl) {
    return new Promise((resolve) => {
      const fundo = document.createElement("div");
      fundo.className = "ferr-img-fundo";
      fundo.innerHTML = `
        <div class="ferr-img" role="dialog" aria-modal="true" aria-label="${esc(TITULOS[qual])}">
          <header class="ferr-img-topo"><strong>${icone(ICONES[qual])} ${esc(TITULOS[qual])}</strong>
            <span class="ferr-img-nome">${esc(ctxEl.nome || "")}</span>
            <button type="button" class="ferr-img-fechar" data-fechar aria-label="Fechar">${icone("x")}</button></header>
          <div class="ferr-img-corpo">
            <div class="ferr-img-palco"><div class="ferr-img-quadro"><canvas></canvas></div><p class="ferr-img-msg">Abrindo a imagem…</p></div>
            <div class="ferr-img-ajustes"></div>
          </div>
          <footer class="ferr-img-rodape"><span class="ferr-img-info"></span>
            <button type="button" class="secundario" data-fechar>Cancelar</button>
            <button type="button" class="secundario" data-baixar disabled title="Baixa o resultado no computador, sem trocar a imagem do desenho">${icone("download")} Baixar</button>
            <button type="button" class="botao-acento" data-aplicar disabled>Aplicar</button></footer>
        </div>`;
      document.body.appendChild(fundo);
      const $ = (s) => fundo.querySelector(s);
      const msg = $(".ferr-img-msg"), info = $(".ferr-img-info"), ajustes = $(".ferr-img-ajustes");
      const tela = $(".ferr-img-palco canvas"), quadro = $(".ferr-img-quadro");
      let fechado = false;
      const fechar = (res) => {
        if (fechado) return;
        fechado = true;
        document.removeEventListener("keydown", tecla, true);
        fundo.remove();
        resolve(res || null);
      };
      const tecla = (ev) => {
        if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); fechar(null); }
      };
      document.addEventListener("keydown", tecla, true);
      fundo.querySelectorAll("[data-fechar]").forEach((b) => (b.onclick = () => fechar(null)));
      fundo.addEventListener("pointerdown", (ev) => { if (ev.target === fundo) fechar(null); });

      const mostrar = (c) => {
        tela.width = c.width;
        tela.height = c.height;
        tela.getContext("2d").clearRect(0, 0, c.width, c.height);
        tela.getContext("2d").drawImage(c, 0, 0);
      };

      (async () => {
        let src;
        try {
          src = await canvasDoArquivo(ctxEl.arquivo);
        } catch (e) {
          console.warn(e);
          msg.textContent = e.message || "Não foi possível abrir a imagem.";
          return;
        }
        if (fechado) return;
        msg.textContent = "";
        const previa = reduzir(src, PREVIA_LADO);
        const kPrev = previa.width / src.width;
        const wMm = (ctxEl.caixaMm && ctxEl.caixaMm.w) || (src.width / 600) * 25.4;
        const pxPorMm = src.width / wMm;
        const dpiDe = (px) => Math.round((px / wMm) * 25.4);
        const aplicar = $("[data-aplicar]"), baixar = $("[data-baixar]");
        const fazer = { recortar: montarRecortar, semFundo: montarSemFundo, meioTom: montarMeioTom, vetorizar: montarVetorizar, ampliar: montarAmpliar }[qual];
        fazer({ src, previa, kPrev, wMm, pxPorMm, dpiDe, ajustes, info, msg, tela, quadro, mostrar, aplicar, baixar, fechar, nome: ctxEl.nome || "imagem" });
      })();
    });
  }

  function baixarArquivo(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Botão de baixar: gera (`gerar(andamento)` devolve um File) e baixa.
  function ligarBaixar(o, bt, gerar) {
    bt.disabled = false;
    bt.onclick = async () => {
      if (bt.disabled) return;
      bt.disabled = true;
      const andamento = (t) => { o.msg.textContent = t; };
      try {
        andamento("Gerando…");
        const f = await gerar(andamento);
        if (f) baixarArquivo(f);
        andamento(f ? "Baixado: " + f.name : "");
      } catch (e) {
        console.error(e);
        andamento(e.message || "Não foi possível baixar.");
      } finally {
        bt.disabled = false;
      }
    };
  }

  // Envia o resultado e fecha. `gerar()` devolve { file, eps? , recorte? }.
  // O botão Baixar usa o mesmo `gerar` (só o arquivo, sem enviar).
  function botaoAplicar(o, gerar) {
    if (o.baixar && !o.baixar.onclick) ligarBaixar(o, o.baixar, async (a) => { const r = await gerar(a); return r && r.file; });
    o.aplicar.disabled = false;
    o.aplicar.onclick = async () => {
      o.aplicar.disabled = true;
      const andamento = (t) => { o.msg.textContent = t; };
      try {
        andamento("Gerando…");
        const r = await gerar(andamento);
        if (!r) { o.aplicar.disabled = false; andamento(""); return; }
        andamento("Enviando…");
        let arquivo;
        const pref = "elemento-" + (slugify(r.file.name.replace(/\.[^.]+$/, "")) || "imagem");
        if (r.eps) {
          const env = await enviarArquivoDrive(driveScriptUrl, r.file, pref, (f) => andamento(`Enviando ${Math.round(f * 100)}%…`));
          const bytes = new Uint8Array(await r.file.arrayBuffer());
          guardarArquivoDriveNoCache(env.partes, bytes);
          const prev = await enviarArquivoDrive(driveScriptUrl,
            new File([await canvasParaBlob(r.previa)], r.file.name.replace(/\.eps$/i, "") + "-previa.png", { type: "image/png" }), pref);
          arquivo = { formato: "eps", epsId: env.fileId, partes: env.partes, bbox: EPS.lerBoundingBox(bytes), previaUrl: prev.url, nomeArquivo: r.file.name };
        } else {
          const d = await enviarPngProducao(r.file, pref, (t) => andamento(t ? "Enviando: " + t : ""));
          if (!d) { o.aplicar.disabled = false; andamento(""); return; }
          arquivo = { formato: "png", ...d };
        }
        o.fechar({ arquivo, recorte: r.recorte || null });
      } catch (e) {
        console.error(e);
        andamento(e.message || "Não foi possível aplicar.");
        o.aplicar.disabled = false;
      }
    };
  }

  const nomeCom = (nome, sufixo, ext) => nome.replace(/\.[^.]+$/, "") + "-" + sufixo + "." + ext;

  // -------- Recortar: arraste as alças do retângulo --------
  function montarRecortar(o) {
    const { src, previa, kPrev } = o;
    o.mostrar(previa);
    let r = { x: 0, y: 0, w: src.width, h: src.height }; // px do src
    let prop = 0; // 0 = livre
    o.ajustes.innerHTML = `
      <label class="ferr-campo">Proporção
        <select data-prop><option value="0">Livre</option><option value="${src.width / src.height}">A da imagem</option>
          <option value="1">1:1 (quadrado)</option><option value="${4 / 3}">4:3</option><option value="${3 / 4}">3:4</option><option value="${16 / 9}">16:9</option></select></label>
      <button type="button" class="secundario" data-aparar>${icone("scaling")} Cortar a sobra transparente</button>
      <button type="button" class="secundario" data-tudo>${icone("rotate-ccw")} A imagem toda</button>
      <p class="pix-ajuda">Arraste os cantos e as bordas, ou o meio para mover. A caixa na peça encolhe junto, sem mudar a escala da arte.</p>`;
    const caixa = document.createElement("div");
    caixa.className = "ferr-recorte";
    caixa.innerHTML = ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((c) => `<span class="ferr-alca a-${c}" data-alca="${c}"></span>`).join("");
    o.quadro.appendChild(caixa);
    const desenhar = () => {
      const k = o.tela.clientWidth / src.width;
      caixa.style.left = r.x * k + "px";
      caixa.style.top = r.y * k + "px";
      caixa.style.width = r.w * k + "px";
      caixa.style.height = r.h * k + "px";
      const mm = (px) => (px / o.pxPorMm).toFixed(1).replace(".", ",");
      o.info.textContent = `${Math.round(r.w)} × ${Math.round(r.h)} px · ${mm(r.w)} × ${mm(r.h)} mm na peça`;
    };
    const limitar = () => {
      r.w = Math.max(4, Math.min(src.width, r.w));
      r.h = Math.max(4, Math.min(src.height, r.h));
      r.x = Math.max(0, Math.min(src.width - r.w, r.x));
      r.y = Math.max(0, Math.min(src.height - r.h, r.y));
    };
    new ResizeObserver(desenhar).observe(o.tela);
    caixa.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      caixa.setPointerCapture(ev.pointerId);
      const alca = ev.target.dataset.alca || "";
      const k = o.tela.clientWidth / src.width;
      const x0 = ev.clientX, y0 = ev.clientY, ini = { ...r };
      const mover = (e) => {
        const dx = (e.clientX - x0) / k, dy = (e.clientY - y0) / k;
        if (!alca) { r = { ...ini, x: ini.x + dx, y: ini.y + dy }; limitar(); desenhar(); return; }
        let { x, y, w, h } = ini;
        if (alca.includes("w")) { x = Math.min(ini.x + ini.w - 4, Math.max(0, ini.x + dx)); w = ini.x + ini.w - x; }
        if (alca.includes("e")) w = Math.min(src.width - ini.x, Math.max(4, ini.w + dx));
        if (alca.includes("n")) { y = Math.min(ini.y + ini.h - 4, Math.max(0, ini.y + dy)); h = ini.y + ini.h - y; }
        if (alca.includes("s")) h = Math.min(src.height - ini.y, Math.max(4, ini.h + dy));
        if (prop) {
          if (alca === "n" || alca === "s") w = h * prop; else h = w / prop;
          if (alca.includes("w")) x = ini.x + ini.w - w;
          if (alca.includes("n")) y = ini.y + ini.h - h;
        }
        r = { x, y, w, h };
        limitar();
        desenhar();
      };
      const soltar = () => {
        caixa.removeEventListener("pointermove", mover);
        caixa.removeEventListener("pointerup", soltar);
        caixa.removeEventListener("pointercancel", soltar);
      };
      caixa.addEventListener("pointermove", mover);
      caixa.addEventListener("pointerup", soltar);
      caixa.addEventListener("pointercancel", soltar);
    });
    o.ajustes.querySelector("[data-prop]").onchange = (ev) => {
      prop = Number(ev.target.value) || 0;
      if (prop) {
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        let w = r.w, h = w / prop;
        if (h > src.height) { h = src.height; w = h * prop; }
        if (w > src.width) { w = src.width; h = w / prop; }
        r = { x: cx - w / 2, y: cy - h / 2, w, h };
        limitar();
      }
      desenhar();
    };
    o.ajustes.querySelector("[data-aparar]").onclick = () => {
      // Mede na prévia (rápido) e volta para os pixels do arquivo, com folga.
      const l = limitesVisiveis(previa);
      r = { x: Math.floor(l.x / kPrev) - 1, y: Math.floor(l.y / kPrev) - 1, w: Math.ceil(l.w / kPrev) + 2, h: Math.ceil(l.h / kPrev) + 2 };
      limitar();
      desenhar();
    };
    o.ajustes.querySelector("[data-tudo]").onclick = () => { r = { x: 0, y: 0, w: src.width, h: src.height }; desenhar(); };
    desenhar();
    botaoAplicar(o, async () => {
      const rr = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
      if (rr.x === 0 && rr.y === 0 && rr.w === src.width && rr.h === src.height) return null;
      const c = recortar(src, rr);
      const blob = await pngComDpi(await canvasParaBlob(c), o.dpiDe(src.width));
      return {
        file: new File([blob], nomeCom(o.nome, "recorte", "png"), { type: "image/png" }),
        recorte: { x: rr.x / src.width, y: rr.y / src.height, w: rr.w / src.width, h: rr.h / src.height }
      };
    });
  }

  // -------- Tirar fundo: a cor das bordas, ou clique na cor --------
  function montarSemFundo(o) {
    const auto = corDasBordas(o.previa);
    const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    const op = { tol: 12, suave: 8, contiguo: true, cor: null, ponto: null };
    o.ajustes.innerHTML = `
      <div class="ferr-campo">Cor do fundo
        <div class="ferr-linha"><span data-cor-txt></span><input type="color" data-cor value="${auto ? hex(auto) : "#ffffff"}" title="Escolher a cor" /></div>
        <button type="button" class="secundario" data-auto>${icone("rotate-ccw")} Cor das bordas</button></div>
      <label class="ferr-campo">Tolerância <small data-v="tol"></small>
        <input type="range" min="1" max="60" step="1" data-o="tol" value="${op.tol}" /></label>
      <label class="ferr-campo">Borda suave <small data-v="suave"></small>
        <input type="range" min="0" max="40" step="1" data-o="suave" value="${op.suave}" /></label>
      <label class="interruptor"><input type="checkbox" data-o="contiguo" checked /> <span>Só o fundo ligado às bordas (a mesma cor dentro do desenho fica)</span></label>
      <p class="pix-ajuda">Clique na imagem para escolher a cor que sai. Funciona melhor em artes com fundo liso (branco, preto ou uma cor). A borda suave tira a franja da cor do fundo.</p>`;
    const corTxt = o.ajustes.querySelector("[data-cor-txt]");
    const inpCor = o.ajustes.querySelector("[data-cor]");
    let vez = 0;
    const atualizar = async () => {
      const minha = ++vez;
      o.ajustes.querySelector('[data-v="tol"]').textContent = op.tol + "%";
      o.ajustes.querySelector('[data-v="suave"]').textContent = op.suave + "%";
      const c = op.cor || auto;
      corTxt.textContent = op.cor ? "Escolhida: " + hex(op.cor) : auto ? "Das bordas: " + hex(auto) : "As bordas já são transparentes";
      if (c) inpCor.value = hex(c);
      const r = await tirarFundo(o.previa, op);
      if (minha === vez) o.mostrar(r);
    };
    ligarAjustes(o.ajustes, op, atualizar);
    inpCor.addEventListener("input", () => {
      const v = inpCor.value;
      op.cor = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
      op.ponto = null;
      atualizar();
    });
    o.ajustes.querySelector("[data-auto]").onclick = () => { op.cor = null; op.ponto = null; atualizar(); };
    o.tela.style.cursor = "crosshair";
    o.tela.addEventListener("click", (ev) => {
      const r = o.tela.getBoundingClientRect();
      const fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
      const x = Math.min(o.previa.width - 1, Math.max(0, Math.floor(fx * o.previa.width)));
      const y = Math.min(o.previa.height - 1, Math.max(0, Math.floor(fy * o.previa.height)));
      const p = o.previa.getContext("2d", { willReadFrequently: true }).getImageData(x, y, 1, 1).data;
      if (p[3] < 128) return;
      op.cor = [p[0], p[1], p[2]];
      op.ponto = [fx, fy];
      atualizar();
    });
    o.info.textContent = `Resultado: PNG com fundo transparente · ${o.src.width} × ${o.src.height} px`;
    atualizar();
    botaoAplicar(o, async (andamento) => {
      const c = await tirarFundo(o.src, op, (f) => andamento(`Tirando o fundo ${Math.round(f * 100)}%…`));
      andamento("Gravando o PNG…");
      const blob = await pngComDpi(await canvasParaBlob(c), o.dpiDe(c.width));
      return { file: new File([blob], nomeCom(o.nome, "sem-fundo", "png"), { type: "image/png" }) };
    });
  }

  // -------- Meio-tom --------
  function montarMeioTom(o) {
    const op = { lpi: 25, angulo: 45, forma: "circulo", cor: "#000000", corImagem: false, inverter: false, contraste: 0 };
    o.ajustes.innerHTML = `
      <label class="ferr-campo">Tamanho do ponto <small data-v="lpi"></small>
        <input type="range" min="8" max="65" step="1" data-o="lpi" value="${op.lpi}" /></label>
      <label class="ferr-campo">Ângulo <small data-v="angulo"></small>
        <input type="range" min="0" max="90" step="1" data-o="angulo" value="${op.angulo}" /></label>
      <label class="ferr-campo">Contraste <small data-v="contraste"></small>
        <input type="range" min="-50" max="50" step="1" data-o="contraste" value="${op.contraste}" /></label>
      <div class="ferr-campo">Forma
        <div class="ferr-opcoes" data-grupo="forma">
          <button type="button" data-val="circulo" class="ativo">Círculo</button><button type="button" data-val="quadrado">Quadrado</button><button type="button" data-val="linha">Linha</button></div></div>
      <div class="ferr-campo">Cor dos pontos
        <div class="ferr-linha"><label class="interruptor"><input type="checkbox" data-o="corImagem" /> <span>A cor da imagem</span></label>
        <input type="color" data-o="cor" value="${op.cor}" title="Cor única" /></div></div>
      <label class="interruptor"><input type="checkbox" data-o="inverter" /> <span>Inverter (pontos no claro, para camiseta escura)</span></label>
      <p class="pix-ajuda">O fundo fica transparente: só os pontos vão para a camiseta.</p>`;
    let vez = 0;
    const atualizar = async () => {
      const minha = ++vez;
      o.ajustes.querySelector('[data-v="lpi"]').textContent = `${op.lpi} lpi · ${(25.4 / op.lpi).toFixed(1).replace(".", ",")} mm`;
      o.ajustes.querySelector('[data-v="angulo"]').textContent = op.angulo + "°";
      o.ajustes.querySelector('[data-v="contraste"]').textContent = (op.contraste > 0 ? "+" : "") + op.contraste;
      const c = await meioTom(o.previa, { ...op, cor: op.corImagem ? "imagem" : op.cor }, o.pxPorMm * o.kPrev, 1);
      if (minha === vez) o.mostrar(c);
    };
    ligarAjustes(o.ajustes, op, atualizar);
    atualizar();
    // Resultado: no mínimo 600 dpi no tamanho impresso (pontos lisos).
    const escala = Math.min(4, Math.max(1, (600 / 25.4) / o.pxPorMm));
    const fEsc = Math.min(escala, MAX_LADO / Math.max(o.src.width, o.src.height), Math.sqrt(MAX_PIXELS / (o.src.width * o.src.height)));
    o.info.textContent = `Resultado: ${Math.round(o.src.width * fEsc)} × ${Math.round(o.src.height * fEsc)} px · ${o.dpiDe(o.src.width * fEsc)} dpi na peça`;
    botaoAplicar(o, async (andamento) => {
      const c = await meioTom(o.src, { ...op, cor: op.corImagem ? "imagem" : op.cor }, o.pxPorMm, fEsc,
        (f) => andamento(`Gerando ${Math.round(f * 100)}%…`));
      andamento("Gravando o PNG…");
      const blob = await pngComDpi(await canvasParaBlob(c), o.dpiDe(c.width));
      return { file: new File([blob], nomeCom(o.nome, "meio-tom", "png"), { type: "image/png" }) };
    });
  }

  // -------- Vetorizar --------
  function montarVetorizar(o) {
    const op = { cores: 4, detalhe: "medio", suavizar: false, semBranco: false };
    o.ajustes.innerHTML = `
      <label class="ferr-campo">Cores <small data-v="cores"></small>
        <input type="range" min="2" max="16" step="1" data-o="cores" value="${op.cores}" /></label>
      <div class="ferr-campo">Detalhe
        <div class="ferr-opcoes" data-grupo="detalhe">
          <button type="button" data-val="baixo">Pouco</button><button type="button" data-val="medio" class="ativo">Médio</button><button type="button" data-val="alto">Muito</button></div></div>
      <label class="interruptor"><input type="checkbox" data-o="suavizar" /> <span>Suavizar antes (foto ou imagem com ruído)</span></label>
      <label class="interruptor"><input type="checkbox" data-o="semBranco" /> <span>Tirar o fundo branco</span></label>
      <button type="button" class="secundario" data-svg>${icone("download")} Baixar SVG</button>
      <p class="pix-ajuda">Sai um EPS vetorial em CMYK, que não perde qualidade em nenhum tamanho (Baixar, embaixo, leva o EPS para o computador; o SVG abre no Illustrator, Inkscape e Corel). Funciona melhor em logos e desenhos com poucas cores.</p>`;
    ligarBaixar(o, o.ajustes.querySelector("[data-svg]"), async (andamento) => {
      andamento("Vetorizando na resolução final…");
      await pausa();
      const dados = await tracar(reduzir(o.src, 1800), op);
      return new File([svgDoTracado(dados, o.wMm)], nomeCom(o.nome, "vetor", "svg"), { type: "image/svg+xml" });
    });
    const ladoPrevia = 600;
    const fonte = reduzir(o.src, ladoPrevia);
    let vez = 0;
    const atualizar = async () => {
      const minha = ++vez;
      o.ajustes.querySelector('[data-v="cores"]').textContent = op.cores;
      o.msg.textContent = "Vetorizando…";
      await pausa();
      try {
        const dados = await tracar(fonte, op);
        if (minha !== vez) return;
        o.mostrar(desenharTracado(dados, Math.min(o.previa.width * 1.5, 900)));
        const nCam = dados.layers.reduce((t, c, i) => t + (dados.usar[i] ? caminhosDaCamada(c).length : 0), 0);
        o.info.textContent = `${dados.usar.filter(Boolean).length} cores · ${nCam} formas`;
        o.msg.textContent = "";
      } catch (e) {
        console.warn(e);
        if (minha === vez) o.msg.textContent = e.message || "Não foi possível vetorizar.";
      }
    };
    ligarAjustes(o.ajustes, op, atualizar, 350);
    atualizar();
    botaoAplicar(o, async (andamento) => {
      andamento("Vetorizando na resolução final…");
      await pausa();
      const dados = await tracar(reduzir(o.src, 1800), op);
      const eps = epsDoTracado(dados, o.wMm);
      return {
        eps: true,
        file: new File([eps], nomeCom(o.nome, "vetor", "eps"), { type: "application/postscript" }),
        previa: desenharTracado(dados, Math.min(2000, Math.max(800, o.src.width)))
      };
    });
  }

  // -------- Ampliar --------
  function montarAmpliar(o) {
    const op = { fator: 2, modo: "ia" };
    o.ajustes.innerHTML = `
      <div class="ferr-campo">Aumentar
        <div class="ferr-opcoes" data-grupo="fator">
          <button type="button" data-val="2" class="ativo">2×</button><button type="button" data-val="3">3×</button><button type="button" data-val="4">4×</button></div></div>
      <div class="ferr-campo">Tipo de imagem
        <div class="ferr-opcoes" data-grupo="modo">
          <button type="button" data-val="ia" class="ativo">IA (super-resolução)</button><button type="button" data-val="foto">Foto</button><button type="button" data-val="desenho">Desenho / logo</button></div></div>
      <p class="pix-ajuda">IA: uma rede neural (ESRGAN) recria bordas e texturas no tamanho maior, no próprio navegador (a 1ª vez baixa o modelo, uns 3 MB). Foto e Desenho só esticam e reforçam a nitidez. Para logos de cores chapadas, o Vetorizar também é uma boa saída.</p>
      <p class="pix-ajuda" data-dpi></p>`;
    // Prévia: um pedaço do meio em tamanho real (antes | depois).
    let vez = 0;
    const atualizar = async () => {
      const minha = ++vez;
      const f = Number(op.fator);
      const lado = Math.min(o.src.width, o.src.height, Math.round(260 / f));
      const rx = Math.round((o.src.width - lado) / 2), ry = Math.round((o.src.height - lado) / 2);
      const pedaco = recortar(o.src, { x: rx, y: ry, w: lado, h: lado });
      const depois = op.modo === "ia" ? (await ampliarIa(pedaco, f)).canvas : await ampliar(pedaco, f, op.modo);
      if (minha !== vez) return;
      const c = novoCanvas(depois.width * 2 + 12, depois.height);
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(pedaco, 0, 0, depois.width, depois.height);
      ctx.drawImage(depois, depois.width + 12, 0);
      o.mostrar(c);
      const fe = Math.min(f, MAX_LADO / Math.max(o.src.width, o.src.height), Math.sqrt(MAX_PIXELS / (o.src.width * o.src.height)));
      const W = Math.round(o.src.width * fe), H = Math.round(o.src.height * fe);
      o.ajustes.querySelector("[data-dpi]").innerHTML = `Agora: <strong>${o.dpiDe(o.src.width)} dpi</strong> na peça → depois: <strong>${o.dpiDe(W)} dpi</strong>` +
        (fe < f - 0.01 ? " (limitado pelo tamanho máximo)" : "");
      o.info.textContent = `Antes (esquerda) e depois (direita), no meio da imagem · resultado ${W} × ${H} px`;
    };
    ligarAjustes(o.ajustes, op, atualizar);
    atualizar();
    botaoAplicar(o, async (andamento) => {
      const prog = (f) => andamento(`Ampliando ${Math.round(f * 100)}%…`);
      const c = op.modo === "ia" ? (await ampliarIa(o.src, Number(op.fator), prog)).canvas : await ampliar(o.src, Number(op.fator), op.modo, prog);
      andamento("Gravando o PNG…");
      const blob = await pngComDpi(await canvasParaBlob(c), o.dpiDe(c.width));
      return { file: new File([blob], nomeCom(o.nome, "ampliada", "png"), { type: "image/png" }) };
    });
  }

  // Liga os controles (range, checkbox, cor e grupos de botões) a `op`.
  function ligarAjustes(raiz, op, mudou, espera) {
    let t = null;
    const avisar = () => { clearTimeout(t); t = setTimeout(mudou, espera || 120); };
    raiz.querySelectorAll("[data-o]").forEach((inp) => {
      const k = inp.dataset.o;
      inp.addEventListener("input", () => {
        op[k] = inp.type === "checkbox" ? inp.checked : inp.type === "range" ? Number(inp.value) : inp.value;
        avisar();
      });
    });
    raiz.querySelectorAll("[data-grupo]").forEach((g) => {
      g.querySelectorAll("[data-val]").forEach((b) => {
        b.onclick = () => {
          g.querySelectorAll("[data-val]").forEach((x) => x.classList.toggle("ativo", x === b));
          op[g.dataset.grupo] = b.dataset.val;
          avisar();
        };
      });
    });
  }

  return { abrir, TITULOS, ICONES, canvasDoArquivo, tirarFundo, corDasBordas, meioTom, ampliar, ampliarIa, garantirDpi, prepararEntrada, tirarPreto, analisarEntrada, dpiDoArquivo, DPI_MINIMO, tracar, epsDoTracado, svgDoTracado, limitesVisiveis };
})();
