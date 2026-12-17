#!/bin/sh
set -eu
password_file=/var/lib/postgresql/bookstore_password
if [ ! -s "$password_file" ]; then
    if [ -s "$PGDATA/PG_VERSION" ]; then
        echo "Missing bookstore password for existing database" >&2
        exit 1
    fi
    (umask 077
     head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$password_file")
fi
APP_PASSWORD=$(cat "$password_file")
POSTGRES_PASSWORD=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
export APP_PASSWORD POSTGRES_PASSWORD
exec docker-entrypoint.sh "$@"
