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

$mgr = Login 'manager@gym.local'; $script:mt = $mgr.body.accessToken; $mt = $script:mt
$adm = Login 'admin@gym.local';   $at = $adm.body.accessToken
$tt1 = (Login 'trainer1@gym.local').body.accessToken
$none = '00000000-0000-4000-8000-000000000000'
$nowVN = (Get-Date).ToUniversalTime().AddHours(7)
if ($nowVN.Hour -ge 22) { Write-Host 'Chạy script này trước 22:00 giờ VN (cần tạo lớp trong cùng ngày).' -ForegroundColor Yellow; exit 0 }

$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1
$sess3 = Call POST '/packages' @{ name = "QA 3 buoi $(Get-Random)"; type = 'sessions'; price = 1000; totalSessions = 3 } $mt

Write-Host '--- Chuẩn bị ---'
$temail = "qk$(Get-Random)@gym.local"
$nt = Call POST '/trainers' @{ email = $temail; fullName = 'QA Trainer'; password = $pass; specialization = 'Yoga' } $mt
$tid = $nt.body.id
$tt = (Login $temail).body.accessToken
$slot = Call POST "/trainers/$tid/availability" @{ dayOfWeek = [int]$nowVN.DayOfWeek; startTime = '00:00'; endTime = '23:59' } $tt
Check 'HLV QA có khung giờ cả ngày' $slot.status 201
$A = NewMember $monthly.id; $B = NewMember $monthly.id; $C = NewMember $monthly.id
$S = NewMember $sess3.body.id; $E = NewMember $monthly.id; $Y = NewMember $monthly.id
$cN1 = NewClassAt 'QA ci1' 25 10 $tid
Check 'tạo lớp có HLV QA (bắt đầu sau 25 phút)' $cN1.status 201
$cN2 = NewClassAt 'QA ci2' 25 10
$bA = Book $cN1.body.id $A.token; $bB = Book $cN1.body.id $B.token; $bC = Book $cN1.body.id $C.token
$bS = Book $cN1.body.id $S.token; $bE = Book $cN1.body.id $E.token; $bY = Book $cN2.body.id $Y.token
Check 'tạo 6 lượt đặt' @(@($bA, $bB, $bC, $bS, $bE, $bY) | Where-Object { $_.status -eq 201 }).Count 6

Write-Host '--- Check-in bằng QR ---'
$r = QrCI $bA.body.id $mt
Check 'manager quét QR của A' $r.status 201
Check 'phương thức qr' $r.body.method 'qr'
Check 'kết quả có tên hội viên' $r.body.member.fullName 'QA Booker'
Check 'kết quả có tên lớp' $r.body.class.title 'QA ci1'
Check 'A (gói tháng): sessionsRemaining vẫn null' ($null -eq $r.body.sessionsRemaining) $true
Check 'A: pendingCount về 0' (Pkg $A.id).pendingCount 0
$r2 = QrCI $bA.body.id $mt
Check 'quét lần 2 -> 409' $r2.status 409
Check 'type = already_checked_in' $r2.body.type 'already_checked_in'
Check 'member quét -> 403' (QrCI $bB.body.id $B.token).status 403
Check 'admin quét -> 403' (QrCI $bB.body.id $at).status 403
Check 'không token -> 401' (Call POST "/bookings/$($bB.body.id)/checkin" @{ payload = "GYM-BK:$($bB.body.id)" } $null).status 401
Check 'QR sai tiền tố -> 400' (Call POST "/bookings/$($bB.body.id)/checkin" @{ payload = "XXX:$($bB.body.id)" } $mt).status 400
$bad = Call POST "/bookings/$($bB.body.id)/checkin" @{ payload = "GYM-BK:$($bA.body.id)" } $mt
Check 'QR của lượt đặt khác -> 400' $bad.status 400
Check 'type = invalid_qr' $bad.body.type 'invalid_qr'
Check 'thiếu payload -> 400' (Call POST "/bookings/$($bB.body.id)/checkin" @{ x = 1 } $mt).status 400
Check 'id không phải uuid -> 400' (Call POST '/bookings/abc/checkin' @{ payload = 'GYM-BK:abc' } $mt).status 400
Check 'lượt đặt không tồn tại -> 404' (QrCI $none $mt).status 404
Check 'HLV phụ trách quét QR của S' (QrCI $bS.body.id $tt).status 201
$sp = Pkg $S.id
Check 'S (gói 3 buổi) bị trừ 1 buổi -> còn 2' $sp.sessionsRemaining 2
Check 'S: pendingCount = 0' $sp.pendingCount 0
Check 'HLV khác (không phụ trách) quét -> 403' (QrCI $bC.body.id $tt1).status 403

Write-Host '--- Điểm danh thủ công ---'
$m1 = Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bB.body.id } $tt
Check 'HLV phụ trách điểm danh B' $m1.status 201
Check 'phương thức manual' $m1.body.method 'manual'
Check 'roster ghi nhận check-in thủ công' (RosterRow $cN1.body.id $B.id).method 'manual'
$m2 = Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bB.body.id } $tt
Check 'điểm danh lại -> 409' $m2.status 409
Check 'type = already_checked_in' $m2.body.type 'already_checked_in'
Check 'HLV khác điểm danh -> 403' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bC.body.id } $tt1).status 403
Check 'member điểm danh -> 403' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bC.body.id } $C.token).status 403
Check 'bookingId thuộc lớp khác -> 404' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bY.body.id } $tt).status 404
Check 'lớp không tồn tại -> 404' (Call POST "/classes/$none/attendance" @{ bookingId = $bC.body.id } $tt).status 404
Check 'bookingId sai định dạng -> 400' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = 'abc' } $tt).status 400
Check 'manager điểm danh thủ công -> 403 (chỉ HLV)' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bC.body.id } $mt).status 403
Check 'HLV phụ trách điểm danh C' (Call POST "/classes/$($cN1.body.id)/attendance" @{ bookingId = $bC.body.id } $tt).status 201

Write-Host '--- Hủy và check-in tương tác ---'
$cc = Call DELETE "/bookings/$($bA.body.id)" $null $mt
Check 'hủy lượt đã check-in -> 409' $cc.status 409
Check 'type = already_checked_in' $cc.body.type 'already_checked_in'
Check 'gói của A không bị trả chỗ lần hai (pendingCount = 0)' (Pkg $A.id).pendingCount 0
Check 'manager hủy lượt của E' (Call DELETE "/bookings/$($bE.body.id)" $null $mt).status 200
$re = QrCI $bE.body.id $mt
Check 'check-in lượt đã hủy -> 409' $re.status 409
Check 'type = not_confirmed' $re.body.type 'not_confirmed'

Write-Host '--- Cửa sổ check-in (BR6) ---'
$W1 = NewMember $monthly.id
$cEarly = NewClassAt 'QA early' 50 10
$bEarly = Book $cEarly.body.id $W1.token
$er = QrCI $bEarly.body.id $mt
Check 'sớm hơn 30 phút -> 409' $er.status 409
Check 'type = outside_checkin_window' $er.body.type 'outside_checkin_window'
Check 'có opensAt và closesAt' (($null -ne $er.body.opensAt) -and ($null -ne $er.body.closesAt)) $true
$W2 = NewMember $monthly.id
$cFar = NewClassAt 'QA far' 10080 10
$bFar = Book $cFar.body.id $W2.token
Check 'lớp 7 ngày nữa -> 409' (QrCI $bFar.body.id $mt).status 409
$W3 = NewMember $monthly.id
$cL10 = NewClassAt 'QA late10' 25 10
$bL10 = Book $cL10.body.id $W3.token
Check 'dịch lớp về trước 35 phút' (ShiftClass $cL10.body.id 35) $true
Check 'trễ 10 phút sau giờ bắt đầu vẫn check-in được' (QrCI $bL10.body.id $mt).status 201
$W4 = NewMember $monthly.id
$cL20 = NewClassAt 'QA late20' 25 10
$bL20 = Book $cL20.body.id $W4.token
Check 'dịch lớp về trước 45 phút' (ShiftClass $cL20.body.id 45) $true
$r20 = QrCI $bL20.body.id $mt
Check 'trễ 20 phút (quá cửa sổ 15 phút) -> 409' $r20.status 409
Check 'type = outside_checkin_window' $r20.body.type 'outside_checkin_window'

Write-Host '--- Đồng thời: 5 lần quét cùng một lượt đặt ---'
$P1 = NewMember $sess3.body.id
$cConc = NewClassAt 'QA conc' 25 10
$bConc = Book $cConc.body.id $P1.token
$reqs = 1..5 | ForEach-Object { @{ method = 'POST'; path = "/bookings/$($bConc.body.id)/checkin"; token = $mt; body = @{ payload = "GYM-BK:$($bConc.body.id)" } } }
$codes = ParallelCall $reqs
Check 'đúng 1 lần quét thành công (201)' (CountCode $codes '201') 1
Check '4 lần còn lại bị từ chối (409)' (CountCode $codes '409') 4
Check 'không có lỗi 5xx' @($codes | Where-Object { $_ -like '5*' }).Count 0
$pp = Pkg $P1.id
Check 'chỉ bị trừ đúng 1 buổi (còn 2)' $pp.sessionsRemaining 2
Check 'pendingCount = 0' $pp.pendingCount 0

Write-Host '--- Đồng thời: hủy và check-in cùng một lượt đặt (3 vòng) ---'
for ($i = 1; $i -le 3; $i++) {
  $R = NewMember $sess3.body.id
  $cR = NewClassAt "QA race$i" 25 10
  $bR = Book $cR.body.id $R.token
  $codes = ParallelCall @(
    @{ method = 'DELETE'; path = "/bookings/$($bR.body.id)"; token = $mt; body = $null },
    @{ method = 'POST'; path = "/bookings/$($bR.body.id)/checkin"; token = $mt; body = @{ payload = "GYM-BK:$($bR.body.id)" } })
  $p = Pkg $R.id
  Check "vòng ${i}: đúng 1 bên thắng" @($codes | Where-Object { $_ -eq '200' -or $_ -eq '201' }).Count 1
  Check "vòng ${i}: không có lỗi 5xx" @($codes | Where-Object { $_ -like '5*' }).Count 0
  Check "vòng ${i} (I2): pendingCount = 0" $p.pendingCount 0
  $consistent = (($p.sessionsRemaining -eq 2 -and ($codes -contains '201')) -or ($p.sessionsRemaining -eq 3 -and ($codes -contains '200')))
  Check "vòng ${i}: nhất quán (check-in thắng thì trừ buổi, hủy thắng thì giữ nguyên)" $consistent $true
}

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }