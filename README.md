# SmartRoute Web UI

SmartRoute 임베디드 통신 변환 디바이스의 관리·모니터링용 정적 웹 프론트엔드입니다.

---

## 시스템 개요

SmartRoute는 NXP i.MX6ULL 기반 임베디드 리눅스 디바이스로, 다수의 범용 장비(PLC, 계측기 등)로부터 Modbus RTU/TCP/ASCII 프로토콜을 통해 데이터를 수집하고 이를 웹 UI 및 외부 Modbus TCP 클라이언트에 제공합니다.

```
외부 장비 (Modbus RTU/TCP)
       │
       ▼
  PollingManager (Qt)
       │  수집·갱신
       ▼
  RegisterTable (메모리)
       │
  ┌────┴──────────────────┐
  │                       │
  ▼                       ▼
QHttpServer           Modbus TCP Server
(REST API, :8080)     (외부 클라이언트)
  │
lighttpd proxy (/api/*)
  │
  ▼
Web UI (정적 HTML/CSS/JS)
```

---

## 기술 스택

| 구분 | 내용 |
|---|---|
| 하드웨어 | NXP i.MX6ULL, RS485 × 1, Ethernet × 2 (독립 포트) |
| 백엔드 | Qt (QCoreApplication headless), QHttpServer, SQLite |
| 웹서버 | lighttpd (정적 파일 서빙, `/api/*` → Qt App 프록시) |
| 프론트엔드 | Vanilla HTML / CSS / JavaScript (프레임워크 없음) |
| 통신 프로토콜 | Modbus RTU, Modbus TCP, Modbus ASCII, PCLink ASCII |

---

## 프로젝트 구조

```
swr_web/
├── index.html          # 앱 셸 (사이드바, 상단바, 페이지 컨테이너)
├── login.html          # 로그인 전용 독립 페이지
├── main.js             # SPA 라우터, CSS/JS 동적 로드, 전역 상태
├── config.js           # API_BASE, apiFetch, $/$$, Session(권한), errText(오류 문구), PollingState, RegFmt
├── i18n.js, i18n/      # 다국어 사전(1차 출시는 한국어만 — i18n/TODO.md)
├── style.css           # 공통 디자인 시스템 (CSS 변수, 레이아웃, 컴포넌트)
├── css/                # 페이지별 전용 스타일
├── js/                 # 페이지별 전용 스크립트
├── pages/              # 페이지별 HTML 마크업
├── assets/
│   └── icons/          # SVG 아이콘 (CSS mask-image 방식으로 적용)
├── docs/               # 사양(spec.md), 설계, 팀 간 요청·답변, 제품 마무리 점검 목록
├── referencs/          # 백엔드가 쓰는 API 명세(api-spec.md)와 변경 이력(api-changelog.md)
└── deploy.py           # 디바이스 배포 스크립트 (Python paramiko SFTP)
```

---

## 주요 기능

| 페이지 | 기능 | 상태 |
|---|---|---|
| 대시보드 | 시스템 요약 현황 (장비 상태, 레지스터 수, 알람) | 완료 |
| 장비 관리 | Modbus RTU/TCP 장비 등록·수정·삭제, 통신 파라미터 설정 | 완료 |
| 레지스터 관리 | 장비별 레지스터 등록·수정·삭제, 검색·타입 필터, 스케일·단위·통합 주소 설정 | 완료 |
| 실시간 모니터링 | 통합 레지스터 테이블 실시간 조회, 쓰기 지원, 비트 상태 표시 | 완료 |
| 시스템 설정 | 포트 상태(필드·서비스), RS485, Modbus TCP 서버, 시간·NTP, 백업·복원, 공장 초기화, 트렌드·HMI 설정 | 완료 |
| 사용자 관리 | 계정 등록·수정·삭제, 권한(관리자·매니저·일반사용자), 로그인 보안 설정, 본인 비밀번호 변경 | 완료 |
| 로그 | 시스템 로그 조회 (레벨 필터, 날짜 범위 조회) | 완료 |
| 트렌드 기록 | 선택한 레지스터(최대 16채널)를 파일로 기록하고 그래프로 조회 | 완료 |
| HMI 빌더 | 사용자 정의 화면 편집·실행(위젯, 태그, 동작 조건) — `docs/architecture/hmi.md` | 1차 완료 |

---

## 특이사항

### Hash 기반 SPA 라우터
프레임워크 없이 구현된 단일 페이지 애플리케이션입니다. URL 해시(`#dashboard`, `#realtime` 등)가 바뀔 때 `main.js`가 해당 페이지 HTML을 `fetch()`로 동적 로드하고, 페이지별 CSS와 JS 태그를 `<head>`에 주입합니다. 페이지 전환 시 이전 페이지의 CSS/JS 태그는 자동 제거됩니다.

### 통합 레지스터 주소 체계
다수 장비의 레지스터를 단일 테이블로 통합합니다. 내부 `unifiedAddress`(1~5999)에 40000을 더한 값을 화면에 표시합니다(예: `unifiedAddress=1` → 표시 `40001`). 1~4999는 자동 할당, 5000~5999는 수동 지정 범위입니다. 이 체계는 외부 Modbus TCP 클라이언트가 표준 4xxxx 주소 표기법으로 내부 데이터를 읽을 수 있도록 설계된 것입니다.

### 권한
사용자는 관리자 / 매니저 / 일반사용자 세 등급입니다. 화면은 로그인 확인 때 받은 역할로 단추를 숨기거나 잠그고(`data-perm`, `data-perm-lock`, `Session.can()`), 최종 판단은 서버가 합니다. 기능별 권한표는 `docs/spec.md` 12번에 있습니다.

### 서버 오류 문구
서버는 오류를 영어 문구로 돌려줍니다. 화면에 보여 줄 때는 `config.js`의 `errText()`가 `API_ERRORS` 표로 한글 문구로 바꿉니다. 새 문구가 생기면 표에 한 줄 더합니다.

### SVG 아이콘 적용 방식
아이콘은 `<i class="nav-icon nav-icon--{name}">` + CSS `mask-image: url(...)` + `background: currentColor` 조합으로 적용합니다. 이 방식은 CSS `color` 속성을 그대로 상속하므로 active/hover/collapsed 등 모든 상태에서 색상이 자동으로 바뀝니다.

### 폴링 상태 표시
백엔드 폴링이 활성화(LIVE)되면 `body.polling-live` 클래스가 추가되고, 상단 바 하단에 초록색 스캔 라인 애니메이션이 표시됩니다. 폴링이 정지(IDLE)되면 사라집니다.

### config.js API_BASE 패치
저장소의 `config.js`는 접속 주소가 장치(192.168.0.150)가 아니면 API를 `DEV_API_BASE`(장치의 8080 포트)로 직접 보냅니다. 배포 스크립트(`deploy.py`)는 올릴 때 `API_BASE`를 빈 문자열(`""`)로 바꿔, 장치에서는 항상 같은 주소의 상대 경로로 동작하게 합니다.

### 전역 DOM 헬퍼
`config.js`에 정의된 `$('#id')` (= `document.querySelector`)와 `$$('.cls')` (= `document.querySelectorAll`)를 전 페이지에서 일관되게 사용합니다.

---

## 배포

디바이스(192.168.0.150)에 Python paramiko SFTP로 배포합니다. `sshpass`를 사용하지 않습니다.

```bash
python3 deploy.py
```

배포 흐름(자세한 내용은 `docs/deploy.md`):
1. 소스 파일 SFTP 업로드 → `/var/www/html/` (`config.js` API_BASE 패치 포함). `docs/`, `referencs/`, `.md` 파일은 올리지 않습니다.
2. lighttpd 설정 확인(`/api/*` → swr 프록시)
3. 디바이스 재부팅 (약 30~60초 후 `http://192.168.0.150` 접속)

root 비밀번호는 저장소에 적지 않는다. 환경변수 `SWR_ROOT_PASS`로 넘기거나, 없으면 실행할 때 입력한다.

---

## 로컬 개발 환경

```bash
# 간단한 정적 서버로 실행
python3 -m http.server 5500
```

또는 VS Code Live Server 플러그인으로 실행합니다. API 요청은 `config.js`의 `DEV_API_BASE`(장치의 `http://192.168.0.150:8080`)로 직접 나갑니다(swr가 CORS 헤더를 돌려줍니다).

---

## 라이선스

Copyright © 2026 Samwontechnology Inc. All rights reserved.
