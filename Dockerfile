# Multi-stage production build for TermTem NestJS API
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci
COPY tsconfig*.json nest-cli.json ./
COPY src ./src/
RUN npx prisma generate --schema=prisma/schema.postgresql.prisma
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --omit=dev
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/dist ./dist
EXPOSE 4000
CMD ["sh", "-c", "node ./node_modules/prisma/build/index.js db push --schema=prisma/schema.postgresql.prisma --skip-generate && node dist/main"]
