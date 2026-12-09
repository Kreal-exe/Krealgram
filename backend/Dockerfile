FROM node:20-slim

# ffmpeg нужен fluent-ffmpeg (превью GIF, сжатие видео)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY . .
RUN mkdir -p temp && chown -R node:node /app
USER node

# Railway подставляет PORT; index.js слушает process.env.PORT
CMD ["node", "index.js"]
