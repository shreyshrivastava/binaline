FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG OLLAMA_URL=http://ollama:11434
ARG OLLAMA_MODEL=gemma3:4b
ARG TTS_URL=http://tts:8880
ENV OLLAMA_URL=$OLLAMA_URL OLLAMA_MODEL=$OLLAMA_MODEL TTS_URL=$TTS_URL
RUN npm run build
EXPOSE 3000
# queue server (SQLite, port 3031 inside the container) + the web app, which proxies /api to it
CMD ["sh", "-c", "node server/index.mjs & exec npx vite preview --host 0.0.0.0 --port 3000"]
