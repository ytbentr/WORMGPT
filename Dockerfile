FROM eclipse-temurin:21-jdk-jammy
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates gnupg unzip maven sudo util-linux     && curl -fsSL https://deb.nodesource.com/setup_22.x | bash -     && apt-get install -y --no-install-recommends nodejs     && curl -fsSL https://services.gradle.org/distributions/gradle-8.10.2-bin.zip -o /tmp/gradle.zip     && unzip -q /tmp/gradle.zip -d /opt     && ln -s /opt/gradle-8.10.2/bin/gradle /usr/local/bin/gradle     && rm -f /tmp/gradle.zip     && rm -rf /var/lib/apt/lists/*
RUN useradd --system --create-home --shell /usr/sbin/nologin appuser     && useradd --system --create-home --shell /usr/sbin/nologin builder     && echo 'appuser ALL=(builder) NOPASSWD: ALL' > /etc/sudoers.d/appuser     && chmod 0440 /etc/sudoers.d/appuser
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN chown -R appuser:appuser /app
ENV NODE_ENV=production
USER appuser
EXPOSE 10000
CMD ["npm","start"]
