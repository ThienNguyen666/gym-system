$base = 'http://localhost:3000/api'
$pass = 'Passw0rd!'
$script:fail = 0

function Call($method, $path, $body = $null, $token = $null) {
  $p = @{ Method = $method; Uri = "$base$path"; ContentType = 'application/json'; UseBasicParsing = $true }
  if ($token) { $p.Headers = @{ Authorization = "Bearer $token" } }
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
function Login($email, $pw = $pass) { Call POST '/auth/login' @{ email = $email; password = $pw } }
function IsoNow($min) {
  (Get-Date).ToUniversalTime().AddMinutes($min).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
}
function NewClassAt($title, $startMin, $cap, $trainerId = $null) {
  $b = @{ title = $title; startTime = (IsoNow $startMin); endTime = (IsoNow ($startMin + 60)); capacity = $cap }
  if ($trainerId) { $b.trainerId = $trainerId }
  Call POST '/classes' $b $script:mt
}
function Book($classId, $token) { Call POST "/classes/$classId/bookings" $null $token }
function QrCI($bookingId, $token) { Call POST "/bookings/$bookingId/checkin" @{ payload = "GYM-BK:$bookingId" } $token }
function GivePackage($memberId, $pkgId) {
  $r = Call POST "/members/$memberId/packages" @{ packageId = $pkgId } $script:mt
  $p = Call POST '/payments' @{ memberPackageId = $r.body.memberPackage.id; amount = 1000; method = 'cash' } $script:mt
  return $p.body.payment.id
}
function NewMember($pkgId) {
  $email = "qc$([guid]::NewGuid().ToString('N'))@gym.local"
  $m = Call POST '/members' @{ email = $email; fullName = 'QA Booker'; password = $pass } $script:mt
  $res = @{ id = $m.body.id; payId = $null }
  if ($pkgId) { $res.payId = GivePackage $m.body.id $pkgId }
  $res.token = (Login $email).body.accessToken
  return $res
}
function Pkg($memberId) {
  @(@((Call GET "/members/$memberId/packages" $null $script:mt).body) | Where-Object { $_.status -eq 'active' })[0]
}

function ExpirePkg($memberId, $days = $null) {
  $a = @($memberId); if ($null -ne $days) { $a += $days }
  $out = (& npm --prefix apps/api run tool:expire-package -- @a 2>&1) | Out-String
  return ($out -match 'EXPIRED 1')
}
function RunSched($token) { Call POST '/scheduler/run' $null $token }
function JoinWL($classId, $token) { Call POST "/classes/$classId/waitlist" $null $token }
function SetSetting($key, $value, $token) { Call PATCH "/settings/$key" @{ value = $value } $token }
function NotifsOf($token, $type = $null) {
  $p = '/notifications?limit=100'; if ($type) { $p += "&type=$type" }
  @((Call GET $p $null $token).body.items | Where-Object { $null -ne $_ })
}
function Dash($from, $to) { Call GET "/dashboard?from=$from&to=$to" $null $script:mt }
function Inv($d) { $d.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture) }

$mt = (Login 'manager@gym.local').body.accessToken; $script:mt = $mt
$at = (Login 'admin@gym.local').body.accessToken
$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1
function NewTrainer {
  $e = "qe$([guid]::NewGuid().ToString('N'))@gym.local"
  $r = Call POST '/trainers' @{ email = $e; fullName = 'QA HLV'; password = $pass } $script:mt
  return @{ id = $r.body.id; token = (Login $e).body.accessToken }
}

Write-Host '--- FR-36: trang công khai ---'
Check 'info không cần token' (Call GET '/public/info').status 200
Check 'packages không cần token' (Call GET '/public/packages').status 200

Write-Host '--- FR-28..30: kế hoạch tập ---'
$A = NewMember $monthly.id; $B = NewMember $monthly.id; $T = NewTrainer; $T2 = NewTrainer
Check 'member phân công -> 403' (Call PUT "/members/$($A.id)/trainer" @{ trainerId = $T.id } $A.token).status 403
Check 'chưa phân công, HLV xem -> 403' (Call GET "/members/$($A.id)/training-plan" $null $T.token).status 403
Check 'manager phân công' (Call PUT "/members/$($A.id)/trainer" @{ trainerId = $T.id } $mt).status 200
Check 'HLV phụ trách soạn' (Call PUT "/members/$($A.id)/training-plan" @{ planContent = 'Squat'; nutritionNote = 'Protein' } $T.token).status 200
Check 'HLV khác soạn -> 403' (Call PUT "/members/$($A.id)/training-plan" @{ planContent = 'x' } $T2.token).status 403
Check 'member xem kế hoạch của mình' (Call GET "/members/$($A.id)/training-plan" $null $A.token).body.planContent 'Squat'
Check 'member khác xem -> 403' (Call GET "/members/$($A.id)/training-plan" $null $B.token).status 403
Check 'member ghi chỉ số' (Call POST "/members/$($A.id)/body-metrics" @{ weightKg = 60.5 } $A.token).status 201
Check 'chỉ số rỗng -> 400' (Call POST "/members/$($A.id)/body-metrics" @{} $A.token).status 400
Check 'HLV phụ trách xem chỉ số' @((Call GET "/members/$($A.id)/body-metrics" $null $T.token).body).Count 1
Check 'đổi HLV phụ trách' (Call PUT "/members/$($A.id)/trainer" @{ trainerId = $T2.id } $mt).status 200
Check 'HLV cũ mất quyền' (Call GET "/members/$($A.id)/training-plan" $null $T.token).status 403

Write-Host '--- FR-01: gán vai trò ---'
Check 'manager đổi vai trò -> 403' (Call PATCH "/users/$($B.id)/role" @{ role = 'trainer' } $mt).status 403
Check 'admin đổi vai trò' (Call PATCH "/users/$($B.id)/role" @{ role = 'trainer' } $at).body.role 'trainer'

Write-Host '--- FR-02: quên mật khẩu ---'
Check 'email lạ cũng 204' (Call POST '/auth/forgot-password' @{ email = 'nobody@gym.local' }).status 204
Check 'token bậy -> 400' (Call POST '/auth/reset-password' @{ token = 'abc'; newPassword = 'Passw0rd!2' }).status 400

Write-Host '--- BR5: tăng sức chứa thì đôn người chờ ---'
$C = NewMember $monthly.id; $D = NewMember $monthly.id
$cls = NewClassAt 'QA grow' 10080 1
Check 'C đặt' (Book $cls.body.id $C.token).status 201
Check 'D vào hàng chờ' (JoinWL $cls.body.id $D.token).status 201
$u = Call PATCH "/classes/$($cls.body.id)" @{ capacity = 2 } $mt
Check 'tăng sức chứa: D được đôn (confirmedCount = 2)' $u.body.confirmedCount 2
Check 'D nhận thông báo' @(NotifsOf $D.token 'promoted').Count 1

Write-Host '--- FR-38: phiên chatbot và path theo báo cáo ---'
Check 'danh sách phiên' (Call GET '/chatbot/sessions' $null $C.token).status 200
Check 'phiên lạ -> 404' (Call GET "/chatbot/sessions/$([guid]::NewGuid())/messages" $null $C.token).status 404
Check '/audit-logs' (Call GET '/audit-logs' $null $at).status 200
Check '/dashboard/summary' (Call GET '/dashboard/summary' $null $mt).status 200

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }
if ($script:fail -ne 0) { exit 1 }
