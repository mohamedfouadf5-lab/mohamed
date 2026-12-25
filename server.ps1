param(
  [int]$Port = 8765
)

$Root = $PSScriptRoot
$FullRoot = [System.IO.Path]::GetFullPath($Root)
if (-not $FullRoot.EndsWith('\')) { $FullRoot += '\' }

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add("http://localhost:$Port/")
$Listener.Start()
Write-Output "IGPulse server listening on http://localhost:$Port/"
Write-Output "Press Ctrl+C to stop."

$MimeTypes = @{
  ".html"  = "text/html; charset=utf-8"
  ".css"   = "text/css; charset=utf-8"
  ".js"    = "application/javascript; charset=utf-8"
  ".mjs"   = "application/javascript; charset=utf-8"
  ".json"  = "application/json; charset=utf-8"
  ".svg"   = "image/svg+xml"
  ".png"   = "image/png"
  ".jpg"   = "image/jpeg"
  ".jpeg"  = "image/jpeg"
  ".webp"  = "image/webp"
  ".pdf"   = "application/pdf"
  ".webm"  = "video/webm"
  ".mp4"   = "video/mp4"
  ".ico"   = "image/x-icon"
  ".woff2" = "font/woff2"
}

function Send-Response($Response, [int]$StatusCode, [byte[]]$Bytes, [string]$ContentType) {
  try {
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $Response.ContentLength64 = $Bytes.Length
    $Response.Headers.Add("Cache-Control", "no-store")
    $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
  } finally {
    $Response.OutputStream.Close()
    $Response.Close()
  }
}

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $RequestPath = [Uri]::UnescapeDataString($Context.Request.Url.AbsolutePath).TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($RequestPath)) { $RequestPath = "index.html" }

    $SafePath = Join-Path $FullRoot ($RequestPath -replace '/', '\')
    $FullTarget = [System.IO.Path]::GetFullPath($SafePath)

    if (-not $FullTarget.StartsWith($FullRoot, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $FullTarget -PathType Leaf)) {
      $NotFound = [System.Text.Encoding]::UTF8.GetBytes("Not Found")
      Send-Response $Context.Response 404 $NotFound "text/plain; charset=utf-8"
      continue
    }

    $Ext = [System.IO.Path]::GetExtension($FullTarget).ToLowerInvariant()
    $ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
    $FileBytes = [System.IO.File]::ReadAllBytes($FullTarget)
    Send-Response $Context.Response 200 $FileBytes $ContentType
  }
} catch [System.Net.HttpListenerException] {
} finally {
  if ($Listener.IsListening) { $Listener.Stop() }
  $Listener.Close()
}