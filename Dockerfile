# Stage 1: build the TUI and the feed worker
FROM oven/bun:1 AS tui-build
WORKDIR /build
COPY src/package.json src/bun.lock ./src/
COPY src/patches/ ./src/patches/
RUN cd src && bun install --frozen-lockfile
COPY src/ ./src/
COPY worker/ ./worker/
# NODE_ENV=production keeps React's development build (and its per-render
# checks) out of the compiled binaries.
RUN cd src && NODE_ENV=production bun build --compile tui.tsx --outfile ../bubo
# The small binary that answers a Tab press (src/complete-entry.ts); the server finds it beside bubo.
RUN cd src && NODE_ENV=production bun build --compile complete-entry.ts --outfile ../bubo-complete
RUN cd worker && NODE_ENV=production bun build --compile fetch-feeds.ts --outfile ../bubo-worker

# Stage 2: build the SSH server
FROM golang:1.25 AS server-build
WORKDIR /build
COPY server/ ./
RUN go mod download && go build -o bubo-server .

# Stage 3: runtime
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends cron ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=tui-build /build/bubo /usr/local/bin/bubo
COPY --from=tui-build /build/bubo-complete /usr/local/bin/bubo-complete
COPY --from=tui-build /build/bubo-worker /usr/local/bin/bubo-worker
COPY --from=server-build /build/bubo-server /usr/local/bin/bubo-server
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh && mkdir -p /app/server/.ssh /app/data

ENV BUBO_TUI_BINARY=/usr/local/bin/bubo
ENV BUBO_DB_PATH=/app/data/bubo.db
ENV BUBO_AUTHORIZED_KEYS=/app/server/.ssh/authorized_keys

EXPOSE 2222

# /app/data holds the database; /app/server/.ssh holds the host key and the
# authorized_keys file. Mount both so they survive a rebuild.
VOLUME ["/app/data", "/app/server/.ssh"]

CMD ["/app/entrypoint.sh"]
