#!/bin/sh
# Runs all backend tests. --noinput avoids waiting for an answer about old test databases.
cd "$(dirname "$0")" && exec .venv/bin/python manage.py test --settings=config.test_settings --noinput --parallel 6 "$@"
