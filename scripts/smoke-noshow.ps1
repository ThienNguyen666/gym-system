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
function GivePackage($memberId, $pkgId) {
  $r = Call POST "/members/$memberId/packages" @{ packageId = $pkgId } $script:mt
  $p = Call POST '/payments' @{ memberPackageId = $r.body.memberPackage.id; amount = 1000; method = 'cash' } $script:mt
  return $p.body.payment.id
}
function NewMember($pkgId) {
  $email = "qn$([guid]::NewGuid().ToString('N'))@gym.local"
  $m = Call POST '/members' @{ email = $email; fullName = 'QA Risk'; password = $pass } $script:mt
  $res = @{ id = $m.body.id }
  if ($pkgId) { GivePackage $m.body.id $pkgId | Out-Null }
  $res.token = (Login $email).body.accessToken
  return $res
}
function RosterRow($classId, $memberId, $token) {
  @((Call GET "/classes/$classId/roster" $null $token).body.roster | Where-Object { $_.memberId -eq $memberId })[0]
}
# Ghi điểm giả (và tùy chọn lùi created_at N giờ) qua tool, không phụ thuộc dịch vụ AI
function SetRisk($bookingId, $score, $backdateHours = 0) {
  $out = (& npm --prefix apps/api run tool:set-risk -- $bookingId $score rule_based $backdateHours 2>&1) | Out-String
  return ($out -match 'RISK SET 1')
}
function SetSetting($key, $value, $token) { Call PATCH "/settings/$key" @{ value = $value } $token }
function RunSched($token) { Call POST '/scheduler/run' $null $token }
function RemindersOf($token) { @((Call GET '/notifications?type=class_reminder&limit=100' $null $token).body.items | Where-Object { $null -ne $_ }) }

$mgr = Login 'manager@gym.local'; $script:mt = $mgr.body.accessToken; $mt = $script:mt
$at = (Login 'admin@gym.local').body.accessToken
$none = '00000000-0000-4000-8000-000000000000'
$nowVN = (Get-Date).ToUniversalTime().AddHours(7)
if ($nowVN.Hour -ge 22) { Write-Host 'Chạy script này trước 22:00 giờ VN.' -ForegroundColor Yellow; exit 0 }
Write-Host 'Giả định: NOSHOW_APPROACH = rule_based (mặc định) và τ = 0.6, N = 24, hạn hủy = 120 phút.' -ForegroundColor DarkGray

$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1
Check 'đặt τ = 0.6' (SetSetting 'risk_threshold' 0.6 $at).status 200
Check 'đặt N = 24' (SetSetting 'reminder_hours_before' 24 $at).status 200
Check 'đặt hạn hủy = 120' (SetSetting 'cancel_cutoff_minutes' 120 $at).status 200

Write-Host '--- Chuẩn bị: HLV, lớp xa 7 ngày, 2 hội viên ---'
$temail = "qr$([guid]::NewGuid().ToString('N'))@gym.local"
$nt = Call POST '/trainers' @{ email = $temail; fullName = 'QA Trainer'; password = $pass; specialization = 'Yoga' } $mt
$tid = $nt.body.id
$tt = (Login $temail).body.accessToken
$dow7 = [int]$nowVN.AddDays(7).DayOfWeek
Check 'HLV có khung giờ cả ngày hôm đó' (Call POST "/trainers/$tid/availability" @{ dayOfWeek = $dow7; startTime = '00:00'; endTime = '23:59' } $tt).status 201
$H = NewMember $monthly.id; $L = NewMember $monthly.id; $N = NewMember $monthly.id
$cFar = NewClassAt 'QA risk' 10080 10 $tid
Check 'tạo lớp có HLV QA' $cFar.status 201
$bH = Book $cFar.body.id $H.token; $bL = Book $cFar.body.id $L.token; $bN = Book $cFar.body.id $N.token
Check 'tạo 3 lượt đặt' @(@($bH, $bL, $bN) | Where-Object { $_.status -eq 201 }).Count 3
Start-Sleep -Seconds 3   # chờ lần chấm nền (nếu dịch vụ AI đang chạy) xong trước khi ghi điểm giả
Check 'ghi điểm 0.9 cho H' (SetRisk $bH.body.id 0.9) $true
Check 'ghi điểm 0.2 cho L' (SetRisk $bL.body.id 0.2) $true

Write-Host '--- Phân quyền (BR12, NFR-04) ---'
Check 'member xem điểm -> 403' (Call GET "/bookings/$($bH.body.id)/noshow-score" $null $H.token).status 403
Check 'HLV xem điểm -> 403' (Call GET "/bookings/$($bH.body.id)/noshow-score" $null $tt).status 403
Check 'admin xem điểm -> 403' (Call GET "/bookings/$($bH.body.id)/noshow-score" $null $at).status 403
Check 'không token -> 401' (Call GET "/bookings/$($bH.body.id)/noshow-score" $null $null).status 401
Check 'lượt đặt không tồn tại -> 404' (Call GET "/bookings/$none/noshow-score" $null $mt).status 404
Check 'id sai định dạng -> 400' (Call GET '/bookings/abc/noshow-score' $null $mt).status 400
Check 'manager gọi batch -> 403' (Call POST '/noshow/batch-score' $null $mt).status 403
Check 'member gọi batch -> 403' (Call POST '/noshow/batch-score' $null $H.token).status 403

Write-Host '--- Roster và cờ rủi ro (FR-33) ---'
$sc = Call GET "/bookings/$($bH.body.id)/noshow-score" $null $mt
Check 'manager xem điểm' $sc.status 200
$rb = @($sc.body.scores | Where-Object { $_.approach -eq 'rule_based' })[0]
Check 'điểm rule_based = 0.9' $rb.riskScore 0.9
Check 'flagged = true (>= τ)' $rb.flagged $true
Check 'threshold = 0.6' $sc.body.threshold 0.6
$rH = RosterRow $cFar.body.id $H.id $mt
Check 'roster (manager): H có risk.score = 0.9' $rH.risk.score 0.9
Check 'roster (manager): H flagged' $rH.risk.flagged $true
Check 'roster (manager): L không flagged' (RosterRow $cFar.body.id $L.id $mt).risk.flagged $false
$roT = Call GET "/classes/$($cFar.body.id)/roster" $null $tt
Check 'roster (HLV phụ trách) xem được' $roT.status 200
Check 'roster (HLV) không có risk' ($null -eq (@($roT.body.roster | Where-Object { $_.memberId -eq $H.id })[0]).risk) $true
Check 'roster (HLV) không có riskThreshold' ($null -eq $roT.body.riskThreshold) $true
$cFree = NewClassAt 'QA free' 10090 10
Check 'đặt lớp của H không bị ảnh hưởng bởi cờ rủi ro (BR12)' (Book $cFree.body.id $H.token).status 201

Write-Host '--- Nhắc lớp cá nhân hóa (FR-39, BR16) ---'
if ($nowVN.Hour -ge 20) { Write-Host 'BỎ QUA: sau 20:00 giờ VN không tạo được lớp bắt đầu sau 150 phút trong cùng ngày' -ForegroundColor Yellow }
else {
  $R1 = NewMember $monthly.id; $R2 = NewMember $monthly.id; $R3 = NewMember $monthly.id; $R4 = NewMember $monthly.id
  $cR = NewClassAt 'QA remind' 150 10     # còn 150 phút: trong khoảng [N giờ trước giờ học, hạn hủy]
  $cLate = NewClassAt 'QA late' 90 10     # còn 90 phút: đã quá hạn hủy (BR16(c))
  $b1 = Book $cR.body.id $R1.token; $b2 = Book $cR.body.id $R2.token; $b3 = Book $cR.body.id $R3.token
  $b4 = Book $cLate.body.id $R4.token
  Check 'tạo 4 lượt đặt' @(@($b1, $b2, $b3, $b4) | Where-Object { $_.status -eq 201 }).Count 4
  Start-Sleep -Seconds 3
  Check 'R1: điểm 0.9, lượt đặt tạo trước mốc N giờ' (SetRisk $b1.body.id 0.9 25) $true
  Check 'R2: điểm 0.3 (dưới τ)' (SetRisk $b2.body.id 0.3 25) $true
  Check 'R3: điểm 0.9 nhưng đặt sau mốc N giờ' (SetRisk $b3.body.id 0.9 0) $true
  Check 'R4: điểm 0.9 nhưng đã quá hạn hủy' (SetRisk $b4.body.id 0.9 25) $true
  Check 'chạy scheduler' (RunSched $at).status 200
  $n1 = @(RemindersOf $R1.token)
  Check 'R1 (đủ điều kiện) nhận đúng 1 lời nhắc' $n1.Count 1
  Check 'lời nhắc gắn đúng lượt đặt' $n1[0].bookingId $b1.body.id
  Check 'nội dung có tên lớp' ($n1[0].message -match 'QA remind') $true
  Check 'nội dung KHÔNG nêu điểm rủi ro (BR12)' (($n1[0].message -notmatch '0[.,]9') -and ($n1[0].message -notmatch 'rủi ro')) $true
  Check 'R2 (điểm < τ) không được nhắc' @(RemindersOf $R2.token).Count 0
  Check 'R3 (đặt sau mốc N giờ) không được nhắc' @(RemindersOf $R3.token).Count 0
  Check 'R4 (quá hạn hủy) không được nhắc' @(RemindersOf $R4.token).Count 0
  Check 'chạy scheduler lần 2' (RunSched $at).status 200
  Check 'tối đa 1 lời nhắc cho mỗi lượt đặt (BR16(e))' @(RemindersOf $R1.token).Count 1
  Check 'hội viên khác không thấy lời nhắc của R1 (NFR-04)' @(RemindersOf $R2.token).Count 0
  Check 'R1 vẫn hủy được lượt đặt (còn trước hạn hủy)' (Call DELETE "/bookings/$($b1.body.id)" $null $R1.token).status 200
}

Write-Host '--- Tích hợp dịch vụ AI (bỏ qua nếu chưa chạy) ---'
$ai = $false
try { $ai = ((Invoke-WebRequest -Uri 'http://localhost:8000/health' -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) } catch {}
if (-not $ai) {
  Write-Host 'BỎ QUA: dịch vụ AI chưa chạy (cd apps/ai; uvicorn app.main:app --port 8000)' -ForegroundColor Yellow
  $bt = Call POST '/noshow/batch-score' $null $at
  Check 'AI tắt: batch-score -> 503 (không treo, không 500)' $bt.status 503
} else {
  $X = NewMember $monthly.id
  $cX = NewClassAt 'QA ai' 10100 10
  $bX = Book $cX.body.id $X.token
  Start-Sleep -Seconds 4   # lần chấm nền sau khi đặt lớp
  $s = Call GET "/bookings/$($bX.body.id)/noshow-score" $null $mt
  $rule = @($s.body.scores | Where-Object { $_.approach -eq 'rule_based' })[0]
  Check 'đặt lớp xong được chấm tự động (có điểm rule_based)' ($null -ne $rule) $true
  Check 'điểm trong [0, 1]' (($rule.riskScore -ge 0) -and ($rule.riskScore -le 1)) $true
  Check 'hội viên mới là cold-start' $rule.isColdStart $true
  Check 'cold-start: baseline dùng điểm mặc định 0.3 (hoặc giá trị đã tinh chỉnh)' ($rule.riskScore -le 0.5) $true
  $bt = Call POST '/noshow/batch-score' $null $at
  Check 'admin chấm hàng loạt -> 202' $bt.status 202
  Check 'batch chấm ít nhất 1 lượt đặt' ($bt.body.bookings -ge 1) $true
}

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }
if ($script:fail -ne 0) { exit 1 }
