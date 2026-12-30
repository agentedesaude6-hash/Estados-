import http from 'node:http';
import { readFileSync } from 'node:fs';
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';

const page = readFileSync(new URL('./index.html', import.meta.url));
const clients = new Set();
let conn = null, atual = '', status = 'Desconectado';

const send = (d) => { for (const r of clients) r.write(`data: ${JSON.stringify(d)}\n\n`); };
const setStatus = (s) => { status = s; send({ tipo: 'status', texto: s }); };
const foto = (u) => (u?.avatarThumb ?? u?.profilePicture)?.urlList?.[0] ?? u?.profilePicture?.url?.[0] ?? '';
const quem = (d) => ({ foto: foto(d.user), id: d.user?.displayId ?? d.user?.uniqueId ?? '?', nome: d.user?.nickname || d.user?.displayId || d.user?.uniqueId || 'Alguém' });

async function ligar(user) {
  if (user === atual && conn) return setStatus(status);
  conn?.disconnect();
  atual = user;
  const c = conn = new TikTokLiveConnection(user, {
    processInitialData: false,
    enableExtendedGiftInfo: false,
    signApiKey: process.env.SIGN_API_KEY || undefined,
  });
  const tentar = () => setTimeout(() => { if (conn === c) { atual = ''; ligar(user); } }, 30000);
  let caiu = false;
  const queda = (msg) => { if (conn !== c || caiu) return; caiu = true; setStatus(msg); tentar(); };

  c.on(WebcastEvent.CHAT, (d) => send({ tipo: 'chat', ...quem(d), texto: d.content ?? d.comment ?? '' }));
  const acao = (evento, tipo) => c.on(evento, (d) => send({ tipo, ...quem(d), qtd: Number(d.count ?? d.likeCount) || 1 }));
  acao(WebcastEvent.FOLLOW, 'seguiu');
  acao(WebcastEvent.SHARE, 'compartilhou');
  acao(WebcastEvent.LIKE, 'curtiu');
  acao(WebcastEvent.MEMBER, 'entrou');
  c.on(WebcastEvent.GIFT, (d) => {
    const g = d.gift ?? d.giftDetails ?? {};
    // presentes em sequência só contam quando a sequência termina
    if ((g.type ?? g.giftType) === 1 && !d.repeatEnd) return;
    send({ tipo: 'presente', ...quem(d), presente: g.name ?? g.giftName ?? 'presente',
      moedas: (Number(g.diamondCount) || 1) * (Number(d.repeatCount) || 1) });
  });
  c.on(ControlEvent.DISCONNECTED, () => queda('Conexão caiu, tentando de novo em 30s'));
  c.on(ControlEvent.ERROR, (e) => console.error(e));

  setStatus(`Conectando em @${user}...`);
  try {
    await c.connect();
    if (conn === c) setStatus(`AO VIVO: @${user}`);
  } catch (e) {
    console.error(e);
    queda(`Não conectou (${e?.message?.slice(0, 80) || 'erro'}). Você está ao vivo? Tentando em 30s`);
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/eventos') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    clients.add(res);
    res.write(`data: ${JSON.stringify({ tipo: 'status', texto: status })}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (url.pathname === '/ligar') {
    const user = (url.searchParams.get('user') || '').trim().replace(/^@/, '');
    // se TIKTOK_USER estiver definido, só essa conta pode ser ligada
    const dono = process.env.TIKTOK_USER?.replace(/^@/, '');
    if (/^[\w.]{2,30}$/.test(user) && (!dono || user === dono)) ligar(user);
    res.writeHead(204).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(process.env.PORT || 3000, () => console.log('no ar'));
