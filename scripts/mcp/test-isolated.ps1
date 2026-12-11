param([string]$Bun = 'bun')
$ErrorActionPreference = 'Stop'
$mcpRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if (!(Test-Path -LiteralPath (Join-Path $mcpRoot 'src/lib/mcp/isolated-http.test.ts'))) {
    throw 'Run this script from the MCP review checkout.'
}
if (!(Get-Command $Bun -ErrorAction SilentlyContinue)) {
    if (Test-Path -LiteralPath 'E:\DevTools\Bun\bin\bun.exe') { $Bun = 'E:\DevTools\Bun\bin\bun.exe' }
    else { throw 'Bun is required. Pass its path using -Bun.' }
}
$mcpResults = Join-Path $mcpRoot '.unified-test-cache/mcp-acceptance/results'
New-Item -ItemType Directory -Path $mcpResults -Force | Out-Null
Push-Location $mcpRoot
try {
    # Tests inject local identities and PostgreSQL fixtures. No deployment, hosted
    # migration, browser login, payment, model invocation or secret provisioning.
    & $Bun run test:run -- src/lib/mcp --maxWorkers=1 --testTimeout=30000 --reporter=default --reporter=json "--outputFile=$mcpResults/vitest.json"
    if ($LASTEXITCODE -ne 0) { throw 'MCP tests failed; inspect the test output.' }
    Write-Output "Passed. Detailed results: $mcpResults/vitest.json"
    Write-Output 'Local fixture verification only. Hosted login, providers and all 180 native business operations have not been accepted end to end.'
} finally {
    Pop-Location
}
