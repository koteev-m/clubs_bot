# syntax=docker/dockerfile:1.7-labs

# ---------- build stage ----------
# builder: docker.io/library/eclipse-temurin:21.0.11_10-jdk-noble
FROM docker.io/library/eclipse-temurin:21.0.11_10-jdk-noble@sha256:a871f3e3caddad75608fd4531ed8bbca5cc42a27dc1da3ea3a2e554772b0ee15 AS wrapper
WORKDIR /app

# Keep the verified wrapper distribution in an ordinary BuildKit layer.
COPY gradlew ./
COPY gradle/wrapper ./gradle/wrapper
RUN chmod +x ./gradlew && ./gradlew --version

# GHA mode=max exports layers, not mutable cache mounts. Resolve the plugin
# classpath before copying application sources. Share only Gradle module data.
FROM wrapper AS gradle-config
COPY --parents gradle/ buildSrc/ settings.gradle.kts build.gradle.kts gradle.properties \
    */build.gradle.kts tools/perf/build.gradle.kts scripts/retry-command.sh ./
RUN GRADLE_OPTS=-Dorg.gradle.daemon=false scripts/retry-command.sh --maven-429 \
    ./gradlew help --dependency-verification=strict --no-configuration-cache --no-build-cache --console=plain && \
    mv /root/.gradle/caches/modules-2 /opt/modules-2 && \
    find /opt/modules-2 -type f \( -name '*.lock' -o -name gc.properties \) -delete && \
    rm -rf /root/.gradle/caches /root/.gradle/daemon

# Read-only seed for fresh builders. Local downloads stay architecture-specific.
FROM wrapper AS builder
COPY . .
ARG TARGETARCH
RUN --mount=type=cache,id=gradle-caches-${TARGETARCH},target=/root/.gradle/caches \
    --mount=type=bind,from=gradle-config,source=/opt/modules-2,target=/opt/gradle-ro/modules-2 \
    bash scripts/validate-miniapp-dist.sh miniapp/dist && \
    GRADLE_RO_DEP_CACHE=/opt/gradle-ro scripts/retry-command.sh --maven-429 ./gradlew --no-daemon :app-bot:installDist -x test --dependency-verification=strict --no-configuration-cache --console=plain

# ---------- runtime stage ----------
# runtime: docker.io/library/eclipse-temurin:21.0.11_10-jre-noble
FROM docker.io/library/eclipse-temurin:21.0.11_10-jre-noble@sha256:ca397720325ceefe39ce397f186759fc87d9efafb2dc4ce53315980844c2f4f2 AS runner
WORKDIR /opt/app

USER root
# Ubuntu noble fixes for CVE-2026-84782, CVE-2026-111497, CVE-2026-109518 and CVE-2026-136270.
# USN-9867-1 (CVE-2026-150246) fixes both shadow utilities.
# Exact versions also change the apt-layer cache key on security updates.
# Disable retries while the vulnerable APT client installs its own security update.
RUN apt-get -o Acquire::Retries=0 update \
 && apt-get -o Acquire::Retries=0 install -y --no-install-recommends curl \
    apt=2.8.4ubuntu0.1 libapt-pkg6.0t64=2.8.4ubuntu0.1 \
    libssl3t64=3.0.13-0ubuntu3.18 openssl=3.0.13-0ubuntu3.18 \
    libbrotli1=1.1.0-2ubuntu0.1 \
    libc6=2.39-0ubuntu8.13 libc-bin=2.39-0ubuntu8.13 locales=2.39-0ubuntu8.13 \
    login=1:4.13+dfsg1-4ubuntu3.4 passwd=1:4.13+dfsg1-4ubuntu3.4 \
 && test "$(dpkg-query -W -f='${Version}' apt)" = '2.8.4ubuntu0.1' \
 && test "$(dpkg-query -W -f='${Version}' libapt-pkg6.0t64)" = '2.8.4ubuntu0.1' \
 && test "$(dpkg-query -W -f='${Version}' libssl3t64)" = '3.0.13-0ubuntu3.18' \
 && test "$(dpkg-query -W -f='${Version}' openssl)" = '3.0.13-0ubuntu3.18' \
 && test "$(dpkg-query -W -f='${Version}' libbrotli1)" = '1.1.0-2ubuntu0.1' \
 && test "$(dpkg-query -W -f='${Version}' libc6)" = '2.39-0ubuntu8.13' \
 && test "$(dpkg-query -W -f='${Version}' libc-bin)" = '2.39-0ubuntu8.13' \
 && test "$(dpkg-query -W -f='${Version}' locales)" = '2.39-0ubuntu8.13' \
 && test "$(dpkg-query -W -f='${Version}' login)" = '1:4.13+dfsg1-4ubuntu3.4' \
 && test "$(dpkg-query -W -f='${Version}' passwd)" = '1:4.13+dfsg1-4ubuntu3.4' \
 && rm -rf /var/lib/apt/lists/* \
 && addgroup --system --gid 10001 app \
 && adduser --system --uid 10001 --ingroup app --no-create-home app

# самодостаточный дистрибутив Ktor
COPY --from=builder /app/app-bot/build/install/app-bot /opt/app
RUN test -x /opt/app/bin/app-bot \
 && test -x /opt/app/bin/app-bot-migrate \
 && test -x /opt/app/bin/app-bot-migrate-java \
 && test -x /opt/app/bin/app-bot-validate-schema \
 && test ! -e /opt/app/gradlew \
 && chmod -R a-w /opt/app \
 && mkdir -p /var/cache/app \
 && chown 10001:10001 /var/cache/app
USER 10001:10001

# JVM defaults (меняются через env)
ENV JAVA_OPTS="-XX:MaxRAMPercentage=75 -XX:+UseG1GC -XX:+AlwaysActAsServerClassMachine -Dfile.encoding=UTF-8 -XX:+ExitOnOutOfMemoryError"
ENV TZ=UTC

EXPOSE 8080

HEALTHCHECK --interval=20s --timeout=3s --retries=3 CMD curl -fsS http://localhost:8080/ready >/dev/null && curl -fsS http://localhost:8080/health >/dev/null || exit 1

# запускаем скрипт installDist
ENTRYPOINT ["/opt/app/bin/app-bot"]
