$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Version = "3.9.9"
$MavenHome = Join-Path $Root ".mvn\apache-maven-$Version"
if (-not (Test-Path (Join-Path $MavenHome "bin\mvn.cmd"))) {
  $Archive = Join-Path $Root ".mvn\apache-maven-$Version-bin.zip"
  New-Item -ItemType Directory -Force (Split-Path -Parent $Archive) | Out-Null
  Invoke-WebRequest "https://archive.apache.org/dist/maven/maven-3/$Version/binaries/apache-maven-$Version-bin.zip" -OutFile $Archive
  Expand-Archive -LiteralPath $Archive -DestinationPath (Split-Path -Parent $Archive) -Force
  Remove-Item -LiteralPath $Archive
}
& (Join-Path $MavenHome "bin\mvn.cmd") @args
exit $LASTEXITCODE
