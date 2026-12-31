# Stage 1: Build React Vite PWA frontend
FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build pure-Go static server binary embedding frontend dist
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS backend-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VERSION=dev
ARG COMMIT=none
ARG BUILD_TIME=unknown
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=frontend-builder /src/internal/web/dist ./internal/web/dist
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath \
    -ldflags="-s -w -X github.com/YeTianXingShi/OurTab/internal/version.Version=${VERSION} -X github.com/YeTianXingShi/OurTab/internal/version.Commit=${COMMIT} -X github.com/YeTianXingShi/OurTab/internal/version.BuildTime=${BUILD_TIME}" \
    -o /out/ourtab ./cmd/server

# Stage 3: Minimal runtime image (~25MB) with zero-docker.sock hot-update launcher
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata && \
    adduser -D -u 10001 ourtab && \
    mkdir -p /data && chown -R ourtab:ourtab /data

COPY --from=backend-builder /out/ourtab /usr/local/bin/ourtab
COPY scripts/ourtab-launcher.sh /usr/local/bin/ourtab-launcher
RUN chmod +x /usr/local/bin/ourtab /usr/local/bin/ourtab-launcher

ENV PORT=8080 \
    DATA_DIR=/data \
    COOKIE_SECURE=auto \
    TZ=Asia/Shanghai

VOLUME ["/data"]
EXPOSE 8080
USER ourtab

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:${PORT}/api/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/usr/local/bin/ourtab-launcher"]
