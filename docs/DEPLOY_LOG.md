# WebPoB 生产上线与回滚索引（Deploy & Rollback Index）

本文件为**索引页**，每次发布（`PROD_DEPLOY` / `PREVIEW_DEPLOY`）与回滚（`ROLLBACK` / `AUTO_ROLLBACK`）的完整详情均保存在 `docs/deploys/` 下的独立 Markdown 文件中，由 [scripts/release.mjs](../scripts/release.mjs) 自动生成并追加索引。

| 时间 (UTC) | 操作 | 环境 | 版本 | Commit | Deployment | 结果 | 独立记录 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-17T14:56:45.408Z | `PROD_DEPLOY` | Production | `v0.9.35` | `5e631d4` | `54974fdc` | Smoke 4/4 PASS | [2026-12-17-1456-prod-v0.9.35.md](./deploys/2026-12-17-1456-prod-v0.9.35.md) |
| 2026-12-17T13:55:16.962Z | `PROD_DEPLOY` | Production | `v0.9.34` | `82a6e5e` | `1adb9771` | Smoke 4/4 PASS | [2026-12-17-1355-prod-v0.9.34.md](./deploys/2026-12-17-1355-prod-v0.9.34.md) |
| 2026-12-17T12:25:15.635Z | `PROD_DEPLOY` | Production | `v0.9.33` | `a8d9584` | `45b48c3b` | Smoke 4/4 PASS | [2026-12-17-1225-prod-v0.9.33.md](./deploys/2026-12-17-1225-prod-v0.9.33.md) |
| 2026-12-17T11:00:08.115Z | `PROD_DEPLOY` | Production | `v0.9.32` | `8fe2e33` | `53e79266` | Smoke 4/4 PASS | [2026-12-17-1100-prod-v0.9.32.md](./deploys/2026-12-17-1100-prod-v0.9.32.md) |
| 2026-12-17T00:39:49.368Z | `PROD_DEPLOY` | Production | `v0.9.31` | `7702b67` | `8e7f0b60` | Smoke 4/4 PASS | [2026-12-17-0039-prod-v0.9.31.md](./deploys/2026-12-17-0039-prod-v0.9.31.md) |
| 2026-12-16T16:30:21.498Z | `PROD_DEPLOY` | Production | `v0.9.30` | `f86fabe` | `44372a7c` | Smoke 4/4 PASS | [2026-12-16-1630-prod-v0.9.30.md](./deploys/2026-12-16-1630-prod-v0.9.30.md) |
| 2026-12-16T14:00:57.596Z | `PROD_DEPLOY` | Production | `v0.9.29` | `eff3e98` | `5f8115c0` | Smoke 4/4 PASS | [2026-12-16-1400-prod-v0.9.29.md](./deploys/2026-12-16-1400-prod-v0.9.29.md) |
| 2026-12-16T01:29:57.244Z | `PROD_DEPLOY` | Production | `v0.9.28` | `a7a4835` | `fca16525` | Smoke 4/4 PASS | [2026-12-16-0129-prod-v0.9.28.md](./deploys/2026-12-16-0129-prod-v0.9.28.md) |
| 2026-12-15T23:43:44.927Z | `PROD_DEPLOY` | Production | `v0.9.27` | `f020476` | `27f4e39a` | Smoke 4/4 PASS | [2026-12-15-2343-prod-v0.9.27.md](./deploys/2026-12-15-2343-prod-v0.9.27.md) |
| 2026-12-15T16:12:58.002Z | `PROD_DEPLOY` | Production | `v0.9.26` | `f8fbe0d` | `d7b61559` | Smoke 4/4 PASS | [2026-12-15-1612-prod-v0.9.26.md](./deploys/2026-12-15-1612-prod-v0.9.26.md) |
| 2026-12-15T12:59:09.477Z | `PROD_DEPLOY` | Production | `v0.9.25` | `4ba34ac` | `4c465787` | Smoke 4/4 PASS | [2026-12-15-1259-prod-v0.9.25.md](./deploys/2026-12-15-1259-prod-v0.9.25.md) |
| 2026-12-15T07:30:40.542Z | `PROD_DEPLOY` | Production | `v0.9.24` | `76ee4e4` | `562e71e6` | Smoke 4/4 PASS | [2026-12-15-0730-prod-v0.9.24.md](./deploys/2026-12-15-0730-prod-v0.9.24.md) |
| 2026-12-15T02:06:19.810Z | `PROD_DEPLOY` | Production | `v0.9.23` | `760487d` | `5edf7fd7` | Smoke 4/4 PASS | [2026-12-15-0206-prod-v0.9.23.md](./deploys/2026-12-15-0206-prod-v0.9.23.md) |
| 2026-12-14T17:15:13.530Z | `PROD_DEPLOY` | Production | `v0.9.22` | `9a0d189` | `9066fc93` | Smoke 4/4 PASS | [2026-12-14-1715-prod-v0.9.22.md](./deploys/2026-12-14-1715-prod-v0.9.22.md) |
| 2026-12-14T15:59:37.232Z | `PROD_DEPLOY` | Production | `v0.9.21` | `ba16336` | `114882ed` | Smoke 4/4 PASS | [2026-12-14-1559-prod-v0.9.21.md](./deploys/2026-12-14-1559-prod-v0.9.21.md) |
| 2026-12-14T14:20:27.616Z | `PROD_DEPLOY` | Production | `v0.9.20` | `58c7697` | `2b6bdd6d` | Smoke 4/4 PASS | [2026-12-14-1420-prod-v0.9.20.md](./deploys/2026-12-14-1420-prod-v0.9.20.md) |
| 2026-12-14T12:01:13.470Z | `PROD_DEPLOY` | Production | `v0.9.19` | `e3fd6f1` | `2ffab834` | Smoke 4/4 PASS | [2026-12-14-1201-prod-v0.9.19.md](./deploys/2026-12-14-1201-prod-v0.9.19.md) |
| 2026-12-14T06:57:33.903Z | `PROD_DEPLOY` | Production | `v0.9.18` | `4bce00c` | `eedd42dd` | Smoke 4/4 PASS | [2026-12-14-0657-prod-v0.9.18.md](./deploys/2026-12-14-0657-prod-v0.9.18.md) |
| 2026-12-14T01:51:00.888Z | `PROD_DEPLOY` | Production | `v0.9.17` | `0992fbf` | `461ccbae` | Smoke 4/4 PASS | [2026-12-14-0151-prod-v0.9.17.md](./deploys/2026-12-14-0151-prod-v0.9.17.md) |
| 2026-12-13T15:00:17.005Z | `PROD_DEPLOY` | Production | `v0.9.16` | `002ceb8` | `46e9b126` | Smoke 4/4 PASS | [2026-12-13-1500-prod-v0.9.16.md](./deploys/2026-12-13-1500-prod-v0.9.16.md) |
| 2026-12-13T13:00:07.190Z | `PROD_DEPLOY` | Production | `v0.9.15` | `1eb1ca6` | `15648980` | Smoke 4/4 PASS | [2026-12-13-1300-prod-v0.9.15.md](./deploys/2026-12-13-1300-prod-v0.9.15.md) |
| 2026-12-13T11:12:29.855Z | `PROD_DEPLOY` | Production | `v0.9.14` | `afedec3` | `f2440c4d` | Smoke 4/4 PASS | [2026-12-13-1112-prod-v0.9.14.md](./deploys/2026-12-13-1112-prod-v0.9.14.md) |
| 2026-12-13T10:31:31.414Z | `PROD_DEPLOY` | Production | `v0.9.13` | `3479814` | `99ca8946` | Smoke 4/4 PASS | [2026-12-13-1031-prod-v0.9.13.md](./deploys/2026-12-13-1031-prod-v0.9.13.md) |
| 2026-12-13T09:37:48.873Z | `PROD_DEPLOY` | Production | `v0.9.12` | `d243633` | `ee4602df` | Smoke 4/4 PASS | [2026-12-13-0937-prod-v0.9.12.md](./deploys/2026-12-13-0937-prod-v0.9.12.md) |
| 2026-12-13T07:20:07.387Z | `PROD_DEPLOY` | Production | `v0.9.11` | `ecb944e` | `6f9c0d30` | Smoke 4/4 PASS | [2026-12-13-0720-prod-v0.9.11.md](./deploys/2026-12-13-0720-prod-v0.9.11.md) |
| 2026-12-13T04:48:58.443Z | `PROD_DEPLOY` | Production | `v0.9.10` | `932bf19` | `0698187e` | Smoke 4/4 PASS | [2026-12-13-0448-prod-v0.9.10.md](./deploys/2026-12-13-0448-prod-v0.9.10.md) |
| 2026-12-13T03:07:01.792Z | `PROD_DEPLOY` | Production | `v0.9.9` | `a0f1568` | `9b33a3e8` | Smoke 4/4 PASS | [2026-12-13-0307-prod-v0.9.9.md](./deploys/2026-12-13-0307-prod-v0.9.9.md) |
| 2026-12-13T00:03:16.265Z | `PROD_DEPLOY` | Production | `v0.9.8` | `1c70e00` | `ad3fb93c` | Smoke 4/4 PASS | [2026-12-13-0003-prod-v0.9.8.md](./deploys/2026-12-13-0003-prod-v0.9.8.md) |
| 2026-12-12T14:23:47.094Z | `PROD_DEPLOY` | Production | `v0.9.7` | `fddf9c9` | `246314fe` | Smoke 4/4 PASS | [2026-12-12-1423-prod-v0.9.7.md](./deploys/2026-12-12-1423-prod-v0.9.7.md) |
| 2026-12-12T07:37:05.542Z | `PROD_DEPLOY` | Production | `v0.9.6` | `f1b0e02` | `efb9a266` | Smoke 4/4 PASS | [2026-12-12-0737-prod-v0.9.6.md](./deploys/2026-12-12-0737-prod-v0.9.6.md) |
| 2026-12-12T00:48:52.362Z | `PROD_DEPLOY` | Production | `v0.9.5` | `37f4938` | `e5046304` | Smoke 4/4 PASS | [2026-12-12-0048-prod-v0.9.5.md](./deploys/2026-12-12-0048-prod-v0.9.5.md) |
| 2026-12-11T16:57:49.642Z | `PROD_DEPLOY` | Production | `v0.9.4` | `0091c6f` | `fad64733` | Smoke 4/4 PASS | [2026-12-11-1657-prod-v0.9.4.md](./deploys/2026-12-11-1657-prod-v0.9.4.md) |
| 2026-12-11T13:42:49.626Z | `PROD_DEPLOY` | Production | `v0.9.3` | `16aeaa4` | `cb599bf6` | Smoke 4/4 PASS | [2026-12-11-1342-prod-v0.9.3.md](./deploys/2026-12-11-1342-prod-v0.9.3.md) |
| 2026-12-11T12:17:31.032Z | `PROD_DEPLOY` | Production | `v0.9.2` | `13cc5e9` | `b4154aa3` | Smoke 4/4 PASS | [2026-12-11-1217-prod-v0.9.2.md](./deploys/2026-12-11-1217-prod-v0.9.2.md) |
| 2026-12-11T10:07:30.642Z | `PROD_DEPLOY` | Production | `v0.9.1` | `a66cdf6` | `fceb770e` | Smoke 4/4 PASS | [2026-12-11-1007-prod-v0.9.1.md](./deploys/2026-12-11-1007-prod-v0.9.1.md) |
| 2026-12-11T08:49:04.388Z | `PROD_DEPLOY` | Production | `v0.9.0` | `17824a8` | `e45ed203` | Smoke 4/4 PASS | [2026-12-11-0849-prod-v0.9.0.md](./deploys/2026-12-11-0849-prod-v0.9.0.md) |
| 2026-12-11T06:50:56.230Z | `PROD_DEPLOY` | Production | `v0.8.4` | `de7b3fd` | `c078361b` | Smoke 4/4 PASS | [2026-12-11-0650-prod-v0.8.4.md](./deploys/2026-12-11-0650-prod-v0.8.4.md) |
| 2026-12-11T06:16:26.365Z | `PROD_DEPLOY` | Production | `v0.8.3` | `d429e47` | `8d0e9d04` | Smoke 4/4 PASS | [2026-12-11-0616-prod-v0.8.3.md](./deploys/2026-12-11-0616-prod-v0.8.3.md) |
| 2026-12-11T05:26:05.856Z | `PROD_DEPLOY` | Production | `v0.8.2` | `e917467` | `84b8ff08` | Smoke 4/4 PASS | [2026-12-11-0526-prod-v0.8.2.md](./deploys/2026-12-11-0526-prod-v0.8.2.md) |
| 2026-12-11T03:47:21.171Z | `PROD_DEPLOY` | Production | `v0.8.1` | `2bf606f` | `a9b5195d` | Smoke 4/4 PASS | [2026-12-11-0347-prod-v0.8.1.md](./deploys/2026-12-11-0347-prod-v0.8.1.md) |
| 2026-12-11T02:07:05.795Z | `PROD_DEPLOY` | Production | `v0.8.0` | `459c787` | `bb594ffe` | Smoke 4/4 PASS | [2026-12-11-0207-prod-v0.8.0.md](./deploys/2026-12-11-0207-prod-v0.8.0.md) |
| 2026-12-11T01:18:16.472Z | `PROD_DEPLOY` | Production | `v0.7.6` | `7224b08` | `197b3062` | Smoke 4/4 PASS | [2026-12-11-0118-prod-v0.7.6.md](./deploys/2026-12-11-0118-prod-v0.7.6.md) |
| 2026-12-10T16:41:57.932Z | `PROD_DEPLOY` | Production | `v0.7.5` | `f2e67b8` | `ce9ab60b` | Smoke 4/4 PASS | [2026-12-10-1641-prod-v0.7.5.md](./deploys/2026-12-10-1641-prod-v0.7.5.md) |
| 2026-12-10T12:37:07.141Z | `PROD_DEPLOY` | Production | `v0.7.4` | `3a13a38` | `80570e47` | Smoke 4/4 PASS | [2026-12-10-1237-prod-v0.7.4.md](./deploys/2026-12-10-1237-prod-v0.7.4.md) |
| 2026-12-09T15:38:27.516Z | `PROD_DEPLOY` | Production | `v0.7.3` | `ee53197` | `9a286d54` | Smoke 4/4 PASS | [2026-12-09-1538-prod-v0.7.3.md](./deploys/2026-12-09-1538-prod-v0.7.3.md) |
| 2026-12-09T12:51:42.328Z | `PROD_DEPLOY` | Production | `v0.7.2` | `ed1e6fc` | `f9066f31` | Smoke 4/4 PASS | [2026-12-09-1251-prod-v0.7.2.md](./deploys/2026-12-09-1251-prod-v0.7.2.md) |
| 2026-12-09T08:23:29.484Z | `PROD_DEPLOY` | Production | `v0.7.1` | `c2a5417` | `fd28642b` | Smoke 4/4 PASS | [2026-12-09-0823-prod-v0.7.1.md](./deploys/2026-12-09-0823-prod-v0.7.1.md) |
| 2026-12-09T01:35:53.441Z | `PROD_DEPLOY` | Production | `v0.7.0` | `fd9e9bb` | `96178489` | Smoke 4/4 PASS | [2026-12-09-0135-prod-v0.7.0.md](./deploys/2026-12-09-0135-prod-v0.7.0.md) |
| 2026-12-08T07:41:46.955Z | `PROD_DEPLOY` | Production | `v0.6.11` | `b80846f` | `b4ffa4e1` | Smoke 4/4 PASS | [2026-12-08-0741-prod-v0.6.11.md](./deploys/2026-12-08-0741-prod-v0.6.11.md) |
| 2026-12-08T04:37:08.640Z | `PROD_DEPLOY` | Production | `v0.6.10` | `af1832a` | `e5c3e268` | Smoke 4/4 PASS | [2026-12-08-0437-prod-v0.6.10.md](./deploys/2026-12-08-0437-prod-v0.6.10.md) |
| 2026-12-08T02:23:06.142Z | `PROD_DEPLOY` | Production | `v0.6.9` | `fa83648` | `c93724a4` | Smoke 4/4 PASS | [2026-12-08-0223-prod-v0.6.9.md](./deploys/2026-12-08-0223-prod-v0.6.9.md) |
| 2026-12-07T23:38:45.249Z | `PROD_DEPLOY` | Production | `v0.6.8` | `f252727` | `d7a8dcde` | Smoke 4/4 PASS | [2026-12-07-2338-prod-v0.6.8.md](./deploys/2026-12-07-2338-prod-v0.6.8.md) |
| 2026-12-07T16:35:36.719Z | `PROD_DEPLOY` | Production | `v0.6.7` | `10e323a` | `29820d32` | Smoke 4/4 PASS | [2026-12-07-1635-prod-v0.6.7.md](./deploys/2026-12-07-1635-prod-v0.6.7.md) |
| 2026-12-07T14:58:10.326Z | `PROD_DEPLOY` | Production | `v0.6.6` | `677dbae` | `cf8d5280` | Smoke 4/4 PASS | [2026-12-07-1458-prod-v0.6.6.md](./deploys/2026-12-07-1458-prod-v0.6.6.md) |
| 2026-12-07T11:07:39.597Z | `PROD_DEPLOY` | Production | `v0.6.5` | `aeb2346` | `99ccbbea` | Smoke 4/4 PASS | [2026-12-07-1107-prod-v0.6.5.md](./deploys/2026-12-07-1107-prod-v0.6.5.md) |
| 2026-12-07T07:03:35.144Z | `PROD_DEPLOY` | Production | `v0.6.4` | `a2957f5` | `3b12e1a7` | Smoke 4/4 PASS | [2026-12-07-0703-prod-v0.6.4.md](./deploys/2026-12-07-0703-prod-v0.6.4.md) |
| 2026-12-07T04:24:31.489Z | `PROD_DEPLOY` | Production | `v0.6.3` | `74439bc` | `60ea8f96` | Smoke 4/4 PASS | [2026-12-07-0424-prod-v0.6.3.md](./deploys/2026-12-07-0424-prod-v0.6.3.md) |
| 2026-12-07T00:51:00.872Z | `PROD_DEPLOY` | Production | `v0.6.2` | `8382f24` | `a1c4b749` | Smoke 4/4 PASS | [2026-12-07-0051-prod-v0.6.2.md](./deploys/2026-12-07-0051-prod-v0.6.2.md) |
| 2026-12-06T15:13:07.297Z | `PROD_DEPLOY` | Production | `v0.6.1` | `3877c85` | `a288a71c` | Smoke 4/4 PASS | [2026-12-06-1513-prod-v0.6.1.md](./deploys/2026-12-06-1513-prod-v0.6.1.md) |
| 2026-12-06T14:05:27.765Z | `PROD_DEPLOY` | Production | `v0.6.0` | `43a6394` | `fb60667e` | Smoke 4/4 PASS | [2026-12-06-1405-prod-v0.6.0.md](./deploys/2026-12-06-1405-prod-v0.6.0.md) |
| 2026-12-06T11:56:01.127Z | `PROD_DEPLOY` | Production | `v0.5.5` | `2a24c73` | `6a444107` | Smoke 4/4 PASS | [2026-12-06-1156-prod-v0.5.5.md](./deploys/2026-12-06-1156-prod-v0.5.5.md) |
| 2026-12-06T10:22:03.911Z | `PROD_DEPLOY` | Production | `v0.5.4` | `b7bcde4` | `1dd6587d` | Smoke 4/4 PASS | [2026-12-06-1022-prod-v0.5.4.md](./deploys/2026-12-06-1022-prod-v0.5.4.md) |
| 2026-12-06T00:02:17.824Z | `PROD_DEPLOY` | Production | `v0.5.3` | `3e8a1d3` | `f109cbab` | Smoke 4/4 PASS | [2026-12-06-0002-prod-v0.5.3.md](./deploys/2026-12-06-0002-prod-v0.5.3.md) |
| 2026-12-05T14:11:17.666Z | `PROD_DEPLOY` | Production | `v0.5.2` | `0925487` | `ff62087a` | Smoke 4/4 PASS | [2026-12-05-1411-prod-v0.5.2.md](./deploys/2026-12-05-1411-prod-v0.5.2.md) |
| 2026-12-05T11:57:30.773Z | `PROD_DEPLOY` | Production | `v0.5.1` | `aa3642a` | `61fa467e` | Smoke 4/4 PASS | [2026-12-05-1157-prod-v0.5.1.md](./deploys/2026-12-05-1157-prod-v0.5.1.md) |
| 2026-12-04T05:01:02.396Z | `PROD_DEPLOY` | Production | `v0.5.0` | `d936224` | `746d3213` | Smoke 4/4 PASS | [2026-12-04-0501-prod-v0.5.0.md](./deploys/2026-12-04-0501-prod-v0.5.0.md) |
| 2026-12-03T13:58:08.910Z | `PROD_DEPLOY` | Production | `v0.4.9` | `f63bcd8` | `ab9b420e` | Smoke 4/4 PASS | [2026-12-03-1358-prod-v0.4.9.md](./deploys/2026-12-03-1358-prod-v0.4.9.md) |
| 2026-12-03T05:10:18.822Z | `PROD_DEPLOY` | Production | `v0.4.8` | `912e79d` | `d29ec522` | Smoke 4/4 PASS | [2026-12-03-0510-prod-v0.4.8.md](./deploys/2026-12-03-0510-prod-v0.4.8.md) |
| 2026-12-03T01:48:53.643Z | `PROD_DEPLOY` | Production | `v0.4.7` | `3187703` | `eea30969` | Smoke 4/4 PASS | [2026-12-03-0148-prod-v0.4.7.md](./deploys/2026-12-03-0148-prod-v0.4.7.md) |
| 2026-12-02T23:51:08.809Z | `PROD_DEPLOY` | Production | `v0.4.6` | `869a838` | `52fb021b` | Smoke 4/4 PASS | [2026-12-02-2351-prod-v0.4.6.md](./deploys/2026-12-02-2351-prod-v0.4.6.md) |
| 2026-12-02T12:54:05.442Z | `PROD_DEPLOY` | Production | `v0.4.5` | `c4fedea` | `1eb2d6f2` | Smoke 4/4 PASS | [2026-12-02-1254-prod-v0.4.5.md](./deploys/2026-12-02-1254-prod-v0.4.5.md) |
| 2026-12-02T07:56:35.649Z | `PROD_DEPLOY` | Production | `v0.4.4` | `050b6ce` | `18553d11` | Smoke 4/4 PASS | [2026-12-02-0756-prod-v0.4.4.md](./deploys/2026-12-02-0756-prod-v0.4.4.md) |
| 2026-12-02T05:23:01.437Z | `PROD_DEPLOY` | Production | `v0.4.3` | `500c0b3` | `d85c9b9a` | Smoke 4/4 PASS | [2026-12-02-0523-prod-v0.4.3.md](./deploys/2026-12-02-0523-prod-v0.4.3.md) |
| 2026-12-01T16:59:09.201Z | `PROD_DEPLOY` | Production | `v0.4.2` | `efe75a0` | `9426f5eb` | Smoke 4/4 PASS | [2026-12-01-1659-prod-v0.4.2.md](./deploys/2026-12-01-1659-prod-v0.4.2.md) |
| 2026-12-01T16:05:06.248Z | `PROD_DEPLOY` | Production | `v0.4.1` | `203a487` | `1600fdb9` | Smoke 4/4 PASS | [2026-12-01-1605-prod-v0.4.1.md](./deploys/2026-12-01-1605-prod-v0.4.1.md) |
| 2026-12-01T14:44:26.851Z | `PROD_DEPLOY` | Production | `v0.4.0` | `c327794` | `19e9398d` | Smoke 4/4 PASS | [2026-12-01-1444-prod-v0.4.0.md](./deploys/2026-12-01-1444-prod-v0.4.0.md) |
| 2026-12-01T07:19:54.086Z | `PROD_DEPLOY` | Production | `v0.3.8` | `59ec4f7` | `49ce610a` | Smoke 4/4 PASS | [2026-12-01-0719-prod-v0.3.8.md](./deploys/2026-12-01-0719-prod-v0.3.8.md) |
| 2026-11-30T23:30:56.745Z | `PROD_DEPLOY` | Production | `v0.3.7` | `1c2b101` | `77812ab4` | Smoke 4/4 PASS | [2026-11-30-2330-prod-v0.3.7.md](./deploys/2026-11-30-2330-prod-v0.3.7.md) |
| 2026-11-30T07:56:37.062Z | `PROD_DEPLOY` | Production | `v0.3.6` | `830799c` | `2bf90472` | Smoke 4/4 PASS | [2026-11-30-0756-prod-v0.3.6.md](./deploys/2026-11-30-0756-prod-v0.3.6.md) |
| 2026-11-30T04:29:57.423Z | `PROD_DEPLOY` | Production | `v0.3.5` | `177e879` | `1c12771b` | Smoke 4/4 PASS | [2026-11-30-0429-prod-v0.3.5.md](./deploys/2026-11-30-0429-prod-v0.3.5.md) |
| 2026-11-30T00:37:22.794Z | `PROD_DEPLOY` | Production | `v0.3.4` | `46bb18a` | `cdd9fd1c` | Smoke 4/4 PASS | [2026-11-30-0037-prod-v0.3.4.md](./deploys/2026-11-30-0037-prod-v0.3.4.md) |
| 2026-11-29T13:10:57.310Z | `PROD_DEPLOY` | Production | `v0.3.3` | `374f1a6` | `37324550` | Smoke 4/4 PASS | [2026-11-29-1310-prod-v0.3.3.md](./deploys/2026-11-29-1310-prod-v0.3.3.md) |
| 2026-11-29T01:52:17.943Z | `PROD_DEPLOY` | Production | `v0.3.2` | `71fa75e` | `527ff486` | Smoke 4/4 PASS | [2026-11-29-0152-prod-v0.3.2.md](./deploys/2026-11-29-0152-prod-v0.3.2.md) |
| 2026-11-28T11:15:06.424Z | `PROD_DEPLOY` | Production | `v0.3.1` | `ae54d0f` | `7d5134b5` | Smoke 4/4 PASS | [2026-11-28-1115-prod-v0.3.1.md](./deploys/2026-11-28-1115-prod-v0.3.1.md) |
| 2026-11-27T17:25:41.472Z | `PROD_DEPLOY` | Production | `v0.3.0` | `17ff0ed` | `b7447204` | Smoke 4/4 PASS | [2026-11-27-1725-prod-v0.3.0.md](./deploys/2026-11-27-1725-prod-v0.3.0.md) |
| 2026-11-27T10:45:39.226Z | `PROD_DEPLOY` | Production | `v0.2.3` | `f1029ad` | `5b0b74c2` | Smoke 4/4 PASS | [2026-11-27-1045-prod-v0.2.3.md](./deploys/2026-11-27-1045-prod-v0.2.3.md) |
| 2026-11-27T09:19:08.545Z | `PROD_DEPLOY` | Production | `v0.2.2` | `a04efa8` | `3c8d65b9` | Smoke 4/4 PASS | [2026-11-27-0919-prod-v0.2.2.md](./deploys/2026-11-27-0919-prod-v0.2.2.md) |
| 2026-11-27T05:01:35Z | `PROD_DEPLOY` | Production | `v0.2.1` | `e486295` | `e9312d4a` | Smoke 4/4 PASS | [2026-11-27-0501-prod-v0.2.1.md](./deploys/2026-11-27-0501-prod-v0.2.1.md) |
| 2026-11-26T16:08:31Z | `PROD_DEPLOY` | Production | `v0.2.0` | `6c1c6a4` | `f1996f9a` | Smoke 4/4 PASS | [2026-11-26-1608-prod-v0.2.0.md](./deploys/2026-11-26-1608-prod-v0.2.0.md) |
| 2026-11-26T16:06:45Z | `AUTO_ROLLBACK` | Production | `v0.1.0` | `a313388` | `cb3f1033 -> 97494805` | Smoke 4/4 PASS | [2026-11-26-1606-auto-rollback-v0.1.0.md](./deploys/2026-11-26-1606-auto-rollback-v0.1.0.md) |
| 2026-11-26T15:49:06Z | `PROD_DEPLOY` | Production | `v0.1.1` | `fd67782` | `1a732a05` | Proxy 200 + ZH 100% | [2026-11-26-1549-prod-v0.1.1.md](./deploys/2026-11-26-1549-prod-v0.1.1.md) |
| 2026-11-26T15:02:47Z | `PROD_DEPLOY` | Production | `v0.1.0` | `a313388` | `97494805` | RWD + Proxy 200 | [2026-11-26-1502-prod-v0.1.0.md](./deploys/2026-11-26-1502-prod-v0.1.0.md) |
