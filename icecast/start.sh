#!/bin/sh

if [ -n "$ICECAST_SOURCE_PASSWORD" ]; then
    xmlstarlet edit --inplace --update /icecast/authentication/source-password --value $ICECAST_SOURCE_PASSWORD /icecast.xml
fi
if [ -n "$ICECAST_RELAY_PASSWORD" ]; then
    xmlstarlet edit --inplace --update /icecast/authentication/relay-password --value $ICECAST_RELAY_PASSWORD /icecast.xml
fi
if [ -n "$ICECAST_ADMIN_PASSWORD" ]; then
    xmlstarlet edit --inplace --update /icecast/authentication/admin-password --value $ICECAST_ADMIN_PASSWORD /icecast.xml
fi
if [ -n "$ICECAST_ADMIN_USERNAME" ]; then
    xmlstarlet edit --inplace --update /icecast/authentication/admin-user --value $ICECAST_ADMIN_USERNAME /icecast.xml
fi
if [ -n "$ICECAST_ADMIN_EMAIL" ]; then
    xmlstarlet edit --inplace --update /icecast/admin --value $ICECAST_ADMIN_EMAIL /icecast.xml
fi
if [ -n "$ICECAST_LOCATION" ]; then
    xmlstarlet edit --inplace --update /icecast/location --value $ICECAST_LOCATION /icecast.xml
fi
if [ -n "$ICECAST_HOSTNAME" ]; then
    xmlstarlet edit --inplace --update /icecast/hostname --value $ICECAST_HOSTNAME /icecast.xml
fi
if [ -n "$ICECAST_MAX_CLIENTS" ]; then
    xmlstarlet edit --inplace --update /icecast/limits/clients --value $ICECAST_MAX_CLIENTS /icecast.xml
fi
if [ -n "$ICECAST_MAX_SOURCES" ]; then
    xmlstarlet edit --inplace --update /icecast/limits/sources --value $ICECAST_MAX_SOURCES /icecast.xml
fi

# Real listener IPs behind a reverse proxy (Coolify Traefik): Icecast 2.5 trusts X-Forwarded-For only from a
# "virtual" listen socket whose client-address is the proxy. ICECAST_TRUSTED_PROXY = proxy IP or hostname
# (e.g. coolify-proxy); a hostname is resolved to its IP at startup.
if [ -n "$ICECAST_TRUSTED_PROXY" ]; then
    PROXY_IP=$(getent hosts "$ICECAST_TRUSTED_PROXY" | awk '{print $1}' | head -n 1)
    [ -z "$PROXY_IP" ] && PROXY_IP="$ICECAST_TRUSTED_PROXY"
    echo "Trusting X-Forwarded-For from $ICECAST_TRUSTED_PROXY ($PROXY_IP)"
    xmlstarlet edit --inplace \
        -s /icecast -t elem -n proxysocket -v "" \
        -i //proxysocket -t attr -n id -v reverseproxy \
        -i //proxysocket -t attr -n type -v virtual \
        -s //proxysocket -t elem -n client-address -v "$PROXY_IP" \
        -r //proxysocket -v listen-socket \
        -s "/icecast/listen-socket[port='8000']" -t elem -n trusted-proxy -v "#reverseproxy" \
        /icecast.xml
fi

icecast -c /icecast.xml