#!/bin/sh
set -eu
# The gateway image contains the real Nginx config. Keep its limits and buffering.
config=/etc/nginx/conf.d/default.conf
if ! grep -Fq 'include /load/routes.conf;' "$config"; then
  sed -i 's/X-Real-IP \$remote_addr;/X-Real-IP $load_client_ip;/; s/X-Forwarded-For \$remote_addr;/X-Forwarded-For $load_client_ip;/; /index index.html;/a\  include /load/routes.conf;' "$config"
fi
if [ -f /load/body-nginx.conf ] && ! grep -Fq 'include /load/body-nginx.conf;' "$config"; then
  sed -i '/include \/load\/routes.conf;/a\  include /load/body-nginx.conf;' "$config"
fi
if [ "${KSAPI_LOAD_BODY_SPOOL:-0}" = 1 ]; then
  # Historical comparison mode. The normal lab streams model uploads.
  chmod 0755 /load-body-spool
  if ! grep -Fq 'X-Ksapi-Load-Spool' "$config"; then
    sed -i 's/proxy_request_buffering off;/proxy_request_buffering on;/; /proxy_request_buffering on;/a\    client_body_temp_path /load-body-spool;\n    client_body_in_file_only clean;\n    proxy_set_header X-Ksapi-Load-Spool $request_body_file;' "$config"
  fi
fi
exec nginx -g 'daemon off;'
