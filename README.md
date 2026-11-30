# Postador automático TikTok

## Colocar no ar (Render, grátis)
1. Crie uma conta em github.com e um repositório novo. Envie todos os arquivos desta pasta.
2. Crie uma conta em render.com > New > Blueprint > escolha o repositório.
3. Preencha as 4 variáveis pedidas (veja abaixo) e clique em Deploy.
4. Quando terminar, o Render mostra o endereço, por exemplo https://tiktok-auto.onrender.com

## Variáveis
- ANTHROPIC_API_KEY: crie em console.anthropic.com
- TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET: em developers.tiktok.com > Manage apps > seu app
- TIKTOK_REDIRECT_URI: https://SEU-ENDERECO.onrender.com/auth/callback
  (cadastre exatamente o mesmo endereço no app do TikTok, em Login Kit)

## App no TikTok
1. developers.tiktok.com > Manage apps > Connect an app
2. Adicione os produtos Login Kit e Content Posting API
3. Scopes: user.info.basic e video.publish
4. Enquanto não for aprovado, os vídeos saem privados.

## Rodar no seu computador
Precisa de Node 18+, yt-dlp e ffmpeg.
cp .env.example .env  (preencha)
npm install && npm start  → http://localhost:3000
