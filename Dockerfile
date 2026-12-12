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
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 # Chromium for visual checks and the AI explorer
 && npx playwright-core install --with-deps chromium \
 && npm cache clean --force
COPY --from=build /app/dist ./dist
EXPOSE 4000
CMD ["node", "dist/main"]
