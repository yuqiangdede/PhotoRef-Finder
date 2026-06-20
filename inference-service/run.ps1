$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:HF_HOME = Join-Path $Root ".cache\models"
$env:CLIP_MODEL_CACHE = $env:HF_HOME
$env:FAISS_INDEX_DIR = Join-Path (Split-Path -Parent $Root) "backend\data\index"
$env:KMP_DUPLICATE_LIB_OK = "TRUE"
$env:DISABLE_SAFETENSORS_CONVERSION = "true"
& (Join-Path $Root ".venv\Scripts\python.exe") -m uvicorn app.main:app --app-dir $Root --host 127.0.0.1 --port 8001
