FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pil fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV HOST=0.0.0.0
ENV PORT=4310
ENV OPENCATCH_DB_PATH=/data/opencatch.db
ENV OPENCATCH_RVF_PATH=/data/opencatch.rvf
ENV OPENCATCH_SONA_PATH=/data/sona-state.json
ENV OPENCATCH_RENDERS_DIR=/data/renders
EXPOSE 4310
CMD ["node", "src/server.mjs"]
