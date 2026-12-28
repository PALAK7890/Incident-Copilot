FROM node:22-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci --workspaces=false --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
COPY scripts/seed-demo.ts scripts/seed-demo.ts
RUN npm run build && printf '{"type":"module"}\n' > dist/package.json

FROM base AS production-deps
RUN npm ci --workspaces=false --omit=dev --ignore-scripts --no-audit --no-fund \
    && find node_modules -type d \( -name test -o -name tests -o -name __tests__ \) -prune -exec rm -rf {} +

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/dist/ dist/
COPY --from=production-deps /app/node_modules/ node_modules/
COPY db/ db/
COPY --chmod=755 scripts/start-render.sh ./
RUN install -d -m 0700 -o node -g node /home/node/.ssh
USER node
EXPOSE ${PORT}
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/server.js"]
