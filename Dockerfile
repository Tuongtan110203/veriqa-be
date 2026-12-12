# Veriqa API. Built by deploy/docker-compose.yml.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

# Also used to apply migrations (needs tsx, a dev dependency).
FROM deps AS migrate
COPY . .
CMD ["npm", "run", "db:migrate", "--", "--phase", "9999"]

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# outside root's home, so the unprivileged user below can use the browser
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 # Chromium for visual checks and the AI explorer
 && npx playwright-core install --with-deps chromium \
 && npm cache clean --force
COPY --from=build /app/dist ./dist
# uploads (when R2 is not set); a new volume takes its owner from here
RUN mkdir -p storage && chown node:node storage
# the API opens strangers' websites: never as root
USER node
EXPOSE 4000
CMD ["node", "dist/main"]
