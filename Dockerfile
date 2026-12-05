# Production image (used by Render). Two stages: build with all tools, then run with only what's needed.

# ---------- 1. Build ----------
FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
# Generate the PostgreSQL Prisma client, then build the app.
RUN npx prisma generate --schema prisma/postgres/schema.prisma && npm run build
# Drop dev-only packages for a smaller image (keeps the generated Prisma client).
RUN npm prune --omit=dev

# ---------- 2. Run ----------
FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
EXPOSE 3000
COPY --from=build /app/package.json /app/package-lock.json* ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/prisma ./prisma
# Applies PostgreSQL migrations, then starts the server.
CMD ["npm", "run", "docker-start"]
