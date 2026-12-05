# syntax=docker/dockerfile:1.10

ARG COREDNS_IMAGE=coredns/coredns:1.12.4@sha256:986f04c2e15e147d00bdd51e8c51bcef3644b13ff806be7d2ff1b261d6dfbae1
ARG ALPINE_TOOL_IMAGE=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

FROM ${COREDNS_IMAGE} AS coredns-source

FROM ${ALPINE_TOOL_IMAGE} AS capability-normalizer

USER root
RUN apk add --no-cache --virtual .coredns-setcap libcap
COPY --from=coredns-source /coredns /coredns
RUN setcap -r /coredns \
    && ! getcap /coredns | grep -q 'cap_' \
    && apk del .coredns-setcap

FROM ${COREDNS_IMAGE}

COPY --from=capability-normalizer /coredns /coredns

USER 65532:65532

ENTRYPOINT ["/coredns"]