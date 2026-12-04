# Gym System

> Nền tảng quản lý vận hành phòng gym: từ hội viên, gói tập và lịch lớp đến đặt chỗ, điểm danh, thông báo và dự đoán nguy cơ no-show.

Đây là đồ án chuyên ngành HK261, Trường Đại học Bách khoa - ĐHQG TP.HCM, Khoa Khoa học và Kỹ thuật Máy tính.

## Trạng thái dự án

API NestJS và các luồng nghiệp vụ chính đã chạy với PostgreSQL. Dịch vụ AI FastAPI hiện tích hợp chấm điểm no-show bằng luật và tùy chọn mô hình logistic; khi AI không chạy, các luồng đặt/hủy lớp cốt lõi vẫn hoạt động. Web đã build được nhưng hiện vẫn là giao diện mẫu React/Vite, chưa có màn hình nghiệp vụ Gym.

Tài liệu SwaggerHub là **đặc tả API**, không phải server đang chạy. Hiện chưa có API server public để người ngoài gửi request; có thể chạy API local theo hướng dẫn bên dưới.

## Có gì trong dự án?

| Phần | Công nghệ | Địa chỉ mặc định |
|---|---|---|
| API | NestJS, TypeORM, JWT | `http://localhost:3000/api` |
| Tài liệu API | Swagger | `http://localhost:3000/docs` |
| Web | React 19, Vite 8, Tailwind CSS 4 | `http://localhost:5173` |
| AI service | Python, FastAPI | `http://localhost:8000` |
| Database | PostgreSQL 18 | `localhost:5432` |

Tài liệu API: [SwaggerHub - GymSystem 1.0.0](https://app.swaggerhub.com/apis-docs/gymmanagement/GymSystem/1.0.0?view=uiDocs).

### Nghiệp vụ API hiện có

- Đăng nhập, refresh/logout token, đổi mật khẩu và phân quyền theo vai trò.
- Quản lý tài khoản, hội viên, huấn luyện viên và khung giờ rảnh.
- Quản lý gói tập, thanh toán và hoàn tiền.
- Tạo lớp, phân công huấn luyện viên, đặt chỗ, danh sách chờ và hủy/đổi lịch lớp.
- Check-in, điểm danh, thông báo và nhật ký hoạt động.
- Dashboard, cấu hình vận hành và scheduler xử lý lớp/gói đến hạn.
- Chấm điểm nguy cơ no-show, hiển thị cờ rủi ro cho quản lý và gửi nhắc lớp theo điều kiện.

Các vai trò chính: **Quản trị viên (admin)**, **Quản lý (manager)**, **Huấn luyện viên (trainer)** và **Hội viên (member)**. Quyền truy cập tùy endpoint.

## Chạy lần đầu trên Windows

Các lệnh dưới đây dùng **PowerShell** tại thư mục gốc repository. Python chỉ cần thiết nếu bạn muốn bật AI service hoặc chạy kiểm thử AI.

### 1. Cài công cụ cần thiết

Cài đặt:

- Git
- Node.js 22 LTS và npm
- Docker Desktop có Docker Compose
- Python 3.11+ nếu muốn chạy AI service

Kiểm tra nhanh:

```powershell
node --version
npm --version
docker compose version
```

Nếu muốn bật AI, kiểm tra thêm `python --version`.

### 2. Lấy mã nguồn và cài dependencies

Thay `<repo-url>` bằng URL repository mà bạn được cung cấp:

```powershell
git clone <repo-url>
cd gym-system
Copy-Item .env.example .env
npm run install:all
```

`install:all` cài dependencies ở thư mục gốc, API và web. Lệnh này **không** cài Python dependencies. `.env.example` có giá trị mẫu để chạy local; hãy thay các secret mẫu trước khi dùng môi trường chia sẻ.

> Nếu bạn đã có bản mã nguồn trên máy, bắt đầu từ `cd gym-system`, sau đó chạy `Copy-Item` và `npm run install:all`.

### 3. Khởi động PostgreSQL

```powershell
npm run db
docker compose ps
```

Chờ service `db` chuyển sang trạng thái `healthy` trước khi tiếp tục.

Nếu cổng `5432` đang được một PostgreSQL khác sử dụng, đổi `DB_PORT` trong file `.env` sang một cổng trống, ví dụ `5433`, rồi chạy lại `npm run db`. Compose và API cùng đọc giá trị này.

### 4. Tạo schema và dữ liệu mẫu

```powershell
npm run migrate
npm run seed
```

Seed tạo tài khoản mẫu, hai gói tập và sáu lớp. Nếu database đã có user, seed sẽ bỏ qua để tránh ghi đè dữ liệu.

### 5. Chạy API

Tại thư mục gốc repository:

```powershell
npm --prefix apps/api run start:dev
```

Để terminal này chạy. Mở `http://localhost:3000/docs` để xem Swagger; các endpoint API có prefix `/api`.

Đăng nhập thử bằng `POST /api/auth/login`:

```json
{
  "email": "admin@gym.local",
  "password": "Passw0rd!"
}
```

Copy `accessToken` trong kết quả, bấm **Authorize** trong Swagger và dán token để gọi các endpoint cần đăng nhập.

### 6. (Tùy chọn) Chạy Web

Mở terminal PowerShell mới tại thư mục gốc:

```powershell
npm --prefix apps/web run dev
```

Mở `http://localhost:5173`. Vite proxy các request `/api` sang API ở cổng `3000`. Giao diện hiện là React/Vite starter, chưa phải giao diện quản lý phòng gym. Có thể kiểm tra build bằng `npm --prefix apps/web run build`.

## Tài khoản seed

Mật khẩu của tất cả tài khoản seed: **`Passw0rd!`**

| Vai trò | Tài khoản |
|---|---|
| Quản trị viên | `admin@gym.local` |
| Quản lý | `manager@gym.local` |
| Huấn luyện viên | `trainer1@gym.local`, `trainer2@gym.local`, `trainer3@gym.local` |
| Hội viên | `member1@gym.local` đến `member8@gym.local` |

Đây là thông tin đăng nhập dành cho môi trường phát triển, không sử dụng trong production.

## AI no-show (tùy chọn)

AI service đọc `.env` ở thư mục gốc repository và dùng chung PostgreSQL với API. `AI_SERVICE_KEY` phải được cấu hình giống nhau cho API và AI. Giá trị mặc định `NOSHOW_APPROACH=rule_based` dùng baseline luật; mô hình logistic là tùy chọn.

Tạo môi trường Python và cài dependencies:

```powershell
cd apps/ai
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
```

Chạy kiểm thử và (nếu muốn) đánh giá rồi huấn luyện mô hình trên dữ liệu mô phỏng:

```powershell
.\.venv\Scripts\python -m pytest -q -p no:cacheprovider --basetemp=tests\.pytest-tmp
.\.venv\Scripts\python -m pytest tests\test_chatbot.py -q -p no:cacheprovider --basetemp=tests\.pytest-tmp
.\.venv\Scripts\python -m app.noshow.evaluate
.\.venv\Scripts\python -m app.noshow.train --source sim
```

Lệnh train tạo `apps/ai/models/noshow_logreg.joblib`. Để dùng điểm từ mô hình thay vì baseline luật, đặt `NOSHOW_APPROACH=learned_model` trong `.env` rồi khởi động lại API. Nếu chưa có artifact mô hình, chọn `rule_based` để vẫn có điểm dự đoán.

Khởi động AI service trong terminal riêng (tại `apps/ai`):

```powershell
.\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

Kiểm tra `http://localhost:8000/health`. API gọi AI bất đồng bộ sau khi tạo/hủy booking hoặc check-in; nếu AI đang tắt, các thao tác cốt lõi vẫn hoạt động, còn endpoint batch-score của admin trả `503`. Quản lý có thể xem điểm tại `GET /api/bookings/{id}/noshow-score`; `POST /api/noshow/batch-score` dành cho admin. Scheduler tạo nhắc lớp cho booking đủ điều kiện theo điểm rủi ro, mốc nhắc và hạn hủy.

Trên Linux/macOS, thay `.\\.venv\\Scripts\\python` bằng `.venv/bin/python`.

## Chạy smoke tests (Windows)

Smoke tests gọi API đang chạy, tạo thêm dữ liệu QA và một số test sẽ đổi trạng thái fixture QA. Chỉ chạy trên database phát triển; **không chạy trên dữ liệu production hoặc dữ liệu cần giữ**.

Với database mới, chỉ cần migrate và seed một lần:

```powershell
npm run db
npm run migrate
npm run seed
```

Sau đó chạy smoke tests bao nhiêu lần tùy ý mà không cần seed hoặc reset lại. Test dùng fixture riêng và email duy nhất cho dữ liệu mới; các kiểm tra tài khoản seed chỉ đối chiếu đúng các email seed, không đếm toàn bộ user QA tích lũy trong database. Lưu ý database sẽ giữ lại dữ liệu QA do các lần chạy tạo ra.

Đảm bảo API đang chạy ở terminal khác, rồi mở terminal PowerShell mới tại thư mục gốc và chạy:

```powershell
npm run smoke
```

Kết quả thành công kết thúc bằng `TẤT CẢ ĐẠT`. Các script được viết cho Windows PowerShell; mỗi script trả mã lỗi khác 0 khi có assertion thất bại để `npm run smoke` dừng đúng tại test lỗi. `smoke:ops` và một số phần kiểm tra theo thời gian bỏ qua các trường hợp không thể chạy sau 22:00 giờ Việt Nam.

Có thể chạy riêng từng nhóm:

| Lệnh | Nhóm kiểm tra |
|---|---|
| `npm run smoke:auth` | Đăng nhập và phân quyền |
| `npm run smoke:members` | Hội viên, gói tập, thanh toán |
| `npm run smoke:classes` | Huấn luyện viên và lớp |
| `npm run smoke:bookings` | Đặt chỗ và hủy đặt chỗ |
| `npm run smoke:waitlist` | Danh sách chờ |
| `npm run smoke:checkin` | Check-in và điểm danh |
| `npm run smoke:scheduler` | Tác vụ định kỳ |
| `npm run smoke:ops` | Cấu hình, audit, thông báo và dashboard |
| `npm run smoke:noshow` | Phân quyền no-show, roster, nhắc lớp và tích hợp AI |
| `npm run smoke:chatbot` | Phân quyền, lịch sử và endpoint nội bộ chatbot |

`smoke:noshow` cần chạy trước 22:00 giờ Việt Nam; phần kiểm tra gửi nhắc lớp chỉ chạy trước 20:00. Khi AI tắt, script bỏ qua các kiểm thử cần AI và xác nhận batch-score trả `503`. Để kiểm tra tích hợp đầy đủ, bật AI service trước khi chạy script. `smoke:noshow` trả mã lỗi khác 0 nếu có test `FAIL`.

`smoke:chatbot` mặc định không gọi Gemini để tránh phụ thuộc quota/độ sẵn sàng của model. Các kiểm thử orchestration chatbot dùng `FakeLLM` chạy offline bằng lệnh pytest ở trên. Muốn chạy thêm kiểm thử live với Gemini, đặt `CHATBOT_LIVE_LLM=1` trong `.env` ở thư mục gốc rồi chạy `npm run smoke:chatbot`; đặt `0` để tắt. Script cũng nhận biến môi trường PowerShell nếu đã được đặt. Model free-tier vẫn có thể quá tải hoặc chọn tool không ổn định, và tùy cấu hình tài khoản có thể tiêu thụ quota/billing.

## Cấu hình môi trường

File `.env.example` liệt kê các biến được dự án sử dụng. Khi chạy local, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS` và `DB_NAME` phải khớp với PostgreSQL trong Docker Compose. JWT dùng hai secret riêng cho access token và refresh token; hãy thay các giá trị mẫu nếu dùng môi trường chia sẻ.

`AI_SERVICE_URL` trỏ từ API đến AI service; `AI_SERVICE_KEY` bảo vệ các request nội bộ giữa hai service; `NOSHOW_APPROACH` nhận `rule_based` hoặc `learned_model`. Dịch vụ Python cũng đọc thông tin DB từ `.env` gốc. Không commit `.env`, secret thật hoặc dữ liệu production lên Git.

Chatbot dùng SDK Python chính thức `google-genai` và một `GEMINI_API_KEY`. Mặc định router thử các model Gemini có Free Tier theo thứ tự `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-4-hydrogen`, `gemini-3-flash-preview`; có thể đổi thứ tự bằng `GEMINI_MODEL_CHAIN`. Timeout mỗi lần thử mặc định 10000 ms (Google yêu cầu tối thiểu 10 giây), thời hạn tổng một lượt chat 25 giây, cache câu trả lời văn bản 15 phút/500 mục; các giá trị này có thể chỉnh trong `.env`. Nếu `GEMINI_TIMEOUT_MS` thấp hơn mức API tối thiểu, AI service tự nâng lên 10000 ms và ghi cảnh báo. `CHATBOT_FAQ_JSON` tùy chọn nhận JSON object ánh xạ cụm từ FAQ sang câu trả lời tĩnh. Các lượt Gemini có tool call không được cache.

Đây là best-effort failover, không phải cam kết uptime hay mức quota: giới hạn áp dụng theo project và khác nhau theo model. Free Tier chỉ không tính phí khi project/request thực sự dùng đúng Free Tier; tránh thêm model trả phí hoặc các tính năng có phí vào chain. Google có thể thay đổi model, giá và quota. Nội dung dùng Free Tier có thể được dùng để cải thiện sản phẩm theo điều khoản Google.

## Lệnh thường dùng

| Lệnh | Tác dụng |
|---|---|
| `npm run db` | Khởi động PostgreSQL bằng Docker Compose |
| `npm run db:wsl` | Khởi động PostgreSQL qua Docker trong WSL |
| `npm run db:reset` | Xóa volume DB local và tạo database mới |
| `npm run db:reset:wsl` | Reset database qua Docker trong WSL |
| `npm run migrate` | Chạy các migration |
| `npm run seed` | Nạp dữ liệu mẫu nếu database chưa có user |
| `npm --prefix apps/api run build` | Build API |
| `npm --prefix apps/web run build` | Type-check và build Web |
| `npm run smoke:noshow` | Chạy smoke tests no-show |

## Cấu trúc repository

```text
gym-system/
├── apps/
│   ├── api/       NestJS API, migrations, entities, seed và công cụ
│   ├── web/       React/Vite starter
│   └── ai/        FastAPI, scoring no-show, train/evaluate và tests
├── docs/          Tài liệu dự án
├── scripts/       Smoke tests PowerShell
├── docker-compose.yml
└── .env.example
```

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `ECONNREFUSED` khi migrate hoặc chạy API | Kiểm tra `docker compose ps`, chờ DB `healthy`, rồi đối chiếu cấu hình DB trong `.env`. |
| `password authentication failed` | Kiểm tra `DB_USER`/`DB_PASS`. Nếu volume cũ được tạo với mật khẩu khác, chỉ reset bằng `npm run db:reset` khi chắc chắn dữ liệu local có thể xóa. |
| Cổng `5432` đã được sử dụng | Đặt `DB_PORT=5433` (hoặc cổng trống khác) trong `.env`, sau đó khởi động lại Compose. |
| `401 Unauthorized` | Đăng nhập lại để lấy access token mới; token mẫu có thời hạn ngắn. |
| `403 Forbidden` | Tài khoản đã đăng nhập nhưng không có vai trò phù hợp với endpoint. |
| Seed báo đã bỏ qua | Database đã có user. Muốn tạo lại dữ liệu mẫu từ đầu, reset database local rồi chạy migrate và seed. |
| AI endpoint báo `503` | Kiểm tra AI service đang chạy ở cổng `8000`, `AI_SERVICE_URL` đúng và `AI_SERVICE_KEY` khớp ở hai service. |
| Pytest báo lỗi quyền ở cache/temp trên Windows | Dùng lệnh pytest có `-p no:cacheprovider --basetemp=tests\.pytest-tmp` như hướng dẫn. |
| PowerShell không chạy script AI | Dùng trực tiếp `.\.venv\Scripts\python ...` như hướng dẫn thay vì activate virtual environment. |
| Docker chạy trong WSL | Dùng `npm run db:wsl`; đảm bảo Docker service trong WSL đã được khởi động. |

## Đóng góp

- Tạo branch riêng cho từng thay đổi và mở Pull Request.
- Dùng tiền tố commit phù hợp như `feat:`, `fix:`, `chore:` hoặc `docs:`.
- Không bật TypeORM `synchronize`; thay đổi entity cần đi cùng migration mới.
- Không sửa migration đã được merge; không commit `.env` hoặc secret.
