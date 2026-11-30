FROM eclipse-temurin:21-jdk-jammy

ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="/opt/java/openjdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
ENV NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates gnupg unzip maven sudo util-linux \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && curl -fsSL https://services.gradle.org/distributions/gradle-8.10.2-bin.zip -o /tmp/gradle.zip \
    && unzip -q /tmp/gradle.zip -d /opt \
    && ln -s /opt/gradle-8.10.2/bin/gradle /usr/local/bin/gradle \
    && rm -f /tmp/gradle.zip \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --system --create-home --shell /usr/sbin/nologin appuser \
    && useradd --system --create-home --shell /usr/sbin/nologin builder \
    && printf 'appuser ALL=(builder) NOPASSWD: /usr/bin/env\n' > /etc/sudoers.d/appuser \
    && chmod 0440 /etc/sudoers.d/appuser

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY --chown=appuser:appuser . .
RUN node --check server.js && node --check public/app.js

USER appuser
EXPOSE 10000
CMD ["npm", "start"]
