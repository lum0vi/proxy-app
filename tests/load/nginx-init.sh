#!/bin/sh
set -eu
# The gateway image contains the real Nginx config. Keep its limits and buffering.
config=/etc/nginx/conf.d/default.conf
if ! grep -Fq 'include /load/routes.conf;' "$config"; then
  sed -i 's/X-Real-IP \$remote_addr;/X-Real-IP $load_client_ip;/; s/X-Forwarded-For \$remote_addr;/X-Forwarded-For $load_client_ip;/; /index index.html;/a\  include /load/routes.conf;' "$config"
fi
exec nginx -g 'daemon off;'
