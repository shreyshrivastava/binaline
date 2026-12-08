# Stage 1: convert the Hindi Whisper model to int8 CTranslate2 (needs PyTorch, which stays out of the final image)
FROM python:3.11-slim AS whisper
RUN pip install --no-cache-dir ctranslate2==4.* transformers torch --extra-index-url https://download.pytorch.org/whl/cpu
RUN ct2-transformers-converter --model vasista22/whisper-hindi-small --output_dir /whisper-hindi-small --quantization int8 \
 && python -c "from transformers import WhisperProcessor as P; P.from_pretrained('openai/whisper-small').save_pretrained('/whisper-hindi-small')"

FROM python:3.11-slim
RUN pip install --no-cache-dir kokoro-onnx==0.6.1 soundfile faster-whisper==1.2.*
# models are baked into the image: no download when the container starts
ADD https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx /models/
ADD https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin /models/
COPY --from=whisper /whisper-hindi-small /models/whisper-hindi-small
RUN python -c "from faster_whisper import download_model as d; d('base.en', output_dir='/models/whisper-base.en')"
COPY server.py /app/server.py
EXPOSE 8880
CMD ["python", "/app/server.py"]
