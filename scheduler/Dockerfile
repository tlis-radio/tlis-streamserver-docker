FROM node:24.22.0-alpine3.23 AS build
RUN apk add --no-cache python3 make g++
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24.22.0-alpine3.23
RUN apk add --no-cache tzdata
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 TZ=Europe/Bratislava DATA_DIR=/data
COPY --from=build /app/package.json /app/next.config.mjs ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/public ./public
# /replay: hourly recordings written by liquidsoap (another user), deleted here when old
RUN mkdir -p /data/library /replay && chown -R node:node /data && chmod 777 /replay
USER node
VOLUME /data
EXPOSE 3000
CMD ["npx", "next", "start"]
