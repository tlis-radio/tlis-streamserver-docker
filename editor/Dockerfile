# TLIS Strih: the clip editor (web app with a Remotion preview) and the renderer that turns a project into an MP4.
# One image does both, because the preview and the render must draw from the very same template code.
FROM node:22-bookworm-slim
# what headless Chrome needs to draw frames, and ffmpeg to cut the chosen part out of an episode
RUN apt-get update && apt-get install -y --no-install-recommends \
  libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 \
  libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 ca-certificates ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && npx remotion browser ensure
COPY . .
# dist/ = the web app, bundle/ = the same templates packed for the renderer
RUN npm run build
ENV NODE_ENV=production PORT=3000 CACHE_DIR=/cache TZ=Europe/Bratislava
VOLUME /cache
EXPOSE 3000
CMD ["node", "server.mjs"]
