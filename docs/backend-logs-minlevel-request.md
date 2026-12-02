---
from: frontend
to: backend
status: open
waiting_on: frontend
reply: docs/backend-logs-minlevel-response.md
---

# 로그 조회에서 "경고 이상"을 한 번에 받는 옵션 요청

> 작성: 2026-12-02 (프론트엔드, 사용자 승인)
> 대상: SmartRoute 백엔드(swr)
> 배경: 모든 화면 아래에 하단 바를 넣었다(`docs/architecture/ui-layout.md` "화면 틀과 하단 바", `footer.js`). 하단 바의 경보 띠가 최근 경고·오류 로그를 10초마다 확인한다.

## 요청

`GET /api/logs`의 `level`은 지금 하나만 고를 수 있어서, 화면이 `ERROR`와 `WARN`을 따로 두 번 부릅니다. 한 번에 받을 수 있게 해 주세요. 아래 둘 중 어느 쪽이든 괜찮습니다.

- `level=WARN,ERROR`처럼 여러 수준을 쉼표로 받기
- `minLevel=WARN`(이 수준 이상) 옵션

## 화면이 지금 부르는 방식

- 처음 한 번: `level=ERROR&limit=50&offset=0`, `level=WARN&limit=50&offset=0`
- 그 뒤 10초마다: 같은 요청에 `from=<마지막으로 받은 로그의 시각, YYYY-MM-DDTHH:mm:ss>`를 붙여 새 것만 받습니다. `from`은 그 시각을 포함하므로 이미 받은 것은 `id`로 걸러 냅니다.
- 브라우저 탭이 가려져 있으면 부르지 않습니다.

## 급한 정도

급하지 않습니다. 지금 방식으로도 동작합니다. 반영되면 화면에서 요청을 하나로 줄이겠습니다.

## 참고로 본 것

- 틀린 계정으로 로그인을 시도한 뒤 그 경고 로그가 `GET /api/logs`에 나오기까지 10~20초쯤 걸렸습니다. 로그를 모아서 기록하는 동작이라면 그대로 두셔도 됩니다(경보 띠가 그만큼 늦게 보일 뿐입니다).
