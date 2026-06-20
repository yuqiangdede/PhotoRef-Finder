$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Venv = Join-Path $Root ".venv"
$BundledPython = Join-Path $HOME ".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
$Python = if ($env:PHOTOREF_PYTHON) { $env:PHOTOREF_PYTHON } elseif (Test-Path $BundledPython) { $BundledPython } else { "python" }
if (-not (Test-Path $Venv)) { & $Python -m venv $Venv }
& (Join-Path $Venv "Scripts\python.exe") -m pip install --upgrade pip
& (Join-Path $Venv "Scripts\python.exe") -m pip install -r (Join-Path $Root "requirements.txt")
