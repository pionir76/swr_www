# API 변경 이력 (프론트엔드 참고)

---

## 2026-10-13

### 신규: 언어 설정 API (`/api/system/language`)

프론트 요청으로 추가된 엔드포인트입니다.

#### GET /api/system/language
- **인증 불필요** — 로그인 전에도 호출 가능
- 응답: `{ "language": "ko" }`
- 앱 초기 로드 시 언어 설정을 읽어올 때 사용

#### PUT /api/system/language
- **권한: ManagerOrAbove** (일반 User는 403)
- 요청 바디: `{ "language": "ko" }`
- 허용 값: `"ko"` | `"en"` | `"ja"` | `"zh"`
- 허용 값 외 전송 시 **400** 반환
- 설정은 `config.json`에 저장되며 재시작 후에도 유지됨

---

> 전체 API 명세는 같은 폴더의 `api-spec.md` 참고.

---

## 2026-12-23 — 양산 이미지: API 장치 내부 전용, 로그인 이력 PC 주소

API 형식은 바뀌지 않습니다.

- **REST API(8080)는 제품 빌드에서 장치 안(127.0.0.1)에서만 받습니다.** 웹 화면은 lighttpd(80)의 `/api`로 접속하므로 그대로 동작합니다. CORS 헤더도 붙지 않습니다.
  - 제품 이미지 기기에서는 PC에서 `http://<기기>:8080`으로 직접 부를 수 없습니다(Live Server, 시험 스크립트 등). 이런 개발 작업은 80 포트로 부르거나 개발 빌드 기기에서 합니다.
  - 개발 빌드(`-DSR_API_LOCAL_ONLY=OFF`)는 지금처럼 모든 주소에서 받고 CORS 헤더를 붙입니다. 개발 기기(192.168.0.150)는 개발 빌드입니다.
- **로그인 이력 `ip`(GET /api/users/login-history)와 로그인·로그아웃 로그에 접속한 PC 주소가 남습니다.** 전에는 웹 화면으로 들어온 요청이 모두 `::ffff:127.0.0.1`이었습니다. 이제 lighttpd가 붙인 `X-Forwarded-For`의 마지막 값을 쓰고(장치 내부에서 온 요청일 때만), IPv4는 `::ffff:` 없이 `192.168.0.160`처럼 씁니다. 이전 기록은 그대로입니다.

---

## 2026-12-16 (3차) — HMI 화면 최대 10개, 복원 때 화면·태그 수 검사

사용자 결정: HMI 태그 최대 1,000개(지금과 같음), 화면 최대 **50 → 10개**.

- 화면 한도는 이제 고정값 10입니다. `config.json`의 `hmi.maxScreens`는 읽지 않고, 다음 설정 저장 때 파일에서 빠집니다.
- `POST /api/hmi/screens`: 이미 10개면 409 `{ "error": "too many screens", "maxScreens": 10 }`(형식 그대로).
- `POST /api/hmi/import/validate`·`apply`: 화면이 10개를 넘으면 409 `{ "error": "too many screens: 11 (maxScreens 10)", "maxScreens": 10 }`(형식 그대로).
- **신규** `POST /api/maintenance/restore/apply`에서 HMI를 복원할 때:
  - 화면 10개 초과: 400 `backup has N HMI screens; this device takes at most 10`
  - 태그 1,000개 초과: 400 `backup has N HMI tags; this device takes at most 1000`
  - 둘 다 아무것도 바꾸지 않습니다. 예전에는 개수를 보지 않았습니다.
- 이미 화면이 10개를 넘은 장치는 그대로 두고 새로 만들기만 막습니다.
- 화면 하나 최대 256KB × 10개라 HMI 내보내기 파일은 최대 약 2.5MB입니다.

---

## 2026-12-16 (2차) — 트렌드 파일 1GB, 한도에서 새 파일로 이어 기록

사용자 결정. **화면 수정은 필요 없습니다**(지금 화면은 `fileSizeLimit`를 쓰지 않음).

- 파일당 한도 4GiB → **1GiB**. `GET /api/tfile/status`의 `fileSizeLimit`이 `1073741824`가 됩니다.
- 한도에 닿으면 녹화가 멈추지 않고 새 `.tnd` 파일로 이어 기록합니다(예전에는 멈춤). `filename`이 새 파일 이름으로 바뀌고 `fileSize`·`recordCount`·`elapsedSec`은 새 파일 기준으로 다시 시작합니다(재시작 뒤 이어 기록할 때와 같음).
- 시스템 로그 INFO `Trend file <이전> reached 1073741824 bytes; recording continues in <새 파일>`.
- 1초 주기 16채널이면 약 376일에 한 번 넘어갑니다.

---

## 2026-12-16 — 장비 10대, 레지스터 시스템 전체 500개

사용자 결정으로 2026-12-01(4차)의 장비 20대와 2026-12-02(8차)의 장비당 레지스터 100개를 바꿨습니다. 안내서: `docs/backend-system-limits-notice.md`

- **장비 20 → 10대:** `POST /api/devices` 409 `Device limit reached (max 10)`(형식 그대로).
- **레지스터: 장비당 100개 → 시스템 전체 500개.** 장비당 제한은 없어졌습니다.
  - 추가: 409 `Register limit reached (max 500)`. 예전 문구 `Register limit reached for this device (max N)`은 더 나오지 않습니다.
  - 복원: 400 `backup has N registers; this device takes at most 500`. 예전 문구 `backup has a device with more than N registers ...`는 더 나오지 않습니다.
  - 장비 복원: 400 `backup has N devices; this device takes at most 10`(형식 그대로).
- **`GET /api/devices/{deviceId}/registers` 응답에 필드 추가:** `totalRegisters`(모든 장비 합계), `maxRegisters`(500). 기존 `registers`는 그대로입니다.
- 한도 전에 더 많이 만든 기기는 그대로 두고 추가만 막습니다. 예전 한도로 만든 백업도 새 한도를 넘으면 복원이 거부됩니다.
- 기기(192.168.0.150) 반영: 2026-12-16 13:21.

---

## 2026-12-04 — RS-485에서 PC-Link SUM 사용 가능

- 장비 `connType: "serial"`에 `protocol: "pclink_sum"`을 쓸 수 있습니다. 전에는 400(`protocol pclink_sum cannot be used with connType serial`)이었습니다.
- 허용 조합: `serial` → `modbus_rtu`·`modbus_ascii`·`pclink`·`pclink_sum` / `tcp` → `modbus_tcp`·`pclink_sum`. TCP에서 `pclink`(SUM 없음)는 지금처럼 400입니다.
- 화면의 선택 목록(`js/devices.js`의 `PROTOCOLS`)은 이미 이 조합이라 바꿀 것이 없습니다.
- RS-485 PC-Link(SUM 있음·없음)는 TCP SUM과 같은 삼원테크 형식(`STX 국번 RSD,개수,주소 … CR LF`)으로 다시 만들었습니다. 오류 문구는 `PCLink: …` / `PCLink SUM: …`(예: `timeout waiting for reply`, `device returned NG to RSD (error code 04)`)입니다.
- 국번 범위(0–99)와 그 밖의 API는 그대로입니다.

---

## 2026-12-03 (2차) — 제품명 SWR100, 기본 호스트 이름 swr100

- 백업 파일(`manifest.json`)과 HMI 내보내기(`fileInfo`)의 `product`가 `"SmartRoute"`에서 `"SWR100"`으로 바뀌었습니다. 복원과 HMI 불러오기는 `product`를 검사하지 않으므로 예전 파일도 그대로 쓸 수 있습니다.
- 설정의 기본 호스트 이름(`system.hostname`)이 `"smartroute"`에서 `"swr100"`으로 바뀌었습니다. 새 설치·공장 초기화·설정 초기화 때 적용되고, 이미 값이 저장된 장치는 그대로입니다. 예전 백업을 복원하면 미리보기에 호스트 이름이 다르다는 경고가 나올 수 있습니다(지금도 있는 동작).
- 장치 OS의 호스트 이름(프롬프트, 이름 해석)은 이미지가 정하며 아직 `smartroute`입니다.

---

## 2026-12-03 — 펌웨어 업데이트 (hex)

안내문 `docs/backend-firmware-update-notice.md`. TM2KMF-STD와 같은 hex 방식입니다(사용자 결정).

- 신규 `POST /api/system/firmware`(올리기·확인·풀기), `POST /api/system/firmware/apply`(적용 표시 + 재부팅), `DELETE /api/system/firmware`(올린 파일 지우기), `GET /api/system/firmware`(상태·마지막 결과·로그). 모두 관리자 전용입니다.
- 공장 초기화 3단계에 "올려 두고 적용하지 않은 업데이트 파일 삭제"가 더해졌습니다.
- 동작하려면 이미지에 업데이트 서비스가 있어야 합니다(빌드팀 작업 중). 없으면 `updateSupported: false`, 적용 409.

---

## 2026-12-02 (8차) — 레지스터 100개, 세션 타임아웃 설정 적용

프론트 요청(사용자 결정)에 따라 5차와 7차의 일부를 바꿨습니다.

- **장비당 레지스터 50 → 100개:** 문구의 숫자도 바뀌었습니다.
  - 추가: 409 `Register limit reached for this device (max 100)`
  - 복원: 400 `backup has a device with more than 100 registers; this device takes at most 100 per device`
- **세션 타임아웃을 보안 정책대로 적용합니다.**
  - `sessionTimeoutMinutes` `0` = 자동 로그아웃 없음(기본값, 공장 초기화 값). `1`–`1440` = 그 시간 동안 요청이 없으면 401 `Session expired`.
  - PUT 보안 정책의 범위는 `0–1440`(정수)이고, 오류 문구는 `sessionTimeoutMinutes must be 0–1440`입니다. 문자열이나 소수는 400입니다.
  - 설정 파일에 이미 값이 있는 장치(예: 예전 기본값 30)는 업데이트해도 그 값을 유지합니다. 예전 백업을 복원하면 백업의 값이 적용됩니다.
- **그대로인 것:** 동시 로그인 최대 4개와 밀어내기(401 `Session ended by a newer login (max 4 sessions)`). 새 로그인 때는 만료된 세션을 먼저 지우고, 그래도 4개가 차 있을 때만 밀어냅니다.

---

## 2026-12-02 (7차) — 웹 동시 로그인 4개, 자동 로그아웃 없음

사양서(SWR100 v0.1) 확정 사항입니다.

- **자동 로그아웃 없음:** 요청이 없어도 토큰은 무효가 되지 않습니다. 401 `Session expired`는 더 이상 나오지 않습니다.
- **보안 정책 `sessionTimeoutMinutes`:** 받고 돌려주지만 동작에는 쓰지 않습니다. 화면에서 숨겨 주세요.
- **동시 로그인 최대 4개:** 5번째 로그인은 성공하고, 가장 오래 요청이 없던 세션이 끊깁니다.
  - 끊긴 세션의 다음 요청은 401 `Session ended by a newer login (max 4 sessions)`입니다. 로그인 화면에 "다른 곳에서 로그인해 접속이 끊겼습니다(동시 접속 최대 4)" 같은 안내를 부탁합니다.
- 시스템 로그 INFO 추가: `Session of <사용자> ended: <사용자> logged in and at most 4 sessions are allowed`

---

## 2026-12-02 (6차) — Modbus TCP 서버 동시 연결 4개

사양서(SWR100 v0.1) 확정 사항입니다. API는 바뀌지 않았습니다.

- 상위 Modbus 마스터는 동시에 4개까지 연결할 수 있습니다. 5번째는 연결되자마자 끊습니다.
- 거부하면 시스템 로그에 WARN이 남습니다(1분에 한 번까지): `Modbus TCP connection from <IP> refused: 4 masters already connected (max 4); N refused in the last minute`. 로그 화면에서 한글로 보여 줄지는 프론트가 정해 주세요.
- 연결을 닫지 않고 사라진 마스터는 약 90초 뒤 자리가 비워집니다.

---

## 2026-12-02 (5차) — 장비당 레지스터 50개 제한

사양서(SWR100 v0.1) 확정 사항입니다.

- **`POST /api/devices/{deviceId}/registers`:** 장비의 레지스터가 이미 50개면 **409** `Register limit reached for this device (max 50)`.
  - 없는 장비 id면 **404** `Device not found`입니다. 전에는 500(FOREIGN KEY 오류)이었습니다.
- **복원:** 레지스터가 50개를 넘는 장비가 있는 백업으로 장비를 복원하면 **400** `backup has a device with more than 50 registers; this device takes at most 50 per device`. 아무것도 바꾸지 않습니다.
- 이미 50개를 넘는 장비는 그대로 두고 추가만 막습니다. 여러 워드짜리 레지스터도 1개로 셉니다.
- 화면 부탁: 레지스터 화면에 "n / 50"을 보여 주고 50개면 추가 버튼을 막아 주세요. 위 두 문구를 한글 표에 넣어 주세요.

---

## 2026-12-02 (4차) — 이더넷 포트 주소 변경

요청서 `docs/backend-network-ip-config-request.md`, 답변서 `docs/backend-network-ip-config-response.md`.

- **신규 `PUT /api/system/network`** (관리자): 필드·서비스 포트의 고정 IPv4(주소, 프리픽스 8–30, 게이트웨이, DNS 최대 2개). 포트 하나만 보내도 되고, 보내지 않은 포트는 그대로입니다.
  - 저장하면 약 2초 뒤 **재부팅**해서 적용합니다(약 40초). 응답 `{ok, changed:true, rebooting:true, restartRequired:false}`.
  - 보낸 값이 지금 설정과 같으면 `{ok, changed:false, rebooting:false}`이고 재부팅하지 않습니다.
  - 400 오류 문구 18개는 api-spec의 표를 보세요. 게이트웨이는 두 포트 중 한 곳에만, 두 포트 대역은 겹치면 안 됩니다.
- **`GET /api/system/network`에 추가:** 포트마다 `configured`(저장된 주소 설정)와 `isDefault`, 최상위에 `requestPort`(요청이 들어온 포트, 모르면 `null`).
- **공장 초기화**(웹·리셋 스위치): 4단계로 포트 주소를 기본값으로 되돌립니다. 단계 번호가 하나씩 밀려 모두 7단계입니다.
- `PUT /api/config/network`(410)의 오류 문구가 바뀌었습니다: `This endpoint was removed. Use GET and PUT /api/system/network for the port addresses.`
- 백업·복원에는 포트 주소가 들어가지 않습니다(바뀐 것 없음).

---

## 2026-12-02 (3차) — 사용 중인 장비가 없으면 폴링 정지

- 사용 중인 장비(`enabled: true`)가 하나도 없으면 폴링을 시작하지 않습니다.
  - 부팅할 때 시작하지 않고 `running: false`로 남습니다.
  - `POST /api/polling/start`는 409 `No enabled devices to poll`입니다. **새 오류 문구입니다.** 한글 표에 더해 주세요.
- 공장 초기화 직후 장비가 없을 때 폴링이 "실행 중"이라 첫 장비를 추가하려면(장비 추가는 폴링 정지 필요) 먼저 정지해야 하던 문제가 없어집니다.
- 이때 전면 램프는 폴링 정지와 같이 NG·OK가 모두 꺼집니다.
- 화면 참고: 장비가 없을 때 폴링 시작 단추를 막거나, 409 문구를 "사용 중인 장비가 없습니다"처럼 보여 주면 됩니다.

---

## 2026-12-02 (2차) — 공장 초기화 뒤 재부팅, 쿼리 디코딩, 설정 초기화

화면에서 손볼 것이 있는 항목부터 적습니다.

- **공장 초기화가 장치를 재부팅합니다 (화면 작업 필요).**
  - `POST /api/maintenance/factory-reset`의 응답이 `{ "ok": true, "rebooting": true, "restartRequired": false }`로 바뀌었습니다.
  - 응답 뒤 약 15초 안에 장치가 재부팅하고, 다시 접속되기까지 약 1분 걸립니다. 화면은 `POST /api/system/restart`를 부르지 말고 "재부팅 중"을 보여 준 뒤 로그인 화면으로 보내 주세요. 지금처럼 불러도 재부팅에는 영향이 없습니다.
  - 초기화 범위가 늘었습니다. 트렌드 기록 파일(`.tnd`)을 모두 지우고, OS 시간대를 Asia/Seoul로, NTP를 켬으로 되돌립니다. 공장 초기화 경고 문구에 반영해 주세요.
  - 전면 리셋 스위치(10초)도 같은 초기화를 하고 재부팅합니다.
- **설정 초기화(`POST /api/config/reset`):** 트렌드 채널이 비워지므로 녹화 중이면 녹화를 멈춥니다. 응답 모양은 같습니다.
- **쿼리 값 디코딩:** `%2C`(쉼표), `%3A`(콜론) 등 모든 `%xx`를 풀고 `+`는 공백으로 읽습니다. `URLSearchParams`로 만든 주소를 그대로 보내도 됩니다(예: `level=WARN%2CERROR`, `tags=A%2CB`). 지금처럼 쉼표를 그대로 보내도 됩니다.
- 새 오류 문구는 없습니다.

---

## 2026-12-02 — 로그 조회: 여러 수준, afterId

요청서 `docs/backend-logs-minlevel-request.md`에 따른 변경입니다.

- `GET /api/logs`의 `level`에 쉼표로 여러 수준을 줄 수 있습니다(`level=WARN,ERROR`). 응답의 `level`도 `"WARN,ERROR"`입니다.
- `afterId=<id>`를 새로 추가했습니다. 그 id보다 새 로그만 받습니다. `from`과 id로 중복을 거르던 처리를 대신할 수 있습니다.
- 모르는 `level` 값은 이제 400 `Invalid level: <값> (use INFO, WARN, ERROR)`입니다. 전에는 INFO 로그를 돌려줬습니다. `afterId`가 음수나 숫자가 아니면 400 `afterId must be a non-negative integer`입니다. **새 오류 문구 두 개입니다.**
- 기존 호출(`level` 하나, 없음, `from`/`to`)은 결과가 같습니다.

---

## 2026-12-01 (6차) — 로그 조회 기간 수정

- `GET /api/logs`의 `to`에 날짜만 보내면(`to=2026-12-01`) 이제 **그날 끝까지** 포함합니다. 전에는 그날 0시까지만 포함해서 명세대로 쓰면 그날 로그가 빠졌습니다.
- `from`·`to`에 `YYYY-MM-DDTHH:mm[:ss]`처럼 시각을 붙여도 됩니다. 전에는 `from`에 `T`를 쓰면 그 시각대 로그가 빠졌습니다.
- 지금 화면처럼 `to=YYYY-MM-DDT23:59:59`로 보내도 결과는 같습니다. 화면에서 바꿀 것은 없습니다.
- 새 오류 문구는 없습니다.

---

## 2026-12-01 (5차) — 기본 관리자 비밀번호 `admin`

요청서 `docs/backend-admin-policy-request.md`에 따른 변경입니다.

- 기본 관리자(`admin`) 비밀번호는 새 장치와 공장 초기화 뒤 **`admin`** 입니다(전에는 `1234`).
  - 이미 설치된 장치의 비밀번호는 바뀌지 않습니다.
  - 기본값에는 최소 길이 정책을 적용하지 않습니다. API로 바꿀 때는 지금처럼 정책을 따릅니다.
- 기본 관리자가 로그인 실패로 잠기지 않는 것은 원래 동작입니다(코드 변경 없음). 명세에 적었습니다.

---

## 2026-12-01 (4차) — 제품 마무리 3단계: 오류 형식·시각·장비 한도·빌드 정보

화면에서 손볼 것이 있는 항목부터 적습니다.

- **장비 저장 경고 문구 (화면 작업 필요):** `PUT /api/devices/{id}`의 `warning`이 영어가 됐습니다. 대신 `warningCode`(`interval_shorter_than_poll`), `intervalMs`, `lastPollDurationMs`를 함께 내려 주니, 화면 문구는 이 값으로 만들어 주세요. 지금 화면(devices.js)은 `warning`을 그대로 붙여 보여 줍니다.
- **오류 메시지 영어 통일:** 한국어였던 두 문구가 바뀌었습니다. `admin 계정은 삭제할 수 없습니다.` → `The admin account cannot be deleted`, `admin 계정의 status는 변경할 수 없습니다.` → `The admin account status cannot be changed`(둘 다 403).
- **모든 오류에 본문:** 본문 없이 가던 400·401·500에 `{ "error": "..." }`가 붙습니다. 상태 코드는 그대로입니다. 대표 문구는 명세 "공통 에러 응답"에 있습니다.
- **없는 항목 삭제:** `DELETE /api/devices/{id}`는 404(전에는 200), `DELETE /api/registers/{id}`는 404(전에는 500)입니다.
- **장비 20대 제한:**
  - `POST /api/devices`는 이미 20대면 409 `Device limit reached (max 20)`입니다.
  - 20대를 넘는 백업으로 장비를 복원하면 400이고, 아무것도 바꾸지 않습니다.
- **시각이 현지 시각으로:**
  - 대상: 로그인 이력 `timestamp`, 사용자 `createdAt`·`updatedAt`·`lastLoginAt`, HMI 태그 `createdAt`·`updatedAt`.
  - 전에는 UTC여서 시스템 로그보다 9시간 이르게 보였습니다.
  - 저장돼 있던 값은 업데이트 후 첫 기동 때 한 번 바뀝니다. 형식(`YYYY-MM-DD HH:MM:SS`)은 같습니다.
  - 화면에서 따로 보정하고 있었다면 빼야 합니다(지금 코드에서는 보정을 찾지 못했습니다).
- **빌드 정보:** `GET /api/system/info`의 `info`에 다음 두 필드가 추가됐습니다. 시작 로그에도 나옵니다.
  - `buildCommit`: git 커밋. 커밋하지 않은 변경으로 빌드했으면 `-dirty.<해시>`가 붙습니다.
  - `buildTime`: UTC, 끝에 `Z`가 붙습니다.

---

## 2026-12-01 (3차) — 제품 마무리 2-2: 트렌드·백업·초기화·계정

화면에서 손볼 것이 있는 항목부터 적습니다.

- **트렌드 값 없음 표시 (화면 작업 필요):** 기록 순간 값이 없는 채널(통신 끊김으로 품질 `bad`, 장비 비활성, 폴링 정지, 없는 레지스터)은 이제 0이 아니라 unsigned 채널 `0xFFFF`, signed 채널(`isSigned`=1) `0x8000`으로 기록합니다. 이 값을 쓰는 파일은 메인 헤더 offset 4(`REV`)가 **1**입니다. 그래프에서는 끊긴 구간으로 그려 주세요. 예전 파일(`REV`=0)은 그대로 0입니다.
- **트렌드 녹화 유지:** 녹화 중에 재시작하면 다시 켜질 때 새 파일로 이어서 녹화합니다. `POST /api/tfile/stop`으로 멈췄거나 아래처럼 스스로 멈췄으면 이어 가지 않습니다.
- **트렌드 저장 공간:**
  - 남은 공간이 10% 미만이면 가장 오래된 `.tnd`부터 지웁니다(녹화 중인 파일 제외, 시스템 로그 WARN).
  - 지울 것이 없는데 5% 미만이면 녹화를 멈춥니다(ERROR). 이때 `POST /api/tfile/start`는 500 `{ "error": "Storage is full" }`입니다.
  - 녹화가 스스로 멈추면 `GET /api/tfile/status`의 `recording`이 `false`가 됩니다(4GB 초과·쓰기 오류도 같음).
- **공장 초기화(`POST /api/maintenance/factory-reset`):**
  - 요청한 세션만 남기고 나머지 세션을 모두 끊습니다(다음 요청에서 401).
  - 로그인 이력도 지웁니다.
  - 트렌드 녹화를 멈추고, 재시작 뒤에도 이어 가지 않습니다(`.tnd` 파일은 남김).
  - DB 단계가 실패하면 설정 파일을 되돌리고 500을 돌려줍니다.
- **백업·복원:**
  - 백업에 장비 `pollMode`와 트렌드 설정(`config.json`의 `trend`)이 들어갑니다.
  - `config` 복원이 트렌드 설정도 되돌립니다. 검사(주기 1·5·10·30·60, 채널 16개 이하)를 통과하지 못하면 지금 값을 유지하고 WARN을 남깁니다. 예전 백업에는 `trend`가 없으므로 지금 값을 유지합니다.
  - 응답 모양은 같습니다.
- **비밀번호 저장 방식:**
  - 솔트를 넣은 반복 해시(`pbkdf2-sha256$…`)로 바꿨습니다. 기존 계정은 다음 로그인 때 바뀝니다.
  - API와 화면은 그대로이고, 로그인 응답은 약 0.1초 걸립니다.
  - 바뀐 계정은 이전 버전 swr로 되돌리면 로그인할 수 없습니다.
- **로그인 이력:** 최근 5,000건만 보관합니다.
- **Modbus 서버:**
  - 주소 0–65534 전체에 응답합니다. 레지스터가 없는 주소는 0입니다(전에는 큰 주소에서 예외 0x02).
  - 부팅 뒤 추가하거나 바꾼 레지스터도 재시작 없이 바로 응답합니다.
- **명세에만 적은 것(동작 변화 없음):**
  - `users` 복원은 없는 사용자만 추가합니다. 기존 계정의 비밀번호·역할·상태는 바꾸지 않습니다.
  - `hostname`은 OS에 적용되지 않는 표시용 이름입니다.
  - 장비 복원은 재시작 뒤에 반영됩니다.

---

## 2026-12-01 (2차) — 제품 마무리 2-1: 쓰기·응답 없는 장비·멈춤·종료

- **폴링이 멈춰 있으면 장비 쓰기를 거부합니다:** `POST /api/registers/{id}/write`와 register 태그의 `POST /api/hmi/write`는 409 `{ "error": "polling stopped" }`, 상위 Modbus 서버 쓰기는 예외 0x04입니다. 전에는 멈춘 동안 쌓였다가 폴링을 다시 시작할 때 한꺼번에 장비로 나갔습니다. 폴링을 멈추면 쌓여 있던 쓰기도 버립니다.
- **쓰기 재시도:**
  - 장비 설정의 `retryCount`를 씁니다(전에는 저장만 되고 3으로 고정).
  - 실패한 쓰기는 다음 주기에 순서를 지켜 다시 보냅니다. 같은 레지스터에 나중 값이 있으면 실패한 앞 값은 버립니다(전에는 오래된 값이 나중에 덮어쓸 수 있었음).
  - 끝내 실패하면 시스템 로그 WARN `Write failed: <장비> <태그> (address N): <원인>`을 남깁니다.
- **응답 없는 장비:** 첫 요청에 응답이 없으면(타임아웃, 연결 실패, 포트 닫힘) 그 장비의 이번 주기 나머지 요청은 보내지 않고 같은 오류로 처리합니다. 꺼진 장비 하나가 RS-485 버스를 요청 묶음 수 × 타임아웃만큼 붙잡던 문제입니다. 화면에는 같은 오류가 모든 레지스터에 보입니다.
- **시리얼 포트:** 열 수 없거나 쓰다가 고장 나면 5초마다 다시 엽니다(전에는 시리얼 폴링이 끝나 버림). 그동안 장비는 `error`, 원인 `RTU: serial bus not open`, 3회 뒤 경보입니다.
- **응답이 막히지 않습니다:**
  - `PUT /api/system/ntp`(약 10초), `timezone`, `time`, `GET /api/system/time`이 실행되는 동안에도 다른 API와 Modbus 서버, 트렌드 기록이 멈추지 않습니다. 응답 모양은 같습니다.
  - `POST /api/polling/stop`은 요청 하나 길이 안에 끝납니다(전에는 장비 한 주기 전체를 기다림).
- **종료:** `systemctl stop`·재부팅 때 트렌드 파일을 닫고 폴링을 멈추고 로그를 모두 쓴 뒤 끝납니다(시스템 로그 `Application stopped.`).
- 시스템 로그 문구: `Polling started. Total devices: N` → `Polling started. Enabled devices: N of M`.

---

## 2026-12-01 — 제품 마무리 1단계: 권한·입력 검사·통신·복원

출시 전 백엔드 점검의 1단계입니다. 권한은 `swr/docs/policy/user-management.md`(정책 문서) 기준으로 바꿨습니다. 화면에 영향이 있는 것부터 적습니다.

### 권한 (403이 새로 날 수 있음)

| 엔드포인트 | 전 | 지금 |
|---|---|---|
| `POST`·`PUT`·`DELETE /api/users…`, `PUT /api/users/{u}/status` | Manager 이상 | **Admin** |
| `GET`·`DELETE /api/users/login-history`, `GET`·`PUT /api/users/security-policy` | Manager 이상 | **Admin** |
| `PUT /api/config/system`, `PUT /api/config/modbus-server`, `POST /api/config/reset`, `POST /api/system/restart` | Manager 이상 | **Admin** |
| `PUT /api/system/ntp`·`timezone`·`time` | 누구나 | **Admin** |
| `POST /api/polling/start`·`stop` | 누구나 | Manager 이상 |
| `POST /api/tfile/start`·`stop`, `DELETE /api/tfile/files/{f}` | 누구나 | Manager 이상 |

- 그대로인 것: 장비·레지스터·HMI 편집, 레지스터·HMI 쓰기, `PUT /api/config/serial`, 언어(Manager 이상), 조회 API(누구나), 자기 비밀번호 변경(본인 또는 Admin).
- **`GET /api/users`:** 누구나 부를 수 있지만 **Admin이 아니면 자기 계정 한 건만** 돌려줍니다. 지금 `hmi.js`·`settings.js`가 이 목록에서 자기 역할을 찾는 방식은 그대로 동작합니다.
- **`GET /api/session`:** 응답에 `username`·`role`을 더했습니다. 역할 확인은 이쪽이 더 간단합니다.
- 화면에서 할 일: 매니저·일반 사용자에게 사용자 관리, 로그인 보안 정책, 시스템 시간·NTP, 재시작, 설정 초기화, Modbus 서버 설정 버튼을 숨기거나 막아 주세요. 일반 사용자에게는 폴링 시작/정지와 트렌드 녹화·파일 삭제도 막아 주세요.

### 입력 검사 (400·409·422)

- **`POST /api/registers/{id}/write`:** `rawValues` 개수는 레지스터 `length`와 같아야 하고, 각 값은 0–65535 정수(Coil은 0·1)입니다. 전에는 잘라서 썼습니다(70000 → 4464, −1 → 65535). 1워드 레지스터는 표시 값이 `minValue`~`maxValue` 밖이면 422입니다. `input_register`·`discrete_input`은 400입니다.
- **장비 `POST`·`PUT`:**
  - 연결 방식과 프로토콜이 맞아야 합니다. TCP + RTU 같은 조합은 전에는 저장됐고 폴링을 시작하면 **swr가 죽었습니다.**
  - `connType`, `ipAddress`·`tcpPort`, `slaveId`, `timeoutMs`, `intervalMs`, `retryCount`의 범위를 검사합니다(명세 §4 표).
  - 중복 `deviceCode`는 500이 아니라 409입니다.
- **레지스터 `POST`·`PUT`:** `length` 1–4, `localAddress` 0–65535, `scale` ≠ 0, 수동 `unifiedAddress` 5000–**65534**.
- **`PUT /api/config/serial`:** 통신 속도·데이터 비트·정지 비트·패리티 값을 검사합니다.
- **`PUT /api/config/system`:** `ntpServer`는 호스트 이름이나 IP만 받습니다. 전에는 줄바꿈을 넣으면 `/etc/ntp.conf`에 설정 줄을 끼워 넣을 수 있었습니다. `hostname`은 1–63자입니다.

### 복원 (`POST /api/maintenance/restore/apply`)

- **`devices`와 `registers`는 같은 값이어야 합니다.** 전에는 `devices`만 고르면 레지스터가 모두 지워졌습니다. 이제 400이고 아무것도 바꾸지 않습니다. 복원 화면의 두 체크박스를 "장비·레지스터" 하나로 묶어 주세요.
- 고른 항목의 파일이 없거나 깨져 있으면 400이고 아무것도 바꾸지 않습니다. 전에는 빈 목록으로 복원해 장비를 지운 채 200을 돌려줬습니다.
- 설정의 잘못된 부분은 지금 값을 유지하고 경고 로그를 남깁니다. 설정 저장에 실패하면 500입니다.

### 통신 (API 모양은 같고 값이 바뀔 수 있음)

- **`input_register`는 FC04, `discrete_input`은 FC02로 읽습니다.** 전에는 FC03·FC01로 읽어 holding·coil 영역 값이 나왔습니다.
  - 장치의 SPR(보조룸 온도제어기) input register 9개가 해당합니다.
  - 예: FW_REV 16 → 0, VALVE_POS 150 → 65476.
  - 이 레지스터를 쓰는 HMI 화면·트렌드도 값이 달라집니다.
- **Modbus TCP·PCLink SUM:** 늦게 도착한 응답이 다음 요청의 값으로 들어갈 수 있던 문제를 고쳤습니다. Transaction ID와 국번을 확인하고, 타임아웃이 나면 연결을 새로 엽니다.
- **상위 Modbus TCP 서버:** coil 쓰기가 이제 장비에 전달됩니다(전에는 항상 실패하면서 마스터에는 성공 응답). 쓸 수 없는 레지스터(input, 2워드 이상, coil에 0·1 아닌 값)는 예외 0x04입니다.

### 그 밖

- `config.json`은 임시 파일에 쓴 뒤 바꿔치기합니다. 전원이 꺼져도 잘린 파일이 남지 않습니다.
- 시작할 때 설정 파일을 읽을 수 없으면 `config.json.unreadable`로 옮기고 공장 기본값으로 시작합니다(시스템 로그 ERROR).

---

## 2026-11-25 (2차) — HMI 설정 태그(`kind: "param"`) (단계 C-1)

`docs/backend-hmi-param-tags-request.md` / `-response.md` 반영. 명세 §14 "데이터 모델 — param 태그".

- **태그:** `POST`·`PUT /api/hmi/tags`가 `kind: "param"`을 받습니다. `source: { valueType, initial }`, 숫자 태그는 `min`·`max`·`decimals`·`unit`. 응답에 현재 `value`, `access: "rw"`. 타입은 엄격합니다(숫자는 JSON 숫자, 참/거짓은 `true`/`false`, 글자는 64자까지). 필드 모양 오류 400, 값 규칙 위반 422.
- **PUT과 현재 값:** `initial`만 고치면 유지, `valueType`을 바꾸면 `initial`로, 범위를 좁히면 가까운 끝으로, `decimals`를 바꾸면 다시 반올림.
- **`values`:** `{ value, q: "good", unit, access: "rw" }`.
- **`POST /api/hmi/write`:** 설정 태그는 `{ "tag", "value" }` → 200 `{ ok, tag, value }`(반올림 뒤 값). 타입·범위 오류 422(범위는 `min`·`max`·`value` 포함). 설정 태그에 `raw`, register 태그에 `value`는 400. 슬라이더는 손을 뗄 때 한 번만 써 주세요.
- **계산 태그·eval:** `{ "tag": "ALARM_TEMP" }`는 현재 값. eval `inputs`에 `{ "value": ... }`로 줄 수 있고, 주지 않으면 현재 값입니다. 참조 중이면 DELETE 409 `referencedBy`.
- **변경 기록:** 값이 바뀔 때 시스템 로그 INFO `HMI param ALARM_TEMP: 80 → 85.5 (admin)`.
- **내보내기·불러오기·백업:** 정의와 현재 `value`(`minValue`/`maxValue` 키). 순서 register → param → expr. 정의 오류는 불러오기 400, 값만 잘못되면 `initial`로 넣고 경고. 불러오기 검증 응답 `tags.param`(설정 태그 수) 추가.
- 공통 시험 데이터 81건(설정 태그 10건 포함)이 서버 PC 시험에서 모두 통과합니다.

---

## 2026-11-25 — HMI 계산 태그 산술·집계 연산자 8개, 숫자 계산 태그 `decimals` (단계 C-2)

`docs/backend-hmi-expr-arith-request.md` / `-response.md` 반영. 명세 §14.

- **연산자 추가:** `add` `mul` `min` `max` `avg`(2개 이상), `sub` `div`(2개), `abs`(1개). 결과는 number입니다. 인수가 숫자로 읽히지 않거나, 0으로 나누거나, 결과가 유한하지 않으면 `bad`입니다. 인수 개수가 틀리면 저장할 때 422(`path` 포함)입니다.
- **`decimals`(계산 태그 최상위, 정수 0–6 또는 `null`):** `valueType: "number"`일 때 최종 결과를 반올림합니다. `values`·`eval`·참조하는 계산 태그 모두 반올림된 값을 받습니다. `bool`·`string` 태그는 무시하고 `null`로 저장합니다. 범위 밖이면 422입니다. 태그 PUT은 전체 교체이므로 빼면 `null`이 됩니다.
- **`POST /api/hmi/eval`:** 바디 최상위 `decimals`로 같은 반올림을 미리 볼 수 있습니다.
- **내보내기·불러오기·백업:** 계산 태그에 `decimals`가 따라갑니다(값이 있을 때만 키가 있음). 불러오기에서 범위 밖이면 400입니다. 시스템 복원에서는 그 태그만 건너뛰고 경고를 남깁니다.
- **한계(합의):** 지름길 계산이 없어서 `select(ne(B,0), div(A,B), 0)`은 B가 0이면 `bad`입니다.
- 공통 시험 데이터 71건(산술 35건 포함)이 서버 PC 시험에서 모두 통과합니다. 기존 태그는 `decimals: null`이고 동작은 바뀌지 않습니다.

---

## 2026-11-24 (2차) — 레지스터 PUT에서 `displayName`을 빼면 지금 값 유지 (형식 변경 없음)

`docs/backend-register-put-displayname-request.md` 반영.

- **`PUT /api/registers/{registerId}`:** `displayName`이 없으면 지금 표시 이름을 그대로 둡니다. 전에는 태그 이름으로 바뀌었습니다. 이제 명세("변경할 필드만 포함")와 같습니다.
- `POST`(새로 만들기)는 그대로입니다. 표시 이름이 없으면 태그 이름으로 채웁니다.
- 레지스터 관리 화면은 모든 필드를 보내므로 영향이 없습니다.

---

## 2026-11-24 — HMI 계산 태그(`kind: "expr"`), 평가 API, 쓰기 범위 검사

요청서 `docs/backend-hmi-expr-tags-request.md`(단계 B) 반영. 답변서 `docs/backend-hmi-expr-tags-response.md`. 자세한 규칙은 `api-spec.md` §14.

- **태그 `kind`:** 모든 태그 응답에 `kind`(`register` | `expr`)가 들어갑니다. 요청에 없으면 `register`(POST) 또는 지금 종류(PUT). 만든 뒤 바꾸면 400.
- **계산 태그 저장:** `source: { valueType, expr }`. 식 검증 실패는 **422 + `path`**(문제 노드 위치, 맨 위는 `""`). 응답에 `missingRefs`.
- **태그 삭제:** 계산 태그가 참조 중이면 **409 + `referencedBy`**. 레지스터·장비 삭제, 복원, 불러오기는 막지 않고 끊긴 계산 태그는 `bad`.
- **`GET /api/hmi/values`:** 계산 태그는 `{ value, q, unit, access: "r" }`. 요청 때 계산합니다. register 태그 형식은 그대로.
- **신규 `POST /api/hmi/eval`:** 식 + 시험 입력 → `{ value, q, inputs, missingRefs }`. 저장·쓰기 없음.
- **`POST /api/hmi/write` 변경:**
  - 범위 밖 값은 **422** `{ error, min, max, value }`. 태그 `min`/`max`, 비면 레지스터 범위를 태그 배율로 환산.
  - 계산 태그 쓰기는 405.
- **태그 수 한도:** 최대 1,000개(종류 무관). 넘으면 POST 422.
- **내보내기·불러오기·시스템 백업:** 계산 태그가 들어갑니다(`kind`, `valueType`, `expr`). `schemaVersion` 1 그대로.
  - 불러오기 검증의 `tags`에 `expr`(계산 태그 수)와 `brokenExpr`(`[{ id, missingRefs }]`)가 더해집니다.
  - **`tags.linked`는 이제 register 태그만 셉니다.** 계산 태그는 레지스터에 연결되지 않으므로 `missing`에도 들어가지 않습니다.
  - 순환 참조가 있는 파일은 400으로 전체 거부합니다.
  - 적용 응답에 `warnings`가 더해졌습니다.
- **시스템 복원:**
  - "장비만 복원, HMI 유지"일 때 계산 태그는 그대로 남습니다. 참조가 끊기면 복원 경고에 이름이 나옵니다.
  - 백업에 잘못된 계산 태그가 있으면 복원을 멈추지 않고, 그 태그만 건너뛰고 경고합니다.
- **DB:** `hmi_tags` 테이블을 새 구조로 옮깁니다(펌웨어 첫 기동 때 한 번). 기존 태그는 모두 register 태그로 그대로 남습니다.

---

## 2026-11-20 (5차) — 시스템 로그가 재부팅 뒤에도 남음, 보관 10,000건 (API 형식 변경 없음)

swr `e2587ff`.

- **보관 위치:** 시스템 로그(로그 화면, 대시보드 `alerts`·`logs`)를 RAM(tmpfs)에서 플래시로 옮겼습니다. 전에는 장치 전원을 끄거나 재부팅하면 모두 사라졌습니다. 이제 정전 직전의 경보도 남습니다. swr만 재시작할 때는 전에도 남았습니다.
- **보관 건수:** 1000건 → **10,000건**. 넘치면 오래된 것부터 지웁니다.
- **`GET /api/logs`:** `limit`을 주지 않을 때 기본값은 **1000**입니다(전에는 보관 한도와 같았음). 로그 화면처럼 `limit`·`offset`을 보내면 영향이 없습니다.
- 로그인 이력(`login_history`)은 원래 플래시에 있어 변경 없습니다.
- 프론트 화면은 고칠 것이 없습니다.

---

## 2026-11-20 (4차) — 백업·복원이 저장된 설정을 씀 (API 형식 변경 없음)

`docs/backend-session-timeout-response.md` 8절에서 알린 문제를 고쳤습니다(swr `d6cf54e`).

- **백업(`GET /api/maintenance/backup`):** 설정 부분(`config.json`)과 `manifest`의 호스트 이름이 이제 **저장된 설정**입니다. 설정을 바꾼 뒤 재시작하지 않아도 백업에 들어갑니다. 화면의 설정 조회 값과 같습니다.
- **복원(`POST /api/maintenance/restore/apply`):** 백업에 없는 설정(트렌드 채널·샘플 주기, 언어, HMI 화면 수 제한)은 **지금 값 그대로** 둡니다. 전에는 부팅할 때 값으로 되돌아갈 수 있었습니다.
- **복원 검증:** "백업한 장치와 이름이 다릅니다" 경고도 저장된 호스트 이름과 비교합니다.
- 요청·응답 형식은 그대로입니다. "백업 전에 재시작" 안내는 이제 필요 없습니다.

---

## 2026-11-20 (3차) — 실시간 레지스터 `scaledValue`·`outOfRange` 폐지

실시간 원본값 요청서 3단계 (swr `19cb4d9`). 프론트 전환(2단계) 완료 알림에 따라 반영했습니다.

- **`GET /api/registers/realtime`, `GET /api/dashboard`의 `realtimeRegisters`:** `scaledValue`, `outOfRange` 삭제. 값은 `rawWords`·`isSigned`·`scale`로 프론트가 계산합니다.
- 서버 안의 배율·범위 계산도 없앴습니다. 이제 서버는 레지스터 값을 원본으로만 다룹니다.
- 요청서·답변서(`docs/backend-realtime-raw-values-*.md`)는 `status: done`.

---

## 2026-11-20 (2차) — HMI 내보내기·불러오기, HMI `pollMs`

요청서 `docs/backend-hmi-export-import-request.md`, 답변서 `docs/backend-hmi-export-import-response.md` (swr `061badb`)

- **신규 `GET /api/hmi/export`**: HMI만 파일(`format: "swr.hmi"`)로 내려받기. ManagerOrAbove.
- **신규 `POST /api/hmi/import/validate`, `POST /api/hmi/import/apply`**: 둘 다 **파일 전체**를 보냅니다(`importId` 없음). 적용은 재시작 없이 전체 교체, 레지스터 없는 태그는 건너뜀, 프로젝트·화면 revision은 현재 최댓값 + 1. 머리 없는 백업 `hmi.json`도 받음. ManagerOrAbove.
- **`GET/PUT /api/hmi/project`에 `pollMs`** (정수 500–10000, 기본 1000, 저장만). 시스템 백업 `hmi.json`의 `project.pollMs`에도 들어가고 복원 때 적용됩니다.
- 자세한 형식과 에러는 `api-spec.md` §14 "HMI 내보내기 / 불러오기".

---

## 2026-11-20 — 실시간 레지스터 원본(raw) 1단계, 통신 경보 기준, HMI 값 유지

swr `1c8e13e`(경보·HMI 값), `c9c822d`(실시간 원본값)

**실시간·대시보드 원본값** (요청서 `docs/backend-realtime-raw-values-request.md` 1단계, 답변서 `docs/backend-realtime-raw-values-response.md`)
- `GET /api/registers/realtime`, `GET /api/dashboard`의 `realtimeRegisters`에 `rawWords`, `isSigned`, `length` 추가. 대시보드 항목에는 `minValue`, `maxValue`도 추가.
- `rawWords`는 상위 워드가 먼저인 원본 워드 배열입니다(`byteOrder` 적용됨). coil은 `[0]`/`[1]`. 값이 없으면 `null`.
- `scaledValue`·`outOfRange`는 전환 기간 동안 유지. `outOfRange`는 결함으로 사실상 항상 `false`이니 쓰지 마세요.

**통신 경보:** `[경보] … 통신 불능`은 장비가 **연속 3주기** 실패했을 때만 남고, 문구에 `(연속 N회)`가 붙습니다. `[복구]`는 경보를 낸 경우에만 남습니다. API의 장비 `state`·`consecutiveErrors`는 그대로입니다. 1회성 실패로 생기던 대시보드 거짓 경보(ST570, 하루 약 200건)가 사라집니다.

**HMI `values`:** 한 번 읽기에 실패해도 `raw`가 `null`이 되지 않고 마지막 값을 유지합니다(`q`가 `bad`가 되면 `null`). 명세 §14에 적힌 동작에 맞춘 수정입니다.

---

## 2026-11-13 (3차) — HMI 전환 마무리: `v`·`decimals` 폐지

프론트 전환(2단계) 완료 알림에 따라 요청서 3단계를 반영했습니다(swr `e1fca9f`). 이제 HMI에서 서버는 배율 계산을 전혀 하지 않습니다.

- **`GET /api/hmi/values`:** `v`, `decimals` 삭제. 항목은 `raw`, `q`, `unit`, `access`.
- **`POST /api/hmi/write`:** `v`와 서버 역변환 삭제. `raw` 필수, `{ "tag", "v" }`만 보내면 **400** `Missing required fields: tag, raw`.
- 요청서·답변서(`docs/backend-hmi-raw-values-*.md`)는 `status: done`.

---

## 2026-11-13 (2차) — HMI 값·쓰기를 원본(raw)으로 (HMI 원본값 요청서)

요청서: `docs/backend-hmi-raw-values-request.md`. 답변: `docs/backend-hmi-raw-values-response.md`. 서버는 HMI에서 배율을 **저장만** 하고 계산하지 않습니다. 계산은 프론트가 합니다.

- **HmiTag `decimals` 폐지 → `scale` 신규:** `null`이면 레지스터 `scale` 상속. 허용 값 `100`·`10`·`1`·`0.1`·`0.01`·`0.001`, 그 밖은 **400**. `decimals`는 요청에 와도 무시하고 응답에서 빠졌습니다. 기존 태그는 `scale: null`(상속)이 됩니다.
- **HmiTag `source` 응답 필드 추가:** `registerType`, `length`, `scale`, `isSigned`, `minValue`, `maxValue`. 레지스터를 찾지 못하면 `null`.
- **`GET /api/hmi/values`에 `raw` 추가:** 원본 워드(uint16), coil·discrete_input은 0/1. `bad`·`disabled`·값 없음·2워드 이상 레지스터면 `null`. `v`/`decimals`는 **전환 기간 동안 남겨 둡니다**(`decimals`는 이제 태그 `scale` 기준 자릿수).
- **`POST /api/hmi/write`에 `raw` 추가:** 원본 워드(정수 0–65535, coil은 0/1)를 그대로 씁니다. 범위 밖·정수 아님은 **400**. `v`도 전환 기간 동안 받으며, 둘 다 오면 `raw` 우선. 2워드 이상 레지스터는 **422**.
- **백업·복원:** `hmi.json` 태그에 `scale`(상속이면 생략)을 넣고 `decimals`는 뺍니다. 이전 백업의 `decimals`는 복원 때 무시합니다.
- **전환 마무리 예정:** 프론트 전환 완료를 알려 주시면 `values`의 `v`/`decimals`와 `write`의 `v`(서버 역변환)를 없앱니다.

---

## 2026-11-13 — 이더넷 포트: 앱 설정 폐지, 실제 상태 조회 추가

포트 주소는 OS 이미지가 고정합니다. 지금까지 네트워크 설정 화면은 설정 파일에 저장만 하고 실제로 적용되지 않았습니다. 앱에서는 이제 **보기만** 합니다. 자세한 안내: `docs/backend-network-ports-notice.md`.

용어: **필드 포트** = 위쪽 RJ45(`field`, 리눅스 `eth1`, 192.168.0.150/24), **서비스 포트** = 아래쪽 RJ45(`service`, 리눅스 `eth0`, 192.168.1.150/24). 리눅스 이름은 위아래와 반대입니다.

- **신규 `GET /api/system/network`** (권한 `Any`): 포트 2개의 실제 상태. `ports[0]` = 필드, `ports[1]` = 서비스. 주소, 링크, 속도, MAC, 게이트웨이, DNS, 트래픽.
- **`PUT /api/config/network` 폐지:** 항상 **410** `{ "error": "Network settings are fixed by the OS image ..." }`.
- **`GET /api/config`의 `network`:** 설정 파일 값 대신 **실제 포트 상태**를 같은 모양으로 돌려줍니다. 순서는 필드 → 서비스, `name`은 실제 리눅스 이름(`eth1`, `eth0`), `role`은 `field`/`service`. 지금까지는 `eth0 = field`로 반대로 나왔습니다.
- **`POST /api/config/reset` 응답:** `network` 항목이 빠졌습니다.
- **백업·복원:** 백업에 네트워크 설정을 넣지 않습니다. 복원 `options.network`는 폐지(보내도 무시), validate의 `config.warning`("Network settings will NOT be restored ...")도 없어졌습니다.
- `GET /api/system/resources`의 `network`는 그대로 리눅스 이름 키입니다(`eth1` = 필드, `eth0` = 서비스).

---

## 2026-11-11 — 세션 만료와 토큰 무효화 (세션 타임아웃 요청서)

장치에 배포되어 있습니다. 요청 바디와 정상 응답은 바뀌지 않았습니다.

- **세션 만료:** `sessionTimeoutMinutes` 동안 인증 요청이 없는 토큰은 무효가 되고 **401**입니다. 인증 요청마다 시간이 갱신되므로, 화면이 열려 있어 주기적으로 요청을 보내는 동안에는 끊기지 않습니다. `autoLogout`과 상관없이 항상 적용됩니다.
- **정책 변경 즉시 반영:** `PUT /api/users/security-policy`로 시간을 바꾸면 기존 토큰에도 바로 적용됩니다.
- **`GET /api/users/security-policy`가 저장된 값을 돌려줌:** 지금까지는 `PUT` 뒤에도 장치를 재시작하기 전까지 예전 값을 돌려줬습니다. 비밀번호 최소 길이 검사(`POST /api/users`, `PUT /api/users/{username}/password`)도 같은 이유로 예전 값을 쓰고 있었는데, 이제 저장된 값을 씁니다.
- **토큰 즉시 무효화:**
  - `PUT /api/users/{username}/status`로 `disabled` 또는 `locked`: 그 사용자의 모든 토큰
  - `DELETE /api/users/{username}`: 그 사용자의 모든 토큰
  - `PUT /api/users/{username}/password` 성공: 그 사용자의 다른 토큰 (본인이 바꾸면 요청에 쓴 토큰은 유지)
  - 지금까지는 비활성화하거나 삭제한 사용자도 대시보드 등 `Any` 권한 API를 계속 쓸 수 있었습니다.
- **`PUT /api/users/{username}/password` 현재 비밀번호 틀림: 401 → 400.** 본문(`{ "error": "Current password is incorrect" }`)은 그대로입니다.

---

## 2026-11-10 — 시스템 시간 API 수정 (wrynose 플랫폼 업데이트 문서 3.1~3.3)

요청 바디와 정상 응답은 그대로입니다. 오류가 나는 경우만 바뀌었습니다.

- **`PUT /api/system/time` 409 오판 수정:** NTP를 꺼도 항상 409("NTP is active...")가 나던 버그를 고쳤습니다. 이제 NTP가 실제로 켜져 있을 때만 409입니다.
- **`PUT /api/system/time` 빌드 기준일 이전 시간 → 400:** OS 빌드 날짜보다 이른 시간을 넣으면 시스템이 거부합니다. 지금까지는 500이었고, 이제 **400** `{ "error": "Time is earlier than the OS build date. Enter a later date and time." }`입니다. 기준일은 OS 이미지마다 다릅니다(현재 이미지 2026-03-13).
- **`PUT /api/system/ntp` 완료 후 응답:** NTP 켜기/끄기는 장치에서 약 9초 걸립니다. 지금까지는 5초만 기다리고 200을 돌려줘서, 응답 직후 시간 설정을 하면 409가 났습니다. 이제 실제로 끝난 뒤에 응답합니다. **이 요청은 약 10초 걸리니** 진행 표시를 유지해 주세요. 20초 안에 끝나지 않으면 **500** `{ "error": "timedatectl set-ntp timed out" }`입니다.

---

## 2026-10-20 — 장비 읽기·쓰기 응답 속도 개선 (이더넷 장비 반응 지연 문의)

API 계약 변경은 없습니다. 장치에 배포되어 있습니다.

### 원인

추정하신 "이더넷→시리얼 변환기" 문제가 아니었습니다. **백엔드 Modbus 통신 코드가 응답을 받은 뒤 "더 오는 데이터가 없는지" 200ms씩 기다리고 있었습니다.** TP2KMF는 레지스터 9개를 9번 따로 읽어서 9 × 200ms ≈ 1.8초가 걸렸습니다. 같은 이더넷인 디지털레코더는 다른 프로토콜(PC-Link)이라 이 대기가 없어 5ms였습니다. 시리얼(Modbus RTU)에도 같은 대기가 있었습니다.

### 수정

- 응답 안의 길이 정보로 **프레임이 다 오면 바로 끝내도록** 바꿨습니다(Modbus TCP, Modbus RTU).
- 시리얼은 프레임 사이에 5ms 간격을 둡니다. 간격 없이 보내면 일부 장비(NOVAST540)가 요청을 놓쳐서, Modbus RTU 규격의 프레임 간 정적 구간을 지키도록 했습니다.

### 결과 (장치 측정)

| 장비 | 한 번 읽기 | 실제 폴링 주기 |
|---|---|---|
| TP2KMF (Modbus TCP) | 1844ms → 약 430ms | 4.25초 → 약 1.0초 |
| 시리얼 3대 (Modbus RTU) | 1.0~1.5초 → 0.2~0.4초 | 3.9초 → 약 0.9초 |
| 디지털레코더 | 5ms (변화 없음) | 0.5초 (변화 없음) |

- 시리얼 장비(NOVAST540 SETSP2)에 쓰고 실시간 값에 반영되기까지 0.6~1.2초입니다(수정 전에는 사이클만 3.9초).
- HMI 화면은 여기에 갱신 주기(최대 1초)가 더해집니다.

### 제안 주신 항목

| 제안 | 결과 |
|---|---|
| 떨어진 주소 묶어 읽기 | 하지 않았습니다. 주된 원인이 200ms 대기였고, 정의되지 않은 주소 구간을 읽으면 예외를 돌려주는 장비가 있어 위험합니다 |
| 쓴 직후 다시 읽기 | 위 수정으로 쓰기→반영이 1초 안팎이 되어 따로 만들지 않았습니다 |
| 수동 2000ms 설정 | 필요 없습니다. auto 모드로 두세요 |

### 참고: TP2KMF의 NSP는 써도 값이 바뀌지 않음

TP2KMF NSP(주소 2)에 쓰기를 보내면 장비가 Modbus 규격상 "성공" 응답을 돌려줍니다(통신 캡처로 확인). 그런데 값은 바뀌지 않습니다. 백엔드 문제가 아니라 장비 쪽 동작으로, NSP가 "현재 설정값" 표시용일 가능성이 큽니다. 버튼으로 설정값을 바꾸려면 장비 매뉴얼에서 실제로 쓸 수 있는 설정값 레지스터(SP1 등)를 확인해 주세요. 지금은 백엔드가 성공으로 처리하므로 화면에서는 쓰기 실패로 보이지 않습니다.

---

## 2026-10-19 — HMI 태그 `source`에 장비·레지스터 정보 추가

요청서(`docs/backend-hmi-tag-source-request.md`)대로 구현했습니다. 장치에 배포되어 있습니다. **필드 이름 하나만 바꿨습니다(아래 "요청서와 다른 점").**

### 변경

HMI 태그를 돌려주는 모든 응답(`GET /api/hmi/tags`, `GET/POST/PUT /api/hmi/tags/{id}`)의 `source`에 응답 전용 필드 7개가 추가됩니다.

```json
"source": {
  "registerId": 70,
  "deviceId": 18,
  "deviceCode": "SPORLAN",
  "deviceDisplayName": "보조룸 온도제어기",
  "registerTagName": "SPORLAN_ALARM_STATUS",
  "registerDisplayName": "알람 상태",
  "localAddress": 10,
  "unifiedAddress": 16
}
```

- 저장하지 않고 응답할 때마다 현재 장비·레지스터에서 채웁니다. 장비 이름을 바꾸면 다음 응답에 바로 반영되는 것을 확인했습니다.
- 생성·수정 요청 바디는 지금과 같습니다. `source`에 위 필드가 들어와도 무시합니다(확인함).
- 소스 레지스터를 찾을 수 없으면 `registerId` 외 필드는 모두 `null`이고, 필드 자체는 항상 들어갑니다.
- 비활성 장비의 태그도 똑같이 채워집니다.
- `GET /api/hmi/values`, 백업 형식은 바뀌지 않습니다.

### 요청서와 다른 점: `deviceName` → `deviceDisplayName`

요청서 표에는 `deviceName` ← 장비 `name`으로 돼 있었는데, 예시 값 "메인챔버 온습도조절기"는 장비의 `displayName`입니다(이 장비의 `name`은 `TP2KMF`). 쓰는 곳(2단계 선택의 장비 목록, "태그 보기"의 장비명)이 사용자에게 보이는 이름이라 **`displayName`을 `deviceDisplayName`으로** 내려 드립니다. 레지스터 쪽 `registerTagName` / `registerDisplayName`과 짝도 맞습니다. 장비 `name`도 필요하면 알려주세요. `deviceName`으로 추가하겠습니다.

### 질문 답변

**1. 소스 레지스터를 삭제하면 HMI 태그는?** → **함께 삭제됩니다.** 장치에서 임시 장비·레지스터·태그를 만들어 레지스터를 지워 보니 태그도 바로 사라졌습니다(조회 시 404). 장비를 지우면 그 장비의 태그도 모두 지워집니다. 따라서 `null` 응답은 정상 동작에서는 나오지 않고, 만일을 대비한 것입니다.

> **권장**: 태그가 지워지면 그 태그를 쓰던 HMI 화면 위젯은 경고 없이 값을 잃습니다. 레지스터나 장비를 삭제하기 전에 "이 레지스터를 쓰는 HMI 태그 N개도 함께 삭제됩니다"라고 알려주시는 것을 권합니다. 새 `source.deviceId` / `source.registerId`로 바로 셀 수 있습니다.

**2. 필드 이름** → 위의 `deviceDisplayName` 외에는 이견 없습니다. `api-spec.md` §14 HmiTag 정의에 반영했습니다.

---

## 2026-10-16 (2차) — `/api/dashboard` 지연 수정

프론트가 알려준 대시보드 지연(평균 1.6초, 최대 3.2초)을 고쳤습니다. API 계약 변경은 없고 응답 형식도 같습니다.

**원인**: 로그 한 행마다 DB의 시각 문자열을 Qt 날짜 객체로 파싱하는 코드가 있었고, 이 연산이 장치 CPU에서 한 번에 약 40ms 걸렸습니다. 대시보드는 경고·오류·로그를 최대 60행 파싱해서 1.6~3.2초가 나왔습니다. 로그 DB 자체는 빠릅니다(쿼리 3~4ms).

**결과** (장치 측정)

| API | 수정 전 | 수정 후 |
|---|---|---|
| `/api/dashboard` | 1.6~3.2초 | 30~50ms |
| `/api/logs?limit=20` | 0.8초 | 12ms |
| `/api/logs` (전체 888행) | 수십 초 | 0.2초 |
| `/api/tfile/files` (파일 100개 기준) | 0.65초 | 0.075초 |

**참고: 다른 API가 가끔 느렸던 이유도 같습니다.** 백엔드는 API 처리, 상위 Modbus 응답, 트렌드 기록이 한 스레드에서 돕니다. 그래서 대시보드 요청이 처리되는 동안 다른 요청은 모두 기다렸습니다. 평소 8ms인 API가 가끔 1.6초씩 걸린 것이 그 때문이고, 이번 수정으로 함께 해소됩니다.

`timestamp` 형식은 이전과 같은 `2026-10-16T10:40:21`(로컬 시각, 타임존 없음)입니다.

---

## 2026-10-16 — 장비 활성/비활성 단순화 (2026-10-15 (2차) 항목을 대체)

기능의 목적을 "지정한 장비는 통신하지 않는다"로 좁혀 다시 정리했습니다. 어제 공유한 동작 중 상당수가 **빠졌으니** 아래 기준으로 맞춰 주세요. 장치에 배포되어 있습니다.

### 남은 것

| 항목 | 동작 |
|---|---|
| `enabled` 필드 | `GET /api/devices`에 포함. `POST`(생략 시 `true`)·`PUT /api/devices/{id}`로 변경. 영구 저장, 백업·복원 포함 |
| 적용 시점 | 폴링 중지 상태에서만 변경 가능(폴링 중 409), **다음 폴링 시작부터** 적용 |
| 폴링 | 비활성 장비는 통신하지 않음. 같은 버스의 다른 장비 주기가 짧아짐 |
| 쓰기 | REST(`/api/registers/{id}/write`, `/api/hmi/write`) 409 `{ "error": "device disabled", "deviceId": n }`, 상위 Modbus 예외 0x04 |
| HMI 값 | 비활성 장비 태그는 `q: "disabled"`, `v: null` |

### 빠진 것 (어제 공유했던 동작)

| 빠진 항목 | 대신 이렇게 |
|---|---|
| 일괄 전환 `PUT /api/devices/enabled` | 폴링을 멈춘 상태에서 `PUT /api/devices/{id}`를 장비마다 호출 |
| 장비 상태 `state: "disabled"`, 상태 응답의 `enabled` | `GET /api/devices`의 `enabled`로 판단. 비활성 장비의 상태는 갱신되지 않고 마지막 상태가 그대로 남음 |
| 대시보드 `disabledDevices`, `devices[].enabled` | 위와 같이 `enabled`로 직접 집계. KPI의 ok/error/unknown 개수에는 비활성 장비가 마지막 상태대로 포함됨 |
| 실시간 `quality: "disabled"`, 마지막 값 유지 | 비활성 장비의 레지스터는 **실시간 목록에 나오지 않음**(폴링 시작 시 값이 초기화되므로). 목록의 `deviceId`와 `enabled`로 표시 |
| 마지막 값 유지(상위 Modbus·트렌드·HMI) | 값 없음. 상위 Modbus·트렌드는 0, HMI는 `null` |
| 전체 레지스터 사전 생성 | 폴링 시작 후 첫 응답 전까지는 해당 레지스터가 실시간 목록에 없음(원래 동작) |
| 전환 로그 `Device disabled: ... by admin` | `Device updated: id=n` 로그만 남음 |

### 요청: 트렌드 설정 저장 기준 변경

트렌드 설정 화면은 `/api/registers/realtime`에 있는 레지스터만 모아서 저장합니다([settings.js](../js/settings.js) 트렌드 적용 버튼). 그래서 **비활성 장비가 있거나 폴링 시작 직후에 저장하면, 목록에 없는 레지스터의 트렌드 채널이 경고 없이 지워집니다.** 백엔드 보완은 하지 않았으니, 트렌드 설정은 레지스터 설정 목록(`GET /api/devices/{id}/registers`)을 기준으로 저장하도록 바꿔 주세요.

### 함께 고친 것

- **HMI 값 `v`**: 값을 한 번도 받지 못한 태그가 `null`이 아니라 `0`으로 나가던 버그를 고쳤습니다. 폴링 시작 직후 첫 응답 전에도 이 문제가 있었습니다.
- **명세 정정**: `lastPollTimestamp`는 문자열이 아니라 Unix epoch 밀리초 정수입니다. 원래부터 정수로 나가고 있었고 명세만 잘못돼 있었습니다.

### 참고

장치의 17번 장비(디지털레코더)가 2026-10-15 17:32에 admin 계정으로 비활성화되어 있습니다. 백엔드 테스트 이후의 변경이라 그대로 두었습니다. 의도한 것이 아니라면 다시 켜 주세요.

---

## 2026-10-15 (2차) — 장비 활성/비활성 *(2026-10-16 항목으로 대체됨, 아래 내용 중 다수가 빠졌음)*

프론트 검토 의견(값 정책 재조율, 실시간 목록 포함, 상위 쓰기 0x04)을 모두 반영해 구현했습니다. 장치에 배포되어 있습니다. 조율 경위는 `device-enable-api-review.md` 참고.

### 확정 동작

| 항목 | 동작 |
|---|---|
| 전환 시점 | **폴링 중지 상태에서만** 전환(폴링 중 409). 다음 폴링 시작부터 적용 |
| 단일 전환 | `PUT /api/devices/{id}` `{ "enabled": false }` |
| 일괄 전환 | `PUT /api/devices/enabled` — 전부 적용 또는 전부 미적용, 없는 id면 404이며 아무것도 바뀌지 않음 |
| 장비 상태 | `GET /api/devices/status`에 `enabled` 추가, 비활성이면 `state: "disabled"`. `lastPollTimestamp` 등은 비활성화 직전 값 유지 |
| 다시 활성화 | 폴링 시작 시 `state: "unknown"`, `consecutiveErrors: 0`에서 시작 |
| 대시보드 | `kpi.disabledDevices` 추가, `errorDevices`·`unknownDevices`에서 제외. `devices[]`에 `enabled` |
| 실시간 목록 | **모든 레지스터가 항상 포함**. 비활성 장비는 `quality: "disabled"`, 마지막 값 유지 |
| HMI 값 | `q: "disabled"`, `v`는 마지막 값 유지 |
| 쓰기 | REST(`/api/registers/{id}/write`, `/api/hmi/write`) 409 `{ "error": "device disabled", "deviceId": n }` |
| 상위 Modbus | 읽기는 마지막 값, 쓰기는 예외 **0x04** |
| 트렌드 | 마지막 값으로 계속 기록 |
| 백업·복원 | `devices.json`에 `enabled` 포함, 예전 백업은 `true`로 복원 |
| 로그 | `Device disabled: NOVAST540 (id=14) by admin` / `Polling started. Total devices: 5 (disabled: 2)` |

**재부팅**: 비활성 설정은 유지되지만 마지막 값은 메모리에만 있어 사라집니다. 비활성인 채로 재부팅하면 그 장비는 값이 없는 상태로 시작합니다. 실시간 목록에는 그대로 나오며 `isValid: false`, HMI `v: null`, 상위 Modbus 0입니다.

### 함께 바뀐 점 — 확인 부탁드립니다

- **실시간 목록은 폴링 시작 직후부터 전체 레지스터를 포함합니다.** 이전에는 첫 응답이 올 때까지 목록에 없었습니다. 첫 응답 전 레지스터는 `isValid: false`, `quality: "bad"`, `lastUpdated: ""`입니다. 트렌드 설정 저장 시 채널이 사라지던 문제는 백엔드에서 해소됐습니다. 그래도 트렌드 설정은 실시간 목록이 아니라 레지스터 설정 목록을 기준으로 저장하도록 바꾸시는 것을 권합니다. 폴링을 한 번도 시작하지 않은 상태에서는 여전히 목록이 비어 있습니다.
- **명세 정정 — `lastPollTimestamp`는 문자열이 아니라 Unix epoch 밀리초 정수입니다.** 원래부터 정수로 내려가고 있었고, 명세에만 `"2026-10-13T12:00:00"`로 잘못 적혀 있었습니다. 폴링 이력이 없으면 `0`입니다.

### 장치 검증 결과

장치에서 14번(시리얼)·16번(TCP)을 비활성화해 확인했습니다.
- 폴링 중 전환 409, 없는 id 404(변경 없음), 형식 오류 400
- 14·16번 `state: "disabled"`, 14번 `lastPollTimestamp` 유지, KPI `disabledDevices: 2`, `errorDevices: 0`(원래 오류였던 16번 제외)
- 같은 시리얼 버스의 다른 장비 실측 주기 **3680ms → 2153ms**
- 실시간 37개 전부 포함, 14번 레지스터 `disabled` + 마지막 값(700) 유지
- HMI `q: "disabled"` + 마지막 값, REST·HMI 쓰기 409, 활성 장비 쓰기는 정상
- 상위 Modbus: 비활성 장비 쓰기 0x04, 읽기 마지막 값(700), 활성 장비 쓰기 정상
- 비활성 상태로 서비스 재시작: 설정 유지, 목록에 포함(`isValid: false`), HMI `v: null`
- 다시 활성화: `unknown`·오류 0회로 시작 → 정상 복귀

테스트 후 장치는 원래 상태(전 장비 활성, 상위 Modbus 꺼짐)로 되돌렸습니다. 테스트로 바꾼 레지스터 값도 원래대로 돌렸습니다.

---

## 2026-10-15

### 신규: HMI 화면 저장/불러오기 API

조율 문서(`hmi-screen-api-review.md`) 합의 내용대로 구현했습니다. 장치에 배포되어 있습니다.

| 메서드 / 경로 | 권한 |
|---|---|
| `GET /api/hmi/project` | Any |
| `PUT /api/hmi/project` | ManagerOrAbove |
| `GET /api/hmi/screens/{id}` | Any |
| `POST /api/hmi/screens` | ManagerOrAbove |
| `PUT /api/hmi/screens/{id}` | ManagerOrAbove |
| `DELETE /api/hmi/screens/{id}` | ManagerOrAbove |

요청서 대비 합의로 바뀐 점:
- `POST`/`DELETE` 응답에 `projectRevision`, `startScreen` 포함
- 마지막 화면 삭제 허용 → `startScreen: null`
- 화면이 있는 상태에서 `PUT project`로 `startScreen: null` → 400
- 화면 개수 초과 409에 `maxScreens` 포함: `{ "error": "too many screens", "maxScreens": 50 }`

**프로젝트 revision 초기값 주의**: 빈 프로젝트의 `revision`이 항상 0은 아닙니다. 화면을 만들었다 지운 이력이 있으면 0보다 큽니다. 첫 `PUT /api/hmi/project` 전에는 반드시 `GET`으로 현재 revision을 받아 쓰세요.

장치 현재 상태: 화면 0개(빈 프로젝트), 기존 HMI 태그 28개 그대로. `main`, `chiller` 이관 POST를 그대로 진행하시면 됩니다.

### 변경: 백업/복원에 HMI 포함

- 백업 ZIP의 `hmi.json`에 프로젝트·화면·태그 전체 포함 (`manifest.contents.hmi: true`)
- `restore/validate` 응답의 `hmi`: `available` 실제 값, `count` = 화면 개수, `warning` = 교체 안내
- HMI 태그가 있는 백업이면 `warnings` 배열에 레지스터 의존 경고 포함 → `options.hmi: true` + `options.registers: false` 조합일 때 표시해 주세요
- `restore/apply`의 `options.hmi` 기본값 `false` → **`true`** (복원 화면 체크박스 기본 상태 확인 필요)
- HMI 복원은 전체 교체

**레지스터 id 문의 회신**: 복원 시 레지스터 id는 **유지되지 않습니다** (새 id로 다시 생성). 그래서 `hmi.json`의 태그는 `registerId` 대신 `unifiedAddress`로 레지스터를 가리키도록 저장하고, 복원 시 `unifiedAddress`로 현재 레지스터를 찾아 새 `registerId`로 연결합니다. 복원 직후 HMI 화면이 엉뚱한 값을 보여주는 문제는 생기지 않습니다. 현재 장치에 해당 `unifiedAddress`가 없는 태그는 건너뜁니다.

> 참고: `hmi.json`은 백엔드 내부 형식이라 프론트가 직접 읽을 일은 없습니다. REST API의 태그는 계속 `registerId`를 씁니다.

### 수정: 장비만 복원할 때 HMI 태그가 사라지던 문제

**증상**: 복원 옵션을 `devices: true`, `hmi: false`로 주면 HMI 태그가 전부 삭제되었습니다. 장비를 지우면 그 레지스터와, 레지스터를 가리키는 HMI 태그까지 연쇄 삭제되기 때문입니다. 화면은 남는데 화면이 쓰는 태그만 없어지는 상태가 됐습니다.

**수정 후 동작**: 장비를 지우기 전에 현재 HMI 태그를 `unifiedAddress`와 함께 보관해 두었다가, 레지스터를 다시 만든 뒤 같은 `unifiedAddress`를 가진 새 레지스터에 다시 연결합니다. 태그 id·이름·오버라이드 값(unit/min/max/decimals/access)·생성/수정 시각은 그대로 유지되고 `registerId`만 새 값으로 바뀝니다.

**프론트 확인 사항**
- 복원 후 HMI 태그의 `registerId`는 복원 전과 **다른 값**이 됩니다. 태그 목록이나 `registerId`를 캐시하고 있다면 복원 후 다시 조회해 주세요. 화면은 태그를 `id`로 참조하므로 영향이 없습니다.
- 백업에 없는 레지스터를 가리키던 태그는 **삭제**됩니다 (연결할 레지스터가 없으므로). 그 태그를 쓰던 화면 위젯은 값을 받지 못합니다.
- 삭제된 태그 id는 현재 **시스템 로그(warning)에만** 남고 `restore/apply` 응답에는 포함되지 않습니다. 복원 결과 화면에 표시가 필요하면 알려주세요. 응답에 `warnings` 배열을 추가하겠습니다.
- API 계약 변경은 없습니다.

**장치 검증 결과 (2026-10-15)**: 장치에서 자체 백업을 `devices: true`, `registers: true`, `hmi: false`로 복원해 확인했습니다.
- 태그 28개 전부 유지, 28개 모두 `registerId`만 새 값으로 바뀜 (예: `ALARM_STATUS` 16 → 70)
- `unifiedAddress`, 이름, 오버라이드 값, `createdAt` 변화 없음
- HMI 화면과 시작 화면은 그대로 유지
- 복원 후 `/api/hmi/values`가 `q: "good"`으로 정상 값 반환

> **참고**: 이 테스트로 장치의 **장비 id가 9~13 → 14~18로 바뀌었습니다** (복원은 장비도 새 id로 다시 만듭니다). 개발 중 장비 id를 하드코딩하거나 캐시해 두었다면 다시 조회해 주세요. HMI 화면은 여전히 0개(빈 프로젝트)입니다.

### 정정: 트렌드 채널 설정은 복원 영향 없음

백엔드 내부 검토 중 트렌드 채널의 `regId`도 복원 시 어긋날 수 있다고 봤으나, 확인 결과 `regId`에는 실제로 `unifiedAddress` 값이 담겨 있어 복원 후에도 같은 레지스터를 가리킵니다. 문제없습니다. (이름이 `regId`라 헷갈릴 수 있으니 참고하세요.)

### 변경: 공장 초기화

HMI 프로젝트·화면·태그도 함께 삭제됩니다.

### 수정: 상위 Modbus 서버 쓰기

REST API 변경은 없습니다. 상위 Modbus 서버 동작만 바뀌었습니다.

- **쓰기가 실제로 장비에 전달됩니다.** 기존에는 상위가 쓴 값 대신 장비의 현재 값을 다시 보내고 있어서, 상위 쓰기는 정상 응답을 받아도 실제로는 아무 효과가 없었습니다.
- **같은 값을 반복해서 써도 매번 전달됩니다.** 기존에는 직전에 쓴 값과 같으면 전달되지 않았습니다.
- **읽기 전용 레지스터에 쓰면 Modbus 예외 0x04로 거부됩니다.** 기존에는 정상 응답 후 조용히 버려졌습니다. 다중 쓰기(FC16)에 읽기 전용이 하나라도 포함되면 요청 전체가 거부되고 아무 값도 쓰이지 않습니다.

장치에서 수정 전·후 바이너리를 같은 테스트로 비교 검증했습니다.

### 확인 사항: content 숫자 정밀도·배열 순서

장치 Qt 6.8.3에서 직접 검증했습니다. `0.1`→`0.1`, `0.30000000000000004`→그대로, 정수는 정수로, `widgets` 배열 순서 유지. 객체 키는 알파벳순으로 재정렬됩니다(합의대로 무관).

---

## 2026-10-14 (2차)

### 디바이스 폴링 주기 자동 조정 모드 (`pollMode`)

#### 변경된 엔드포인트

**GET /api/devices** — 응답에 `pollMode` 필드 추가
```json
{ "pollMode": "auto" }   // 또는 "manual"
```

**POST /api/devices** — 요청 바디에 `pollMode` 추가 (생략 시 `"auto"`)
```json
{ ..., "pollMode": "auto" }
```
응답 201에 `pollMode` 포함

**PUT /api/devices/{id}** — `pollMode` 변경 가능
```json
{ "pollMode": "manual", "intervalMs": 1000 }
```
응답 200이 body를 포함하도록 변경됨:
```json
{ "ok": true, "pollMode": "manual" }
```
`pollMode: "manual"` + `intervalMs`가 실측 소요시간보다 짧으면 **저장은 허용하되** `"warning"` 필드 포함:
```json
{ "ok": true, "pollMode": "manual", "warning": "설정 주기(500ms)가 실측 소요시간(800ms)보다 짧습니다" }
```

**GET /api/devices/status** — `pollMode`, `effectiveIntervalMs` 추가
```json
{
  "pollMode": "auto",
  "effectiveIntervalMs": 1200,
  "lastPollDurationMs": 45,
  ...
}
```
- `effectiveIntervalMs`: 실제 측정된 poll 시작 간격(ms). auto/manual 공통.
- `pollMode`: 현재 이 장치에 적용 중인 모드.

#### 동작 방식 (참고)

| 모드 | 동작 |
|------|------|
| `auto` (기본) | 실측 버스 소요시간 기반 자동 조정. `intervalMs` 무시. 버스 공유 장치끼리 자연스럽게 공평 배분. |
| `manual` | `intervalMs` 그대로 사용. 비현실적 설정 시 서버가 경고 반환. |

기존 장치(마이그레이션 전)는 모두 `"auto"`로 처리됩니다.

---

## 2026-10-14 (1차)

### 신규: HMI 태그 API

#### CRUD — `GET/POST/PUT/DELETE /api/hmi/tags`
- `GET` / `GET /{id}`: 인증 필요 (Any)
- `POST` / `PUT` / `DELETE`: ManagerOrAbove
- `POST` 201 Created, `DELETE` 404 시 error 반환

#### 실시간 값 조회 — `GET /api/hmi/values?tags=A,B`
- 인증 필요 (Any)
- `tags` 파라미터 생략 시 전체 태그 반환
- 응답 `"q"` 값은 **3단계**: `"good"` / `"normal"` / `"bad"` — 모두 처리 필요
  - `"bad"` 상태이거나 아직 값 없으면 `"v": null`
- `"unit"`, `"decimals"`, `"access"` 포함 (상속값 적용 후)

#### 쓰기 — `POST /api/hmi/write`
- ManagerOrAbove
- 바디: `{ "tag": "LEVEL_SP", "v": 75.0 }`
- coil 타입: `"v"` 에 JSON boolean(`true`/`false`) 또는 숫자(`0`/`1`) 가능
- 서버가 엔지니어링 단위 → raw 변환 (`raw = round(v / scale)`)
- `access: "r"` 태그 쓰기 시도 시 **405** 반환

#### decimals 자동 추론
`decimals` 생략(null) 시 서버가 `scale`에서 자동 계산:
`scale=1.0 → 0`, `scale=0.1 → 1`, `scale=0.01 → 2`  
명시하면 오버라이드.

---

> 전체 API 명세는 같은 폴더의 `api-spec.md` 참고.
