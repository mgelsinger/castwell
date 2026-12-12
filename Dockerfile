FROM scratch AS classifier
ADD --checksum=sha256:c2ab9e19838513ff69d1af8d999ad717dd3c7ee4714ac04c7ed5ab9077c50e4e \
    https://github.com/ggml-org/llama.cpp/releases/download/b11146/llama-b11146-bin-ubuntu-cuda-12.8-x64.tar.gz /llama.tar.gz

FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04@sha256:ac55d124da4882b497f732d8dfd9a702d5447a5f29d08d56da6f64f0a1eb34bc AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    CASTWELL_DATA_DIR=/data \
    CASTWELL_MODEL_CACHE=/models \
    PATH=/opt/castwell/bin:$PATH

RUN --mount=type=secret,id=build_ca,mode=0444 \
    if [ -f /run/secrets/build_ca ]; then \
      printf 'Acquire::https::CaInfo "/run/secrets/build_ca";\n' > /etc/apt/apt.conf.d/99-castwell-build-ca; \
    fi \
    && apt-get update \
    && apt-get install --no-install-recommends -y ffmpeg libgomp1 ca-certificates python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/apt/apt.conf.d/99-castwell-build-ca \
    && groupadd --gid 10001 castwell \
    && useradd --uid 10001 --gid 10001 --create-home castwell \
    && mkdir -p /data /models \
    && chown 10001:10001 /data /models \
    && python3 -m venv /opt/castwell

WORKDIR /app
COPY pyproject.toml ./
# faster-whisper declares CPU ONNX unconditionally. Install its other runtime
# dependencies explicitly so the shared onnxruntime namespace is GPU-only.
RUN --mount=type=secret,id=build_ca,mode=0444 \
    if [ -f /run/secrets/build_ca ]; then export PIP_CERT=/run/secrets/build_ca; fi \
    && python -c 'import tomllib; print(*tomllib.load(open("pyproject.toml", "rb"))["project"]["dependencies"], sep="\n")' > /tmp/app-requirements \
    && python -m pip install -r /tmp/app-requirements av==16.1.0 ctranslate2==4.8.2 \
        huggingface-hub==1.33.0 tokenizers==0.23.2 onnxruntime-gpu==1.23.2 \
    && python -m pip install --no-deps faster-whisper==1.2.1 \
    && python -c 'import faster_whisper, onnxruntime; assert "CUDAExecutionProvider" in onnxruntime.get_available_providers()'

COPY README.md LICENSE NOTICE ./
COPY castwell/ ./castwell/
RUN chmod -R a+rX /app

USER 10001:10001
VOLUME ["/data", "/models"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.build_opener(urllib.request.ProxyHandler({})).open('http://127.0.0.1:8000/api/live', timeout=5).close()"
ENTRYPOINT ["python", "-m", "castwell"]
CMD ["--host", "0.0.0.0", "--port", "8000"]

# Explicit alternative for loopback users with their own classifier.
FROM runtime AS local

# The default image only serves loopback inside the HTTPS gateway's namespace.
FROM runtime AS home
USER root
RUN --mount=type=bind,from=classifier,source=/,target=/release \
    mkdir /opt/llama && tar -xzf /release/llama.tar.gz --strip-components=1 -C /opt/llama \
    && /opt/llama/llama-server --version
# Offer this build's application source directly to authenticated users.
RUN --mount=type=bind,target=/src cd /src \
    && python -m zipfile -c /app/castwell/static/castwell-source.zip \
       castwell scripts packaging docs README.md LICENSE NOTICE pyproject.toml Dockerfile .dockerignore \
       compose.yaml compose.local.yaml compose.home.yaml
USER 10001:10001
ENTRYPOINT ["python", "-m", "castwell.home"]
