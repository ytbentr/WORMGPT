FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-21-jdk gradle maven util-linux ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --create-home --shell /usr/sbin/nologin appuser && useradd --system --create-home --shell /usr/sbin/nologin builder
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN chown -R appuser:appuser /app && mkdir -p /tmp/ai-file-factory && chmod 0777 /tmp/ai-file-factory
ENV NODE_ENV=production
USER appuser
EXPOSE 10000
CMD ["npm","start"]
