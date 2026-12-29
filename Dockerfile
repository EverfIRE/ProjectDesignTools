FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210 \
    DATA_DIR=/app/data

# The release already contains these runtime assets; no npm install in the image.
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node scripts/wps-preflight.mjs ./scripts/
COPY --chown=node:node public ./public
COPY --chown=node:node node_modules/ws ./node_modules/ws
COPY --chown=node:node LICENSE THIRD_PARTY_NOTICES.md README.md ./

RUN test -f public/vendor/mermaid/mermaid.esm.min.mjs \
    && test -f public/vendor/markdown/marked.esm.js \
    && test -f public/vendor/markdown/math.js \
    && test -f public/vendor/markdown/katex.min.css \
    && test -f public/vendor/markdown/fonts/KaTeX_Main-Regular.woff2 \
    && node --input-type=module -e "await import('ws')" \
    && mkdir -p /app/data \
    && chown node:node /app/data

USER node
VOLUME ["/app/data"]
EXPOSE 3210
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "server/healthcheck.js"]
CMD ["node", "server/index.js"]
