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

$mgr = Login 'manager@gym.local'; $script:mt = $mgr.body.accessToken; $mt = $script:mt
$adm = Login 'admin@gym.local'; $at = $adm.body.accessToken; $adminId = $adm.body.user.id
$none = '00000000-0000-4000-8000-000000000000'
$nowVN = (Get-Date).ToUniversalTime().AddHours(7)
if ($nowVN.Hour -ge 22) { Write-Host 'Chạy script này trước 22:00 giờ VN.' -ForegroundColor Yellow; exit 0 }

$pk = Call GET '/packages' $null $mt
$monthly = @($pk.body) | Where-Object { $_.type -eq 'duration' -and $_.durationDays -eq 30 } | Select-Object -First 1
$sess3  = Call POST '/packages' @{ name = "QA 3 buoi $([guid]::NewGuid().ToString('N'))"; type = 'sessions'; price = 1000; totalSessions = 3 } $mt
$sess1  = Call POST '/packages' @{ name = "QA 1 buoi $([guid]::NewGuid().ToString('N'))"; type = 'sessions'; price = 1000; totalSessions = 1 } $mt
$sess10 = Call POST '/packages' @{ name = "QA 10 buoi $([guid]::NewGuid().ToString('N'))"; type = 'sessions'; price = 1000; totalSessions = 10 } $mt
$U = NewMember $monthly.id

Write-Host '--- Settings (FR-35) ---'
$s = Call GET '/settings' $null $at
Check 'admin xem tham số' $s.status 200
Check 'có 5 tham số' @($s.body).Count 5
Check 'manager xem tham số' (Call GET '/settings' $null $mt).status 200
Check 'member xem tham số -> 403' (Call GET '/settings' $null $U.token).status 403
Check 'không token -> 401' (Call GET '/settings' $null $null).status 401
Check 'manager sửa tham số -> 403' (SetSetting 'risk_threshold' 0.7 $mt).status 403
Check 'tham số không tồn tại -> 404' (SetSetting 'abc' 1 $at).status 404
Check 'ngoài khoảng (risk_threshold = 1.5) -> 400' (SetSetting 'risk_threshold' 1.5 $at).status 400
Check 'không phải số -> 400' (Call PATCH '/settings/risk_threshold' @{ value = 'abc' } $at).status 400
Check 'tham số nguyên mà gửi số lẻ -> 400' (SetSetting 'cancel_cutoff_minutes' 10.5 $at).status 400
Check 'BR16: N giờ nhỏ hơn hạn hủy (N = 1) -> 400' (SetSetting 'reminder_hours_before' 1 $at).status 400
Check 'BR16: hạn hủy vượt mốc nhắc (1500 phút) -> 400' (SetSetting 'cancel_cutoff_minutes' 1500 $at).status 400
try {
  Check 'admin đặt risk_threshold = 0.7' (SetSetting 'risk_threshold' 0.7 $at).status 200
  $v = @((Call GET '/settings' $null $at).body | Where-Object { $_.key -eq 'risk_threshold' })[0]
  Check 'GET trả giá trị mới' $v.value 0.7
  Check 'ghi nhận người sửa' $v.updatedBy $adminId

  $V = NewMember $monthly.id
  $cB = NewClassAt 'QA cutoff' 25 10
  $bV = Book $cB.body.id $V.token
  Check 'hạn hủy mặc định 120: hủy trước giờ 25 phút -> 409' (Call DELETE "/bookings/$($bV.body.id)" $null $V.token).status 409
  Check 'đặt hạn hủy = 10 phút' (SetSetting 'cancel_cutoff_minutes' 10 $at).status 200
  Check 'hạn hủy 10 phút: hội viên hủy được' (Call DELETE "/bookings/$($bV.body.id)" $null $V.token).status 200

  $X = NewMember $monthly.id
  $cO = NewClassAt 'QA open' 25 10
  $bO = Book $cO.body.id $X.token
  Check 'đặt mở check-in = 5 phút trước giờ' (SetSetting 'checkin_open_before_min' 5 $at).status 200
  Check 'còn 25 phút: chưa mở check-in -> 409' (QrCI $bO.body.id $mt).status 409
  Check 'trả mở check-in = 30 phút' (SetSetting 'checkin_open_before_min' 30 $at).status 200
  Check 'mở lại: check-in được' (QrCI $bO.body.id $mt).status 201
} finally {
  SetSetting 'cancel_cutoff_minutes' 120 $at | Out-Null
  SetSetting 'checkin_open_before_min' 30 $at | Out-Null
  SetSetting 'risk_threshold' 0.6 $at | Out-Null
}
$v = @((Call GET '/settings' $null $at).body | Where-Object { $_.key -eq 'cancel_cutoff_minutes' })[0]
Check 'đã khôi phục hạn hủy = 120' $v.value 120

Write-Host '--- Audit (FR-04) ---'
$me2 = "qm$([guid]::NewGuid().ToString('N'))@gym.local"
$nm = Call POST '/users/managers' @{ email = $me2; fullName = 'QA Mgr'; password = $pass } $at
Check 'admin tạo manager' $nm.status 201
$nmId = $nm.body.id
$nmLogin = Login $me2
Check 'admin khóa manager' (Call PATCH "/users/$nmId/status" @{ status = 'disabled' } $at).status 200
Check 'refresh token của tài khoản bị khóa không dùng được' (Call POST '/auth/refresh' @{ refreshToken = $nmLogin.body.refreshToken }).status 401
$au = Call GET '/audit?limit=50' $null $at
Check 'admin xem nhật ký' $au.status 200
Check 'manager xem nhật ký -> 403' (Call GET '/audit' $null $mt).status 403
Check 'không token -> 401' (Call GET '/audit' $null $null).status 401
Check 'có bản ghi tạo manager' @($au.body.items | Where-Object { $_.actionType -eq 'user.create_manager' -and $_.targetId -eq $nmId }).Count 1
Check 'có bản ghi khóa tài khoản' @($au.body.items | Where-Object { $_.actionType -eq 'user.set_status' -and $_.targetId -eq $nmId }).Count 1
Check 'bản ghi ghi đúng người thực hiện' (@($au.body.items | Where-Object { $_.targetId -eq $nmId })[0].actorId) $adminId
Check 'có bản ghi đổi tham số (risk_threshold)' (@($au.body.items | Where-Object { $_.actionType -eq 'setting.update' -and $_.details.key -eq 'risk_threshold' }).Count -ge 1) $true
Check 'lọc theo actionType' @((Call GET '/audit?actionType=user.create_manager' $null $at).body.items | Where-Object { $_.actionType -ne 'user.create_manager' }).Count 0
Check 'limit=1000 -> 400' (Call GET '/audit?limit=1000' $null $at).status 400

Write-Host '--- Notifications: được đôn từ hàng chờ (FR-31) ---'
$A1 = NewMember $monthly.id; $W1 = NewMember $monthly.id
$cP = NewClassAt 'QA promo' 25 1
$bA1 = Book $cP.body.id $A1.token
Check 'W1 vào hàng chờ' (JoinWL $cP.body.id $W1.token).status 201
Check 'W1 chưa có thông báo' @(NotifsOf $W1.token).Count 0
Check 'manager hủy lượt của A1, đôn W1' (Call DELETE "/bookings/$($bA1.body.id)" $null $mt).body.promoted $true
$n = @(NotifsOf $W1.token 'promoted')
Check 'W1 nhận thông báo promoted' $n.Count 1
Check 'thông báo gắn lượt đặt mới' ($null -ne $n[0].bookingId) $true
Check 'thông báo chưa đọc' $n[0].isRead $false
Check 'unread-count = 1' (Call GET '/notifications/unread-count' $null $W1.token).body.count 1
Check 'A1 không thấy thông báo của W1' @(NotifsOf $A1.token 'promoted').Count 0
Check 'người khác đánh dấu đã đọc -> 404' (Call PATCH "/notifications/$($n[0].id)/read" $null $A1.token).status 404
Check 'W1 đánh dấu đã đọc' (Call PATCH "/notifications/$($n[0].id)/read" $null $W1.token).status 200
Check 'unread-count = 0' (Call GET '/notifications/unread-count' $null $W1.token).body.count 0
Check 'lọc unread=true -> rỗng' @((Call GET '/notifications?unread=true' $null $W1.token).body.items | Where-Object { $null -ne $_ }).Count 0
Check 'type sai -> 400' (Call GET '/notifications?type=xyz' $null $W1.token).status 400
Check 'không token -> 401' (Call GET '/notifications' $null $null).status 401
Check 'manager xem thông báo của mình' (Call GET '/notifications' $null $mt).status 200

Write-Host '--- UC-33: hủy lớp (BR10) ---'
$X = NewMember $monthly.id; $Y = NewMember $sess3.body.id; $Z = NewMember $monthly.id
$cC = NewClassAt 'QA cancel' 25 2
$bX = Book $cC.body.id $X.token; $bY = Book $cC.body.id $Y.token
Check 'Z vào hàng chờ (lớp đầy)' (JoinWL $cC.body.id $Z.token).status 201
Check 'Y (gói 3 buổi) đang giữ 1 chỗ' (Pkg $Y.id).pendingCount 1
Check 'member hủy lớp -> 403' (Call POST "/classes/$($cC.body.id)/cancel" $null $X.token).status 403
Check 'lớp không tồn tại -> 404' (Call POST "/classes/$none/cancel" $null $mt).status 404
$rc = Call POST "/classes/$($cC.body.id)/cancel" $null $mt
Check 'manager hủy lớp' $rc.status 200
Check 'hủy 2 lượt đặt' $rc.body.bookingsCancelled 2
Check 'lớp -> cancelled' (Call GET "/classes/$($cC.body.id)" $null $mt).body.status 'cancelled'
Check 'confirmedCount về 0' (Call GET "/classes/$($cC.body.id)" $null $mt).body.confirmedCount 0
Check 'Y: trả chỗ giữ (pendingCount = 0)' (Pkg $Y.id).pendingCount 0
Check 'Y: không bị trừ buổi (còn 3)' (Pkg $Y.id).sessionsRemaining 3
Check 'X nhận thông báo class_cancelled' @(NotifsOf $X.token 'class_cancelled').Count 1
Check 'Y nhận thông báo class_cancelled' @(NotifsOf $Y.token 'class_cancelled').Count 1
Check 'lượt đặt của X -> cancelled' (Call GET "/members/$($X.id)/bookings?status=cancelled" $null $X.token).body.total 1
Check 'hàng chờ của Z hết hiệu lực' @((Call GET "/members/$($Z.id)/waitlist" $null $Z.token).body | Where-Object { $null -ne $_ }).Count 0
$rb = Book $cC.body.id $Z.token
Check 'đặt lớp đã hủy -> 409' $rb.status 409
Check 'type = class_not_open' $rb.body.type 'class_not_open'
Check 'hủy lớp lần 2 -> 409' (Call POST "/classes/$($cC.body.id)/cancel" $null $mt).status 409
Check 'X đánh dấu tất cả đã đọc' (Call POST '/notifications/read-all' $null $X.token).status 200
Check 'unread-count của X = 0' (Call GET '/notifications/unread-count' $null $X.token).body.count 0
$K = NewMember $monthly.id
$cK = NewClassAt 'QA has checkin' 25 5
$bK = Book $cK.body.id $K.token
Check 'check-in 1 lượt' (QrCI $bK.body.id $mt).status 201
$rk = Call POST "/classes/$($cK.body.id)/cancel" $null $mt
Check 'lớp đã có check-in -> 409' $rk.status 409
Check 'type = class_has_checkins' $rk.body.type 'class_has_checkins'

Write-Host '--- UC-33: đổi lịch lớp (BR10) ---'
$R = NewMember $monthly.id; $R2 = NewMember $monthly.id
$cR = NewClassAt 'QA resched' 25 5
$bR = Book $cR.body.id $R.token; $bR2 = Book $cR.body.id $R2.token
Check 'trước khi đổi lịch: hủy trong hạn hủy -> 409' (Call DELETE "/bookings/$($bR.body.id)" $null $R.token).status 409
Check 'manager đổi giờ lớp' (Call PATCH "/classes/$($cR.body.id)" @{ startTime = (IsoNow 35); endTime = (IsoNow 95) } $mt).status 200
Check 'R nhận thông báo class_rescheduled' @(NotifsOf $R.token 'class_rescheduled').Count 1
Check 'thông báo gắn đúng lượt đặt' (@(NotifsOf $R.token 'class_rescheduled')[0].bookingId) $bR.body.id
Check 'chỉ đổi tên lớp: không phát sinh thông báo mới' ((Call PATCH "/classes/$($cR.body.id)" @{ title = 'QA resched 2' } $mt).status -eq 200 -and @(NotifsOf $R2.token 'class_rescheduled').Count -eq 1) $true
Check 'sau khi đổi lịch: hội viên hủy được dù trong hạn hủy' (Call DELETE "/bookings/$($bR.body.id)" $null $R.token).status 200

Write-Host '--- FR-31: gói sắp hết hạn ---'
$E1 = NewMember $monthly.id
Check 'đặt gói tháng của E1 hết hạn sau 2 ngày' (ExpirePkg $E1.id 2) $true
$E2 = NewMember $sess1.body.id
Check 'chạy scheduler' (RunSched $at).status 200
Check 'E1 (gói thời hạn) nhận 1 thông báo' @(NotifsOf $E1.token 'package_expiring').Count 1
Check 'E2 (còn 1 buổi) nhận 1 thông báo' @(NotifsOf $E2.token 'package_expiring').Count 1
Check 'chạy lần 2' (RunSched $at).status 200
Check 'không gửi trùng (E1)' @(NotifsOf $E1.token 'package_expiring').Count 1
Check 'không gửi trùng (E2)' @(NotifsOf $E2.token 'package_expiring').Count 1
Check 'hội viên gói còn dài không bị nhắc' @(NotifsOf $U.token 'package_expiring').Count 0

Write-Host '--- Dashboard (FR-34) ---'
$tD = Inv $nowVN
$d0 = Dash $tD $tD
Check 'manager xem dashboard' $d0.status 200
Check 'activeMembers >= 8' ($d0.body.activeMembers -ge 8) $true
Check 'revenue là số' ($null -ne ($d0.body.revenue -as [decimal])) $true
Check 'member xem dashboard -> 403' (Call GET '/dashboard' $null $U.token).status 403
Check 'không token -> 401' (Call GET '/dashboard' $null $null).status 401
Check 'from > to -> 400' (Dash '2026-12-31' '2026-12-01').status 400
Check 'khoảng quá 366 ngày -> 400' (Dash '2025-01-01' '2026-12-31').status 400
Check 'sai định dạng ngày -> 400' (Call GET '/dashboard?from=abc' $null $mt).status 400
$P = NewMember $null
$rg = Call POST "/members/$($P.id)/packages" @{ packageId = $monthly.id } $mt
$before = [decimal](Dash $tD $tD).body.revenue
$pay = Call POST '/payments' @{ memberPackageId = $rg.body.memberPackage.id; amount = 123456; method = 'cash' } $mt
Check 'thanh toán 123456 làm doanh thu tăng đúng 123456' ([decimal](Dash $tD $tD).body.revenue - $before) 123456
Check 'hoàn tiền' (Call POST "/payments/$($pay.body.payment.id)/refund" $null $mt).status 200
Check 'doanh thu về như cũ sau hoàn tiền' ([decimal](Dash $tD $tD).body.revenue) $before
$dF = Inv $nowVN.AddDays(200)
$baseline = (Dash $dF $dF).body # ngày này có thể còn lớp của lần chạy trước
$F = 1..3 | ForEach-Object { NewMember $sess10.body.id }
$cF = NewClassAt 'QA fill' (200 * 24 * 60) 4
Check 'tạo lớp sức chứa 4 ở 200 ngày sau' $cF.status 201
$F | ForEach-Object { Book $cF.body.id $_.token | Out-Null }
$dd = Dash $dF $dF
Check 'dashboard: thêm đúng 1 lớp' ($dd.body.classes.total - $baseline.classes.total) 1
Check 'dashboard: thêm 3 chỗ đã đặt trên 4 chỗ' ((($dd.body.seats.booked - $baseline.seats.booked) -eq 3) -and (($dd.body.seats.capacity - $baseline.seats.capacity) -eq 4)) $true
Check 'fillRate = booked / capacity' ([math]::Round($dd.body.fillRate, 6)) ([math]::Round($dd.body.seats.booked / $dd.body.seats.capacity, 6))
Check 'chưa có lớp kết thúc: noShowRate = null' ($null -eq $dd.body.noShowRate) $true

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TẤT CẢ ĐẠT' -ForegroundColor Green } else { Write-Host "$script:fail test FAIL" -ForegroundColor Red }
if ($script:fail -ne 0) { exit 1 }