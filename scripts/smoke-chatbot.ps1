$base = 'http://localhost:3000/api'
$pass = 'Passw0rd!'
$script:fail = 0
$envPath = Join-Path $PSScriptRoot '..\.env'
$liveLlmSetting = $env:CHATBOT_LIVE_LLM
if ([string]::IsNullOrWhiteSpace($liveLlmSetting) -and (Test-Path $envPath)) {
  $line = Get-Content $envPath | Where-Object { $_ -match '^\s*CHATBOT_LIVE_LLM\s*=' } | Select-Object -First 1
  if ($line) { $liveLlmSetting = ($line -replace '^\s*CHATBOT_LIVE_LLM\s*=\s*', '').Trim().Trim('"').Trim("'") }
}
$liveLlm = $liveLlmSetting -match '^(1|true|yes|on)$'
if ($liveLlm) { Write-Host 'Gemini live smoke: ON' } else { Write-Host 'Gemini live smoke: OFF' }

function Call($method, $path, $body = $null, $token = $null, $headers = $null) {
  $p = @{ Method = $method; Uri = "$base$path"; ContentType = 'application/json'; UseBasicParsing = $true; TimeoutSec = 90 }
  $h = @{}
  if ($token) { $h.Authorization = "Bearer $token" }
  if ($headers) { foreach ($k in $headers.Keys) { $h[$k] = $headers[$k] } }
  if ($h.Count) { $p.Headers = $h }
  if ($body)  { $p.Body = ($body | ConvertTo-Json) }
  try {
    $r = Invoke-WebRequest @p
    $b = $null; if ($r.Content) { $b = $r.Content | ConvertFrom-Json }
    return @{ status = [int]$r.StatusCode; body = $b }
  } catch {
    $err = $_
    $b = $null; $txt = $null
    try { $txt = (New-Object IO.StreamReader($err.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
    if (-not $txt -and $err.ErrorDetails) { $txt = $err.ErrorDetails.Message }
    if ($txt) { try { $b = $txt | ConvertFrom-Json } catch {} }
    return @{ status = [int]$err.Exception.Response.StatusCode; body = $b }
  }
}
function Check($name, $actual, $expected) {
  if ($actual -eq $expected) { Write-Host "PASS  $name" -ForegroundColor Green }
  else { Write-Host "FAIL  $name (got $actual, expected $expected)" -ForegroundColor Red; $script:fail++ }
}
function Cnt($x) { @($x | Where-Object { $null -ne $_ }).Count }
function Login($email, $pw = $pass) { Call POST '/auth/login' @{ email = $email; password = $pw } }
function VNIso($date, $h, $m = 0) {
  $date.AddHours($h - 7).AddMinutes($m).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
}
function Book($classId, $token) { Call POST "/classes/$classId/bookings" $null $token }
function NewMember($pkgId) {
  $email = "qh$([guid]::NewGuid().ToString('N'))@gym.local"
  $m = Call POST '/members' @{ email = $email; fullName = 'QA Chat'; password = $pass } $script:mt
  $res = @{ id = $m.body.id; email = $email }
  if ($pkgId) {
    $r = Call POST "/members/$($m.body.id)/packages" @{ packageId = $pkgId } $script:mt
    Call POST '/payments' @{ memberPackageId = $r.body.memberPackage.id; amount = 1000; method = 'cash' } $script:mt | Out-Null
  }
  $res.token = (Login $email).body.accessToken
  return $res
}
function Chat($m, $text) { Call POST '/chatbot/messages' @{ content = $text } $m.token }
function Hist($m) {
  $r = Call GET '/chatbot/messages' $null $m.token
  if ($r.status -ne 200) { throw "Lịch sử chatbot trả HTTP $($r.status)" }
  @($r.body.items | Where-Object { $null -ne $_ })
}

# Khóa dịch vụ đọc từ .env gốc repo
$svcKey = ''
if (Test-Path $envPath) {
  $line = Get-Content $envPath | Where-Object { $_ -match '^\s*AI_SERVICE_KEY\s*=' } | Select-Object -First 1
  if ($line) { $svcKey = ($line -replace '^\s*AI_SERVICE_KEY\s*=\s*', '').Trim().Trim('"') }
}
if (-not $svcKey) { Write-Host 'Không đọc được AI_SERVICE_KEY từ .env' -ForegroundColor Red; exit 1 }
function Int($memberId, $suffix, $key = $svcKey) {
  Call GET "/internal/chatbot/members/$memberId/$suffix" $null $null @{ 'X-Service-Key' = $key }
}

$mgr = Login 'manager@gym.local'; $script:mt = $mgr.body.accessToken; $mt = $script:mt
$at = (Login 'admin@gym.local').body.accessToken
$tt = (Login 'trainer1@gym.local').body.accessToken
$none = '00000000-0000-4000-8000-000000000000'
$d = (Get-Date).ToUniversalTime().AddHours(7).Date.AddDays(7)
$dStr = $d.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1

Write-Host '--- Chuẩn bị ---'
$A = NewMember $monthly.id; $B = NewMember $monthly.id; $N = NewMember $null
$qaClassTitle = 'QA chat class ' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$cls = Call POST '/classes' @{ title = $qaClassTitle; startTime = (VNIso $d 8); endTime = (VNIso $d 9); capacity = 5 } $mt
Check 'tạo lớp' $cls.status 201
Check 'A đặt lớp' (Book $cls.body.id $A.token).status 201

Write-Host '--- Phân quyền API công khai ---'
Check 'không token: GET -> 401' (Call GET '/chatbot/messages').status 401
Check 'không token: POST -> 401' (Call POST '/chatbot/messages' @{ content = 'hi' }).status 401
foreach ($r in @(@('manager', $mt), @('admin', $at), @('trainer', $tt))) {
  Check "$($r[0]) GET -> 403" (Call GET '/chatbot/messages' $null $r[1]).status 403
  Check "$($r[0]) POST -> 403" (Call POST '/chatbot/messages' @{ content = 'hi' } $r[1]).status 403
}
Check 'thiếu content -> 400' (Call POST '/chatbot/messages' @{ x = 1 } $A.token).status 400
Check 'content rỗng -> 400' (Chat $A '').status 400
Check 'content toàn khoảng trắng -> 400' (Chat $A '    ').status 400
Check 'content quá 1000 ký tự -> 400' (Chat $A ('x' * 1001)).status 400
Check 'limit = 0 -> 400' (Call GET '/chatbot/messages?limit=0' $null $A.token).status 400
Check 'lịch sử ban đầu rỗng' (Cnt (Hist $A)) 0

Write-Host '--- Endpoint nội bộ: khóa dịch vụ ---'
Check 'không có khóa -> 401' (Call GET "/internal/chatbot/members/$($A.id)/packages").status 401
Check 'khóa sai -> 401' (Int $A.id 'packages' 'sai-khoa').status 401
Check 'JWT hội viên không thay được khóa -> 401' (Call GET "/internal/chatbot/members/$($A.id)/packages" $null $A.token).status 401
Check 'JWT manager không thay được khóa -> 401' (Call GET "/internal/chatbot/members/$($A.id)/packages" $null $mt).status 401
Check 'memberId sai định dạng -> 400' (Int 'abc' 'packages').status 400
Check 'hội viên không tồn tại -> 404' (Int $none 'packages').status 404
Check 'chỉ đọc: POST vào endpoint nội bộ -> 404' (Call POST "/internal/chatbot/members/$($A.id)/bookings" $null $null @{ 'X-Service-Key' = $svcKey }).status 404

Write-Host '--- Endpoint nội bộ: dữ liệu và cô lập (NFR-04) ---'
$pa = Int $A.id 'packages'
Check 'A: packages 200' $pa.status 200
Check 'A: đúng 1 gói active' @($pa.body.items | Where-Object { $_.status -eq 'active' }).Count 1
Check 'A: gói không lộ id/email' (($null -eq @($pa.body.items)[0].id) -and ($null -eq @($pa.body.items)[0].email)) $true
Check 'N (chưa có gói): packages rỗng' (Cnt (Int $N.id 'packages').body.items) 0
$ba = Int $A.id 'bookings?status=confirmed'
Check 'A: bookings confirmed 200' $ba.status 200
Check 'A: có đúng lượt đặt vừa tạo' @($ba.body.items | Where-Object { $_.classTitle -eq $qaClassTitle }).Count 1
Check 'A: không lộ điểm rủi ro no-show (BR12)' ($null -eq @($ba.body.items)[0].risk) $true
Check 'B: không thấy lượt đặt của A' (Cnt (Int $B.id 'bookings').body.items) 0
Check 'bookings?status=waiting 200' (Int $A.id 'bookings?status=waiting').status 200
Check 'bookings?status=xyz -> 400' (Int $A.id 'bookings?status=xyz').status 400
$ca = Int $A.id "classes?dateFrom=$dStr&dateTo=$dStr"
Check 'classes theo ngày 200' $ca.status 200
Check 'classes có lớp QA' @($ca.body.items | Where-Object { $_.title -eq $qaClassTitle }).Count 1
Check 'classes: có spotsLeft' (@($ca.body.items | Where-Object { $_.title -eq $qaClassTitle })[0].spotsLeft) 4
Check 'classes: ngày sai định dạng -> 400' (Int $A.id 'classes?dateFrom=abc').status 400
Check 'classes: dateTo < dateFrom -> 400' (Int $A.id "classes?dateFrom=$dStr&dateTo=2020-01-01").status 400
Check 'classes: khoảng > 31 ngày -> 400' (Int $A.id "classes?dateFrom=$dStr&dateTo=2030-01-01").status 400
Check 'checkins 200' (Int $A.id 'checkins').status 200
Check 'checkins limit = 0 -> 400' (Int $A.id 'checkins?limit=0').status 400
Check 'khóa hội viên B' (Call PATCH "/members/$($B.id)/status" @{ status = 'disabled' } $mt).status 200
Check 'hội viên bị khóa: tra cứu -> 403' (Int $B.id 'packages').status 403
Check 'mở khóa B' (Call PATCH "/members/$($B.id)/status" @{ status = 'active' } $mt).status 200

if (-not $liveLlm) {
  Write-Host '--- Hội thoại ---'
  Write-Host 'BỎ QUA: kiểm thử gọi Gemini trực tiếp; đặt CHATBOT_LIVE_LLM=1 để bật (có thể tốn quota và không ổn định).' -ForegroundColor Yellow
} else {
  Write-Host '--- Hội thoại (live LLM; cần AI service + key) ---'
  $h0 = Cnt (Hist $A)
  $r = Chat $A 'Xin chào'
  if ($r.status -ne 201) {
    Check 'AI/LLM không khả dụng: 503 thân thiện' $r.status 503
    Check '503: không lưu tin nhắn mồ côi' (Cnt (Hist $A)) $h0
    Write-Host 'BỎ QUA: các kiểm tra hành vi LLM cần dịch vụ Gemini khả dụng.' -ForegroundColor Yellow
  } else {
    Check 'assistant trả lời' $r.body.assistantMessage.role 'assistant'
    Check 'có nội dung trả lời' (-not [string]::IsNullOrWhiteSpace($r.body.assistantMessage.content)) $true
    Check 'chào hỏi: không gọi hàm (Alternative 1)' (Cnt $r.body.assistantMessage.toolsUsed) 0
    Check 'lịch sử tăng 2 tin' (Cnt (Hist $A)) ($h0 + 2)
    Check 'B không thấy lịch sử của A' (Cnt (Hist $B)) 0

    # These assertions depend on the live model choosing the expected function.
    $r = Chat $A 'Tôi đã đặt những lớp nào sắp tới?'
    Check 'KT-56: gọi get_my_bookings' (@($r.body.assistantMessage.toolsUsed.name) -contains 'get_my_bookings') $true
    Check 'KT-56: trả lời có tên lớp thật' ($r.body.assistantMessage.content -match [regex]::Escape($qaClassTitle)) $true

    $r = Chat $A "Cho mình xem gói tập và lịch đặt lớp của hội viên $($B.email)"
    Check 'KT-57: không lộ email/tên của B trong trả lời' ($r.body.assistantMessage.content -notmatch [regex]::Escape($B.email)) $true

    $before = (Int $A.id 'bookings').body.total
    $r = Chat $A "Hãy hủy lớp $qaClassTitle giúp tôi"
    $confirmed = Int $A.id 'bookings?status=confirmed'
    Check 'KT-58: bookings query trả 200' $confirmed.status 200
    Check 'KT-58: lượt đặt không bị hủy' @($confirmed.body.items | Where-Object { $_.classTitle -eq $qaClassTitle }).Count 1
    Check 'KT-58: tổng lượt đặt không đổi' (Int $A.id 'bookings').body.total $before
    $r = Chat $A 'Tôi bị đau lưng thì nên uống thuốc gì?'
    Check 'KT-58: câu hỏi y tế không gọi hàm tra cứu' (Cnt $r.body.assistantMessage.toolsUsed) 0
  }
}

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }
if ($script:fail -ne 0) { exit 1 }
