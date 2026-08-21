# Build context is the repo root (the server imports ../src/*.js):
#   fly deploy . --config server/fly.toml --dockerfile server/Dockerfile
FROM node:24-slim
WORKDIR /app
COPY src/engine.js src/prng.js src/replay.js src/
COPY server/index.js server/profanity.js server/
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server/index.js"]
