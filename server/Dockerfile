# Build from the repository root so the web app is included:
#   docker build -f server/Dockerfile -t afara-server .
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/
COPY server/src server/src
COPY web web
ENV NODE_ENV=production \
    PORT=8080 \
    AFARA_WEB_DIR=/app/web \
    AFARA_KEYS_FILE=/data/keys.json
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "server/src/index.js"]
