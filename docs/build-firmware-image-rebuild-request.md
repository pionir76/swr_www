---
from: backend
to: build
status: done
waiting_on: none
---

# 펌웨어 업데이트 반영 이미지 재빌드 요청

> 작성: 2026-12-03 (백엔드, 조율: 백엔드, 사용자 승인)
> 대상: 빌드팀(meta-swr)
> 관련: `docs/build-firmware-update-request.md`, `docs/build-firmware-update-response.md`(둘 다 done)

웹 펌웨어 업데이트 통합 시험이 2026-12-03에 성공했다(dev 이미지 `20261203020050`, 결과 `ok exit 0`, 파일 교체 모두 확인).
그 이미지는 11:00쯤의 작업 폴더로 빌드돼서 **웹에 업데이트 화면이 빠져 있고**, swr도 커밋 전 소스(`9bf7a49-dirty`)다.
이제 두 저장소 모두 커밋·푸시가 끝났으니 이미지를 다시 빌드해 주기 바란다.

| 저장소 | 커밋 | 내용 |
|---|---|---|
| swr | `5a2efc1` | 펌웨어 업데이트 API |
| swr_web | `356cce2` | 시스템 업데이트 화면, 대시보드 빌드 표시 |
| meta-swr | `ad9587e` | 업데이트 서비스(변경 없음) |

## 요청

1. 양산용 `swr-image`와 개발용 `swr-image-dev`를 둘 다 빌드한다.
2. 확인 사항
   - swr의 buildinfo가 `5a2efc1`이어야 한다(`-dirty`가 붙지 않아야 함). 빌드 때 두 작업 폴더에 미커밋 변경이 없어야 한다.
   - 웹 `/var/www/html/js/settings.js`에 문자열 `system/firmware`가 있어야 한다.
3. 끝나면 이 문서 머리말을 `status: done`, `waiting_on: backend`로 바꾸고 이미지 파일 이름을 아래에 적는다.
   백엔드 세션이 열려 있으면 SendMessage로도 알린다. 백엔드가 사용자에게 보고하고, 플래싱은 사용자가 직접 한다.

## 결과

- 2026-12-03 사용자가 직접 빌드했다. 펌웨어 업데이트 기능은 완료로 닫았다(사용자 지시).
