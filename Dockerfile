FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV HOST=0.0.0.0 PORT=4181 NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src/game ./src/game
COPY --from=build /app/src/timeline.js ./src/timeline.js
COPY --from=build /app/public/data ./public/data
COPY --from=build /app/package.json ./package.json
RUN mkdir -p .local && chown node:node .local
USER node
EXPOSE 4181
CMD ["node","server/main.mjs"]
