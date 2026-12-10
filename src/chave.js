// Desenho da chave do torneio: em imagem (página HTML fotografada pelo Browser Run da Cloudflare)
// e, se a imagem falhar, em texto colorido (bloco ```ansi do Discord).
//
// A "vista" que chega aqui já vem montada pelo torneio.js:
//   { nome, participantes, tamanho, rodadas: [[confronto]], campeao, faseAtual }
//   confronto = { a, b, estado, vence: 'a'|'b'|null, desempate: bool, bye: bool }
//   a / b = { nome (null = a definir), pts (null = sem placar) }
//   estado = aguardando | pronto | votando | empate | decidido

/** Nome da fase pelo número de participantes que ainda estão nela. */
export function nomeFase(tamanho, rodada) {
  const k = tamanho >> rodada;
  return { 2: 'Final', 4: 'Semifinal', 8: 'Quartas', 16: 'Oitavas' }[k] ?? `${rodada + 1}ª fase`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const vencedorDe = (m) => (m.vence ? m[m.vence].nome : null);

// ------------------------------------------------------------------ imagem

const CW = 218, LH = 26, MH = LH * 2 + 1, GV = 16, GH = 38, PAD = 56, TOP = 236, CEN = 420;

const BALANCA = (cor) =>
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${cor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M7 21h10M4 7h16M4 7l-3 7a3.5 3.5 0 0 0 6 0zM20 7l-3 7a3.5 3.5 0 0 0 6 0z"/></svg>`;

const TROFEU = `
<svg class="trofeu" viewBox="0 0 120 130" width="150" height="162">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset=".45" stop-color="#ffc83d"/><stop offset="1" stop-color="#b8860b"/></linearGradient></defs>
  <path d="M30 10h60v28c0 22-13 38-30 38S30 60 30 38z" fill="url(#g)"/>
  <path d="M30 18H14c0 20 8 30 22 32M90 18h16c0 20-8 30-22 32" fill="none" stroke="url(#g)" stroke-width="7" stroke-linecap="round"/>
  <path d="M52 74h16v20H52z" fill="url(#g)"/><path d="M36 94h48l6 14H30z" fill="url(#g)"/>
  <rect x="24" y="108" width="72" height="14" rx="3" fill="url(#g)"/>
  <path d="M60 24l5 10 11 1.5-8 7.5 2 11-10-5.5-10 5.5 2-11-8-7.5 11-1.5z" fill="#fff8d6" opacity=".9"/>
</svg>`;

/** Página HTML da chave, no estilo "campeonato": dois lados que se encontram na final, no centro. */
export function htmlChave(vista) {
  const { rodadas, campeao } = vista;
  const R = rodadas.length;
  const nLado = R - 1;
  const metade = nLado ? rodadas[0].length / 2 : 0;
  const alturaChave = metade ? metade * (MH + GV) - GV : MH;
  const area = Math.max(alturaChave, 600);
  const CY = TOP + area / 2;
  const topo = CY - alturaChave / 2;
  const ladoW = nLado ? nLado * CW + (nLado - 1) * GH : 0;
  const W = nLado ? PAD * 2 + ladoW * 2 + GH * 2 + CEN : 1000;
  const H = TOP + area + 120;

  const cards = [];
  const linhas = [];
  const corFio = (m) =>
    m.estado !== 'decidido' ? 'fio-aberto' : campeao && vencedorDe(m) === campeao ? 'fio-ouro' : m.desempate ? 'fio-empate' : 'fio';

  function card(m, x, cy, lado) {
    const linha = (k) => {
      const e = m[k];
      const passou = m.vence === k;
      let cls = '';
      if (m.bye && k === 'b') cls = 'vazio';
      else if (!e.nome) cls = 'vazio';
      else if (m.estado === 'empate') cls = 'empate';
      else if (m.estado === 'decidido') cls = passou ? (m.desempate ? 'empate' : 'passou') : m.desempate ? 'perdeu-empate' : 'perdeu';
      const ouro = passou && campeao && e.nome === campeao ? ' ouro' : '';
      const texto = m.bye && k === 'b' ? 'passa direto' : e.nome ? esc(e.nome) : 'A definir';
      const tag = passou && m.desempate ? `<span class="tag">${BALANCA('#2a1d00')}</span>` : '';
      return `<div class="ent ${cls}${ouro}"><span class="pts">${e.pts ?? ''}</span><span class="nome">${texto}</span>${tag}</div>`;
    };
    const extra = m.estado === 'votando' ? ' votando' : '';
    cards.push(`<div class="card ${lado}${extra}" style="left:${x}px;top:${cy - MH / 2}px">${linha('a')}${linha('b')}</div>`);
  }

  for (const lado of nLado ? ['esq', 'dir'] : []) {
    let centros = Array.from({ length: metade }, (_, j) => topo + j * (MH + GV) + MH / 2);
    for (let r = 0; r < nLado; r++) {
      const rod = rodadas[r];
      const q = rod.length / 2;
      const parte = lado === 'esq' ? rod.slice(0, q) : rod.slice(q);
      const x = lado === 'esq' ? PAD + r * (CW + GH) : W - PAD - CW - r * (CW + GH);
      parte.forEach((m, j) => card(m, x, centros[j], lado));
      const x0 = lado === 'esq' ? x + CW : x;
      if (r === nLado - 1) {
        linhas.push([`M${x0} ${centros[0]}H${lado === 'esq' ? W / 2 - 150 : W / 2 + 150}`, corFio(parte[0])]);
        break;
      }
      const s = lado === 'esq' ? 1 : -1;
      const xm = x0 + (s * GH) / 2;
      const x1 = x0 + s * GH;
      const prox = [];
      for (let j = 0; j < parte.length; j += 2) {
        const a = centros[j], b = centros[j + 1], meio = (a + b) / 2;
        linhas.push([`M${x0} ${a}H${xm}V${meio}`, corFio(parte[j])]);
        linhas.push([`M${x0} ${b}H${xm}V${meio}`, corFio(parte[j + 1])]);
        const pares = [parte[j], parte[j + 1]];
        const aberto = pares.some((m) => m.estado !== 'decidido');
        const ouro = campeao && pares.some((m) => vencedorDe(m) === campeao);
        linhas.push([`M${xm} ${meio}H${x1}`, aberto ? 'fio-aberto' : ouro ? 'fio-ouro' : 'fio']);
        prox.push(meio);
      }
      centros = prox;
    }
  }
  const final = rodadas[R - 1][0];
  card(final, W / 2 - 150, CY, 'final');

  const fases = [];
  for (let r = 0; r < nLado; r++) {
    const nome = nomeFase(vista.tamanho, r);
    fases.push(`<div class="fase" style="left:${PAD + r * (CW + GH)}px">${nome}</div>`);
    fases.push(`<div class="fase" style="left:${W - PAD - CW - r * (CW + GH)}px">${nome}</div>`);
  }

  const centro = campeao
    ? `${TROFEU}<div class="rotulo">CAMPEÃO</div><div class="campeao">${esc(campeao)}</div>`
    : `<div class="apagado">${TROFEU}</div><div class="rotulo">EM ANDAMENTO</div><div class="fase-atual">${esc(vista.faseAtual ?? '')}</div>`;

  const chips = [
    `<span class="chip"><b>${vista.participantes}</b> participantes</span>`,
    `<span class="chip"><b>${R}</b> ${R === 1 ? 'fase' : 'fases'}</span>`,
    campeao ? `<span class="chip">campeão: <b>${esc(campeao)}</b></span>` : `<span class="chip">agora: <b>${esc(vista.faseAtual ?? '')}</b></span>`,
  ].join('');

  const legenda = [
    '<span><i style="background:#00e676"></i>passou</span>',
    `<span><i style="background:#ffc400"></i>empate (${BALANCA('#ffc400')} = quem passou, decidido pela organização)</span>`,
    campeao
      ? '<span><i style="background:#ffd54a;box-shadow:0 0 10px #ffcc33"></i>caminho do campeão</span>'
      : '<span><i style="background:transparent;border:2px solid #a78bfa;box-shadow:0 0 8px #a78bfa"></i>em votação</span>',
    '<span><i style="background:rgba(255,255,255,.1);border:1px solid #6f7890"></i>eliminado</span>',
  ].join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Oxanium:wght@600;700;800&family=Inter:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
  * { box-sizing:border-box; }
  body { margin:0; }
  #c { position:relative; width:${W}px; height:${H}px; overflow:hidden; font-family:Inter, 'Segoe UI', sans-serif;
       background:
         radial-gradient(1100px 700px at 50% ${CY}px, rgba(255,190,40,.16), transparent 60%),
         radial-gradient(900px 600px at 0% 0%, rgba(124,58,237,.35), transparent 60%),
         radial-gradient(900px 700px at 100% 100%, rgba(16,185,129,.22), transparent 60%),
         linear-gradient(180deg, #0b0f1e, #070a14); }
  #c::before { content:''; position:absolute; inset:0;
       background-image: linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px);
       background-size: 40px 40px; }
  .titulo { position:absolute; top:40px; left:40px; right:40px; text-align:center; font-family:Oxanium; font-weight:800; font-size:76px; letter-spacing:6px; text-transform:uppercase;
       white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
       background:linear-gradient(180deg,#ffffff 20%,#9be7c0); -webkit-background-clip:text; color:transparent; filter:drop-shadow(0 4px 18px rgba(0,255,140,.25)); }
  .sub { position:absolute; top:136px; width:100%; display:flex; justify-content:center; gap:14px; }
  .chip { font-family:Oxanium; font-weight:700; font-size:18px; letter-spacing:2px; text-transform:uppercase; color:#c9d1e6; padding:6px 16px; border-radius:999px;
       background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.12); }
  .chip b { color:#ffd54a; }
  .fase { position:absolute; top:${TOP - 40}px; width:${CW}px; text-align:center; font-family:Oxanium; font-weight:700; font-size:15px; letter-spacing:3px; text-transform:uppercase; color:#7f8aa8; }
  .card { position:absolute; width:${CW}px; border-radius:9px; overflow:hidden; background:rgba(20,26,46,.92); border:1px solid rgba(255,255,255,.10);
       box-shadow:0 6px 18px rgba(0,0,0,.45); }
  .card.votando { border:2px solid #a78bfa; box-shadow:0 0 18px rgba(167,139,250,.65), 0 6px 18px rgba(0,0,0,.45); }
  .card.final { width:300px; transform:scale(1.25); transform-origin:center; border:1px solid rgba(255,213,74,.6); box-shadow:0 0 40px rgba(255,190,40,.35), 0 8px 24px rgba(0,0,0,.5); }
  .card.final.votando { border:2px solid #a78bfa; box-shadow:0 0 30px rgba(167,139,250,.7), 0 8px 24px rgba(0,0,0,.5); }
  .ent { height:${LH}px; display:flex; align-items:center; font-size:14px; font-weight:600; color:#d7dcea; }
  .ent + .ent { border-top:1px solid rgba(255,255,255,.08); }
  .pts { width:30px; height:100%; display:flex; align-items:center; justify-content:center; font-family:Oxanium; font-weight:800; font-size:15px; background:rgba(255,255,255,.06); flex:none; }
  .nome { padding:0 9px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1; }
  .dir .ent { flex-direction:row-reverse; } .dir .nome { text-align:right; }
  .tag { padding:0 6px; display:flex; align-items:center; }
  .passou { background:linear-gradient(90deg,#00e676,#00c853); color:#03210f; font-weight:800; }
  .dir .passou { background:linear-gradient(270deg,#00e676,#00c853); }
  .passou .pts { background:rgba(0,0,0,.18); color:#03210f; }
  .passou.ouro { box-shadow: inset 0 0 0 2px #ffd54a; }
  .empate { background:linear-gradient(90deg,#ffe14d,#ffc400); color:#2a1d00; font-weight:800; }
  .empate .pts { background:rgba(0,0,0,.15); }
  .empate.ouro { box-shadow: inset 0 0 0 2px #fff3b0; }
  .perdeu { color:#6f7890; } .perdeu .pts { color:#6f7890; }
  .perdeu-empate { color:#c9a83a; } .perdeu-empate .pts { color:#c9a83a; }
  .vazio { color:#59627a; font-style:italic; }
  svg.fios { position:absolute; left:0; top:0; }
  .fio { stroke:#2fd27a; stroke-opacity:.55; } .fio-empate { stroke:#ffc400; stroke-opacity:.7; } .fio-aberto { stroke:#3a4360; stroke-dasharray:5 5; }
  .fio-ouro { stroke:#ffd54a; }
  .centro { position:absolute; left:${W / 2 - 220}px; width:440px; text-align:center; }
  .trofeu { filter:drop-shadow(0 0 28px rgba(255,200,60,.7)); }
  .apagado { opacity:.35; filter:grayscale(.6); }
  .rotulo { font-family:Oxanium; font-weight:700; font-size:20px; letter-spacing:8px; color:#ffd54a; margin-top:6px; }
  .campeao { font-family:Oxanium; font-weight:800; font-size:64px; line-height:1.05; letter-spacing:2px; overflow-wrap:anywhere;
       background:linear-gradient(180deg,#fff6c9,#ffc83d 55%,#d89a00); -webkit-background-clip:text; color:transparent; filter:drop-shadow(0 0 22px rgba(255,190,40,.45)); }
  .fase-atual { font-family:Oxanium; font-weight:800; font-size:46px; letter-spacing:3px; text-transform:uppercase; color:#e6e9f5; }
  .legenda { position:absolute; bottom:34px; width:100%; display:flex; justify-content:center; gap:34px; font-size:15px; font-weight:600; color:#9aa3bb; }
  .legenda i { display:inline-block; width:22px; height:12px; border-radius:3px; margin-right:9px; vertical-align:-1px; }
  .legenda svg { vertical-align:-3px; }
</style></head><body><div id="c">
  <div class="titulo">${esc(vista.nome)}</div>
  <div class="sub">${chips}</div>
  ${fases.join('')}
  <div class="fase" style="left:${W / 2 - CW / 2}px;top:${CY + 70}px;color:#ffd54a">Final</div>
  <svg class="fios" width="${W}" height="${H}">
    <defs><filter id="brilho" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter></defs>
    <g fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      ${linhas.map(([d, c]) => `<path class="${c}" d="${d}"/>`).join('')}
    </g>
    <g fill="none" stroke="#ffcc33" stroke-width="7" opacity=".55" filter="url(#brilho)">
      ${linhas.filter(([, c]) => c === 'fio-ouro').map(([d]) => `<path d="${d}"/>`).join('')}
    </g>
  </svg>
  ${cards.join('\n')}
  <div class="centro" style="top:${CY - 330}px">${centro}</div>
  <div class="legenda">${legenda}</div>
</div></body></html>`;
  return { html, largura: W, altura: H };
}

/**
 * Fotografa a página pelo Browser Run da Cloudflare (grátis: 10 min/dia, 1 foto a cada 10 s).
 * Devolve os bytes do PNG ou null (sem token, limite do dia, erro): aí o bot posta a chave em texto.
 */
export async function gerarImagem(env, { html, largura, altura }, { tentarDeNovo = false } = {}) {
  if (!env.CLOUDFLARE_BROWSER_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) return null;
  for (let tentativa = 0; tentativa < (tentarDeNovo ? 2 : 1); tentativa++) {
    if (tentativa) await new Promise((ok) => setTimeout(ok, 11000)); // limite de 1 foto a cada 10 s
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/browser-rendering/screenshot`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.CLOUDFLARE_BROWSER_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          html,
          viewport: { width: largura, height: altura, deviceScaleFactor: 1.5 },
          gotoOptions: { waitUntil: 'networkidle0', timeout: 30000 },
          screenshotOptions: { type: 'png' },
        }),
      });
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('image/')) return await r.arrayBuffer();
      console.error('Browser Run recusou a foto', r.status, (await r.text().catch(() => '')).slice(0, 300));
      if (r.status !== 429) return null;
    } catch (e) {
      console.error('Browser Run falhou', e);
      return null;
    }
  }
  return null;
}

// ------------------------------------------------------------------ texto (plano B)

const ESC = '\u001b';
const COR = { v: `${ESC}[1;32m`, e: `${ESC}[1;33m`, p: `${ESC}[0;30m`, x: `${ESC}[1;34m`, a: `${ESC}[0m`, t: `${ESC}[1m` };
const N = 13;
const W = 2 + 1 + N + 2;

function celula(ent, est, bye) {
  const pts = ent.pts == null ? '  ' : String(ent.pts).padStart(2);
  const nome = bye ? '—' : ent.nome ?? 'a definir';
  const txt = `${pts} ${nome.slice(0, N)}`;
  return [[txt + ' ' + '─'.repeat(W - txt.length - 1), est]];
}

/** Desenha uma parte da chave (as fases dadas, com os confrontos já recortados) em caracteres. */
function desenhar(rodadas, titulos, campeao) {
  const n = rodadas[0].length * 2;
  const linhas = Array.from({ length: n }, () => []);
  let pos = Array.from({ length: n }, (_, i) => i);
  let ultimo = null;
  rodadas.forEach((rodada, r) => {
    const novas = [];
    const pedacos = new Map();
    rodada.forEach((m, j) => {
      const la = pos[2 * j], lb = pos[2 * j + 1];
      const est = (lado) =>
        m.estado === 'votando' ? 'x' : m.estado === 'empate' || m.desempate ? 'e' : m.estado !== 'decidido' ? 'a' : m.vence === lado ? 'v' : 'p';
      const corJogo = m.estado === 'decidido' ? (m.desempate ? 'e' : 'v') : m.estado === 'empate' ? 'e' : 'a';
      pedacos.set(la, [...celula(m.a, est('a')), ['┐', est('a')], [' ', null]]);
      for (let l = la + 1; l < lb; l++) pedacos.set(l, [[' '.repeat(W), null], ['│', est('a')], [' ', null]]);
      pedacos.set(lb, [...celula(m.b, est('b'), m.bye), ['┴─', corJogo]]);
      novas.push(lb);
      if (r === rodadas.length - 1 && m.vence) ultimo = { linha: lb, nome: m[m.vence].nome };
    });
    for (let l = 0; l < n; l++) linhas[l].push(...(pedacos.get(l) ?? [[' '.repeat(W + 2), null]]));
    pos = novas;
  });
  if (ultimo) linhas[ultimo.linha].push([` ${campeao ? '🏆 ' : ''}${ultimo.nome}`, 'v']);
  const cab = titulos.map((t) => t.padEnd(W + 2)).join('').trimEnd();
  const texto = linhas.map((segs) => {
    let atual = null;
    let s = '';
    for (const [txt, cor] of segs) {
      if (cor && cor !== atual) {
        s += COR[cor];
        atual = cor;
      }
      s += txt;
    }
    return s.trimEnd();
  });
  return '```ansi\n' + COR.t + cab + '\n' + texto.join('\n') + COR.a + '\n```';
}

/**
 * A chave em mensagens de texto (cada uma cabe nos 2.000 caracteres do Discord).
 * Até 16 participantes: uma mensagem. Mais que isso: uma por grupo de 16 até as quartas, e a fase final.
 */
export function textoChave(vista) {
  const { rodadas, tamanho, campeao } = vista;
  const R = rodadas.length;
  const titulos = (de, ate) => Array.from({ length: ate - de }, (_, k) => nomeFase(tamanho, de + k));
  if (R <= 4) return [`**${vista.nome}**\n` + desenhar(rodadas, [...titulos(0, R), campeao ? 'Campeão' : ''], !!campeao)];
  const grupos = tamanho / 16;
  const msgs = [];
  for (let g = 0; g < grupos; g++) {
    const parte = rodadas.slice(0, 4).map((rod, r) => rod.slice((g * 8) >> r, ((g + 1) * 8) >> r));
    msgs.push(`**${vista.nome} · chave ${String.fromCharCode(65 + g)}**\n` + desenhar(parte, [...titulos(0, 4), nomeFase(tamanho, 4)], false));
  }
  msgs.push(`**${vista.nome} · fase final**\n` + desenhar(rodadas.slice(4), [...titulos(4, R), campeao ? 'Campeão' : ''], !!campeao));
  return msgs;
}
