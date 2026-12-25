FROM node:24-alpine
ENV NODE_ENV=production PORT=3000 TWIGGY_STATE_PATH=/var/data/state.json
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY data ./data
RUN mkdir -p /var/data && chown -R node:node /app /var/data
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
