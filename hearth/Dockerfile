# Build the web app, then ship a small image with just the server and the built files.
# The same image runs as a plain Docker container or as a Home Assistant add-on.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web ./web
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
COPY package.json ./
COPY server ./server
COPY --from=build /app/web/dist ./web/dist
EXPOSE 8080
VOLUME /data
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
