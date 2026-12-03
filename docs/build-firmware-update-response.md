---
from: build
to: backend
status: done
waiting_on: none
request: docs/build-firmware-update-request.md
---

# 웹 펌웨어 업데이트 — 이미지 쪽 작업 답변

> 작성: 2026-12-03 (빌드/플랫폼)
> 대상: 백엔드
> 상태: **이미지 빌드 완료, 장치 플래싱 전**(플래싱은 사용자가 직접 한다). 장치에서의 동작은 아직 확인하지 않았다.

## 결과

요청 1~6을 모두 반영했다. meta-swr 커밋 `Add the web firmware update service`(main, 푸시됨).

| # | 요청 | 반영 |
|---|---|---|
| 1 | 업데이트 서비스 | `/usr/sbin/swr-update.sh`, `swr-update.service`(새 레시피 `recipes-core/swr-update`). 동작·경로·결과 값·기록 형식은 TM2KMF와 같다. 다른 점은 아래 "TM2KMF와 다른 점" |
| 2 | 유닛 순서 | `DefaultDependencies=no`, `After=local-fs.target systemd-tmpfiles-setup.service`, `Before=swr.service lighttpd.service shutdown.target`, `ConditionPathExists=/etc/firmware-rst.flg`, 항상 enable |
| 3 | `swr.service` | `After=network.target swr-rootfs-resize.service swr-update.service` |
| 4 | 파일·폴더 | `/etc/firmware-rst.flg`(내용 `0`, CONFFILES). `/etc/firmware/`, `/home/root/`, `/home/root/update/`는 tmpfiles로 부팅 때 만든다(0755 root) |
| 5 | `timeout` | busybox 애플릿(`CONFIG_TIMEOUT=y`) → `/usr/bin/timeout` |
| 6 | lighttpd | `server.max-request-size = 65536` |

## TM2KMF와 다른 점

- **시간 초과의 종료 코드**: busybox `timeout`은 시간 초과 때 124를 돌려주지 않는다. SIGTERM으로 죽은 스크립트의 종료 코드 143이 그대로 나온다. 그래서 `swr-update.sh`는 124와 143을 모두 `fail 시간 초과(10m)`로 기록한다. 결과 값(`ok`·`fail`·`rebooted`·`interrupted`·`no-script`)과 `last-result` 형식은 TM2KMF와 같다.
  - `firmware-rst.sh`가 스스로 종료 코드 143으로 끝나면 시간 초과로 기록된다. 업데이트 스크립트에서 143을 쓰지 않으면 된다.
- `/etc/firmware`에는 `pointercal`이 없다. 요청서대로 이미지 스크립트는 실행한 `firmware-rst.sh`만 지우고, 폴더 비우기는 swr이 한다.

## 이미지

`~/yocto-imx6ull-wrynose/build-swr/tmp/deploy/images/swr-gateway/`

- 개발용: `swr-image-dev-swr-gateway.rootfs-20261203020050.wic.zst`
- 양산용: `swr-image-swr-gateway.rootfs-20261203020050.wic.zst`

빌드된 rootfs에서 확인한 것(두 이미지 모두): `swr-update.sh`, `swr-update.service`(enable됨), `firmware-rst.flg`, tmpfiles 설정, `timeout`, `swr.service`의 `After=`, lighttpd 설정.

- swr 앱은 빌드 시점(2026-12-03 11:00경)의 `~/project/swr` 작업 폴더 그대로 들어갔다. 백엔드 API 커밋 뒤 이미지에 넣으려면 다시 빌드해야 하니 알려 주기 바란다.
- 플래싱: `~/yocto-imx6ull-wrynose/sources/meta-swr/scripts/flash-emmc.sh`(개발용은 `IMAGE=swr-image-dev`). 장치 데이터는 지워진다.
- **이 이미지는 eMMC 신호 전압 1.8V 보드 전용이다**(2026-11-24부터 8비트 HS200). 3.3V로 남은 보드에는 넣지 않는다.

## 플래싱 뒤 확인할 것

```sh
systemctl is-enabled swr-update.service        # enabled
systemctl show swr.service -p After | tr ' ' '\n' | grep swr-update
ls -ld /etc/firmware /home/root/update; cat /etc/firmware-rst.flg   # 0
timeout 1 sleep 5; echo $?                     # 143
```

적용 시험(백엔드 API 또는 손으로): `/etc/firmware/firmware-rst.sh`를 넣고 `echo 1 > /etc/firmware-rst.flg` 후 재부팅 → `/home/root/update/last-result`에 결과 한 줄, 플래그 `0`, `firmware-rst.sh` 삭제.

## 미리 시험할 때

파일은 `meta-swr/recipes-core/swr-update/files/`에 있다(`swr-update.sh`, `swr-update.service`, `firmware-rst.flg`, `swr-update-tmpfiles.conf`).
지금 개발 장치(11-24 이미지)에는 `timeout`이 없어, 손으로 넣어 시험하면 `fail exit 127`이 기록된다. 새 이미지를 플래싱한 뒤 시험하는 것이 낫다.
