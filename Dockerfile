FROM node:24-bookworm-slim
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY backend/src/*.js ./src/
COPY backend/migrations/*.sql ./migrations/
COPY backend/seed/default-data.json ./seed/
COPY index.html routing.js company.js registration.js registration.css membership.jpg logo.png mark.png mark-hd.png /app/public/
COPY dashboard/index.html /app/public/dashboard/
RUN chmod -R a+rX /app/backend /app/public \
    && mkdir -p /app/data && chown node:node /app/data
ENV NODE_ENV=production PORT=8787 STATIC_DIR=/app/public DATABASE_FILE=/app/data/saintra.db UPLOAD_DIR=/app/data/uploads
USER node
EXPOSE 8787
HEALTHCHECK --interval=20s --timeout=5s --start-period=8s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/health').then(async r=>{if(!r.ok||!(await r.json()).ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
