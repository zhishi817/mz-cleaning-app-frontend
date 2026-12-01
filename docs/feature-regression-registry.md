# Feature Regression Registry

## FR-P1-MED-14 — MZ-119 管理检查照片分类完整展示

- **Status:** local candidate; not committed or released.
- **Maintenance scope:** ManagerDailyTaskScreen inspection section and domain-only managerInspectionPhotoGroups.
- **Business outcome:** 所有后端已返回且有权查看的检查照片保留分类展示；浴室、阳台不漏显，多张照片保留，历史及未知非空分类可见。unclean 仍走原独立区块与角色限制，不扩大权限。
- **Tests:** `src/screens/tasks/ManagerDailyTaskScreen.test.ts`, `src/screens/tasks/ManagerDailyTaskScreen.render.test.tsx` cover empty/multiple/legacy categories, three reader roles, repeat preview, exact historical actor and thumbnail/preview authority consistency.
- **Incident reference:** `docs/mz119-inspection-photo-display.md`.
- **Boundary:** no production data, object, proxy, upload, save or shared viewer change; native/device verification separate.

## FR-MZ115 — Deep-cleaning completion is pending review, not settlement

- **Status:** local candidate, not released.
- **Maintenance scope:** mobile TaskDetail deep-cleaning domain, API DTO, cache visibility and existing feedback optional-time form; paired backend `root/CRL-20261112-001`.
- **Last reviewed:** 2026-11-12 UTC.
- **Business outcome:** Only server-authorized completion; no executor price requirement, no optimistic done, no personnel settlement; pending-review records are not active execution tasks. Before/after photo ownership stays separate, unsynced local evidence survives failed save.
- **Test mapping (wired through full Jest/check:ci):** TaskDetailScreen.test.tsx covers dedicated submission, normal/direct cached readonly entry, exact before/after reader context, upload-versus-save retry and capability denial; api.test.ts verifies dedicated no-price payload; workTasksStore.test.ts and dailyTaskExecutionVisibility.test.ts cover workflow-patch visibility; maintenanceCompletionPhotoDraft.test.ts covers deep/maintenance and cross-owner isolation. Existing FeedbackFormScreen suite protects ordinary feedback and media/history behavior.
- **Deep photo-access matrix:** actual TaskDetail taps test local-only before/after full preview and identity-change dismissal; after tests cover delayed task/owner hydration, late load/capture/upload acknowledgment, persisted canonical cleanup and read failure; admin/staff pending R2 context tests verify props, not live backend permission. Maintenance uses its preexisting legacy draft path.
- **Before evidence:** TaskDetail/adapter/draft tests cover empty before panel, capture without source write, independent before/after payloads, stable failed-submit retry, private preview prohibition, canonical-only reentry cleanup, after-required invariant and cross-phase/source/owner cleanup isolation, failed hydration blocking, and delayed task/owner switches with extra unsynced evidence retained.
- **Domain isolation:** TaskDetail tests build pure deep fixtures, reject leaked turnover fields, preserve existing cleaning/stayover/inspection/maintenance display and non-deep unsaved notes/reasons on completion-photo refresh. Visibility/store tests ignore deep workflow on foreign sources, including deep-only patches preserving manual hidden projection.
- **Executor eligibility:** server roster remains authoritative without a mobile field-role filter; TaskDetailScreen tests finance/non-field executor completion only with server capability. Deep labels distinguish 实际执行人 from historical 提交人. Manager completed-report authority is unchanged.
- **Preview-discovered badge regression:** taskVisualTheme.test.ts verifies deep pending_review label without work-record visibility, stale assigned projection and unchanged unrelated sources; TaskDetailScreen.test.ts verifies the real completion receipt renders 待审核 without granting work_record_visible. Synthetic state export uses the actual component, not a manually corrected HTML badge.
- **Validation strategy:** guarded local TypeScript and focused Jest followed by check:ci; exact paired backend/mobile contract review before release. No role inferred on client. Details in `docs/mz115-deep-cleaning-mobile.md`.
- **Last verification:** 2026-11-12 final deep photo-access guarded check:ci passed: 88 suites / 979 assertions, TypeScript, lint, button and ledger gates; recovery/inspection 61 focused assertions and feedback 49 focused assertions passed.
- **Related CRLs:** `mobile/CRL-20261112-001`, `root/CRL-20261112-001`.
- **Non-protection scope:** native camera, physical device, network interruption, live media objects, production deployment and payroll not verified or implemented.
- **Authorized addendum:** FeedbackFormScreen and inspectionPanelSubmitQueue tests protect explicit eligible actual-person selection, self default only when eligible, no required times, atomic completed-report request, existing source reuse and persistent retry identity. Legacy submitted queues have explicit per-item supplement tests for same owner, server-proven mapped owner/source, canonical acknowledgment-lost recovery, cross-account blocking and ownerless/unmapped blocking. InspectionPanelScreen tests require manual confirmation before resume. No automatic person attribution or production migration is performed.

## FR-P1-MED-12 — MZ-114 入住中清洁未关联照片本机预览

- **Status:** local Phase 3 candidate; runtime verification blocked, not released.
- **Maintenance scope:** `CleaningSelfCompleteScreen` completion-draft display only; shared queues, authenticated proxy and renderers unchanged.
- **Business outcome:** 对象上传成功但业务保存失败时，继续显示持久本机照片；退出重进保持同一来源。业务保存确认后才能切换受权远端来源。缺少本机文件显示明确缺失状态，不请求尚未关联的远端图片，不用缓存绕过 403，仍保留已有上传引用供明确重试。入住中浴室下水口至少一张、多浴室可添加多张；遥控器同框一张与重拍替换不变。
- **Tests:** `src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` covers two drains, failed-save local display, reentry, confirmed canonical transition, missing local URI/file and existing historical read-only regressions. `src/lib/cleaningConsumablesSubmitQueue.test.ts` covers network and permanent validation failure, retained local/remote identities, explicit retry without reupload, no background retry for permanent failure.
- **Test containment:** `scripts/jest-network-guard.cjs`, `jest.config.js`, `jest.setup.ts`, `src/lib/testNetworkGuard.test.ts`, and explicit Contacts API fixtures prevent unmocked test transports. Clean-environment, absolute-preload focused run passed 4 suites / 63 tests including guard self-tests. After independent source review, guarded check:ci passed with 88 suites / 907 tests, TypeScript, lint (0 errors), buttons and ledger. This is transport containment, not an OS sandbox. Prior unguarded full-run network outcome is unknown.
- **Dependencies:** `mobile/CRL-20261110-001` paired with `root/CRL-20261110-004`; backend drain cardinality and formal-completion lock repair must ship first after exact pair integration verification.
- **Boundary:** No production API, database, R2, login, device, native build, commit, push, deploy or OTA evidence. Local tests are not end-to-end runtime verification.

## FR-P1-TSK-09 — 客服密码来源状态与权威刷新

- **Status:** active; MZ-091 response-loss plus MZ-110 local authoritative receipt coordination are one isolated local candidate, not committed, pushed, merged or released.
- **Maintenance scope:** Mobile task-list/detail password projection, `ManagerDailyTaskScreen`, MZ App password preview/save contract, and work-task cache reconciliation; paired Root authority is `root/CRL-20261104-005`.
- **Last reviewed:** 2026-11-06 UTC
- **Business outcome:** 客服、admin 和线下经理在每日任务详情必须看到适用密码字段的“待核对、系统生成、已关联来源、已人工核对”状态。同订单入住 `new_code` 是对应退房 `old_code` 的唯一自动来源；Root 明确返回 `turnover_display.old_code/new_code=null` 时，列表、详情、历史卡和管理编辑初值都必须保持空，绝不能回退顶层缓存、另一 source 或历史任务密码。纯入住不显示/编辑旧密码，纯退房不显示/编辑新密码；角色分拆合卡的预览/保存必须命中 checkout/checkin 精确来源任务。密码值为空、`pending_decision`、无检查员或已安排检查都不影响适用字段的编辑；客户端只能提交字段对应的精确 target ID，不得用当前角色的 `active_source_ids` 猜目标。旧缓存缺 target 时必须先强制刷新并保留用户草稿；刷新失败、离线、无目标或多字段共用同一异常目标时零写入并提示重试。当前退房任务明确人工旧密码仍可显示，但只属于该任务。修改密码或显式同值核对前，客户端发送唯一 request ID并读取不含密码值的影响预览；服务端成功后只接受版本 1、显式 updates 数组且每项具备有效 task ID/type/权威字段的回执，把实际受影响 source 的最终值/权威状态合入当前卡并落盘，不等待前后 7 天全量列表。未知版本、不完整现代回执必须立即视为结果未确认：不走 legacy 本地 patch、不显示成功、不清除 operation 身份，并安排后台权威刷新；只有完全不带现代回执 marker 的真实旧后端成功响应可走兼容 patch。其他日期缓存由无密码 authority marker 失效；同 operation 的脱敏 SSE 不重复触发全量读取，check-in 保存只让回执覆盖的同源同序/旧序事件复用既定投影刷新，更新序号、其他客户端/未知事件、成员关系及只读历史撤权仍保留原安全刷新。旧 strict Root 若在事务前明确以 schema 400 拒绝 `operation_id/items`，Mobile 只可把无歧义逐任务值折叠成旧字段并重试一次；网络错误、5xx、409、不确定结果或不同逐任务值不得自动重试。回执缺失、响应丢失、缓存落盘失败及会改变角色投影的 check-in 时间只在保存结束后后台协调，不能恢复旧值或伪报传播结果；保存/传播本身失败仍保留草稿且不伪报成功。未核对只限制“密码已核对”的声明，不阻断其他客服字段或整项任务。
- **Response-loss and per-task rule:** one manager save attempt keeps a stable operation ID across a network/response failure and uses that same value for password verification. Combined cards must send checkout/checkin time in per-task items bound to the exact old/new password target; missing or wrong-direction targets fail closed, while shared guest requests remain limited to the exact active source IDs. The server must replay the same actor/ID/recursively normalized payload without new receipts or events, reject the same ID with a changed payload, and accept a later intentional edit under a new ID. The client must not use content-wide deduplication across completed edits.
- **Related CRLs:** `root/CRL-20261104-005` / `mobile/CRL-20261104-002`; response-loss follow-up `root/CRL-20261105-006` / `mobile/CRL-20261105-001`; local receipt optimization `root/CRL-20261106-001` / `mobile/CRL-20261106-001`; preserves `root/CRL-20261102-001` / `mobile/CRL-20261102-001` and supersedes the cross-order display assumptions in the earlier `CRL-20261101-004` pair.

### Test-to-invariant mapping

- `src/screens/tasks/ManagerDailyTaskScreen.render.test.tsx` — 显示待核对/已关联来源，先预览关联影响，再以同值 `password_verification` 保存；空值 + pending + checkout-only source 会刷新出准确 check-in target并保留草稿；双字段同改使用两侧精确 source，合卡退房/入住时间写入不同 task item；纯退房钥匙只补 checkout 侧；离线/缺目标零写入；同一失败保存重试复用 operation ID，成功后的后续编辑使用新 ID，密码 request ID 与 operation ID 相同；未知/不完整现代回执不写缓存、不发成功通知并立即安排权威刷新，随后有效回执重试复用同一 operation ID；版本化回执保存不调用阻塞式 15 天刷新，立即重开保持新值；必要投影协调只由屏幕发出一次，真实日期桶切换的短暂空态不再触发第二个详情 fallback，网络 Promise 未结束时也先解除保存状态；从未解析成功的初次无缓存路由仍补查一次，同一挂载页面切换 token/角色/权限 authority 后也必须重新补查。
- `src/lib/managerTaskSaveOperation.test.ts` — 完整 payload 递归规范化排序，不受 operation/password request ID 或对象插入顺序影响；checkout/checkin 时间只写精确 old/new target，缺目标 fail closed；响应丢失重试复用 ID，内容变化或成功后新编辑生成新 ID。
- `src/lib/managerTaskSaveReceipt.test.ts` — 合卡 checkout/check-in 精确侧、人工保护最终值、关联 source、钥匙/时间/客需、多 source 序号和迟到旧回执保护；只接受 exact v1 + 显式 updates，且逐项验证 task ID/type、权威字段和值类型；未知版本、空壳/畸形 entry 与不完整 shape fail closed，并区分真实 legacy 成功响应。
- `src/lib/workTasksStore.test.ts` — 未归属 `password_authority` 事件仍触发权威刷新；本 operation 的 receipt/SSE 去重零列表请求；投影回执覆盖的同序 guest-ready 回声与屏幕协调合计一次列表请求，而更新序号事件在当前在途刷新后继续执行第二次权威请求；authority marker 使其他日期旧缓存失效；旧列表响应只叠加精确本地字段并保留无关远端更新；未知/不完整 receipt 不写缓存并要求后台协调。
- `src/lib/api.ts`、`src/lib/api.test.ts` — preview 只发送 task IDs/字段且不接收密码；save 使用版本化权威回执；旧 strict Root 的未知键 schema 400 只触发一次同 URL/method legacy 重试，逐任务值无歧义折叠，其他错误和冲突值零重试。
- `src/lib/turnoverDisplay.test.ts`、`src/screens/tasks/ManagerDailyTaskScreen.render.test.tsx` — Root 周转投影明确为空时，禁止从顶层旧缓存恢复旧/新密码；明确 pure-checkin/pure-checkout 时隐藏并拒绝操作不适用字段；密码 target 只取精确 field mapping，缺失或碰撞 fail closed，不回退 active execution source；只有完全缺少任务类型与 `turnover_display` 的 legacy payload 才使用顶层显示值。

### Delivery boundary

- Root 后端必须先完成并部署，之后才可发布 Mobile OTA。单独 OTA 不会修复来源选择、事务或服务端回执；本纠正不新增数据库迁移，但 Mobile 源码变更意味着后续发布需要新的 OTA/native delivery 授权。
- 旧 strict Root 的兼容请求必须移除其拒绝的 `operation_id`，因此该旧后端只能保证可保存并后台刷新，不能提供 MZ-091 的 operation-level 响应丢失幂等；若 legacy 请求执行后响应丢失，重试可能重复事件/通知。Root-first 是强制发布顺序，完整响应丢失安全只在配套 Root 上成立。
- 不扩大角色权限、不读取或记录密码明文到审计、不自动修历史密码、不清缓存/草稿/上传队列，不改原生依赖或 runtime。真实账号、iOS/Android、弱网、数据库迁移和发布均未验收。

## FR-P1-UPD-01 — OTA 已下载与实际生效提示

- **Status:** active; MZ-083 controlled-restart follow-up is a local candidate, not committed, pushed or released.
- **Maintenance scope:** Mobile root update observer, versioned notice persistence, global restart-safety registry, persisted draft/upload queues, “我的” update entry and compiled release notes.
- **Last reviewed:** 2026-11-03 UTC
- **Business outcome:** 只有 Expo Updates 明确提供已下载目标时显示“更新已下载”；只有实际运行 `updateId` 与目标一致或相对已知运行版本真实变化后，才显示一次“更新完成”。已下载目标提供“现在重启并更新”和“稍后”；主动重启前必须同时确认 App 在前台、下载目标仍相同、没有未保存输入、照片草稿、上传或提交，并在调用 native reload 前再次做无异步间隙的状态预约。首次安装、回退、应急启动、缓存缺失/替代和未知元数据不得伪报成功，也不得调用 reload。
- **Related CRLs:** `mobile/CRL-20261025-001`; `mobile/CRL-20261103-005`.

### Test-to-invariant mapping

- `src/lib/appUpdateNoticeState.test.ts` — 首装不误报、pending/ack 去重、running updateId 生效、漏观察 pending、startup 未稳定、rollback/emergency/cache missing/replacement、损坏存储与缺失发布说明。
- `src/lib/appRestartSafety.test.ts` — 运行时编辑、持久草稿、上传/提交队列、损坏存储 fail-closed、最终检查后的竞态与单次预约。
- `src/components/AppUpdateNoticeProvider.test.tsx` — SDK downloaded 提示、现在重启/稍后双入口、全局阻断解除、目标元数据缺失、重复点击、native reload 失败及检查/下载状态。
- `src/screens/tabs/MeScreen.test.tsx` — “我的”入口可见并打开提示。

### Delivery boundary

- 不主动调用 OTA check/fetch；只对 SDK 已确认 pending 且目标 ID 未变化的已下载更新调用 reload。不修改原生 `ON_LOAD`、runtime、channel、依赖、上传队列、草稿或媒体内容。
- 本地阻断只保护已登记的编辑面、持久草稿和队列；iOS/Android 真机、真实 reload、后台切换、系统强杀、真实 rollback、离线与受保护生产资料仍需发布前后单独验收。

## FR-P2-NOT-01 — 管理详情临时通知单一入口

- **Status:** active; selected local commit candidate, not released.
- **Maintenance scope:** Mobile `ManagerDailyTaskScreen` historical and active manager detail.
- **Last reviewed:** 2026-10-26 UTC
- **Business outcome:** 每日清洁管理详情只在原“当天任务临时通知”完整区块显示临时通知、照片及清洁/检查知晓状态；历史只读资料卡不得再次渲染同一通知。其他仅依赖 `WorkRecordReadOnlyInfo` 的页面继续保留原只读通知入口。
- **Test-to-invariant mapping:** `src/screens/tasks/ManagerDailyTaskScreen.render.test.tsx` verifies a read-only work record with a synthetic notice renders one heading and exactly one canonical `GuestLuggageCard`, with acknowledgement summary preserved and the upper duplicate omitted.
- **Delivery boundary:** 不删除通知或照片，不改变下方编辑/只读规则、知晓状态、后端鉴权或生产数据；真机与真实受保护照片未验收。
- **Related CRLs:** `mobile/CRL-20261025-002`.

## FR-P1-TSK-08 — 自完成合卡状态保持清洁源权威进度

- **Status:** active; selected local BO717 commit candidate, not released.
- **Maintenance scope:** Mobile management task-card status presentation; paired Root exact-source projection is `root/CRL-20261025-004`.
- **Last reviewed:** 2026-10-26 UTC
- **Business outcome:** 可靠同一次周转的自完成退房与关联入住合成一张卡时，入住的未分配或待处理检查阶段只能补充入住资料，不得把整卡从清洁源真实进度改成“待检查”。Mobile 只接受 Root 标记为权威、准确双 source 且与当前 active source 完全一致的 `self_complete_progress`；普通检查、取消、来源冲突、不同周转、缺失或旧缓存标记全部 fail-closed。
- **Related CRLs:** `root/CRL-20261025-004` / `mobile/CRL-20261025-004`.

### Test-to-invariant mapping

- `src/lib/taskVisualTheme.test.ts` — BO717 形态显示待挂钥匙；普通 same-day、取消、来源不一致、人员冲突或无权威字段继续使用原状态。
- `src/lib/workTasksStore.test.ts` — 同一准确 source 的实时补丁可更新权威自完成进度，刷新/重新进入不依赖临时 UI 推断。

### Delivery boundary

- 不改变人员、任务模式、源记录、历史阶段、媒体、上传队列或生产状态；Root 必须先部署，再发布 Mobile。
- 合成列表测试及 Expo Web 预览不能替代真实账号、原生 iOS/Android、生产源记录与弱网验收；BO717 照片是否上传成功是独立调查，不属于本修复。

## FR-P1-MED-11 — 历史房间完成照与补品记录准确分类

- **Status:** active; MZ-082 selected local commit candidate, not pushed or released.
- **Maintenance scope:** cleaner and inspector historical read-only media presentation; shared scene-photo classification with the manager view.
- **Last reviewed:** 2026-10-26 UTC
- **Business outcome:** 清洁历史页必须把清洁房间完成照显示在清洁本人完成照片区，不得把 `remote_tv`、吸尘器、浴室下水口或新旧厨房模板照片冒充消耗品。检查历史页不得展示清洁人员房间完成照，只保留受权的客人钥匙、真实补品及检查人员自己的检查记录。真实补品、历史下架补品及未来未知补品继续作为只读记录保留；缺失状态显示“待确认／未记录”，不得伪造“现场够用”。
- **Related CRLs:** `mobile/CRL-20261024-012`; preserves `mobile/CRL-20261024-004`, `mobile/CRL-20261024-005`, and paired MZ-081 exact-source authorization.

### Test-to-invariant mapping

- `src/lib/cleaningScenePhotoTemplate.classification.test.ts` — 新旧厨房模板、遥控器、吸尘器、下水口、旧客厅混存的共享分类；真实、下架和未知补品不得误分类。
- `src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` — 清洁历史只读页把完成照移回原完成分区、URL去重，并保留真实及下架补品且无写控件。
- `src/screens/tasks/InspectionPanelScreen.test.tsx` — 检查历史只读页完全不渲染清洁完成照，真实补品和检查人员自己的检查照仍保留，且补品区无新增、拍照或提交按钮。

### Delivery boundary

- 不修改 Root 鉴权、数据库媒体记录、上传队列、任务状态或活动任务编辑规则；不移动、删除、重传或重写任何真实照片。
- Expo Web 合成预览和 Jest 不能替代原生 iOS/Android、真实受保护媒体、弱网及旧设备缓存验收；提交、推送、OTA、APK 均需另行授权。

## FR-P1-MED-10 — 检查补品照缩略图与大图准确来源一致

- **Status:** active; MZ-081 local candidate, not released.
- **Maintenance scope:** mobile InspectionPanel media context; paired Root authorization.
- **Last reviewed:** 2026-10-24 UTC
- **Business outcome:** 活动及本人获准历史补品图片和大图都携带 Root-issued source IDs / inspector scope，服务端确认同源或唯一可靠周转及检查职责；缺权限保持403，不从房号日期猜关联，不开放上传修改删除或原清洁完成/问题照片。
- **Test-to-invariant mapping:** `src/screens/tasks/InspectionPanelScreen.test.tsx` sufficient：活动及历史补品缩略图和点击大图的scope/source相同；`src/lib/cleaningMediaCache.test.ts` sufficient：403不生成缓存图片、权限失效后必须重新鉴权。由完整 `npm run check:ci` 执行。
- **Last verification:** `mobile/CRL-20261024-008`, not committed, 2026-10-24; complete check:ci passed 78 suites / 677 tests and paired Root backend gate passed.
- **Related CRLs:** `root/CRL-20261024-008` / `mobile/CRL-20261024-008`.
- **Delivery boundary:** Root先部署；不修改媒体或队列。真机、生产私有媒体与弱网未验收。

## FR-P1-MED-09 — 挂钥匙视频受权回看与完整播放器

- **Status:** local MZ-080 candidate; not committed or released.
- **Maintenance scope:** exact-source video URL, CleaningMediaVideo, historical InspectionPanel key media and InspectionComplete playback.
- **Last reviewed:** 2026-10-24 UTC
- **Business outcome:** 正确来源和原有角色权限下可只读回看挂钥匙视频；照片和视频上下独立全宽，完整标签/画面；明确播放、暂停、进度、全屏、加载、失败与读取重试。历史补品资料保留已保存内容但不渲染任何新增、编辑、拍照、改状态或提交控件；活动页不变。读取重试不触发上传或业务保存。
- **Related CRLs:** `mobile/CRL-20261024-005`; existing Root variant=source authorization/Range contract unchanged.

### Test-to-invariant mapping

- `src/lib/cleaningMedia.test.ts` — 历史 display ID 不进入视频 source 请求；准确 source、scope、Bearer 保留，错误来源拒绝。
- `src/components/CleaningMediaVideo.test.tsx` — native受权source/控件，解码错误与同源重试、换源清状态/纵向比例，Web受权Blob读取与403失败关闭/撤销。
- `src/screens/tasks/InspectionPanelScreen.test.tsx`, `src/screens/tasks/InspectionCompleteScreen.test.tsx` — 活动/历史门禁和媒体调用契约回归；历史补品保存值可见且写控件不渲染。

### Delivery boundary

- 不改变上传队列、任务状态、人员权限、源记录、原生配置或依赖；真实受保护视频、iOS/Android设备和弱网仍需单独验收。网页合成视频预览不是原生验收。

## FR-P1-TSK-07 — 清洁历史详情按真实模式只读恢复

- **Status:** active; MZ-078 local candidate, not committed or released.
- **Maintenance scope:** `mobile` cleaner historical `CleaningSelfComplete` presentation and exact-source media hydration.
- **Last reviewed:** 2026-10-24 UTC
- **Business outcome:** 普通同日检查、自完成和入住中清洁的历史记录必须沿用清洁页面原有顺序，但只显示各自真实模式的内容。普通同日检查不得套用清洁自完成的挂钥匙要求；只有真正 `self_complete` 才显示清洁本人同源的挂钥匙视频。客人钥匙、补品和完成照片仅从 Root 授权的准确 source task 读取，检查内容和其他任务媒体不得借入。历史读取失败必须与“无记录”分开，并允许安全重试；补品区保留已保存状态、数量、照片和备注，但不渲染新增、编辑、拍照、改状态或提交控件；只读页不得重新执行原任务必填门槛或提交。
- **Related CRLs:** `mobile/CRL-20261024-004`; preserves Root form-photo scope and `mobile/CRL-20261024-003` upload-queue protections.

### Test-to-invariant mapping

- `src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` — AU2117-shaped ordinary same-day history, true self-complete history, stayover/active mode, exact-source guest-key/restock/completion media, an old saved supply absent from a non-empty current catalog, cross-source/inspection rejection, neutral per-area load failure/manual retry, saved supplies visibility and complete absence of historical write controls.
- `src/screens/tasks/CleaningSelfCompleteScreen.tsx` — mode-aware lockbox section, exact-source read-only hydration, neutral historical status and failure/empty distinction.

### Delivery boundary

- 不改变 Root 鉴权、任务安排/状态、清洁或检查提交契约；不清理、迁移、回放或重传本机媒体和上传队列。
- Expo Web 预览和 Jest 不能替代原生 iOS/Android、真实账号、弱网或旧设备队列验收；提交、推送、OTA 和生产操作均需另行授权。

## FR-P1-TSK-06 — 延期检查与当天入住可靠合卡展示

- **Status:** active; original combined MZ-075/MZ-076 candidate is released, and the 2026-10-27 true-deferred title follow-up is fixed locally but not committed or released.
- **Maintenance scope:** `mobile` management task-list presentation; paired Root relation, projection and save target are `root/CRL-20261024-002`.
- **Last reviewed:** 2026-10-27 UTC
- **Business outcome:** 只有 Root 明确标记为同一次可靠周转的延期检查 + 当天入住，Mobile 才显示一张带“是延期检查”的卡及真实 `原退房日期 → 本次检查日期`。标题只描述展示日真实任务；历史 checkout source 不能让延期执行日冒出“退房”，当天确有 checkout 时只接受 Root 明确下发的权威事实。入住安排和分配状态来自入住 source；真实未分配不能继承延期计划检查人，保存成功后的已分配必须由下一次权威投影确认。普通入住、不同周转、歧义来源和缺失日期不得由客户端猜测或误标。
- **Related CRLs:** `mobile/CRL-20261024-001`, `mobile/CRL-20261027-001`; paired `root/CRL-20261024-002`.

### Test-to-invariant mapping

- `src/lib/cleaningInspection.test.ts` — 包括 `inspection_mode=deferred` 的真实合卡形态：历史退房 source 在延期执行日只生成“入住”；Root 明确下发当日 checkout 时仍显示“退房 入住”；缺权威当日事实时不按旧时间猜测。
- `src/screens/tabs/TasksScreen.test.tsx`、`src/screens/tasks/TaskDetailScreen.test.tsx` — 列表与详情均消费相同标题 helper；admin、offline_manager、customer_service 列表显示“是延期检查”/真实日期/入住执行人，详情标题保持一致；真正未分配保留“未分配”；普通入住没有延期标签。
- `src/lib/api.ts` — 只声明 Root 的结构化字段；客户端不按房号日期配对。

### Delivery boundary

- 必须先部署配套 Root，再发布 Mobile；单独 Mobile 不会创造合卡或修复保存目标。
- 不改变任务权限、状态、底层来源、媒体、检查费、上传队列、缓存清理或原生依赖。列表测试不能替代真机、生产账号或保存后刷新验收。

## FR-P1-MED-08 — 可重下缓存预算与未同步媒体保护

- **Status:** active; MZ-036 isolated local candidate, not released.
- **Maintenance scope:** `mobile` task cache、inspection draft recovery、local media housekeeping、lockbox queue/status UI.
- **Last reviewed:** 2026-10-15 UTC
- **Business outcome:** App 本地存储压力只允许淘汰明确可从服务端重新下载的任务列表缓存，不得删除检查草稿、提交队列、上传队列或未同步媒体。照片已复制但草稿数据库写入失败时必须保留可恢复的文件引用；媒体引用扫描任一失败必须停止孤儿清理。同一挂钥匙视频继续只有一个真实上传/业务保存所有者，页面必须区分本地待上传、上传中、失败、已上传待保存与已同步，删除文字不得把本地预览误报为上传成功。
- **Related CRLs:** `mobile/CRL-20261015-001`; preserves `mobile/CRL-20261003-002` and `mobile/CRL-20261009-001`.

### Test-to-invariant mapping

- `src/lib/downloadableCacheMaintenance.test.ts`, `src/lib/storage.test.ts` — 只清理 allowlist 任务缓存，按过期/数量/字节预算回收；`SQLITE_FULL` 单次回收重试不触及草稿或队列。
- `src/lib/inspectionPanelDraft.test.ts`, `src/lib/localMediaHousekeeping.test.ts` — 数据库写失败时恢复快照保留 URI；任一引用读取/解析失败时不删除媒体。
- `src/lib/inspectionMediaQueue.test.ts` — 并发、等待超时和迟到成功继续复用单一 Promise，持久化临时错误失败也不得启动第二上传所有者。
- `src/screens/tasks/InspectionCompleteScreen.test.tsx` — 本地、待上传、上传中、失败、已上传待保存和已同步状态/删除文案与实际队列字段一致。

### Delivery boundary

- 不清空 App 数据、缓存或真实设备媒体；不改变 Root API、鉴权、任务状态、数据库、原生配置或依赖。专项 Jest 不能证明 Android 真实 6 MB 限额、物理磁盘耗尽、弱网或旧安装包 runtime；真机与 OTA/native build 需单独授权。

## FR-P2-TSK-04 — 任务页 Wi-Fi 名称自适应显示

- **Status:** active; local MZ-037 candidate, not released.
- **Maintenance scope:** `mobile` task list presentation only.
- **Last reviewed:** 2026-10-16 UTC
- **Business outcome:** 任务卡片必须完整显示 Wi-Fi 名称；普通宽度允许名称在自身列内多行，窗口宽度不大于 390 或字体比例不小于 1.2 时名称与密码纵向排列。复制控件必须留在 Wi-Fi 标题行，不能覆盖名称、密码或标签；点击卡片仍复制密码。
- **Related CRLs:** `mobile/CRL-20261015-002`.

### Test-to-invariant mapping

- `src/screens/tabs/TasksScreen.test.tsx` — 锁定 390px/1.2 阈值、320px + fontScale 1.4 的虚构长名称无单行限制、纵向详情样式，以及原密码复制调用。
- iOS Simulator localhost-only fake-data preview — 正常字号确认长名称多行完整，辅助功能字号确认纵向详情与复制控件无重叠。

### Delivery boundary

- 不改变 Wi-Fi 数据来源、密码内容、复制目标、API、数据库、任务权限、原生依赖或发布配置。
- Android、横屏、物理设备与生产数据未验证；Web 预览受基线 `expo-file-system` 运行时错误阻塞。

## FR-P1-TSK-05 — 客服清洁任务原编辑页与授权动作共存

- **Status:** active; local MZ-036/MZ-037/MZ-043 integrated candidate, not released.
- **Maintenance scope:** `mobile` customer-service cleaning-task routing, original `ManagerDailyTask` editor, and guest-ready action controls.
- **Last reviewed:** 2026-10-16 UTC
- **Business outcome:** 客服从任务列表、通知/深链、通知详情和历史搜索进入清洁任务时必须继续打开原 `ManagerDailyTask` 编辑页，保留退房/入住时间、新旧密码、钥匙套数、客需、保存、临时通知、钥匙照片/视频及全部清洁/检查/补货媒体区域。只有当前角色为 `customer_service` 且服务端 `available_actions` 明确给出既有入住通知或钥匙外挂动作时，才在原编辑页显示对应按钮；不得由客户端自由文本、任务类型或旧缓存自行推断权限。
- **Related CRLs:** `mobile/CRL-20261016-001`; preserves the server-authoritative action contract covered by `mobile/CRL-20261011-002`.

### Test-to-invariant mapping

- `src/lib/workTaskActions.test.ts` — 固化既有 guest-ready action 分类、当前角色与服务端动作过滤。
- `src/screens/tabs/TasksScreen.test.tsx` — 即使存在钥匙外挂动作，客服任务卡仍进入原 `ManagerDailyTask` 编辑页，并与 MZ-037 Wi-Fi 呈现回归共存。
- `src/screens/tasks/ManagerDailyTaskScreen.render.test.tsx` — 同时验证可编辑时间/密码、两个动作按钮、临时通知位置、钥匙照片/视频和全部照片分区标题及顺序。
- `src/screens/tasks/ManagerDailyTaskScreen.test.ts` — 保留原编辑页数据加载、保存与既有行为边界。

### Delivery boundary

- 不改变 Root API、服务端 `available_actions`、角色、版本校验、幂等键、保存 payload、缓存更新语义、数据库、原生依赖或发布配置。测试和预览只使用隔离虚构 fixture；不得触发生产登录、保存、按钮动作或数据写入。物理设备、Android、EAS/native build、OTA 与生产动作需单独授权。

## FR-P1-DEV-01 — Mobile 固定开发 Preview 活动心跳

- **Status:** active; local integrated candidate, not released.
- **Maintenance scope:** `mobile`; paired idle controller is root/CRL-20261010-003.
- **Last reviewed:** 2026-10-10 UTC
- **Business outcome:** 只有显式固定 dev Preview 才从 App 根交互上报活动；普通开发、TestFlight、生产和 OTA 不启用，也不因报告失败影响业务。
- **Related CRLs:** `mobile/CRL-20261010-003`.

### Test-to-invariant mapping

- `src/components/DevPreviewActivityBoundary.test.tsx` — 覆盖显式门禁、本机 URL 和真实交互节流。
- `src/components/DevPreviewActivityBoundary.disabled.test.tsx` — 非 Preview 不包装 App、不订阅 AppState 且不报告。

### Delivery boundary

- 不启动 Preview/Metro，不改变业务 API、数据库、原生依赖或发布通道；真实设备交互另行验收。

## FR-P1-TSK-03 — 每日任务分组、Melbourne 跨日与客人通知记录

- **Status:** active; local integrated candidate, not released.
- **Maintenance scope:** `mobile`; paired Root API/schema are root/CRL-20261010-002，自动早入住/结构化钥匙外挂/当前角色 projection 候选为 root/CRL-20261011-001.
- **Last reviewed:** 2026-10-11 UTC
- **Business outcome:** 只在权威可见任务上把同房源/日期的入住与退房合并计一次，线下任务独立计数；Root canonical 入住时间严格早于 15:00 时自动提供通知状态，客服也可明确登记/取消结构化钥匙外挂，两条件任一成立即可记录/撤销通知。任何实际入住时间变化都会让旧通知资格代际失效：无剩余要求时隐藏，仍为早入住或仍有外挂时保留要求但恢复“未通知”；只有当前客服显示和执行四种动作，切换到 admin/manager/cleaner/inspector 后即使旧缓存仍有 projection/action 也全部隐藏；跟随 today 时按 Australia/Melbourne 零点自动切换，历史浏览不跳转。
- **Related CRLs:** `root/CRL-20261010-002`, `root/CRL-20261011-001`, `mobile/CRL-20261010-002`, `mobile/CRL-20261011-002`.

### Test-to-invariant mapping

- `src/lib/dailyTaskPresentation.test.ts` — 可见性先行、周转去重和线下计数。
- `src/lib/taskBusinessDate.test.ts` — 标准时、DST、下次边界与 today 跟随规则。
- `src/lib/workTaskActions.test.ts`, `src/lib/workTasksStore.test.ts`, `src/screens/tabs/TasksScreen.test.tsx` — 四种通知/钥匙外挂 action 保真与合并、当前角色切换隐藏、任何入住时间变化让旧通知失效且外挂要求保留、后台 `checkin_time`/guest-ready list 或 membership SSE 优先强制权威完整重取且保留媒体失效、含钥匙外挂 action 的客服任务进入详情，以及列表页面既有交互。Mobile 不从自由文本推断资格。

### Delivery boundary

- Mobile 不自行放宽 Root 可见性或权限，不解析 `guest_special_request` 或订单备注，不发送客人消息；只为即时缓存失效与显示复用既有 canonical `taskTime` helper，服务端资格代际仍以 Root 为准。paired migration 执行、真实 API/账号/设备/OTA 另行确认与授权。

## FR-P1-TSK-02 — 日常任务执行列表权威可见性

- **Status:** active; MZ-099 is selected in the combined latest-Dev Root/Mobile candidate, not committed, pushed or released.
- **Maintenance scope:** `mobile`; paired Root projection is root/CRL-20261010-001.
- **Last reviewed:** 2026-11-09 UTC
- **Business outcome:** 审核中、已关闭任务不得进入日常执行列表；普通清洁员 `mine` 与管理角色 `mine` 继续排除未分配任务。唯一新增例外是 Root 明确投影为可见、已排期且仍有效的未分配 `stayover_clean`：只有 admin、offline_manager、customer_service 的管理模式 `all` 视图显示并进入既有安排流程。客户端不得把它当周转任务、不得仅凭标题猜测、不得借普通未分配线下开关放宽，也不得让维修、深清、日用品等 assignment-first 类别进入。服务端显式拒绝、来源工作流状态和类型别名优先，未知房源跟进来源 fail-closed，普通合法完成任务保留。
- **Related CRLs:** `mobile/CRL-20261010-001`; MZ-099 pair `root/CRL-20261103-005` / `mobile/CRL-20261109-002`; historical Mobile source `mobile/CRL-20261103-006`.

### Test-to-invariant mapping

- `src/lib/dailyTaskExecutionVisibility.test.ts` — 审核状态、别名、分派、合法完成、显式投影，以及未分配入住中清洁只对 manager-all 放行的矩阵。
- `src/lib/workTasksStore.test.ts` — 权限投影缓存键区分 stayover 管理范围；完整激活 manager-all realtime 参数后，本地 patch、安全 SSE patch 与最新基线的 manager 保存权威回执均保留该任务，默认/mine helper 仍隐藏。
- `src/screens/tabs/TasksScreen.test.tsx` — admin、offline_manager、customer_service 管理列表显示 Root 已授权的未分配入住中清洁，同时继续隐藏未分配房源跟进。

### Delivery boundary

- 不删除审核/历史记录，不改变任务状态、人员、self-complete 流程、Root 角色鉴权或数据库；真实账号、缓存重进、iOS/Android 和发布验收另行执行。Root 必须先部署，再发布 Mobile。

## FR-P1-MED-07 — 挂钥匙视频上传与任务保存单一所有权

- **Status:** active
- **Maintenance scope:** `mobile`; paired with the Root immutable cleaning upload and lockbox-video receipt contracts.
- **Last reviewed:** 2026-10-09 Australia/Melbourne
- **Business outcome:** 同一个挂钥匙视频队列项在一个 App 进程中只能有一个真实上传和一个真实任务保存执行者。界面等待超时只结束本次等待，不得释放仍运行的底层任务、启动第二次请求或把 `LOCAL_MEDIA_LOCKED` 暴露给用户；迟到的上传/保存成功仍必须写回队列并继续后续业务保存。完成页只触发队列，不得直接调用第二套任务保存路径。本地视频必须保留到任务保存成功后才清理；App 重启后必须沿用持久化队列项的同一 `task_id + media_id + operation_id`，让服务端复用已成功的对象和业务 receipt，不能重新存储或重复挂载。
- **Related CRLs:** `mobile/CRL-20261003-002`, `mobile/CRL-20261009-001`; paired `root/CRL-20261009-001`.

### Test-to-invariant mapping

- `src/lib/inspectionMediaQueue.test.ts` — 并发队列处理与等待超时共享同一上传/业务保存 Promise；迟到成功覆盖临时超时并继续完成；持久化 `uploading` 在新进程语义下恢复且媒体上传和两条业务路由都沿用队列 ID；外部本地媒体锁冲突转为可重试中文状态且不泄漏内部错误码；上传成功前不删除本地文件。
- `src/lib/dayEndHandoverQueue.test.ts`, `src/lib/keyUploadQueue.test.ts`, `src/lib/inspectionPanelSubmitQueue.test.ts` — 所有持久化照片队列都发送稳定 task/media ID，并直接上传已持久化字节，避免 App 重启后重新压缩产生不同内容。
- `src/screens/tasks/InspectionCompleteScreen.test.tsx` — 挂钥匙完成页只调用 `processInspectionMediaQueue`，不直接调用 `uploadLockboxVideo`；密码任务、普通检查、客人已到达、离线本地队列与服务器禁用动作继续遵守原业务门禁。

### Delivery boundary

- 本条与 Root 配套改变上传/业务幂等参数，不改变水印、鉴权、任务成员资格、业务门槛、数据库 schema、生产配置或依赖。
- 单元测试不证明真实 iOS/Android 弱网、App 被系统杀死后的恢复、真实对象存储或生产任务最终状态；OTA/build、真实设备与生产验证均需单独授权。

## FR-P1-FIN-03 — 工作量反馈、私有证明、周结算确认与文件

- **Status:** active; business protection unchanged; the post-payment adjustment render assertion has a locally verified query-scope stability fix, not yet committed or release-ready.
- **Maintenance scope:** `mobile` self-service claim, settlement document and notification navigation screens; depends on root/CRL-20260911-002 evidence API, root Phase 3 workflow API, root/CRL-20260911-003 Phase 5 document/notification API and root/CRL-20260913-003 date-effective claim options contract.
- **Last reviewed:** 2026-10-28 UTC
- **Business outcome:** “我 → 费用结算”提供普通工作量反馈和本人周结算两个主入口。普通反馈默认先显示历史记录，按工作日期从新到旧分组，同一天保留每条独立反馈；右上角“新增”打开独立填写层，草稿或需补充资料的记录可从详情继续修改。新增时先选工作日期，仓管、加班、补贴、上新房、编外合作和其他费用六类始终可主动选择；试工不再作为自助反馈选项。已配置费用规则时底层按次、按天或按小时由规则决定，并在填写和已提交反馈详情中显示当天生效单价、含/未含 GST 口径、预计结算金额及 GST；未配置或预估暂不可用时仍可先提交并交由公司核对。金额类收金额，按次类收工作量，按小时通过 iPhone 风格双列滚轮收开始/结束时间，上新房另收房源编号且照片选填，其他类型仍需照片或截图。时间使用 24 小时制和 5 分钟步进；工作日期以澳洲常用的 `日/月/年` 显示，通过底部整月日历录入，服务端值仍为 `YYYY-MM-DD`。周结算页由本人先读取上一完整周权威预览，但周卡片不能直接提交：第一步必须打开逐日明细，核对已计入项目、金额以及尚未计入的待公司核对反馈；第二步明确勾选确认后才能提交给财务。即使部分费用规则未配置也可先提交，状态显示“已提交，待财务核对”。财务有问题时退回并显示原因，本人通过“查看并再次确认”核对最新金额，再点“确认并重新提交”；无问题由财务转账并直接确认已付款。原有补充工作/费用、现有结算核对、日期汇总、唯一当前 PDF、前台聚焦刷新和无定时轮询边界继续保留。
- **Protected behavior:** 普通反馈列表必须先于新增表单出现，以 `service_date` 从新到旧分组；同日记录只能归组、不得合并金额或状态，整行进入详情，旧的整宽“查看详情”按钮不得恢复。右上角“新增”只在工作量反馈页显示，必须保留至少 44pt 触控区；独立填写层关闭不清草稿，草稿或 `returned` 记录继续通过详情进入编辑。普通反馈类型来自配套 Root 日期有效 options，但是否配置费用规则不得隐藏六类主动反馈或禁用提交；清洁、检查、周固定和试工不得出现在新建入口，多个已配置编外计费口径只显示后端按优先级选定的一项，未配置时默认收工作量，历史试工只读。切换类型必须清空不再适用的金额、数量、房源和时间字段，但保留已选择照片，避免隐藏字段误提交或媒体丢失。时间滚轮必须限制小时 `00–23`、分钟 `00–55` 且按 5 分钟吸附；滚动选值、标题 `HH:mm` 和确认写回必须一致，取消或点背景不得写入。工作时长的计算与提交继续使用整数分钟；实时摘要、反馈详情和网页管理端必须格式化为同一“小时 + 分钟”口径，禁止显示除以 60 产生的浮点小数。预计金额只能读取配套 Root 权威接口，不在客户端复制费率或 GST 算法；日期、类型、时长/数量/金额变化后重取，已提交反馈详情也必须以自身日期和工作量重新读取同一权威接口，并在关闭或切换详情后丢弃迟到响应。`$35/小时`、70 分钟、已含 GST 的标准展示为预计总额 `$40.83`、其中 GST `$3.71`；接口失败、GST 未确认或规则未配置必须显示非阻断提示，不能阻止反馈或隐藏既有详情。普通反馈草稿和每张结算单的补充草稿按当前用户隔离；claim/media ID 在重试期间保持稳定。结算内日历使用 `week_start` / `week_end` 禁用周外日期，日期格式转换不改 API payload。详情 GET 与本地草稿并行加载期间必须隐藏 PDF、明细、确认和反馈操作，关闭后的迟到响应不得重新打开详情。本人文件必须按当前 `status` 匹配 `document_stage` 并只选最新版，禁止回退旧状态 PDF。证明只使用本人认证路由，选择后持久化压缩 JPEG，每次最多 5 张；除上新房照片选填外，上传、claim 提交或结算重新核对任一步失败都必须保留草稿和临时文件，只有配套 Root 原子业务端点整体成功或用户明确重置才清理。纯文字结算问题继续使用原有说明端点，不另建金额反馈。PDF 只使用本地 cache URI 进入当前周结算 modal 内的 WebView 底部弹层，关闭/分享按钮均为 44×44 `AppIconButton`。日期汇总只改展示，不改原始行项和金额；未经公司核对的补充金额只进入预计总额。本人列表首次进入、页面重新聚焦及前台恢复时同时读取 claim、结算列表和上一完整周预览；自动生命周期触发在 10 秒内去重，同一时刻复用一个进行中的请求，手动下拉仍强制刷新，禁止定时轮询。周提交预览失败时不得阻断工作量反馈或既有周结算列表，只能在周结算页显示局部错误和手动重试；失败预览不得继续显示旧提交按钮。初次提交卡片只能进入“核对明细”，不得直接调用提交端点；逐日权威行项和未计入的本人反馈必须分区展示，待公司核对项目不得混入预计总额。只有进入第二步并明确勾选确认后，才能携带当前预览 `confirmation_token` 提交；提交期间按钮禁用，服务端提示预览变化时必须返回第一步并刷新。初次提交只能来自 `not_submitted` 预览，重复服务端提交必须幂等；`confirmed` 显示“已提交，待财务核对”，`awaiting_confirmation` 只表示财务退回后的“待你再次确认”。初次提交不触发本人确认通知；退回通知仍只打开 `Me.PersonnelSettlement`。Photo ID 不得当作工作证明。
- **Generic subsidy override:** 自 `mobile/CRL-20261002-001` 起，上述“六类始终可选”和新的“其他费用”入口描述由本条覆盖：新建工作量反馈只保留一个通用“补贴”入口，字段固定为“补贴内容”“补贴金额 AUD”和证明照片；界面不得列举或提示停车费、油费、高温补贴、雨补等具体项目。补贴不依赖费用规则，填写金额就是预计最终总额；财务可调整并决定是否计入。历史 `custom_amount` 记录继续显示，`draft/returned` 历史记录仍可从详情修改，但新建表单和周结算补充区不得再提供“其他费用”按钮。周结算补充金额不得按已有规则口径额外加 GST。
- **Weekly submission total override:** 自 `mobile/CRL-20261003-001` 起，上述“待公司核对反馈不得混入预计总额”和“部分费用规则未配置也可先提交周结算”的旧描述由本条覆盖：合作方在第二步必须一次确认基础工作、已审核反馈、仍待财务审核反馈、Subtotal、GST 和应付总额；待审核反馈按本人提交的工时、数量或最终金额进入权威预览，并显示已经包含的条数。无法完整计算时只能先补齐资料或规则，不得提交不完整周总额。财务核定与提交快照完全一致时可直接付款；只有财务调整或不纳入导致项目、工作量或金额变化时，移动端才显示退回后的再次确认流程。财务把异常结算作废后，Root 必须重新返回可提交预览；移动端显示“待重新提交”和原作废历史，并让本人重新进入同一两步核对，不得把 `void` 只展示为无操作终态。该入口不得局限于上一完整周：任何历史 `void` 卡片都必须显示“重新核对并提交”，点击后使用该卡片自己的 `week_start` 读取权威预览，再进入相同两步确认流程。
- **Submitted-edit and pending-pricing override:** 自 `mobile/CRL-20261011-004` 起，上一条“无法完整计算时不得提交”的边界由本条覆盖：本人可以先提交完整工作明细、已计小计和 Root 返回的待计价项目；待计价必须逐项显示日期、类型、说明与原因，明确不按 `$0` 合并，并告知资料或单价补齐后会退回重新确认完整总额。逐日展示固定拆为基础工作、额外工作和补贴，三个分类各自显示金额，补贴不得并入基础工作文案。仓管、加班、补贴、上新房和编外合作五类都必须在表单与周核对中可见。
- 新增反馈不得自动写入“今天”：未确认日期时显示 `--`，费用类型和提交保持不可用；日历确认后才写入 `service_date`，提交前再显示工作日期及所属周。`submitted` 反馈详情必须提供修改入口，提交 `expected_updated_at` 防止覆盖并发更新；取消核对或关闭页面不得丢失草稿。日期跨周修改前必须明确显示原周与目标周，`2026-09-28` 和 `2026-10-03` 均应显示为 `2026-09-28–2026-10-04`，不能因为当前日期是 `2026-10-11` 而漂移。Root 拒绝并发、已核准或已付款期间修改时，移动端必须显示可理解中文并保留草稿。
- **New-property time contract:** 上新房继续复用后端 `new_property_task` 类型标识，但费用口径统一为每小时。移动端不得显示“工作量”文本框；必须收集房源编号、开始时间、结束时间并实时显示“几小时几分钟”，已配置规则时显示“$/小时”并由配套 Root 按实际分钟返回预计金额。提交保留起止时间且不发送数量，照片继续选填。
- **Date-change persistence contract:** 新增或修改反馈时切换工作日期只能更新日期和当天费用规则提示，不得清空已选择类型、房源编号、金额/数量、工作说明或本地照片；已填写的起止时间必须保留时分并换算到新工作日期，避免用户重新填写或提交旧日期时间戳。
- **2026-10-12 explicit draft-session override:** 新增与修改必须在打开时固定显式模式、generation 和独立 scope：新增只读写 `create`，每条修改只读写 `edit_<claimId>`。恢复完成前禁止自动保存和提交；关闭/返回保留当前 scope，成功只清当前 scope。旧默认或错放 scope 草稿必须先无损迁移到自身 scope 且不得删除媒体；迟到恢复、重复点击或跨 claim 响应不得覆盖最新会话。create 草稿不得含 `claim_id`，因此新增路径绝不能 PATCH 旧反馈。`confirmed` 编辑保持开放，只有 `finance_approved` / `paid` 继续按服务端锁定。
- **Validation:** `src/lib/personnelClaimDraft.test.ts` 固化用户/结算 scope 隔离、上传中断恢复、稳定 ID、5 张上限、`2026-10-03` 与并发版本透传；`src/screens/me/PersonnelSettlementScreen.test.tsx` 固化列表优先、五类入口、日期未确认不使用今天、`9/28–10/4` 归周、`submitted` 修改、取消保留、跨周提醒、待计价单列与 partial 提交、基础/额外/补贴拆分、时间滚轮、上新房、最新 PDF 和既有两步周提交。`src/lib/personnelSettlementNotification.test.ts` 与 `src/screens/tabs/MeScreen.test.tsx` 继续保护通知和入口。真实提交、Android、横屏、放大字体和物理设备未验证。
- **Latest validation focus:** `PersonnelSettlementScreen.test.tsx` 必须断言上新房隐藏数量框、保留房源框、使用现有滚轮选择起止时间、显示统一时长、在无照片时提交时间而不是工作量，并在规则已配置时按“每小时”展示后端权威预估。
- **Date persistence validation:** 同一页面用例必须先填写上新房房源、起止时间和说明，再切换工作日期，断言字段与时长不丢失、options 按新日期刷新且最终 payload 使用新日期。
- **Test query stability:** `PersonnelSettlementScreen.test.tsx` 必须在真实两步结算页面中断言补发分栏、来源周、税前/GST 拆分、周汇总入口和最终提交；这些断言应复用同一综合核对流程并把文本查询限制在已定位的补发子树，避免为相同页面再建重复整屏渲染。Mobile 单 worker 与 Root 多 worker 完整门禁都必须通过；禁止跳过断言、增加 Jest 时限、降低 worker 压力或 mock 掉真实屏幕来放行。
- **Related CRLs:** `mobile/CRL-20261028-005`（最新多 worker 稳定性）、`mobile/CRL-20261028-004`、`mobile/CRL-20261011-004`、`mobile/CRL-20261003-001`、`mobile/CRL-20260926-001`、`mobile/CRL-20260924-005`、`mobile/CRL-20260924-004`、`mobile/CRL-20260924-003`、`mobile/CRL-20260924-002`、`mobile/CRL-20260924-001`、`mobile/CRL-20260922-001`、`mobile/CRL-20260914-004`、`mobile/CRL-20260914-003`、`mobile/CRL-20260914-002`、`mobile/CRL-20260914-001`；配套后端为 `root/CRL-20261011-003`、`root/CRL-20261003-003`、`root/CRL-20260924-004`、`root/CRL-20260924-003`、`root/CRL-20260924-002`、`root/CRL-20260924-001` 和 `root/CRL-20260922-003`，历史实现见既有人员结算 CRL。
- **Non-protection scope:** 移动端不自行定义税务或最终结算口径；跨午夜工时、设备时区差异及正式金额仍由配套 Root 和公司核对负责。
- **Delivery boundary:** 本地/固定 Preview 验证不证明相机/相册真机权限、真实文件系统清理、真实 push 点击、设备 PDF Share、R2 对象 ACL、生产 API、OTA/build 或生产人员金额；Phase 5 仍需与 root/CRL-20260911-003 一起进入后续发布审查。

## FR-P1-FIN-02 — 费用结算资料复用与 GST 三态

- **Status:** active; paired fixed Preview API integration passed, not yet committed or release-ready.
- **Maintenance scope:** `mobile` personal profile only; depends on root/CRL-20260910-002 shared profile API and schema.
- **Last reviewed:** 2026-09-11 Australia/Melbourne
- **Business outcome:** “我 → 编辑资料”继续复用现有姓名、ABN、银行和 Photo ID 表单，并增加可选商业名称、GST `未确认/已注册/未注册` 和不晚于 Melbourne 当日的 GST 状态生效日。保存时结算字段走后端共享结算资料服务，基本昵称/电话/头像/签证仍走原资料接口；本地缓存只改善显示，不成为结算或 GST 权威来源。
- **Validation:** `src/lib/personnelSettlementProfile.test.ts` 固化 ABN 只检查归一化后的 11 位数字、不执行数学校验和，并继续覆盖 Melbourne 日期和日期有效性；`src/screens/me/ProfileEditScreen.test.tsx` 固化现有 Photo ID/签证流程、GST/商业名称字段可见，并直接断言保存时结算登记字段提交共享 API、普通资料仍走原接口；`src/lib/profileStore.test.ts` 固化缓存迁移。固定 Preview 隔离 cleaner 账号已完成真实本人资料 GET/PATCH、网页下一生效版本和脱敏审计验证，测试数据已清理。
- **Protected behavior:** ABN 只做 11 位格式检查，不宣称完成 ABR、归属或 GST 官方验证；不改变 Photo ID/签证上传、水印、私有读取、任务/通知/离线队列或按钮语义。Photo ID 不能作为工作量凭证。GST 未确认时允许先保存不完整登记资料，但不能由后端自动当作未注册或进入自动金额计算。
- **Delivery boundary:** 已在执行 `20260910_personnel_settlement_phase1` migration 的固定非生产 Preview 后端验证本人读取/保存；仍未 commit、push、PR、merge、OTA 或真机验证，且不证明生产 API、GST 税务正确性或银行转账结果。

## FR-P1-MED-06 — 私有图片单次认证读取与权限失效

- **Status:** active
- **Maintenance scope:** `mobile`; reuses the existing Root `/cleaning-app/media/image` association and authorization contract without modifying it.
- **Last reviewed:** 2026-08-31 Australia/Melbourne
- **Business outcome:** 私有清洁、验收、耗材、钥匙、离线任务、维修/反馈、日终、通知和经理任务媒体只由受控下载器访问认证代理；原生 `Image` 只接收本地 `file://` 或本地草稿。缓存身份是当前账号/权限范围与规范代理 URI，Bearer token 不参与键；同一读取并发合并，下载仅在完整临时文件原子移动后命中。`401`、`403`、`404` 不缓存且不自动重试；登出、账号/角色变化、任务成员资格/分配变化与 `resync_required` 清除当前账号缓存。列表仅读 thumbnail，只有已打开的当前 Viewer 页读 preview。
- **Related CRLs:** `mobile/CRL-20260831-001`; request-rate precursor `mobile/CRL-20260830-004`.

### Test-to-invariant mapping

- `src/lib/cleaningMediaCache.test.ts` — token 变化不重复下载；同 URI 并发合并；失败 partial 不生成 final；权限/可见性失效后必须重新经过代理；角色范围变更隔离缓存。
- `src/components/CleaningMediaImage.test.tsx` — 私有缩略图的 native renderer 仅接收本地文件，终态错误不提供重试。
- `src/components/CleaningMediaPreview.test.tsx` — grid/list 不请求 preview；当前 Viewer 的 thumbnail/preview 共用准确认证上下文且 native renderer 仅接收本地文件；本地草稿不经过下载器；`403`/`404` 终态和网络重试分离。
- `src/lib/workTasksStore.test.ts` — assignment/membership 与 `resync_required` 在任务刷新前失效当前账号媒体缓存。

### Delivery boundary

- 本条只改变 Mobile 私有媒体的读取、内存去重、本地缓存和失效时机；不改变后端代理、数据库关联、R2 ACL、任务权限、上传队列、业务保存、共享 Viewer 架构或任何生产配置。
- 本地测试不证明 iOS/Android 原子移动、认证代理响应、缓存容量清理或真实权限撤销；需在后续获授权的 OTA/设备验证中分别验证。

## FR-P1-WTR-01 — 任务全量刷新协调与一致性窗口

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-31 Australia/Melbourne
- **Business outcome:** 同一登录用户、日期范围与视图 bucket 的任务全量读取只通过 `workTasksStore` 的共享协调器发起。首次/强制操作立即执行；焦点与前台恢复在 60 秒内直接跳过；SSE 成员资格或未知一致性事件在窗口内合并为一次有界尾随同步；服务端因重连历史缺口发出的 `resync_required`、手动刷新、日期切换与通知跳转仍为强制刷新。manager-fields 写操作使用同一事务的版本化局部回执时，只合入实际受影响 source 并用 operation ID 去重本次 SSE，不再把 15 天 GET 置于保存等待；必要的详情投影刷新切换日期桶时，已解析过当前任务的页面不得把短暂空桶当作首次缺失再发第二个 15 天 fallback，而真正首次无缓存路由仍补查一次。旧后端、响应丢失、落盘失败或角色投影变化仍经共享协调器后台刷新，其他客户端/未知/权限事件不得被抑制。同步运行期间，额外触发最多保留一次后续同步，强制优先于一致性同步；认证层建立唯一的当前任务会话，登出或账户切换使旧请求、缓存 hydration、timer、pending、in-flight 等待状态和旧 SSE 启动全部失效。
- **Related CRLs:** `mobile/CRL-20260830-004`; `root/CRL-20261106-001` / `mobile/CRL-20261106-001`.

### Test-to-invariant mapping

- `src/lib/workTasksStore.test.ts` — 60 秒冷却按 user/date/view bucket 隔离；持续一致性事件最多形成一次有界尾随刷新；反复 focus 不产生尾随刷新；运行中的多个强制请求合并为一次后续同步；同 operation 回执/SSE 局部协调零额外列表请求，其他日期缓存失效，旧列表响应不吞并发无关字段；登出后下一账户不继承 timer 或冷却状态，旧账号慢响应不能覆盖新账号缓存或安排旧 token 的 follow-up，队列延迟的旧闭包也不能在新账户会话下发起读取或重建 SSE。
- `src/screens/tabs/TasksScreen.test.tsx` — 任务屏调用共享刷新入口而不是自己维护第二个 debounce/interval；初始读取为 `force`，navigation focus 和 App foreground 均显式为 `passive`。
- `src/screens/tasks/TaskDetailScreen.test.tsx` — 钥匙上传后仍触发带原因标记的强制任务投影刷新。

### Delivery boundary

- 本条仅约束 Mobile `/mzapp/work-tasks` 的全量读取时机；不改变任务可见性、后端鉴权、SSE 传输、数据库 SQL、通知历史列表或日终交接的独立业务读取。
- 本地测试不能证明生产实际请求率；需要与匹配的 Mobile OTA/原生发布后，再以真实账户和 Neon Query Performance 验证。

## FR-MNT-001 — 维修执行人专用工作流提交

- **Status:** active
- **Maintenance scope:** `mobile`; paired Root workflow and property-feedback capability are tracked separately.
- **Last reviewed:** 2026-10-07 UTC
- **Business outcome:** 已分派的内部维修（`property_maintenance`）执行人点击“标记完成 / 未完成”必须调用专用维修工作流；完成动作携带已保存的完工照片并进入待审核，客户端不得回退通用 `/mzapp/work-tasks/:id/mark` 或本地关闭任务。在房源反馈编辑中，只有服务端明示授予的真实执行人、维修管理员和 admin 才能补充维修后照片/说明；创建人不自动获得该权限。已关闭记录不走普通 PATCH，只通过带原因和幂等键的 `correct_completion`，且两条编辑路径都不改变状态。
- **Related CRLs:** `mobile/CRL-20261007-001`; `mobile/CRL-20260819-001`; prior behavior source `mobile/CRL-20260806-004`; paired root workflow `root/CRL-20260806-006`; paired property-feedback capability `root/CRL-20261007-002`.

### Test-to-invariant mapping

- `src/screens/tasks/TaskDetailScreen.test.tsx` — 内部维修“标记完成”向 `submitMaintenanceExecutorAction` 传递 `executor_complete`、来源记录 ID 与已上传完工照片，且不调用通用 `markWorkTask`。
- `src/screens/tasks/FeedbackFormScreen.test.tsx` — 已授权执行人打开编辑时看到已保存维修后图文；补录 payload 不混入报修字段或状态；失败保留、重试不重传、取消清理、保存重开、关闭后修正和并发按钮锁均有回归。
- Root `/maintenance/workflow/:domain/:id/:action` — 服务端仅允许被分派执行人的专用动作，完成后返回 `pending_review`；通用 mark 对维修来源保持保护性拒绝。
- Root `property-feedbacks` — 服务端以 `assignee_id`、维修管理权限和规范状态返回补录/修正 capability；普通补录 PATCH 不写 `status`/`review_status`/`completed_at`。

### Delivery boundary

- 最新 Android 已安装包早于该专用客户端动作，且 runtime fingerprint 与当前源码不兼容；必须发布新的 Android 原生包。production 通道没有可用 Android OTA，不能以 iOS TestFlight 更新替代。
- EAS 构建、APK/AAB 分发、真实 Android 执行人回归与生产任务验证另需显式发布及设备验证授权。
- 外部维修来源继续复用同一现有专用路由，但不在本次截图复现和新增 mobile 回归断言范围内。
- 本地 Jest 和 TypeScript 检查不证明真机相机/相册、真实账号权限、非生产数据库集成或截图像素对比；本单元不授权生产写入、OTA 或原生发布。

## FR-P1-FDB-03 — 日用品更换前后私有照片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`, paired `root`
- **Last reviewed:** 2026-08-17 Australia/Melbourne
- **Business outcome:** `daily_necessities` 的 `replaced` / `no_action` 历史记录保留在反馈列表；`media_urls` 的更换前照片与 `repair_photo_urls` 的更换后照片在缩略图、详情和 viewer 都通过既有认证媒体组件读取。`inventory/...` 直接 key 与 legacy R2 URL 必须规范化后携带同一 `source_task_id`，不回退裸 URL。
- **Related CRLs:** `mobile/CRL-20260817-003`; paired `root/CRL-20260817-003`.

### Test-to-invariant mapping

- `src/lib/cleaningMedia.test.ts` — `inventory/...` 直接 key 与历史 R2 URL 都生成认证代理请求并保留任务上下文。
- `src/screens/tasks/FeedbackFormScreen.test.tsx` — 日用品更换记录进入历史详情，前/后照片均使用认证代理读取。
- Root `/cleaning-app/media/image` — `property_daily_necessities` 的 `before_photo_urls`、兼容 `photo_urls` 与 `after_photo_urls` 精确关联并在授权前 fail-closed；由 paired root CRL 修改。

## FR-P1-FDB-02 — 历史深清反馈私有照片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`; paired Root proxy and Web reader are tracked in `root/CRL-20260817-002`.
- **Last reviewed:** 2026-08-17 Australia/Melbourne
- **Business outcome:** 历史 `property_deep_cleaning` 的 `deep-cleaning/...` 与 `deep-cleaning-upload/...` 引用，在反馈列表缩略图、详情缩略图及大图中保留当前 `source_task_id` 并走认证代理；不直读 R2。服务器仍必须对唯一、未删除、真实房源的反馈记录执行精确关联和当前用户授权；错误、未关联、歧义、已删除或越权读取保持 `403`。
- **Related CRLs:** `mobile/CRL-20260817-002`; paired `root/CRL-20260817-002`.

### Test-to-invariant mapping

- `src/lib/cleaningMedia.test.ts` — 两个历史前缀的直接 key 与 R2 URL 都生成含 Bearer token、`source_task_id` 和缩略/预览 variant 的认证请求。
- `src/screens/tasks/FeedbackFormScreen.test.tsx` — 深清历史列表缩略图保留当前任务上下文，不落回裸 URL。
- Root `/cleaning-app/media/image` — 由 `backend/scripts/tests/test_mzapp_media_visibility.ts` 保护深清各持久化字段、唯一关联与认证授权；本 Mobile 单元不更改 Root 规则。

## FR-P1-NTF-02 — 钥匙照片通知私有媒体认证读取

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-16 Australia/Melbourne
- **Business outcome:** 后端实际发送的 `key_photo_uploaded` 与既有 `keys_hung` 均从同一 Inbox `task_id` 进入认证媒体读取；列表缩略图、详情缩略图与大图传递同一任务上下文。缺失或非字符串 ID 时不渲染私有媒体，也不回退裸 URL。
- **Related CRLs:** `mobile/CRL-20260816-006`; supersedes the incorrect incident mapping in `mobile/CRL-20260815-001`; historical source evidence `mobile/CRL-20260813-001`.

### Test-to-invariant mapping

- `src/screens/tabs/NoticesScreen.test.tsx` — `key_photo_uploaded` 与 `keys_hung` 都保留合法 `task_id`，无效 ID 失败关闭。
- `src/screens/notices/NoticeDetailScreen.test.tsx` — 两种 key 通知的详情和 viewer 都使用相同认证上下文，且无效 ID 不渲染私有媒体。
- Root `/cleaning-app/media/image` — 既有精确关联与授权复用，不在本单元修改。

## FR-P1-NTF-03 — 补货通知私有照片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-16 Australia/Melbourne
- **Business outcome:** `consumables_submitted` 与 `consumables_updated` 的列表缩略图、详情缩略图与大图使用同一 Inbox `task_id` 认证读取；缺失或无效 ID 时不回退私有原始 URL。
- **Related CRLs:** `mobile/CRL-20260816-002`; reuse-only `mobile/CRL-20260815-001`.

### Test-to-invariant mapping

- `src/screens/tabs/NoticesScreen.test.tsx` — valid task context is preserved; invalid context is fail-closed.
- `src/screens/notices/NoticeDetailScreen.test.tsx` — detail and viewer use the same task context; invalid context renders neither.
- Root `/cleaning-app/media/image` — exact association and authorization are reused, not modified.

## FR-P1-NTF-04 — 房源问题通知私有照片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-16 Australia/Melbourne
- **Business outcome:** `issue_reported` 只有携带合法 `task_id` 时才在列表、详情与大图显示认证私有媒体；无任务上下文、未知来源或不受支持引用一律隐藏，不得回退到原始 URL。
- **Related CRLs:** `mobile/CRL-20260816-003`; hardening `mobile/CRL-20260819-004`; historical payload source `mobile/CRL-20260622-015`.

### Test-to-invariant mapping

- `src/screens/tabs/NoticesScreen.test.tsx` — task-bound issue thumbnail uses the authenticated renderer; missing task context is hidden.
- `src/screens/notices/NoticeDetailScreen.test.tsx` — task-bound issue detail/viewer preserve the same context; missing task context renders neither.
- Root `/cleaning-app/media/image` — exact association and authorization are reused, not modified.

## FR-P1-NTF-05 — 线下任务完成通知私有照片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-16 Australia/Melbourne
- **Business outcome:** `work_task_completed` 且 `task_id` 为完整 `cleaning_offline_tasks:<id>` 时，列表、详情与大图传同一 `work_task_id` 认证读取；缺失、非离线或不完整 ID 时不渲染或回退私有 URL。
- **Related CRLs:** `mobile/CRL-20260816-004`; Root offline-task association/authorization are reuse-only.

### Test-to-invariant mapping

- `src/screens/tabs/NoticesScreen.test.tsx` — exact offline task context is preserved and invalid context is fail-closed.
- `src/screens/notices/NoticeDetailScreen.test.tsx` — detail and viewer preserve the same offline work-task context.
- Root `/cleaning-app/media/image` — exact association, ambiguity rejection and authorization are reused, not modified.

## FR-P2-SRC-01 — Inbox 私有媒体来源白名单与 fail-closed 解析

- **Status:** active
- **Maintenance scope:** `mobile`; reuses the existing Root authenticated media proxy without changing its authorization rules.
- **Last reviewed:** 2026-08-27 Australia/Melbourne
- **Business outcome:** Inbox 图片只接受已知业务事件（临时行李、钥匙、检查完成、补货、任务关联问题、线下完成任务）及其精确读取上下文；未知事件、缺上下文、原始公共/未知 URL 或不受支持引用在列表、详情和大图均隐藏。已知 R2/受管 key 始终经认证代理，不出现页面级裸 URL 回退。
- **Related CRLs:** `mobile/CRL-20260819-004`.

### Test-to-invariant mapping

- `src/lib/noticeMedia.test.ts` — 事件到 guest-luggage/task/offline-task 上下文的映射，缺上下文与原始 URL fail-closed。
- `src/lib/cleaningMedia.test.ts` — 已管理 key、R2 历史引用与本地暂存文件的读取边界；未知远程引用不返回裸 URL。
- `src/screens/tabs/NoticesScreen.test.tsx` and `src/screens/notices/NoticeDetailScreen.test.tsx` — 列表、详情和预览使用同一个 resolver，问题通知缺 task context 时不渲染。

### Shared validation and release boundary

- Local integration candidate passed 6 targeted Jest suites / 55 tests, TypeScript, lint (0 errors; 109 pre-existing warnings), ledger audit and diff check.
- Post-release validation: administrator, offline manager, customer service and eligible task roles verify list → detail → viewer. Wrong task, unrelated media and unauthorized user remain server-side `403`.
- Does not cover P1-NTF-01/02, Photo ID/Visa, object recovery, R2 ACL, recipient policy, Badge, Push, deployment, OTA or real-device proof.

## FR-P1-ID-01 — Photo ID/Visa 资料缓存不持久化原始引用

- **Status:** active
- **Maintenance scope:** `mobile`; paired Root profile-document authorization and self-service reader are reused without modification.
- **Last reviewed:** 2026-08-28 Australia/Melbourne
- **Business outcome:** 已登录用户的 v2 profile 缓存只可保留 Photo ID/Visa 的 `uploaded` presence marker 或 `null`，绝不持久化历史文档 URL/key。任何旧缓存 URL 在首次读取时必须立即覆写为 marker；页面继续走认证自助读取，不回退原始 URL。
- **Related CRLs:** `mobile/CRL-20260819-003`, `mobile/CRL-20260828-002`; paired `root/CRL-20260819-003`.

### Test-to-invariant mapping

- `src/lib/profileStore.test.ts` — 仅含旧 Photo ID URL 的 v2 缓存在读取后返回并持久化 `uploaded`，序列化内容不再包含旧 URL。
- `src/screens/me/ProfileEditScreen.test.tsx` — 图片资料只根据 presence 标记和认证 self-service reader 显示，不回退原始 URL。
- Root `users/me/profile-documents/:type` — 当前用户的证件读取仍由既有 Root 授权路由强制；本 mobile 修复不修改其鉴权。

### Shared validation and release boundary

- Local proof covers only cache migration and serialization; it does not read a real document or verify object recovery.
- Root backend must precede any mobile OTA/native delivery. OTA、EAS/native、真实设备和生产文档验证均需单独授权。

## FR-P1-FIN-01 — 报销凭证私有图片认证读取

- **Status:** active
- **Maintenance scope:** `mobile`
- **Last reviewed:** 2026-08-17 Australia/Melbourne
- **Business outcome:** 已保存的报销凭证图片在“我的记录”、详情缩略图和大图均以 `receiptId + imageId` 走专用认证媒体路由；草稿上传后只使用当前设备临时 URI，绝不把已上传但未关联的私有对象 URL 当作显示源。
- **Related CRLs:** `mobile/CRL-20260817-004`, paired `root/CRL-20260817-004`; read-side safety follow-up `mobile/CRL-20260817-007`, paired `root/CRL-20260817-007`.

### Test-to-invariant mapping

- `src/lib/expenseReceiptMedia.test.ts` — 构造的 source 包含 bearer token 与凭证图片精确路径；缺失 token 或任何 ID 时失败关闭。
- `src/screens/me/ExpenseCenterScreen.tsx` — 草稿本地预览、记录缩略图、详情与 viewer 都只消费本地或认证 source；不保留 `Image.prefetch`、`Image.getSize` 或 `source={{ uri: ... }}` 裸 URL 分支。
- Root `/mzapp/expense-receipts/:receiptId/images/:imageId` — 精确凭证图片关联、财务授权、403 与 404 由后端强制；不得改用 cleaning proxy。

### Shared validation and release boundary

- 需与 root 专用读取路由同批发布；仅移动端合并或 OTA 均不足以让认证图片显示。
- 发布后以凭证提交者、admin、finance_staff、customer_service 与无关角色验证记录 → 详情 → 大图；未提交草稿不进行生产持久化验证。
- 不覆盖 R2 ACL 修改、历史对象迁移、旧 `/mzapp/expenses` 或网页发票页面。

## FR-P1-FDB-03 — 房源历史反馈与当前授权上下文

- **Scope:** mobile / backend; **Status:** selected candidate, not released; **Last review:** 2026-11-09 UTC.
- **Business outcome:** 当前任务授权覆盖该房源跨日期、跨作者及 legacy source NULL 历史。处理中、待复核、已解决不混组；已解决默认折叠。客户端只消费服务端能力，不按姓名推断所有权。锁定记录所有人不能删除；原作者编辑锁和管理/完工特殊编辑由服务器裁决。现场角色不显示财务字段。
- **Test mapping:** `FeedbackFormScreen.test.tsx` asserts opt-in current-task context, legacy authors, review versus collapsed solved, fail-closed partial results and capabilities; history-first/deferred inspection-panel draft regression preserves unsent text/media and prevents blank-autosave deletion. `api.test.ts` asserts list/edit/delete query; `cleaningMedia.test.ts` asserts thumbnail/preview opt-in context. These are sufficient for client wiring, partial for end-to-end authorization/privacy, which requires paired Root tests.
- **Validation strategy:** focused Jest, typecheck, full check:ci, fixture-only actual component web preview; real native/media/network separately verified. No production test writes.
- **最后验证:** `mobile/CRL-20261109-001`, 2026-11-09, deterministic history-first draft regression failed before the fix and passed after it; final selected focused and complete check:ci evidence is recorded in the current Release Attempt, using OS deny-all-network and inherited Node preloader; native verification NOT RUN. Historical source evidence belongs to `mobile/CRL-20261107-001` and is not final candidate evidence.
- **相关 CRL:** `mobile/CRL-20261109-001`, paired `root/CRL-20261107-001`; historical Mobile source `mobile/CRL-20261107-001`.
- **Non-protection scope:** financial DTO redaction and DB lock enforcement are backend boundaries; web preview does not prove physical device behavior.

## FR-P1-TSK-15 — Exact follow-up reads and stable task-list return

- A canonical deep-cleaning, maintenance or supplies route resolves exactly one task on the paired backend. A known inaccessible task must not reappear through a second broad request. Unsupported older servers and unconverted routes have explicitly scoped compatibility paths.
- An already synced, clean and realtime-connected task list remains on the same account, projection and date range when the user returns. Business-day rollover, real-time reconciliation and manual refresh are not bypassed.
- Regression: `src/lib/workTaskDetailPolicy.test.ts`, existing task-action and task-store suites; paired Dev/mobile notification, mutation receipt, physical Android/iOS and weak-network acceptance still required before rollout.
