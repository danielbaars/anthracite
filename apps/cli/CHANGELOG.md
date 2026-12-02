# Changelog

## [0.10.0](https://github.com/danielbaars/anthracite/compare/v0.9.5...v0.10.0) (2026-12-02)


### Features

* **sync:** archive one pending reconciliation safely ([#231](https://github.com/danielbaars/anthracite/issues/231)) ([7da8712](https://github.com/danielbaars/anthracite/commit/7da87126acfcc58e82bf29ef60620c4f54dad671))
* **sync:** explain merged-parent reconciliation evidence ([5331fb0](https://github.com/danielbaars/anthracite/commit/5331fb0115c8a288a8a976633cdbd3b172a2e0e4)), closes [#222](https://github.com/danielbaars/anthracite/issues/222)
* **sync:** expose reconciliation archive guidance ([#234](https://github.com/danielbaars/anthracite/issues/234)) ([eab7a5c](https://github.com/danielbaars/anthracite/commit/eab7a5c1e7a9aedaf25e025720ea18b8831d5187))
* **sync:** reconcile with explicitly selected published work ([8ce2c9c](https://github.com/danielbaars/anthracite/commit/8ce2c9c9c06a02b229e96d1115f8f2428dd3a8ce)), closes [#224](https://github.com/danielbaars/anthracite/issues/224)
* **sync:** replay retained local work onto verified trunk ([7cde7d1](https://github.com/danielbaars/anthracite/commit/7cde7d113e0f421d428338958fb0a4a59e8db525))
* **sync:** retain unresolved branches after a parent merge ([b649844](https://github.com/danielbaars/anthracite/commit/b649844771a04d5dd4d3f15ff76cbd973317ae0d))


### Bug Fixes

* **cli:** clarify sync reconciliation output ([#229](https://github.com/danielbaars/anthracite/issues/229)) ([4f70357](https://github.com/danielbaars/anthracite/commit/4f703576c9e3fd8cfd7ed6989abbffb87295133b))
* **cli:** disclose explicit submit pushes and partial progress ([ab35b8c](https://github.com/danielbaars/anthracite/commit/ab35b8cd35b1b1aaf5b056d8f85e8c0d705f0a46)), closes [#239](https://github.com/danielbaars/anthracite/issues/239)
* **cli:** skip verified unchanged submit pushes ([8b09281](https://github.com/danielbaars/anthracite/commit/8b0928152487f06391b955ada8b9274629469080)), closes [#237](https://github.com/danielbaars/anthracite/issues/237)
* **cli:** verify named PR source before skipped-push writes ([a34583c](https://github.com/danielbaars/anthracite/commit/a34583c6e4813d854a0453b06029fedac91df8e9))
* **cli:** verify published PR source before creation ([7a4df22](https://github.com/danielbaars/anthracite/commit/7a4df22bcefb50898f217a7fe6e08ee36c4cf637))
* **sync:** archive reconciliation with absent branches ([#232](https://github.com/danielbaars/anthracite/issues/232)) ([b6adcee](https://github.com/danielbaars/anthracite/commit/b6adcee93f87f31153f4ebf0f1719d717d2f4b1d))
* **sync:** bind reconciliation choice to owned recovery ([943c0a0](https://github.com/danielbaars/anthracite/commit/943c0a087d043061e9f2ac8be707e3c50499c7a6))
* **sync:** guard new worktrees during archive retirement ([d1618ca](https://github.com/danielbaars/anthracite/commit/d1618ca8adf8bdb08a2a26999f407fcb8add4b79))
* **sync:** preserve archive evidence across ref interruptions ([9240bc8](https://github.com/danielbaars/anthracite/commit/9240bc8f711320bec9c5795f45ee4d954f70e5fc))
* **sync:** recover interrupted reconciliation archives ([#233](https://github.com/danielbaars/anthracite/issues/233)) ([a3649b7](https://github.com/danielbaars/anthracite/commit/a3649b7133bef9b6e1493287e4375d8e3c49e91a))
* **sync:** report the actual reconciliation choice ([f7b6520](https://github.com/danielbaars/anthracite/commit/f7b652065a94ef817dd1485dd50f7de7ab3f5514))
* **sync:** resume retained reconciliation safely ([a405708](https://github.com/danielbaars/anthracite/commit/a405708110ec174cf494e8ba6d224a30369d545e))
* **sync:** retain strict empty-range handling for routine restacks ([b256fd2](https://github.com/danielbaars/anthracite/commit/b256fd276e4c26a8474f3cc89b7b2e29499c2406)), closes [#222](https://github.com/danielbaars/anthracite/issues/222)
* **sync:** scope deferred reconciliation to affected branches ([b579602](https://github.com/danielbaars/anthracite/commit/b579602dd28ee8afcb2e0c75538a9a1be7408a3a))

## [0.9.5](https://github.com/danielbaars/anthracite/compare/v0.9.4...v0.9.5) (2026-11-19)


### Bug Fixes

* **cli:** honor effective landing replay configuration ([c0498b2](https://github.com/danielbaars/anthracite/commit/c0498b2f300f7298f89a0b692ca4b2201e27ad33))

## [0.9.4](https://github.com/danielbaars/anthracite/compare/v0.9.3...v0.9.4) (2026-11-19)


### Bug Fixes

* **cli:** bind replay assessment to fresh landing inputs ([095b361](https://github.com/danielbaars/anthracite/commit/095b36182474f65c1085535c4fa68a2d370a4d88))
* **cli:** bound and isolate landing replay inspection failures ([458c232](https://github.com/danielbaars/anthracite/commit/458c232890eb0eaf65acbc3e8bb081b99441af96))
* **cli:** honor landing push hook selection ([4b6c249](https://github.com/danielbaars/anthracite/commit/4b6c249986ae73ffa96e6c18f2a2340e064724f0))
* **cli:** inspect complete landing survivor replay graphs ([93c4e3d](https://github.com/danielbaars/anthracite/commit/93c4e3d8300fdfcd427ce3ece03172dc05147f6b))
* **cli:** inspect linear landing replay before merging ([ce8f25b](https://github.com/danielbaars/anthracite/commit/ce8f25bacdb6682b1b0cf64e11081d8a429f70ee))
* **cli:** own fresh landing inspection reads and guards ([a650bfd](https://github.com/danielbaars/anthracite/commit/a650bfdc064b966828049b1f676dff5ff25ec983))
* **cli:** refuse branch-conditional replay configuration ([503d2dc](https://github.com/danielbaars/anthracite/commit/503d2dcb8346186fafc9145483378147299c158b))

## [0.9.3](https://github.com/danielbaars/anthracite/compare/v0.9.2...v0.9.3) (2026-11-19)


### Bug Fixes

* **cli:** distinguish pending landing publication from blockers ([91c57dd](https://github.com/danielbaars/anthracite/commit/91c57dd8fd0553e5f48ed41bde7c8b5204c5b330))

## [0.9.2](https://github.com/danielbaars/anthracite/compare/v0.9.1...v0.9.2) (2026-11-19)


### Bug Fixes

* **cli:** allow username-only HTTPS landing remotes ([36df31d](https://github.com/danielbaars/anthracite/commit/36df31dc15c8fb0c41d9f883a96f0946908ffc13))

## [0.9.1](https://github.com/danielbaars/anthracite/compare/v0.9.0...v0.9.1) (2026-11-17)


### Bug Fixes

* **cli:** create above explicit parents from detached HEAD ([40d1402](https://github.com/danielbaars/anthracite/commit/40d1402fb41af62f4550aa65d2b396fcac9c2bde))

## [0.9.0](https://github.com/danielbaars/anthracite/compare/v0.8.2...v0.9.0) (2026-11-17)


### Features

* **cli:** deliver explicit landing retry through CLI and MCP ([73b6249](https://github.com/danielbaars/anthracite/commit/73b6249bcd6769757f538f4cea9b54834bcca4b7))
* **cli:** preview explicit unconfirmed landing retries ([085ebf4](https://github.com/danielbaars/anthracite/commit/085ebf4b3c8d815b011d6aacc6def6d790500d23))
* **cli:** retry one unconfirmed landing merge ([ecfcb12](https://github.com/danielbaars/anthracite/commit/ecfcb1227581b2824646664fc2e11f59931b0f68))


### Bug Fixes

* **cli:** recover interrupted landing retry attempts ([09a5f09](https://github.com/danielbaars/anthracite/commit/09a5f09858642f05dbb13fe196169131486c6621))
* **cli:** refuse conflicting saved landing results ([1d8e954](https://github.com/danielbaars/anthracite/commit/1d8e95492582cbdf1933ed0e9903ee4124126533))

## [0.8.2](https://github.com/danielbaars/anthracite/compare/v0.8.1...v0.8.2) (2026-11-17)


### Bug Fixes

* **cli:** report merge refusals and allow explicit landing retry ([2341864](https://github.com/danielbaars/anthracite/commit/234186494ddc1270304325c084fb30012a0916d0))

## [0.8.1](https://github.com/danielbaars/anthracite/compare/v0.8.0...v0.8.1) (2026-11-16)


### Bug Fixes

* **cli:** warn about fold writes only when state changed ([538187a](https://github.com/danielbaars/anthracite/commit/538187aa59b1b8c39d81df276aedfc41ac5336c6))

## [0.8.0](https://github.com/danielbaars/anthracite/compare/v0.7.1...v0.8.0) (2026-11-12)


### Features

* **cli:** complete explicit submit metadata workflows ([#181](https://github.com/danielbaars/anthracite/issues/181)) ([ababdef](https://github.com/danielbaars/anthracite/commit/ababdefd0acad9c2f156241f650e2b961db7c549))
* **cli:** submit explicit PR titles ([#179](https://github.com/danielbaars/anthracite/issues/179)) ([fb0286f](https://github.com/danielbaars/anthracite/commit/fb0286f09ab18dbc86c2c2ffe63209ec971ea373))
* **cli:** submit PR descriptions from files ([#180](https://github.com/danielbaars/anthracite/issues/180)) ([8a96568](https://github.com/danielbaars/anthracite/commit/8a96568942cf403fad16dbe881f4dbbae683ef37))


### Bug Fixes

* **cli:** parse explicit submit editing with the registered grammar ([a8b15f8](https://github.com/danielbaars/anthracite/commit/a8b15f8e5854fd7f70513e7e7cd3279b3bb0cc0b))
* **cli:** reject grouped edit flags with submit metadata ([cbc997d](https://github.com/danielbaars/anthracite/commit/cbc997d95e47d1bf2f4fccbf093b8794b655b436))

## [0.7.1](https://github.com/danielbaars/anthracite/compare/v0.7.0...v0.7.1) (2026-11-11)


### Bug Fixes

* **cli:** explain bounded sync restack proof under debug ([#175](https://github.com/danielbaars/anthracite/issues/175)) ([6d5dd67](https://github.com/danielbaars/anthracite/commit/6d5dd671a134c711131b3bdf44174c83ef26176c))
* **cli:** preserve local-ahead sync work ([#172](https://github.com/danielbaars/anthracite/issues/172)) ([ace139e](https://github.com/danielbaars/anthracite/commit/ace139e058937aab9a7a216c1b0dae6a2c54f937))
* **cli:** preserve verified restacked sync chains ([#175](https://github.com/danielbaars/anthracite/issues/175)) ([3a38c32](https://github.com/danielbaars/anthracite/commit/3a38c32c50b49d4d44c630522cf9c0846c94d5d3))
* **cli:** recognize equivalent local sync restacks ([#173](https://github.com/danielbaars/anthracite/issues/173)) ([900e813](https://github.com/danielbaars/anthracite/commit/900e813c428f43f2dbd7077eef2cf44540fb6c23))

## [0.7.0](https://github.com/danielbaars/anthracite/compare/v0.6.15...v0.7.0) (2026-11-10)


### Features

* **cli:** defer publication of later landing targets ([#170](https://github.com/danielbaars/anthracite/issues/170)) ([99298ac](https://github.com/danielbaars/anthracite/commit/99298aca79ec9d34c099ca889f2df1e3447eaf50))


### Bug Fixes

* **cli:** gate landing on required checks ([#163](https://github.com/danielbaars/anthracite/issues/163)) ([a3c9f70](https://github.com/danielbaars/anthracite/commit/a3c9f7055c7a42dfe38daee8fb843f21e1763474))

## [0.6.15](https://github.com/danielbaars/anthracite/compare/v0.6.14...v0.6.15) (2026-11-09)


### Bug Fixes

* **cli:** allow preserving sync abandonment and inspection ([#158](https://github.com/danielbaars/anthracite/issues/158)) ([ad1b76b](https://github.com/danielbaars/anthracite/commit/ad1b76b37871ab4902baf81182dfcde5c65fc6d4))

## [0.6.14](https://github.com/danielbaars/anthracite/compare/v0.6.13...v0.6.14) (2026-11-07)


### Bug Fixes

* **cli:** reconcile PR discovery after pushing ([#150](https://github.com/danielbaars/anthracite/issues/150)) ([37ceb96](https://github.com/danielbaars/anthracite/commit/37ceb96b536e70708aea9e8135ab008b9c30c6ab))

## [0.6.13](https://github.com/danielbaars/anthracite/compare/v0.6.12...v0.6.13) (2026-11-06)


### Bug Fixes

* **cli:** draw parent edges in short logs ([#147](https://github.com/danielbaars/anthracite/issues/147)) ([5672e76](https://github.com/danielbaars/anthracite/commit/5672e767190cec39ad4eb4a70e158187a9b4b828))

## [0.6.12](https://github.com/danielbaars/anthracite/compare/v0.6.11...v0.6.12) (2026-11-06)


### Bug Fixes

* **cli:** handle reused branch PR identities safely ([#144](https://github.com/danielbaars/anthracite/issues/144)) ([df364a5](https://github.com/danielbaars/anthracite/commit/df364a5374e3965ee0c12ee7aae2f4a9ea7f481d))

## [0.6.11](https://github.com/danielbaars/anthracite/compare/v0.6.10...v0.6.11) (2026-11-05)


### Bug Fixes

* **cli:** verify PR state before branch deletion ([#137](https://github.com/danielbaars/anthracite/issues/137)) ([103ab2b](https://github.com/danielbaars/anthracite/commit/103ab2bcc6b473a0c06eacd48449860f54be0619))

## [0.6.10](https://github.com/danielbaars/anthracite/compare/v0.6.9...v0.6.10) (2026-11-05)


### Bug Fixes

* **cli:** preserve ancestor PR bodies during selective submit ([54c11fd](https://github.com/danielbaars/anthracite/commit/54c11fd794448da8c350a30b223f8dba18685f89))
* **cli:** repair stale dependency footers on unchanged submit ([1e7ab69](https://github.com/danielbaars/anthracite/commit/1e7ab6900791ec9d6fd01668da9853d0b3b5557d))

## [0.6.9](https://github.com/danielbaars/anthracite/compare/v0.6.8...v0.6.9) (2026-11-04)


### Bug Fixes

* **cli:** fall back to sh for executable shebangless hooks [skip ci] ([6c16918](https://github.com/danielbaars/anthracite/commit/6c16918f74a5a6a95c6cb8b5104df8ec86e5179c))
* **cli:** parse userinfo in GitHub remote URLs [skip ci] ([b1e444a](https://github.com/danielbaars/anthracite/commit/b1e444aafee4f6a840cb092cc59a6d7bbfdd5984))

## [0.6.8](https://github.com/danielbaars/anthracite/compare/v0.6.7...v0.6.8) (2026-11-04)


### Bug Fixes

* **cli:** honor test execution scope and trunk selection [skip ci] ([efc5c41](https://github.com/danielbaars/anthracite/commit/efc5c4137e9871006fc1a3a3a621cada6f95261e))
* **cli:** identify sync PR repositories by owner and name [skip ci] ([5986699](https://github.com/danielbaars/anthracite/commit/59866997fb117c8020c12b14f84893b801306ea3))

## [0.6.7](https://github.com/danielbaars/anthracite/compare/v0.6.6...v0.6.7) (2026-11-03)


### Bug Fixes

* **cli:** verify landing policy when rules access is plan-restricted ([b9f9081](https://github.com/danielbaars/anthracite/commit/b9f9081d9271473d420ebe9ed0f38c42270d2fc8))

## [0.6.6](https://github.com/danielbaars/anthracite/compare/v0.6.5...v0.6.6) (2026-11-03)


### Bug Fixes

* **cli:** inspect resumed landing plans before confirmation ([d036ac3](https://github.com/danielbaars/anthracite/commit/d036ac3130b7e26f865d33f3f9d9195f364837b1))

## [0.6.5](https://github.com/danielbaars/anthracite/compare/v0.6.4...v0.6.5) (2026-11-02)


### Bug Fixes

* **cli:** resume landing after independent trunk advances ([e61d445](https://github.com/danielbaars/anthracite/commit/e61d4455e002f0cea21facdbc1fcab268912162f))

## [0.6.4](https://github.com/danielbaars/anthracite/compare/v0.6.3...v0.6.4) (2026-11-02)


### Bug Fixes

* **cli:** simplify resumed landing plans ([9e8d382](https://github.com/danielbaars/anthracite/commit/9e8d382d17b4f299fb72828f74f8a0e702c1f02b))

## [0.6.3](https://github.com/danielbaars/anthracite/compare/v0.6.2...v0.6.3) (2026-11-02)


### Bug Fixes

* **cli:** clarify landing plans and wait for running checks ([e854e89](https://github.com/danielbaars/anthracite/commit/e854e89edff1d9c3b2fc915d0ffc75e660282c9b))

## [0.6.2](https://github.com/danielbaars/anthracite/compare/v0.6.1...v0.6.2) (2026-11-02)


### Bug Fixes

* **cli:** verify classic absence for ruleset-only landing ([f3ff5fa](https://github.com/danielbaars/anthracite/commit/f3ff5fa017fb14ed9695138bfa5152516f3c1f6c))

## [0.6.1](https://github.com/danielbaars/anthracite/compare/v0.6.0...v0.6.1) (2026-11-02)


### Bug Fixes

* **cli:** preserve local commits after a parent PR merges ([410a4bd](https://github.com/danielbaars/anthracite/commit/410a4bd4968857af33f05618eebe4954663772ea))

## [0.6.0](https://github.com/danielbaars/anthracite/compare/v0.5.1...v0.6.0) (2026-11-01)


### Features

* **cli:** add scoped get updates and restack controls ([#77](https://github.com/danielbaars/anthracite/issues/77)) [skip ci] ([26c8b64](https://github.com/danielbaars/anthracite/commit/26c8b64373e0c57bf2fd833a6a65bfeb827d8bfd))
* **cli:** refresh sync branches with separate cleanup consent ([ac3a2fd](https://github.com/danielbaars/anthracite/commit/ac3a2fd638bf2376a0d8371f8b8f7d5e3cf4baf1))

## [0.5.1](https://github.com/danielbaars/anthracite/compare/v0.5.0...v0.5.1) (2026-10-31)


### Bug Fixes

* **cli:** clean closed descendants below retained branches [skip ci] ([beaee3f](https://github.com/danielbaars/anthracite/commit/beaee3f846f93d8f5dc867645727da1db46b48fa))

## [0.5.0](https://github.com/danielbaars/anthracite/compare/v0.4.0...v0.5.0) (2026-10-30)


### Features

* **cli:** add GitHub review and scoped stack landing ([#65](https://github.com/danielbaars/anthracite/issues/65)) [skip ci] ([1d3f753](https://github.com/danielbaars/anthracite/commit/1d3f753f5e40d8a0aeab2ce2ef2738de2435a74a))

## [0.4.0](https://github.com/danielbaars/anthracite/compare/v0.3.0...v0.4.0) (2026-10-30)


### Features

* **cli:** choose insertion children interactively ([43ab22b](https://github.com/danielbaars/anthracite/commit/43ab22bb9604900cdce08b53afad1e32449f0e9d))
* **cli:** deliver targeted insertion to agents ([d5b6985](https://github.com/danielbaars/anthracite/commit/d5b69854c70cd8d1033996a8334ef6c530e73310))
* **cli:** select explicit children for branch insertion ([b45856d](https://github.com/danielbaars/anthracite/commit/b45856d9b9b4ff3cde73122b4ce94875ddbe27c4))


### Bug Fixes

* **cli:** protect selected insert continuation scope ([f116e7f](https://github.com/danielbaars/anthracite/commit/f116e7f37a139cf58698734971657bef813412bc))
* **cli:** warn before implicit multi-child insertion ([98251af](https://github.com/danielbaars/anthracite/commit/98251af933641b02c658942ed06a5e20928643fa))

## [0.3.0](https://github.com/danielbaars/anthracite/compare/v0.2.1...v0.3.0) (2026-10-29)


### Features

* **cli:** absorb multiple corrections and replay tracked fan-out ([#43](https://github.com/danielbaars/anthracite/issues/43)) ([60c2103](https://github.com/danielbaars/anthracite/commit/60c210327c8b1b373064c90d9428306815615fcd))
* **cli:** add absorb staging and plan confirmation ([#45](https://github.com/danielbaars/anthracite/issues/45)) ([0511781](https://github.com/danielbaars/anthracite/commit/0511781a7d87a7212b91a45cd266404c74f35022))
* **cli:** add safe absorb previews ([#40](https://github.com/danielbaars/anthracite/issues/40)) ([35393db](https://github.com/danielbaars/anthracite/commit/35393dbcc8a42cfad6f1f170fe07e7fbf8e4a1e8))
* **cli:** apply a single absorb correction with retained work ([#42](https://github.com/danielbaars/anthracite/issues/42)) ([98540be](https://github.com/danielbaars/anthracite/commit/98540bef72438528972f3fa1ac6b034d83542739))
* **cli:** resume absorb replays and restore retained input safely ([aeaa80e](https://github.com/danielbaars/anthracite/commit/aeaa80ed2caa1dd7892841c1ce3006dae6bd6cd0))
* **cli:** select absorb destinations per text hunk ([#41](https://github.com/danielbaars/anthracite/issues/41)) ([8a61cf4](https://github.com/danielbaars/anthracite/commit/8a61cf43267ff8e613f962203fdd6c1665781181))


### Bug Fixes

* **cli:** continue owned absorb construction conflicts ([fe2f2c1](https://github.com/danielbaars/anthracite/commit/fe2f2c136204c25296b7039cca8c4cecedbbb3c4))
* **cli:** guard absorb parent refs and recovery boundaries ([43442f0](https://github.com/danielbaars/anthracite/commit/43442f01402ced1794f2c08c4e38bc455d4c0f54))
* **cli:** guard absorb prospective staging and preview ([#45](https://github.com/danielbaars/anthracite/issues/45)) ([a65d361](https://github.com/danielbaars/anthracite/commit/a65d36109f7bf793a8dd9417417fb2cd6c29a8c9))
* **cli:** guard standalone absorb restoration from redirected Git ([b2e51fe](https://github.com/danielbaars/anthracite/commit/b2e51fe6444da9c3c260e9649ff7ec4093314d56))
* **cli:** preserve absorb input boundaries and document agent workflow ([728835f](https://github.com/danielbaars/anthracite/commit/728835fc651930d15c323893e60b08447d98d3b8))

## [0.2.1](https://github.com/danielbaars/anthracite/compare/v0.2.0...v0.2.1) (2026-10-28)


### Miscellaneous Chores

* release 0.2.1 for OIDC validation ([da0c99d](https://github.com/danielbaars/anthracite/commit/da0c99d0b5fafdfe7c2679d0f366a3da7a328df4))

## [0.2.0](https://github.com/danielbaars/anthracite/compare/v0.1.1...v0.2.0) (2026-10-28)


### Features

* **cli:** add npm distribution and release automation ([#36](https://github.com/danielbaars/anthracite/issues/36)) ([149f474](https://github.com/danielbaars/anthracite/commit/149f474dcd8ff15778e733e740374c2107b22443))


### Bug Fixes

* display direct children in branch info ([#26](https://github.com/danielbaars/anthracite/issues/26)) ([#28](https://github.com/danielbaars/anthracite/issues/28)) ([ddcb6d6](https://github.com/danielbaars/anthracite/commit/ddcb6d6b1083b797820a41232f2830f470969c4f))
* honor explicit zero depth in full log ([#2](https://github.com/danielbaars/anthracite/issues/2)) ([66fe405](https://github.com/danielbaars/anthracite/commit/66fe405c3bd396d32071a45a23e248f336fec155))
* honor zero depth in short log and aliases ([#3](https://github.com/danielbaars/anthracite/issues/3)) ([3ef4f06](https://github.com/danielbaars/anthracite/commit/3ef4f06ce33dcd430f347e3c0c960c636b898cfc))
* preserve zero-depth log inspection and recovery state ([#4](https://github.com/danielbaars/anthracite/issues/4)) ([2ebdde8](https://github.com/danielbaars/anthracite/commit/2ebdde8423d0415443a24d9065faad04f49b5d14))
