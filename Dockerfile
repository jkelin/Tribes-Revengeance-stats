FROM oven/bun:1.4.5-alpine AS runtime
RUN apk add --no-cache curl

WORKDIR /app
ENV NODE_ENV=production
EXPOSE 5000

COPY package.json bun.lock /app/
RUN bun install --production --frozen-lockfile

COPY dist /app/dist
COPY static /app/static
COPY views /app/views
COPY public /app/public
COPY .env.example /app/.env.example
RUN touch /app/.env

USER bun
CMD ["bun", "dist/index.js"]
