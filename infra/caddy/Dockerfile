# syntax=docker/dockerfile:1.10

ARG CADDY_BUILDER_IMAGE=caddy:2.11.9-builder-alpine@sha256:86e132d1d6db8850352b2dbc15f82a4cb25363ac305ee41e11405873e5931f37
ARG CADDY_RUNTIME_IMAGE=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

FROM ${CADDY_BUILDER_IMAGE} AS builder

ARG CADDY_DNS_CLOUDFLARE_VERSION=v0.2.4

RUN xcaddy build \
    --with github.com/caddy-dns/cloudflare@${CADDY_DNS_CLOUDFLARE_VERSION}

FROM ${CADDY_RUNTIME_IMAGE}

ENV CADDY_DISABLE_INSTALL_ROOT_CERT=1

COPY --from=builder /usr/bin/caddy /usr/bin/caddy

# The upstream Caddy binary carries cap_net_bind_service=ep. The file
# capability is unnecessary on high container ports and prevents exec under
# cap_drop: ALL, so remove it before dropping to the runtime user.
USER root
RUN apk add --no-cache --virtual .caddy-setcap libcap \
    && setcap -r /usr/bin/caddy \
    && ! getcap /usr/bin/caddy | grep -q 'cap_' \
    && apk del .caddy-setcap

USER 65532:65532

EXPOSE 8080 8443

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]