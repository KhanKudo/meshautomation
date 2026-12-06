FROM docker.io/oven/bun:1-alpine AS base
WORKDIR /app

FROM base AS install
RUN mkdir -p /temp
COPY package.json bun.lock /temp/
RUN cd /temp && bun install --frozen-lockfile --production

FROM base AS release
COPY --from=install /temp/node_modules node_modules
COPY . .

ENV NODE_ENV=production
USER bun
ENTRYPOINT ["bun", "run", "src/main.ts"]
CMD ["--watch"]