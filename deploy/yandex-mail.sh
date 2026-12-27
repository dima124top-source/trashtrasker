#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/tracker-secure/current/server"
read -r -p 'Yandex sender address (full email): ' sender
read -r -s -p 'Yandex Mail app password (hidden): ' app_password
printf '\n'
printf '%s' "$app_password" | node mail.js smtp.yandex.ru 465 "$sender"
unset app_password
