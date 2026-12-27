#!/usr/bin/env bash
set -euo pipefail
umask 077
host=192.168.31.138
base="$HOME/tracker-secure"
lan="$base/lan"
unit="$HOME/.config/systemd/user/tracker-lan.service"
node=$(command -v node)
command -v openssl >/dev/null
ip -4 addr show dev wlx088af1377a43 | grep -Fq "inet $host/24"
systemctl --user is-active --quiet tracker-api
test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:5000/get_points)" = 401
mkdir -p "$lan"
chmod 700 "$lan"
if [[ ! -s "$lan/lan.crt" ]] || ! openssl x509 -in "$lan/lan.crt" -checkend 2592000 -noout >/dev/null; then
  openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 365 -subj "/CN=TrashTracker LAN" -addext "subjectAltName=IP:$host" -addext "extendedKeyUsage=serverAuth" -addext "basicConstraints=critical,CA:FALSE" -keyout "$lan/lan.key" -out "$lan/lan.crt"
fi
install -m 600 deploy/lan.cjs "$lan/lan.cjs"
cat > "$unit" <<UNIT
[Unit]
Description=TrashTracker private Wi-Fi TLS
After=tracker-api.service
Wants=tracker-api.service
StartLimitIntervalSec=0
[Service]
ExecStart="$node" %h/tracker-secure/lan/lan.cjs
Restart=on-failure
RestartSec=10
NoNewPrivileges=yes
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable tracker-lan
systemctl --user restart tracker-lan
for i in {1..12}; do
  if [[ $(curl -s --noproxy '*' --max-time 3 --cacert "$lan/lan.crt" -o /dev/null -w '%{http_code}' "https://$host:8443/get_points") = 401 ]]; then
    cat "$lan/lan.crt"
    exit 0
  fi
  sleep 1
done
echo 'LAN check failed. Check journalctl --user -u tracker-lan -n 20' >&2
exit 1
