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
  $email = "qc$(Get-Random)@gym.local"
  $m = Call POST '/members' @{ email = $email; fullName = 'QA Booker'; password = $pass } $script:mt
  $res = @{ id = $m.body.id; payId = $null }
  if ($pkgId) { $res.payId = GivePackage $m.body.id $pkgId }
  $res.token = (Login $email).body.accessToken
  return $res
}
function Pkg($memberId) {
  (@((Call GET "/members/$memberId/packages" $null $script:mt).body) | Where-Object { $_.status -eq 'active' })[0]
}
function RosterRow($classId, $memberId) {
  @((Call GET "/classes/$classId/roster" $null $script:mt).body.roster | Where-Object { $_.memberId -eq $memberId })[0]
}
function ShiftClass($classId, $minutes) {
  $out = (& npm --prefix apps/api run tool:shift -- $classId $minutes 2>&1) | Out-String
  return ($out -match 'SHIFTED 1')
}
function ParallelCall($reqs) {
  $startAt = [DateTime]::UtcNow.AddSeconds(3 + 0.7 * @($reqs).Count).Ticks
  $jobs = foreach ($q in $reqs) {
    $bodyJson = $null; if ($q.body) { $bodyJson = ($q.body | ConvertTo-Json -Compress) }
    Start-Job -ArgumentList $q.method, $q.path, $q.token, $startAt, $bodyJson -ScriptBlock {
      param($method, $path, $tok, $ticks, $bodyJson)
      $go = New-Object DateTime ($ticks, [DateTimeKind]::Utc)
      while ([DateTime]::UtcNow -lt $go) { Start-Sleep -Milliseconds 2 }
      $p = @{ Method = $method; Uri = "http://localhost:3000/api$path"; Headers = @{ Authorization = "Bearer $tok" }; ContentType = 'application/json'; UseBasicParsing = $true }
      if ($bodyJson) { $p.Body = $bodyJson }
      try { $r = Invoke-WebRequest @p; [string][int]$r.StatusCode } catch { [string][int]$_.Exception.Response.StatusCode }
    }
  }
  $codes = $jobs | Wait-Job | Receive-Job
  $jobs | Remove-Job
  return @($codes)
}
function CountCode($codes, $code) { @($codes | Where-Object { $_ -eq $code }).Count }

function ExpirePkg($memberId) {
  $out = (& npm --prefix apps/api run tool:expire-package -- $memberId 2>&1) | Out-String
  return ($out -match 'EXPIRED 1')
}
function RunSched($token) { Call POST '/scheduler/run' $null $token }
function JoinWL($classId, $token) { Call POST "/classes/$classId/waitlist" $null $token }
function WaitingOf($m) { @((Call GET "/members/$($m.id)/waitlist" $null $m.token).body | Where-Object { $null -ne $_ }) }
function PkgsOf($id) { @((Call GET "/members/$id/packages" $null $script:mt).body) }
function CountStatus($ps, $st) { @($ps | Where-Object { $_.status -eq $st }).Count }

$mgr = Login 'manager@gym.local'; $script:mt = $mgr.body.accessToken; $mt = $script:mt
$at = (Login 'admin@gym.local').body.accessToken
$trn = (Login 'trainer1@gym.local').body.accessToken
$nowVN = (Get-Date).ToUniversalTime().AddHours(7)
if ($nowVN.Hour -ge 22) { Write-Host 'Chạy script này trước 22:00 giờ VN (cần tạo lớp trong cùng ngày).' -ForegroundColor Yellow; exit 0 }

$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1
$sess3 = Call POST '/packages' @{ name = "QA 3 buoi $(Get-Random)"; type = 'sessions'; price = 1000; totalSessions = 3 } $mt
$sess1 = Call POST '/packages' @{ name = "QA 1 buoi $(Get-Random)"; type = 'sessions'; price = 1000; totalSessions = 1 } $mt

Write-Host '--- Quyền chạy scheduler ---'
Check 'không token -> 401' (RunSched $null).status 401
Check 'manager -> 403' (RunSched $mt).status 403
Check 'trainer -> 403' (RunSched $trn).status 403
$run0 = RunSched $at
Check 'admin chạy -> 200' $run0.status 200
Check 'kết quả có đủ trường' (($null -ne $run0.body.classesProcessed) -and ($null -ne $run0.body.packagesActivated)) $true
Check 'không có lỗi nội bộ' $run0.body.errors 0

Write-Host '--- UC-26: lớp kết thúc -> completed / no_show ---'
$P = NewMember $monthly.id; $Q = NewMember $monthly.id
$S = NewMember $sess3.body.id; $T = NewMember $sess3.body.id; $E = NewMember $monthly.id
$cE = NewClassAt 'QA end' 25 10
$bP = Book $cE.body.id $P.token; $bQ = Book $cE.body.id $Q.token; $bS = Book $cE.body.id $S.token
$bT = Book $cE.body.id $T.token; $bE = Book $cE.body.id $E.token
Check 'tạo 5 lượt đặt' @(@($bP, $bQ, $bS, $bT, $bE) | Where-Object { $_.status -eq 201 }).Count 5
Check 'check-in P' (QrCI $bP.body.id $mt).status 201
Check 'check-in S' (QrCI $bS.body.id $mt).status 201
Check 'hủy lượt của E' (Call DELETE "/bookings/$($bE.body.id)" $null $mt).status 200
Check 'dịch lớp về quá khứ (đã kết thúc, cửa sổ check-in đã đóng)' (ShiftClass $cE.body.id 100) $true
$run = RunSched $at
Check 'chạy scheduler' $run.status 200
Check 'không có lỗi nội bộ' $run.body.errors 0
Check 'P (có check-in) -> completed' (RosterRow $cE.body.id $P.id).status 'completed'
Check 'S (có check-in) -> completed' (RosterRow $cE.body.id $S.id).status 'completed'
Check 'Q (không check-in) -> no_show' (RosterRow $cE.body.id $Q.id).status 'no_show'
Check 'T (không check-in) -> no_show' (RosterRow $cE.body.id $T.id).status 'no_show'
Check 'roster có checkedInAt của P' ($null -ne (RosterRow $cE.body.id $P.id).checkedInAt) $true
Check 'Q không có checkedInAt' ($null -eq (RosterRow $cE.body.id $Q.id).checkedInAt) $true
Check 'E (đã hủy) không xuất hiện trong roster' ($null -eq (RosterRow $cE.body.id $E.id)) $true
Check 'lớp chuyển completed' (Call GET "/classes/$($cE.body.id)" $null $mt).body.status 'completed'
Check 'lớp kết thúc: confirmedCount về 0 (I1)' (Call GET "/classes/$($cE.body.id)" $null $mt).body.confirmedCount 0
Check 'T (no-show) không bị trừ buổi (còn 3)' (Pkg $T.id).sessionsRemaining 3
Check 'T: chỗ giữ đã giải phóng (pendingCount = 0)' (Pkg $T.id).pendingCount 0
Check 'S (đã check-in) còn 2 buổi' (Pkg $S.id).sessionsRemaining 2
Check 'S: pendingCount = 0' (Pkg $S.id).pendingCount 0
Check 'Q: pendingCount = 0' (Pkg $Q.id).pendingCount 0
Check 'lịch sử của P: 1 lượt completed' (Call GET "/members/$($P.id)/bookings?status=completed" $null $P.token).body.total 1
Check 'lịch sử của Q: 1 lượt no_show' (Call GET "/members/$($Q.id)/bookings?status=no_show" $null $Q.token).body.total 1
Check 'chạy lần 2 (idempotent)' (RunSched $at).status 200
Check 'lần 2: Q vẫn no_show' (RosterRow $cE.body.id $Q.id).status 'no_show'
Check 'lần 2: T không bị giải phóng chỗ hai lần (pendingCount = 0)' (Pkg $T.id).pendingCount 0

Write-Host '--- BR5: hàng chờ đóng khi lớp bắt đầu ---'
$A1 = NewMember $monthly.id; $W = NewMember $monthly.id
$cW = NewClassAt 'QA wl' 25 1
Check 'A1 đặt lớp (lớp đầy)' (Book $cW.body.id $A1.token).status 201
Check 'W vào hàng chờ' (JoinWL $cW.body.id $W.token).status 201
Check 'dịch lớp về trước 30 phút (đã bắt đầu, chưa kết thúc)' (ShiftClass $cW.body.id 30) $true
Check 'chạy scheduler' (RunSched $at).status 200
Check 'hàng chờ của W đã đóng' @(WaitingOf $W).Count 0
Check 'lớp chưa kết thúc vẫn scheduled' (Call GET "/classes/$($cW.body.id)" $null $mt).body.status 'scheduled'

Write-Host '--- UC-25: gói theo thời hạn hết hạn, gói xếp hàng được kích hoạt ---'
$M1 = NewMember $monthly.id
$q2 = GivePackage $M1.id $sess3.body.id
$ps = PkgsOf $M1.id
Check 'M1: gói tháng active, gói 3 buổi xếp hàng pending' ((CountStatus $ps 'active') -eq 1 -and (CountStatus $ps 'pending') -eq 1) $true
Check 'chạy scheduler (gói chưa hết hạn)' (RunSched $at).status 200
Check 'gói chưa hết hạn: vẫn 1 active, 1 pending' ((CountStatus (PkgsOf $M1.id) 'active') -eq 1 -and (CountStatus (PkgsOf $M1.id) 'pending') -eq 1) $true
Check 'đặt ngày kết thúc của gói tháng về quá khứ' (ExpirePkg $M1.id) $true
Check 'chạy scheduler' (RunSched $at).status 200
$ps = PkgsOf $M1.id
Check 'gói tháng -> expired' (CountStatus $ps 'expired') 1
Check 'đúng 1 gói active' (CountStatus $ps 'active') 1
Check 'gói active là gói 3 buổi (được kích hoạt)' (@($ps | Where-Object { $_.status -eq 'active' })[0].package.type) 'sessions'
Check 'gói mới còn đủ 3 buổi' (@($ps | Where-Object { $_.status -eq 'active' })[0].sessionsRemaining) 3
$cNext = NewClassAt 'QA next' 10080 10
Check 'M1 đặt được lớp bằng gói mới' (Book $cNext.body.id $M1.token).status 201

Write-Host '--- UC-25: hết buổi vì check-in, gói xếp hàng được kích hoạt ---'
$M2 = NewMember $sess1.body.id
$q3 = GivePackage $M2.id $monthly.id
$cX = NewClassAt 'QA exh' 25 10
$bX = Book $cX.body.id $M2.token
Check 'M2 đặt lớp bằng gói 1 buổi' $bX.status 201
Check 'check-in' (QrCI $bX.body.id $mt).status 201
Check 'gói 1 buổi còn 0 buổi' (@(PkgsOf $M2.id | Where-Object { $_.package.type -eq 'sessions' })[0].sessionsRemaining) 0
$ps = PkgsOf $M2.id
Check 'UC-25 trigger 2: ngay sau check-in, gói 1 buổi đã expired và gói tháng đã active (chưa cần scheduler)' ((@($ps | Where-Object { $_.package.type -eq 'sessions' })[0].status -eq 'expired') -and (@($ps | Where-Object { $_.package.type -eq 'duration' })[0].status -eq 'active')) $true
Check 'chạy scheduler' (RunSched $at).status 200
$ps = PkgsOf $M2.id
Check 'gói 1 buổi -> expired' (@($ps | Where-Object { $_.package.type -eq 'sessions' })[0].status) 'expired'
Check 'gói tháng xếp hàng -> active' (@($ps | Where-Object { $_.package.type -eq 'duration' })[0].status) 'active'
$cAfter = NewClassAt 'QA after' 10080 10
Check 'M2 đặt được lớp bằng gói tháng' (Book $cAfter.body.id $M2.token).status 201

Write-Host '--- UC-25: hết hạn mà không có gói xếp hàng ---'
$M3 = NewMember $monthly.id
Check 'đặt ngày kết thúc của gói về quá khứ' (ExpirePkg $M3.id) $true
Check 'chạy scheduler' (RunSched $at).status 200
$ps = PkgsOf $M3.id
Check 'M3: gói -> expired, không còn gói active' ((CountStatus $ps 'expired') -eq 1 -and (CountStatus $ps 'active') -eq 0) $true
$cM3 = NewClassAt 'QA m3' 10080 10
$r = Book $cM3.body.id $M3.token
Check 'M3 đặt lớp -> 409' $r.status 409
Check 'type = no_active_package' $r.body.type 'no_active_package'

Write-Host '--- UC-25: gói chờ CHƯA thanh toán không được kích hoạt ---'
$M4 = NewMember $monthly.id
Check 'M4 đăng ký thêm 1 gói nhưng chưa trả tiền' (Call POST "/members/$($M4.id)/packages" @{ packageId = $monthly.id } $mt).status 201
Check 'đặt ngày kết thúc của gói active về quá khứ' (ExpirePkg $M4.id) $true
Check 'chạy scheduler' (RunSched $at).status 200
$ps = PkgsOf $M4.id
Check 'M4: gói cũ expired' (CountStatus $ps 'expired') 1
Check 'M4: gói chưa trả tiền vẫn pending, không được kích hoạt' ((CountStatus $ps 'pending') -eq 1 -and (CountStatus $ps 'active') -eq 0) $true

Write-Host '--- UC-25: hoàn tiền gói active, gói xếp hàng được kích hoạt ---'
$M5 = NewMember $monthly.id
$q5 = GivePackage $M5.id $sess3.body.id
Check 'hoàn tiền gói tháng đang active' (Call POST "/payments/$($M5.payId)/refund" $null $mt).status 200
Check 'chạy scheduler' (RunSched $at).status 200
$ps = PkgsOf $M5.id
Check 'M5: gói tháng cancelled' (CountStatus $ps 'cancelled') 1
Check 'M5: gói 3 buổi được kích hoạt' (@($ps | Where-Object { $_.status -eq 'active' })[0].package.type) 'sessions'

Write-Host '--- Hai lượt chạy scheduler đồng thời ---'
$N2 = NewMember $monthly.id
$cI = NewClassAt 'QA par' 25 10
$bI = Book $cI.body.id $N2.token
Check 'dịch lớp về quá khứ' (ShiftClass $cI.body.id 100) $true
$codes = ParallelCall @(
  @{ method = 'POST'; path = '/scheduler/run'; token = $at; body = $null },
  @{ method = 'POST'; path = '/scheduler/run'; token = $at; body = $null })
Check 'cả hai lượt đều 200' (CountCode $codes '200') 2
Check 'lượt đặt -> no_show' (RosterRow $cI.body.id $N2.id).status 'no_show'
Check 'chỗ giữ chỉ giải phóng 1 lần (pendingCount = 0)' (Pkg $N2.id).pendingCount 0
Check 'lớp -> completed' (Call GET "/classes/$($cI.body.id)" $null $mt).body.status 'completed'

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }