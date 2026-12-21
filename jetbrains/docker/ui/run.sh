#!/bin/bash
# Entry point of the UI container: an X server, a window manager, an IDE config with the Acadus plugin
# installed, then the command given (by default: keep the container up for `docker exec`).
set -eu
Xvfb :99 -screen 0 "${SCREEN:-1600x1000x24}" -nolisten tcp >/tmp/xvfb.log 2>&1 &
for _ in $(seq 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.2; done
# DOCS=1 (the documentation screenshots): windows without title bars.
if [ "${DOCS:-}" = 1 ]; then
  openbox --config-file /opt/acadus-ui/openbox-undecorated.xml >/tmp/openbox.log 2>&1 &
else
  openbox >/tmp/openbox.log 2>&1 &
fi

IDE_HOME=/ide
mkdir -p $IDE_HOME/config/options $IDE_HOME/config/plugins $IDE_HOME/system $IDE_HOME/log
cp /opt/acadus-ui/options/*.xml $IDE_HOME/config/options/
# PyCharm without a subscription: the free features only, which is what this choice in the
# subscription dialog stores. The Islands theme tour is marked as seen.
echo com.intellij.modules.ultimate > $IDE_HOME/config/disabled_plugins.txt
printf 'ide.experimental.ui\ntrue\nswitched.from.classic.to.islands\ntrue\n' > $IDE_HOME/config/early-access-registry.txt
cat > $IDE_HOME/idea.properties <<PROPS
idea.config.path=$IDE_HOME/config
idea.system.path=$IDE_HOME/system
idea.plugins.path=$IDE_HOME/config/plugins
idea.log.path=$IDE_HOME/log
PROPS
cp /opt/pycharm/bin/pycharm64.vmoptions $IDE_HOME/pycharm.vmoptions
cat /opt/acadus-ui/ide.vmoptions >> $IDE_HOME/pycharm.vmoptions
# SCALE=2 draws the IDE at twice the size, for sharp documentation screenshots on a screen twice as large.
[ -z "${SCALE:-}" ] || printf -- '-Dsun.java2d.uiScale.enabled=true\n-Dsun.java2d.uiScale=%s\n' "$SCALE" >> $IDE_HOME/pycharm.vmoptions

rm -rf $IDE_HOME/config/plugins/*
unzip -q -o /opt/texify.zip -d $IDE_HOME/config/plugins
for zip in /plugin/*.zip; do unzip -q -o "$zip" -d $IDE_HOME/config/plugins; done

[ $# -gt 0 ] || set -- sleep infinity
exec "$@"
