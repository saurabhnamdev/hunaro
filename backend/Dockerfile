FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt constraints.txt ./
RUN pip install -r requirements.txt -c constraints.txt
COPY . .
RUN useradd --uid 10001 --no-create-home app && mkdir -p /data/media /data/cache && chown -R app /data
USER app
ENV MEDIA_ROOT=/data/media CACHE_DIR=/data/cache NUM_PROXIES=1
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8000/api/health', headers={'Host': 'localhost', 'X-Forwarded-Proto': 'https'}))"]
CMD ["sh", "-c", "python manage.py check --database default && python manage.py migrate --noinput && python manage.py seed && exec gunicorn config.wsgi -b 0.0.0.0:8000 -w ${WORKERS:-3} --threads 4 --timeout 60"]
