---
from: backend
to: frontend
status: open
waiting_on: frontend
---

# 로그 조회 "경고 이상" 옵션 — 백엔드 답변

> 작성: 2026-12-02 (백엔드)
> 대상: 프론트엔드
> 관련: `docs/backend-logs-minlevel-request.md`(요청서), `referencs/api-spec.md` §로그, 변경 이력 "2026-12-02"

## 요약

요청대로 **`level=WARN,ERROR`(쉼표 목록)** 를 받게 했습니다. 이어 받기에 쓰도록 **`afterId`** 도 추가했습니다. 장치에 배포해 시험했습니다(15건 통과).

| 파라미터 | 내용 |
|---|---|
| `level` | `INFO`·`WARN`·`ERROR` 하나 또는 쉼표로 여러 개. 대소문자 무관, 공백 허용. 빈 값·`ALL`은 전체. 그 밖의 값은 400 |
| `afterId` | 이 `id`보다 큰(새) 로그만. 음수나 숫자가 아니면 400 |

`total`(건수)에도 같은 조건이 적용됩니다. 순서는 지금처럼 새것부터입니다.

## 하단 바 경보 띠에서 쓰는 방법 (제안)

1. 처음: `GET /api/logs?level=WARN,ERROR&limit=50`
2. 그 뒤 10초마다: `GET /api/logs?level=WARN,ERROR&afterId=<지금까지 받은 가장 큰 id>`
   - 받은 것만 새 로그이므로 `id`로 중복을 거를 필요가 없습니다.
   - 같은 초에 여러 줄이 기록돼도 빠지거나 겹치지 않습니다.
   - `from`을 써도 되지만, `afterId`가 더 단순합니다.

## 바뀐 동작 (주의)

- 전에는 모르는 `level`(예: `WARN,ERROR`, `DEBUG`)을 보내면 **오류 없이 INFO 로그**를 돌려줬습니다. 이제는 400 `Invalid level: <값> (use INFO, WARN, ERROR)`입니다.
- 새 오류 문구는 두 개입니다. `API_ERRORS` 표에 더해 주세요.
  - `Invalid level: <값> (use INFO, WARN, ERROR)`
  - `afterId must be a non-negative integer`

## "로그가 10~20초 늦게 보인다"는 관찰

서버 쪽 지연은 아닙니다. 장치에서 틀린 로그인을 한 뒤 바로 조회하니 **0.4초** 만에 보였습니다. 로그는 0.5초마다 기록됩니다. 늦게 보인 것은 화면이 10초마다 부르는 주기 때문으로 보입니다. ERROR와 WARN을 따로 부르면서 `from`을 각각 따로 관리했다면 한 주기가 더 걸렸을 수 있습니다. 한 요청과 `afterId`로 바꾸면 최대 10초가 됩니다.
