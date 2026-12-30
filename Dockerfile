FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pil python3-qrcode fonts-dejavu-core curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p /data && chown -R node:node /app /data
USER node
ENV HOST=0.0.0.0
ENV PORT=4310
ENV OPENCATCH_TRUST_PROXY=1
ENV OPENCATCH_DB_PATH=/data/opencatch.db
ENV OPENCATCH_RVF_PATH=/data/opencatch-lexical-384.rvf
ENV OPENCATCH_SONA_PATH=/data/sona-state.json
ENV OPENCATCH_RENDERS_DIR=/data/renders
EXPOSE 4310
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-4310}/api/health" || exit 1'
CMD ["node", "src/server.mjs"]
