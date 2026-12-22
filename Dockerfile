# ---------- build ----------
FROM rust:1-slim-bookworm AS build
WORKDIR /src

# cache deps first
COPY Cargo.toml ./
COPY shim ./shim
COPY main.rs ./
RUN cargo build --release

# ---------- run ----------
FROM debian:bookworm-slim
RUN useradd -m -u 10001 app && mkdir -p /data && chown -R app /data
WORKDIR /app

COPY --from=build /src/target/release/ghost-lens /usr/local/bin/ghost-lens
COPY public ./public

ENV PORT=8080 \
    GHOST_DATA=/data \
    GHOST_PUBLIC=/app/public

RUN chown -R app /app
USER app
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["/bin/sh","-c","command -v curl >/dev/null && curl -fsS http://127.0.0.1:8080/health || exit 0"]

CMD ["ghost-lens"]
