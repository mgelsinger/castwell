# Pinned CUDA models

Castwell uses a local NVIDIA GPU for speech recognition, speech activity detection and both passes of ad detection. [Docker setup](home.md#prepare-the-pc-once) downloads the two public models with `--download-models`. The server uses these files offline. There is no hosted provider configuration in the home app.

| Component | Pinned source | Server settings |
| --- | --- | --- |
| Speech | [Systran faster-whisper-large-v3](https://huggingface.co/Systran/faster-whisper-large-v3/tree/edaa852ec7e145841d8ffdb056a99866b5f0a478) | CUDA float16, word timestamps, batch size 8 by default |
| Detector | [Unsloth Qwen3.8-27B Q4_K_M](https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/blob/2c80088ea5e6033bed6a180e28a6573d98e8c0cf/Qwen3.8-27B-Q4_K_M.gguf) | 32,768-token context, one llama.cpp slot, full GPU offload |
| Runtime | [llama.cpp b11146](https://github.com/ggml-org/llama.cpp/releases/tag/b11146) | CUDA 12.8 on Linux x86-64, loopback only |

The [download helper](../scripts/home_models.py) pins file sizes and HTTPS revisions. The [server manifest](../castwell/home.py) and [CUDA runtime](../castwell/home_runtime.py) pin hashes. The [Docker lock](../packaging/docker-requirements.lock) pins Python wheels for the target environment. Model files are separate from application source. Review upstream terms before redistributing any weights or third-party images.

## Reusing your own copy

Pass `--gguf` the exact Q4_K_M file and `--whisper` a directory containing `config.json`, `model.bin`, `preprocessor_config.json`, `tokenizer.json` and `vocabulary.json`. Use ordinary files. Setup copies verified bytes into the weights volume once. Files are never silently substituted with a smaller model.

## Capacity

The tested card has 24 GB of video memory. Other GPU-heavy software can leave too little room for the model to wake. The classifier releases its weights when idle, including while speech recognition runs. Reducing the speech batch size in Settings may help speech memory pressure. It cannot make the 27B classifier smaller. Queue multiple episodes and allow them to run serially.

See the [full-episode measurements](evaluations/2026-12-12-home-docker.md) for performance, accuracy limits and test conditions. Earlier model comparisons are development records and do not define supported installations.
