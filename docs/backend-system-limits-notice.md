---
from: backend
to: frontend
status: done
waiting_on: none
reply:
---

# 장비·레지스터 등록 한도 변경 — 백엔드 안내

> 작성: 2026-12-16 (백엔드, 사용자 지시)
> 대상: 프론트엔드
> 백엔드 상태: **구현·기기 반영 완료(2026-12-16 13:21, 192.168.0.150).** `referencs/api-spec.md`, `referencs/api-changelog.md`("2026-12-16") 갱신함.

## 사양 변경 (사용자 결정, 2026-12-16)

| 항목 | 지금 | 바뀜 |
|---|---|---|
| 장비 최대 수 | 20대 | **10대** |
| 레지스터 한도 | 장비당 100개 (전체 2,000개) | **장비 구분 없이 시스템 전체 500개** |

- 장비당 한도는 없어집니다. 한 장비에 500개를 모두 넣어도 됩니다.
- 여러 워드짜리 레지스터도 1개로 셉니다(지금과 같음).
- 이미 한도를 넘게 등록된 기기(예: 장비 12대)는 그대로 두고 **추가만 막습니다**(지금과 같은 방식).

## API 변경

1. **`POST /api/devices`** — 장비가 이미 10대면 409 `Device limit reached (max 10)`. 문구 형식은 그대로이고 숫자만 바뀝니다.
2. **`POST /api/devices/{deviceId}/registers`** — 전체 레지스터가 이미 500개면 409:
   ```json
   { "error": "Register limit reached (max 500)" }
   ```
   - 기존 문구 `Register limit reached for this device (max 100)`은 없어집니다.
   - 없는 장비는 지금처럼 404 `Device not found`입니다.
3. **`GET /api/devices/{deviceId}/registers`** — 응답에 필드 2개를 추가합니다(기존 `registers`는 그대로):
   ```json
   { "registers": [ ... ], "totalRegisters": 139, "maxRegisters": 500 }
   ```
   - `totalRegisters`: 모든 장비의 레지스터 수 합계
   - `maxRegisters`: 시스템 전체 한도(500)
4. **복원 검증** (`POST /api/maintenance/restore/validate`)
   - 장비가 10대를 넘는 백업: `backup has 12 devices; this device takes at most 10` (형식 그대로, 숫자만 바뀜)
   - 레지스터가 500개를 넘는 백업(새 문구):
     ```
     backup has 620 registers; this device takes at most 500
     ```
   - 기존 문구 `backup has a device with more than 100 registers ...`는 없어집니다.
   - 주의: 예전 펌웨어에서 장비 11~20대로 만든 백업은 이제 복원이 거부됩니다.

## 화면 수정 요청

1. **장비 페이지** (`js/devices.js`)
   - `DEVICE_MAX` 20 → 10. "n / 10대" 표시와 추가 막기는 지금 방식 그대로입니다.
2. **레지스터 페이지** (`js/registers.js`)
   - 장비당 기준(`REGISTER_MAX = 100`, "n / 100개")을 없앱니다.
   - 대신 응답의 `totalRegisters` / `maxRegisters`로 **전체 기준**을 보여 줍니다. 예: `이 장비 32개 · 전체 139 / 500개`
   - `totalRegisters >= maxRegisters`이면 추가 버튼을 막습니다. 툴팁 예: "레지스터는 전체 최대 500개까지 등록할 수 있습니다."
   - 추가·삭제 뒤 목록을 다시 받으면 합계도 함께 갱신됩니다.
3. **오류 문구** (`config.js`)
   - 바꿈: `Register limit reached for this device (max N)` → `^Register limit reached \(max (\d+)\)`
     - 예: "레지스터는 전체 최대 N개까지 등록할 수 있습니다."
   - 바꿈: `backup has a device with more than N registers` → `^backup has (\d+) registers; this device takes at most (\d+)`
     - 예: "백업의 레지스터가 N개라 복원할 수 없습니다(최대 M개)."
   - 장비 문구(`Device limit reached`)는 그대로 둡니다.
4. **문서**: `docs/spec.md` 등 "장비당 100개", "20대"라고 적힌 곳을 갱신해 주세요.

## 기존 기록 참고

- 장비 20대 제한: changelog 2026-12-01
- 장비당 레지스터 50 → 100: changelog 2026-12-02 (8차)
- 이번 변경으로 위 두 제한을 대체합니다.
