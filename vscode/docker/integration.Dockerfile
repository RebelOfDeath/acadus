# A Linux box with Xvfb for the extension tests, so they run on a developer's machine without opening a
# window there. The repository is mounted at /work when the container runs (scripts/docker-integration.sh);
# nothing of it is copied into the image.
#
#   npm run test:integration:docker
FROM node:24-bookworm

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xauth dbus-x11 \
      libnss3 libnspr4 libgtk-3-0 libgbm1 libasound2 libxss1 libxkbfile1 libsecret-1-0 libdrm2 \
      libatk1.0-0 libatk-bridge2.0-0 libcups2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
      libxrandr2 libpango-1.0-0 libcairo2 libx11-xcb1 libxcb-dri3-0 libxtst6 fonts-liberation \
      ca-certificates curl git python3 \
      latexmk texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
    && rm -rf /var/lib/apt/lists/*

# Electron refuses to start as root without --no-sandbox, so the tests run as the image's `node` user.
ENV HOME=/home/node \
    ELECTRON_DISABLE_SANDBOX=1
# Mount points of the volumes, created here so the `node` user owns them.
RUN mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix \
 && mkdir -p /work/vscode/node_modules /work/vscode/.vscode-test && chown -R node:node /work
WORKDIR /work/vscode
USER node
