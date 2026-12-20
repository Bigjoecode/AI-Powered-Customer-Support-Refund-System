FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY policy ./policy
COPY src ./src
# A new named volume copies the ownership of this directory.
RUN mkdir /data && chown node:node /data
USER node
# Node 24 runs TypeScript directly, so there is no build step.
CMD ["node", "src/server.ts"]
