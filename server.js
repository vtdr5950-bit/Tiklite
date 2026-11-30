import 'dotenv/config';
import express from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';

const run = promisify(execFile);
const app = express();
app.use(express.json());
app.use(express.static('Public'));

const claude = new Anthropic(); // usa ANTHROPIC_API_KEY
const TMP = path.resolve('tmp');
const jobs = new Map();   // id -> pasta do vídeo
let tiktokToken = null;   // em produção, guarde em banco de dados

const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, TIKTOK_REDIRECT_URI } = process.env;

// ---------- 1) Baixar + analisar ----------
app.post('/api/analisar', async (req, res) => {
  const { url } = req.body;
  if (!/^https?:\/\//i.test(url || '')) return res.status(400).json({ erro: 'Link inválido.' });

  const id = crypto.randomUUID();
  const dir = path.join(TMP, id);
  try {
    await fs.mkdir(dir, { recursive: true });

    // Baixa o vídeo (precisa do yt-dlp instalado)
    await run('yt-dlp', [
      '-f', 'mp4/best[ext=mp4]/best', '--merge-output-format', 'mp4',
      '--no-playlist', '--max-filesize', '200M', '--write-info-json',
      '-o', path.join(dir, 'video.%(ext)s'), url
    ], { timeout: 120000 });

    // Extrai até 6 frames (precisa do ffmpeg instalado)
    await run('ffmpeg', [
      '-i', path.join(dir, 'video.mp4'),
      '-vf', 'fps=1/3,scale=640:-2', '-frames:v', '6',
      path.join(dir, 'f%d.jpg')
    ], { timeout: 120000 });

    const frames = (await fs.readdir(dir)).filter(f => f.endsWith('.jpg')).sort();
    let meta = {};
    try { meta = JSON.parse(await fs.readFile(path.join(dir, 'video.info.json'), 'utf8')); } catch {}

    const imagens = await Promise.all(frames.map(async f => ({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg',
                data: (await fs.readFile(path.join(dir, f))).toString('base64') }
    })));

    const resp = await claude.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: 800,
      messages: [{ role: 'user', content: [
        ...imagens,
        { type: 'text', text:
`Estes são frames de um vídeo curto. Título original: "${meta.title || ''}". Descrição: "${(meta.description || '').slice(0, 300)}".
Responda SOMENTE com JSON, sem markdown, neste formato:
{"nicho":"...","legenda":"legenda curta e envolvente em português, com gancho no início","hashtags":["#...","#..."]}
Use de 5 a 8 hashtags, misturando populares e específicas do nicho.` }
      ]}]
    });

    const texto = resp.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const dados = JSON.parse(texto.replace(/```json|```/g, '').trim());

    jobs.set(id, dir);
    res.json({ id, ...dados });
  } catch (e) {
    console.error(e);
    await fs.rm(dir, { recursive: true, force: true });
    res.status(500).json({ erro: 'Falha ao processar o vídeo. Confira o link e se yt-dlp/ffmpeg estão instalados.' });
  }
});

// ---------- 2) Login TikTok (OAuth) ----------
app.get('/auth/tiktok', (_req, res) => {
  const q = new URLSearchParams({
    client_key: TIKTOK_CLIENT_KEY, response_type: 'code',
    scope: 'user.info.basic,video.publish',
    redirect_uri: TIKTOK_REDIRECT_URI, state: crypto.randomUUID()
  });
  res.redirect(`https://www.tiktok.com/v2/auth/authorize/?${q}`);
});

app.get('/auth/callback', async (req, res) => {
  try {
    const r = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY, client_secret: TIKTOK_CLIENT_SECRET,
        code: req.query.code, grant_type: 'authorization_code',
        redirect_uri: TIKTOK_REDIRECT_URI
      })
    });
    const d = await r.json();
    if (!d.access_token) throw new Error(JSON.stringify(d));
    tiktokToken = d.access_token;
    res.redirect('/');
  } catch (e) {
    console.error(e);
    res.status(500).send('Erro no login do TikTok.');
  }
});

app.get('/api/status', (_req, res) => res.json({ logado: !!tiktokToken }));

// ---------- 3) Postar ----------
app.post('/api/postar', async (req, res) => {
  const { id, legenda } = req.body;
  const dir = jobs.get(id);
  if (!tiktokToken) return res.status(401).json({ erro: 'Conecte sua conta do TikTok primeiro.' });
  if (!dir) return res.status(404).json({ erro: 'Vídeo não encontrado. Analise de novo.' });

  try {
    const video = await fs.readFile(path.join(dir, 'video.mp4'));
    const size = video.length;

    const init = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tiktokToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        post_info: {
          title: legenda.slice(0, 2200),
          // Apps não auditados só podem postar como SELF_ONLY (privado).
          // Depois da aprovação, troque por PUBLIC_TO_EVERYONE.
          privacy_level: 'SELF_ONLY'
        },
        source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: size, total_chunk_count: 1 }
      })
    });
    const d = await init.json();
    if (!d.data?.upload_url) throw new Error(JSON.stringify(d));

    const up = await fetch(d.data.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size),
                 'Content-Range': `bytes 0-${size - 1}/${size}` },
      body: video
    });
    if (!up.ok) throw new Error('Upload falhou: ' + up.status);

    await fs.rm(dir, { recursive: true, force: true });
    jobs.delete(id);
    res.json({ ok: true, publish_id: d.data.publish_id });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Falha ao postar no TikTok.' });
  }
});

app.listen(process.env.PORT || 3000, () => console.log('Rodando na porta', process.env.PORT || 3000));
