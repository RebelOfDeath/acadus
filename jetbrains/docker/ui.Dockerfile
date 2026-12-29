# A Linux desktop on Xvfb with PyCharm 2025.3 (the line the plugin builds against) and TeXiFy, for
# screenshots of the Acadus plugin without opening a window on the developer's machine.
# Built and run by jetbrains/scripts/ui-screenshots.sh; see docs/agents/ide/jetbrains-development.md.
FROM ubuntu:24.04

ARG PYCHARM_VERSION=2025.3.6.4
ARG TEXIFY_VERSION=0.11.8
ARG TARGETARCH

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl unzip git xvfb xdotool x11-utils imagemagick openbox \
        libxext6 libxrender1 libxtst6 libxi6 libfreetype6 libfontconfig1 libgtk-3-0 fonts-dejavu-core \
        python3 python3-numpy python3-matplotlib python-is-python3 \
        latexmk texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
    && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    if [ "$TARGETARCH" = "arm64" ]; then suffix="-aarch64"; else suffix=""; fi; \
    curl -fsSL "https://download.jetbrains.com/python/pycharm-${PYCHARM_VERSION}${suffix}.tar.gz" -o /tmp/pycharm.tgz; \
    mkdir -p /opt/pycharm; tar -xzf /tmp/pycharm.tgz -C /opt/pycharm --strip-components=1; rm /tmp/pycharm.tgz; \
    curl -fsSL "https://plugins.jetbrains.com/plugin/download?pluginId=nl.rubensten.texifyidea&version=${TEXIFY_VERSION}" -o /opt/texify.zip

# pip, so PyCharm's package listing of the system interpreter does not raise an IDE error. The libraries
# after it are what the IDE's embedded browser (JCEF, for the knowledge base tab) loads.
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip python3-venv \
        libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libgbm1 libxcomposite1 libxdamage1 \
        libxrandr2 libxkbcommon0 libasound2t64 libpango-1.0-0 libxshmfence1 dvisvgm poppler-utils lmodern \
    && rm -rf /var/lib/apt/lists/*

# acadus-kb from this checkout, for the knowledge base tab. ui-screenshots.sh passes the package (with the
# agent skill its build needs) as the build context `kb`.
COPY --from=kb . /tmp/kb
RUN python3 -m venv /opt/acadus-kb && /opt/acadus-kb/bin/pip install -q --no-cache-dir /tmp/kb \
    && ln -s /opt/acadus-kb/bin/acadus-kb /usr/local/bin/acadus-kb && rm -rf /tmp/kb

COPY docker/ui /opt/acadus-ui
RUN chmod +x /opt/acadus-ui/*.sh /opt/acadus-ui/bin/*

# The IDE refuses the embedded browser (the knowledge base tab, Markdown preview) to the superuser.
RUN useradd -m -s /bin/bash ui && mkdir -p /ide /work /shots && chown ui:ui /ide /work /shots
USER ui
ENV PATH=/opt/acadus-ui/bin:$PATH DISPLAY=:99
WORKDIR /work
ENTRYPOINT ["/opt/acadus-ui/run.sh"]
