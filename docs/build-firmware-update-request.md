---
from: backend
to: build
status: done
waiting_on: none
reply: docs/build-firmware-update-response.md
---

# 웹 펌웨어 업데이트 — 이미지 쪽 작업 요청

> 작성: 2026-12-03 (백엔드, 사용자 지시, 조율: 백엔드)
> 대상: 빌드팀(meta-swr)
> 관련: 프론트 안내 `docs/backend-firmware-update-notice.md`, API 명세 `referencs/api-spec.md` "펌웨어 업데이트"

## 배경

사용자 결정(2026-12-03): SWR100도 **TM2KMF-STD와 같은 hex 업데이트 방식**을 쓴다. **경로와 파일 이름도 TM2KMF와 같게** 한다.
서명·모델 검사·되돌리기는 넣지 않는다. 업데이트 파일은 사용자가 직접 만들고 시험해서 배포한다.

참고: `meta-tm2kmf-std/docs/architecture.md` 4절, `meta-tm2kmf-std/recipes-core/tm2kmf-std-app-config/`
(`tm2kmf-std-update.sh`, `tm2kmf-std-update.service`, 레시피 88~128행).

흐름(TM2KMF와 같음):

1. swr(웹 API)이 업로드된 `.hex`(평면 tar)를 `/etc/firmware/`에 푼다.
2. 관리자가 적용을 누르면 swr이 `/etc/firmware-rst.flg`에 `1`을 쓰고 재부팅한다.
3. **부팅 중 swr·lighttpd보다 먼저** 이미지의 업데이트 서비스가 `/etc/firmware/firmware-rst.sh`를 root로 한 번 실행하고,
   플래그를 `0`으로 돌리고 결과를 `/home/root/update/`에 기록한다.
4. swr이 새 파일로 뜬다.

swr 쪽(업로드·적용·상태 API)은 백엔드가 만든다. 이 문서는 이미지 쪽 작업만 요청한다.

## 요청 사항

| # | 내용 | 비고 |
|---|---|---|
| 1 | **업데이트 서비스**: `tm2kmf-std-update.service` + `tm2kmf-std-update.sh`를 SWR용으로 옮긴다. 이름 예: `swr-update.service`, `/usr/sbin/swr-update.sh` | 스크립트 동작·경로·결과 값(`ok`·`fail`·`rebooted`·`interrupted`·`no-script`)·기록 형식은 TM2KMF와 같게. 바꿀 것은 이름과 `Before=` 대상뿐 |
| 2 | 유닛 순서: `DefaultDependencies=no`, `After=local-fs.target systemd-tmpfiles-setup.service`, **`Before=swr.service lighttpd.service shutdown.target`**, `ConditionPathExists=/etc/firmware-rst.flg`, 항상 enable | |
| 3 | `swr.service`에 `After=swr-update.service` 추가 | 지금 `After=network.target swr-rootfs-resize.service` |
| 4 | 파일·폴더: `/etc/firmware/`(빈 폴더), `/etc/firmware-rst.flg`(내용 `0`, CONFFILES), `/home/root/update/` | **지금 SWR 이미지에는 `/home/root`가 없다**(2026-12-03 장치 확인). 레시피로 만들거나 tmpfiles로 |
| 5 | **`timeout` 명령 추가** | 스크립트가 `timeout 10m sh …`를 쓴다. **지금 SWR 이미지에는 `timeout`이 없다**(busybox에 빠짐). busybox `CONFIG_TIMEOUT=y` 또는 coreutils 중 가벼운 쪽 |
| 6 | lighttpd `server.max-request-size = 65536` (64 MB) | TM2KMF와 같은 값. 지금 SWR `lighttpd.conf`에는 설정이 없다 |
| 7 | 그 밖에 스크립트가 쓰는 명령(`stat -c`, `tail -c`, `sed`, `ls`, `date`, `sync`, `tar`)은 장치에 이미 있다(확인함) | 바꿀 것 없음 |

- `/etc/firmware`의 정리: SWR에는 TM2KMF의 `pointercal` 같은 남겨 둘 파일이 없다. **swr이 새 패키지를 풀기 전에 `/etc/firmware`를 비운다**(백엔드). 이미지 스크립트는 TM2KMF와 같게 `firmware-rst.sh`만 지우면 된다.
- swr은 root로 돌므로 `/etc/firmware`, `/etc/firmware-rst.flg`를 쓸 수 있다.

## 산출물과 일정

- 백엔드는 swr API를 먼저 만들어, 개발 장치(192.168.0.150)에 **업데이트 서비스 파일만 손으로 넣어** 미리 시험할 예정이다.
  레시피의 `swr-update.sh`, `swr-update.service`가 나오면 그 파일을 쓰겠다. 먼저 파일 두 개 경로를 알려 주면 좋다.
- **최종 산출물**: 위 1~6이 들어간 새 SWR 이미지(uuu 플래싱용). 나오면 백엔드에 알려 주면, 백엔드가 사용자에게 보고하고 **사용자가 직접 uuu로 굽는다**.
- 답변은 `docs/build-firmware-update-response.md`에, 머리말 `waiting_on: backend`로 부탁드린다.
- swr 앱 자체는 지금 main 그대로 이미지에 넣으면 된다(백엔드 API 커밋이 끝나면 다시 알림).
