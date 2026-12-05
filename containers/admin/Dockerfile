# syntax=docker/dockerfile:1
FROM tailscale/tailscale:v1.102.3@sha256:8c42c4574ab066384fcb72f69e086a2ff1dd3652eb6f56856cee34bcf0d2f680 AS tailscale-client
FROM 1password/op:2@sha256:86c9f8c1961a87f4bcf4780f15c564c21f76ba5822635614b6b6d8a1e22fdbea AS op-client

FROM ubuntu:24.04@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS base
# mawk supplies the checksum extraction used by scripts/install-tools.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        bash ca-certificates curl git tar gzip coreutils unzip libc-bin mawk \
    && rm -rf /var/lib/apt/lists/* \
    && userdel ubuntu \
    && groupadd --gid 1000 admin \
    && useradd --uid 1000 --gid 1000 --home-dir /home/admin --no-create-home --shell /bin/bash admin \
    && install -d -m 0700 -o 1000 -g 1000 /home/admin /work
COPY --chmod=0555 shell.sh /usr/local/bin/admin-shell
ENV HOME=/home/admin \
    PATH=/work/rudtal/.tools/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    HISTFILE=/dev/null \
    HISTSIZE=0 \
    HISTFILESIZE=0
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/admin-shell"]

# The routine image contains no 1Password CLI or recovery identity.
FROM base AS routine
COPY --from=tailscale-client /usr/local/bin/tailscale /usr/local/bin/tailscale

# Repository-pinned admin tools are installed only after a fresh in-shell clone.
FROM base AS recovery
COPY --from=op-client /usr/local/bin/op /usr/local/bin/op
