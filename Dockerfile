# Connection Tester. The server must listen on 0.0.0.0 INSIDE the container so the published port reaches it.
# The app has no login: always publish the port on loopback only (see README), never as a bare "-p 3000:3000".
FROM node:20-slim
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json server.js LICENSE CHANGELOG.md ./
COPY public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000
VOLUME /app/data
EXPOSE 3000
CMD ["node", "server.js"]
