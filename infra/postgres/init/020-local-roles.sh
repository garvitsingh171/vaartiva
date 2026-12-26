#!/bin/sh
set -eu
# Runs only on a fresh volume. The reviewed grant-group SQL stays authoritative.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -f /opt/vaartiva/provision-roles.sql
# psql reads passwords from the environment; no shell interpolation or SQL logging.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password POSTGRES_APP_PASSWORD
\getenv auth_password POSTGRES_AUTH_PASSWORD
\getenv privacy_password POSTGRES_PRIVACY_PASSWORD
\getenv worker_password POSTGRES_MEETING_WORKER_PASSWORD
CREATE ROLE vaartiva_app_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
CREATE ROLE vaartiva_auth_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'auth_password';
CREATE ROLE vaartiva_privacy_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'privacy_password';
CREATE ROLE vaartiva_meeting_worker_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'worker_password';
GRANT vaartiva_app TO vaartiva_app_local;
GRANT vaartiva_auth TO vaartiva_auth_local;
GRANT vaartiva_privacy TO vaartiva_privacy_local;
GRANT vaartiva_meeting_worker TO vaartiva_meeting_worker_local;
SQL
