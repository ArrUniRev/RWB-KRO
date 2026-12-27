FROM node:24.16.0-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund --no-audit
FROM deps AS build
COPY index.html ./
COPY client client
RUN npm run build
FROM deps AS backend
RUN npm prune --omit=dev --no-audit --no-fund
COPY db db
COPY server server
COPY tests tests
COPY --from=build /app/dist dist
RUN mkdir /certs && chown node:node /certs
ENV FONTCONFIG_FILE=/app/server/fonts.conf
USER node
CMD ["node","server/server.js"]
