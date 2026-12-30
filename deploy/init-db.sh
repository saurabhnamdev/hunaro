#!/bin/sh
# Creates the application role and database. The role is NOT a superuser, so
# PostgreSQL row-level security (tenant isolation) applies to it.
set -e
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE ROLE shopapp LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS CREATEDB;
CREATE DATABASE shopapp OWNER shopapp;
SQL
