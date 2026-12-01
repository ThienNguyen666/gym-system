function Invoke-ParallelHttp($requests) {
  $requests = @($requests)
  if ($requests.Count -eq 0) { return @() }

  $pool = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspacePool(1, $requests.Count)
  $workers = @()
  $codes = @()
  $startAt = [DateTime]::UtcNow.AddSeconds(3 + 0.7 * $requests.Count).Ticks

  try {
    $pool.Open()
    foreach ($request in $requests) {
      $bodyJson = $null
      if ($request.body) { $bodyJson = $request.body | ConvertTo-Json -Compress -Depth 20 }
      $worker = [powershell]::Create()
      $worker.RunspacePool = $pool
      $null = $worker.AddScript({
        param($method, $uri, $token, $bodyJson, $startAtTicks)
        while ([DateTime]::UtcNow.Ticks -lt $startAtTicks) { Start-Sleep -Milliseconds 2 }
        $p = @{ Method = $method; Uri = $uri; ContentType = 'application/json'; UseBasicParsing = $true; TimeoutSec = 30 }
        if ($token) { $p.Headers = @{ Authorization = "Bearer $token" } }
        if ($bodyJson) { $p.Body = $bodyJson }
        try {
          $response = Invoke-WebRequest @p
          [string][int]$response.StatusCode
        } catch {
          if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            [string][int]$_.Exception.Response.StatusCode
          } else {
            '0'
          }
        }
      }).AddArgument($request.method).AddArgument("http://localhost:3000/api$($request.path)").AddArgument($request.token).AddArgument($bodyJson).AddArgument($startAt)
      $workers += @{ instance = $worker; handle = $worker.BeginInvoke() }
    }

    foreach ($worker in $workers) {
      $codes += @($worker.instance.EndInvoke($worker.handle))
    }
    return $codes
  } finally {
    foreach ($worker in $workers) { $worker.instance.Dispose() }
    $pool.Close()
    $pool.Dispose()
  }
}
