---
name: kids-magazine
description: 为一个孩子生成每日中英双语电子杂志（团子编辑部出品，刊名默认"孩子昵称 + 早知道"），输出封面 + 7 页卡片 PNG + PDF（周一、周五 8 页），可发微信或打印。当用户要求"按问卷给孩子建刊""生成今天的杂志""出下一期""做第 N 期"，或说"记一笔""做本周策展""孩子问卷更新了"时使用。
---

# 团子编辑部 · 每日杂志

给一个孩子定制的每日中英双语杂志，适合 7–11 岁。读者是谁、喜欢什么、刊名叫什么，都写在家长填的 `MY_CHILD.md` 里。每期一张封面 + 7 页（周一多一张怪物档案、周五多一页周末思辨，8 页），15–20 分钟读完。中文为主，英文自然融入（波波鼠的台词、新闻关键词、连载金句），不设比例。封面不计页码。

**做一个栏目先领任务单**：`node scripts/pipeline.mjs ticket <issue> <栏目>`（如 `ticket issues/003 story`）打印这一栏要守的规则、角色槽位、任务书字段、本期参数、要读的状态和上游值、输出路径，最后一行是任务单指纹，写进输出 JSON 的 `_meta.ticket`。任务单变了（任务书、参数、规则、cast 或上游值改了），`status` 和 `check` 会把这一步标成过期。

**总规则**在 `core/rules/`：[内容红线](core/rules/red-lines.md)（每张任务单都带）、[图片与新闻](core/rules/images.md)、[英文档位](core/rules/english-level.md)、[讲读版](core/rules/narration.md)、[页面不提在练什么](core/rules/no-visible-pedagogy.md)。栏目要守哪几份，由栏目声明，任务单里已经拼好。

## 数据目录

孩子的所有资料都放在**数据目录**里，下文写作 `data/`。数据目录是家长自己的一个**私有 git 仓库**，存每期的源稿（各步的 JSON、SVG、审稿、图片素材）和档案，一次由一个 agent 出刊。渲染图、语音、视频这些产物留在本机、不进 git，发给孩子的成品放网盘 `我的云端硬盘/<刊名>/成品/`。引擎仓库下的 `data/` 已在 `.gitignore` 里。

**目录固定**：子文件夹和文件名照 `pipeline/README.md`「目录」一节的结构放，期号三位数（`issues/007/`、`成品/007/`），不新建别的文件夹、不改名

- 引擎仓库只放代码和规则；孩子的名字、照片、来信、反馈只放在数据目录
- **同步靠 `scripts/sync.sh`**（在数据目录里运行）。开工前 `sync.sh start`：拉最新，打印最新一期哪步做完。一期做完archive 这一步，`sync.sh push "NNN: 出刊"` 提交推送一次；改了档案、反馈、随手记，也用 `sync.sh push "<说明>"`
- **成品上传网盘**：第 40、70 步出了成品，把 card 图片、PDF、讲读视频按固定文件名传到网盘 `成品/NNN/`。讲读视频体积大，只放网盘，不进 git
- 第一次使用：把 `templates/data/` 整个复制成数据目录
- 示例数据在 `examples/demo/`，读者是虚构的孩子「小满」

## 角色：主编与执行

编辑部拆成两个角色，分工明确：
- **主编 `editor`**：负责选题策展，每周预排（weekly-plan）+ 前一晚定稿（finalize），写出选题卡 `plan/<YYYY-Www>.json`。**只选题、不出刊、不改别人的稿**。手册见 [`roles/editor.md`](roles/editor.md)。
- **执行 `producer`**：负责照选题卡出刊，走完流水线并归档推送。**照卡出刊、不换题、不改 `plan/`**；核实遇阻走 `plan-fallback` 换备用卡。手册见 [`roles/producer.md`](roles/producer.md)。

**本机配置**：数据目录根目录下的 `.agent.yaml`（进 `.gitignore`，不提交）：
```yaml
role: editor            # editor | producer | [editor, producer]
name: 某某              # 可选，用于锁文件与通知；未配则用主机名
```
也可以用环境变量：`KIDS_MAG_ROLE=editor`、`KIDS_MAG_AGENT=某某`（环境变量优先于文件）。没配角色时运行会报错提示。

**统一入口**：定时任务只跑 `sh .engine/scripts/run.sh`，按输出第一行固定机读行 `ACTION:` 做事。两边通过数据仓库 git 协作，重要进展用 `notify.mjs` 生成纯文本通知发给家长（只周知，不审批）。

## 第一次使用："按问卷给孩子建刊"

1. 数据目录不存在就把 `templates/data/` 整个复制过去
2. 读 `data/MY_CHILD.md`；家长还没填就请家长先填，或者一问一答帮家长填
3. 按问卷定下：刊名（默认"昵称 + 早知道"，英文 "NAME KNOWS!"）、称呼、英文起始档位、信箱页的 `send_note`（如"拍照发给妈妈"）。写进 `data/profile.md` 开头
4. 按流水线出第 1 期

## 每期流程：流水线

一期拆成几十个步骤，每步读上游文件、写自己的输出，都放在 `data/issues/NNN/` 里。家长会指定某个 agent 做某一步（如"做 cover 这一步"），agent 只做这一步：

1. 读 `pipeline/stages/<步骤>.md`，按里面的输入、输出、规则和自检完成
2. 依赖的步骤没完成就停下，告诉家长先做哪一步
3. 只写自己这一步的输出文件，不改别的步骤

出刊时若已有当天的选题卡（由 `pipeline.mjs schedule` 自动快照至 `brief.plan` 锁定），制作 `cover`、`comic`、`check`、`news` 时必须照卡写，不得擅自换题；核实不了时通过 `node scripts/pipeline.mjs plan-fallback <issue> cover|check "<原因>"` 或 `plan-fallback <issue> news <卡 id> "<原因>"` 替换备用卡或降级，不能自己换题或修改 `plan/`；`check` 会核对忠实度并强制总账去重。

步骤总表、目录结构和脚本用法见 `pipeline/README.md`；需要跑脚本的步骤（30 合并、40 渲染、60 语音、70 视频）由 agent 在有 Node、Chrome、ffmpeg 的环境里直接运行，命令见 `pipeline/README.md`。下文的栏目规则、角色、图片新闻、讲读版、内容红线是各步共同遵守的总规则。

### 没有指定步骤时：一个 agent 走完全程

家长只说"出下一期""做第 N 期"、没有指定做哪一步时，由当前 agent 从brief 这一步一直做到archive 这一步：

1. 按 `pipeline/stages.json` 的依赖顺序逐步做；能派子 agent 的环境，可以把 00 之后互不依赖的步骤（09、10、12、13、14、16、17、18、19）并行交出去
2. 先跑 `sync.sh start`，按它打印的进度从缺的那一步接着做（家长可能已经让 agent 做了几步）。有选题卡时按卡制作（`ready` 正常照卡写，`draft` 照周排草稿出刊，`missing` 自选但去重照样拦截），每步照常写中间文件、做自检
3. review 这一步审核后记录 `pipeline.mjs fingerprint <issue>` 输出的内容指纹，narration 这一步讲读稿也把同一指纹放进 `_meta.content_hash`；内容或图片变化后，旧审稿和下游制作记录自动失效，须重做。review 这一步审稿结论是"需修改"时，回到对应步骤改完，重新合并、再审，直到"通过"
4. 脚本步骤（30、40、70）在当前环境里直接运行；环境缺 Node、Chrome 或 ffmpeg 时，做到能做的最后一步，告诉家长缺什么、剩下哪几步
5. audio 这一步语音：默认用 Azure（`node scripts/tts_azure.mjs <issue>`，环境变量 `AZURE_SPEECH_KEY`、`AZURE_SPEECH_REGION`，可选付费兜底 `AZURE_SPEECH_KEY_PAID`、`AZURE_SPEECH_REGION_PAID`）；数据目录有 `voices/voicestudio.json` 时，Azure 跑完再跑 `node scripts/tts_voicestudio.mjs <issue>` 换成克隆声音（VoiceStudio 连不上就报错停下，audio 这一步算没完成，不拿 Azure 的替身出视频）；数据目录有 `voices/mimo.json` 时改用小米 MiMo（`node scripts/tts_mimo.mjs <issue>`，环境变量 `MIMO_API_KEY`），代替 Azure，跑完同样再跑 `tts_voicestudio.mjs` 把旁白换成克隆声音；数据目录有 `voices/elevenlabs.json` 时，在 `tts_voicestudio.mjs` 之前先跑 `node scripts/tts_elevenlabs.mjs <issue>` 把编辑部成员换成 ElevenLabs 声音（环境变量 `ELEVENLABS_API_KEY`，连不上就沿用原版）；没有密钥也没有别的语音合成时，跳过 60、70，把讲读稿整理成 `final/家长讲读稿.md`
6. 最后做 archive 这一步（脚本自动将本期题目追加至 `state/topics.jsonl`），`sync.sh push` 推送数据仓库、网盘上成品传齐了，然后用 `notify.mjs issue` 生成通知发给家长（告知成品在网盘哪里、哪几步没做成以及原因、审稿里值得家长看一眼的地方）

## 编辑部角色

| 代号 | 角色 | 性格 | 主持 | 语言 |
|---|---|---|---|---|
| `dog` | 🐶 团子狗 | 懒、贪吃、爱问为什么，憨憨的 | 封面问题、今日一问 | 中文 |
| `mouse` | 🐭 波波鼠 | 爱喝珍珠奶茶，伦敦来的交换生 | 新闻关键词、连载金句 | 英文为主，偶尔蹩脚中文 |
| `owl` | 🦉 咕咕博士 | 戴眼镜，博学，爱讲冷知识 | 科学解答 | 中文 + 关键词英文 |
| `raccoon` | 🦝 捣蛋浣熊 | 爱藏东西、出难题、嘴硬心软 | 挑战卡 | 中英混杂 |

双语靠角色分工：波波鼠说英文，团子狗听不懂会问，咕咕博士翻译。

**角色槽位**：规则按功能写槽位，`cast/default.json` 把槽位映射到上面的角色：asker 提问者 = 团子狗、expert 专家 = 咕咕博士、english 英文担当 = 波波鼠、trickster 捣蛋鬼 = 捣蛋浣熊、narrator 旁白。`magazine.yaml` 的 `cast` 写用哪套（数据目录 `cast/<名字>.json` 优先），一个角色可以兼几个槽位，最少 2 个角色。

**角色写法**：`"名字:表情:像素"`，如 `"dog:surprise:160"`。
- 名字：`dog` `mouse` `owl` `raccoon`，以及道具 `box`（纸箱里探头，表情填 `peek`）、`dogbox`（团子狗坐在纸箱里）
- 表情：`normal` `happy` `wave` `smirk` `sleepy` `angry` `surprise` `talk` `think`
- 道具（可选，第 4 段，多个用 `+` 连接）：`sunglasses` 墨镜、`eyemask` 眼罩、`partyhat` 派对帽、`scarf` 围巾、`magnifier` 放大镜、`sweat` 汗珠。如 `"dog:sleepy:200:eyemask"`
- 尺寸参考：漫画格 110–140，小剧场场景 4 个角色各 150，封面成员 150–200（按 spec 尺寸显示，贴近底边，不裁掉脸和道具）
- 角色的表情和道具每期都要跟主题挂钩（极昼 → 眼罩、墨镜；推理 → 放大镜；节日 → 派对帽），让孩子每期都想看看成员们"今天在干嘛"

**生成文件不入库**：页面 PNG、PDF、视频、排版截图与对比页保存在本地 `output/` 或已忽略的成品目录，不提交到代码仓库。现有版本化角色 PNG 图集是运行源素材，本次保留；新增生成图也先留在本地，不自动提交。不要把渲染预览图混入源素材目录。

## 封面 + 7 页和 JSON 字段

| # | 页 | 字段 | 内容规则 |
|---|---|---|---|
| 封面 | 封面（不计页码） | `issue` `date` `weather` `masthead{zh,en,by}` `cover.*` `question{zh,en}` | 顶部刊名条 + **一张真实照片占满下方**，一眼能看懂、自带悬念（如半夜 00:44 的太阳）。刊名条颜色取自照片顶部，照片顶端渐隐进去，刊名不压主体，所以主体放在照片中上部（用 `photo_pos` 调）。封面只放**一个问题**，反直觉、四年级学生答不上来，≤ 24 字；答案留给今日一问讲。`cover.stamp` 是问题上方的时间/地点水印，`cover.credit` 写照片作者和协议，`cover.asked_by` 填了就显示带 💡 图标和奶油黄底色的"本期问题由 XX 提出"标签，`cover.strip` 可手动指定刊名条颜色。`cover.crew` 最多 2 个编辑部成员（带主题道具），`cover.crew_say` 一句 ≤ 12 字的单行台词，角色列宽随成员尺寸与台词自适应 |
| 1 | 今日一问 | `comic.panels[4]` `comic.diagram` `comic.fact` | 4 格漫画：提问 → 原理 → 追问一层"那为什么……" → 验证或收尾；版面按前两格 → 主图 → 后两格阅读。必须讲清一个**机制**（历史题用证据链），带一个**可核实的数字**，纠正一个常见误解。单人气泡 ≤ 26 字、双人每句 ≤ 20 字，均为纯文本；角色按 spec 显示且尺寸 ≤ 130px。`diagram` 指向一张 agent 画的 SVG 图解（`viewBox="0 0 880 300"`，中文标注 ≥ 24 号字），把机制画出来，可以为了看清适度夸张比例；`diagram_title` 用一句话告诉孩子看哪里，`takeaway` 是图后一行结论（≤ 28 字），`panels[].title` 可写短场景标题。`fact` 是紧扣主问题的可查证延伸，≤ 45 字，`fact_title` 可改标题 |
| 周一 | 传说怪物档案 | `creature.*` | 每周一一张可收集的怪物卡，编号从 No.001 往上排：两张图并排（古人画的传说图 + 真实原型的自由授权照片）、名字（中文 + 拆开的英文词）、3 格数据、2–3 条打分、「传说里说 / 科学家怎么说 / 真实原型」3 格（各 ≤ 60 字）、团子狗的快脑袋和咕咕博士的慢脑袋各一句。默认选海里的传说怪物。发过的记在数据目录的 `creature-log.md`。规则见 `pipeline/stages/creature.md` |
| 2 | 小剧场 | `story.*` | 每集都是中文，≤ 300 字；波波鼠可以自然地冒一两句简单英文。场景是阁楼，`night: true` 时窗外是夜空。**推理结构**：真相要能从文中线索推出来，至少放 1 个干扰线索。`clue` 是一句"侦探笔记"提问，引导孩子回头找线索。结尾留悬念 |
| 3 | 挑战 | `challenge.taunt_zh` `challenge.taunt_en` `challenge.prop` `challenge.puzzle` | 默认只显示捣蛋浣熊一句中文挑衅 + 一道谜题，不显示旧稿英文台词与英文三关。按四五年级奥数入门难度出：4 个以上对象、3–4 条线索的逻辑排序，或者需要两步以上推理的数学题，唯一解写进 `_answers`。按情境 `body`、条件列表 `clues`、提问 `question` 分层排版，适合平板阅读；不留手写草稿或填空区，答案在本页底部倒印，不等下一期。周六、周日也照常出谜题 |
| 4 | 环球小报 | `news{week,items[3],ask_zh,ask_en,credits}` | 3 条最近 7 天的真实新闻：1 条头条 + 2 条短讯。每条 `flag` `place` `photo` `title` `text`（≤ 50 字）`word{en,zh}`，另有只给讲读版用的 `photo_shows`（照片里拍到了什么）和 `talk`（背景、尺度类比、追问）。照片必须一眼看懂拍的是什么。`ask_zh` 是一道需要说理由的"你怎么看"。规则见"图片与新闻" |
| 5 | 真的假的 | `check{where,claim,clues[3],verdict}` | 一条孩子真会在网上碰到的说法（≤ 30 字，大约三分之一是真的），先让快脑袋选「真 / 假 / 说不清」，再给 3 条线索（来源、证据、别处怎么说）让慢脑袋查，留两行写结论，答案 `verdict` 倒印在页面底部。数据目录有思维课表 `thinking-plan.md` 时，每周练一样思维本领（找证据、事实还是观点、理由合理吗……），选项 `choices` 和查证工具 `tools` 跟着换，周五的周末思辨接着用这个本领。课表只给编辑部排题用：页面和讲读里不提"练""本领""今天学"这类字眼，孩子只当是在玩一道题。规则见 `pipeline/stages/check.md` |
| 6 | 经典连载 | `serial.*` | 平时连载一本公版经典儿童书（`kind:"book"`），一期一回 ≤ 280 字，停在悬念上：一张公版原版插画、一句原著英文金句（`quote`）、认领这个书中角色的编辑部成员吐槽一句（`crew`）、"猜一猜接下来"（`guess`，下一回开头揭晓）、下回预告（`tbc`）。周五换成「音乐盒」（`kind:"music"`）、「放映室」（`kind:"film"`）或「动手做」（`kind:"make"`），按片单轮换：音乐盒、放映室介绍一首曲子或一部电影，配 3 个边听边找 / 看完回答的任务（`tasks`）；动手做是一件折纸或一个 3D 打印模型：折纸用一张完整图式教（每一步都画出来，`tasks` 给每一步配一句提示），3D 打印配模型照片和 4–8 步做法。书目、分集计划、角色认领和周五片单记在数据目录的 `serial-bible.md`。规则见 `pipeline/stages/serial.md` |
| 周五 | 周末思辨 | `think.*` | 每周五一页、周六和家人聊的话题：两边都有道理、孩子生活里碰得到（玩笑和嘲笑、帮手和偷懒、英雄和坏人、守规则）。一个 ≤ 120 字的小故事 → 两个编辑部成员各站一边说理由（各 ≤ 36 字）→ 「换你来」角色代入一问 → 2 个追问 → 孩子写"我的想法……因为……"，周六聊完圈"想法变没变"。给家长的聊法写在 `_answers.think_guide`。话题池和用过的记在数据目录的 `think-log.md`。规则见 `pipeline/stages/think.md` |
| 连载后 | 浣熊急转弯 | `riddle{title,taunt_zh,items[2]{id,level,q,hint,a,why,also_ok,crew},chain,invite}` | 捣蛋浣熊出 2 道脑筋急转弯（第 1 题 ⭐ 热身，第 2 题 ⭐⭐ 或 ⭐⭐⭐），周日可以换 1 组连环题 `chain`。好笑来自换个角度读题，不用知识、不用计算。题从数据目录的题库 `riddles.json` 挑，跳过 `riddles-known.md` 里她已经知道的题。答案写在 `a` / `why` / `also_ok` 正常字段里，本页底部整条倒印，最后一行固定“这题你早就知道？告诉爸爸，浣熊换新题！”。家长把 `riddle` 写进 `data/magazine.yaml` 的 `sections`（排在 `serial` 和 `mailbox` 之间）才出。规则见 `sections/riddle/SKILL.md` |
| 7 | 信箱（最后一页） | `mailbox{hello,answers,ask_zh,send_note}` | 收反馈的一页。`hello` ≤ 60 字的问候，收到上期打卡就接住孩子的一句话；`answers` 一行公布上期封面和谜题答案；`ask_zh`（可选）一个和本期有关、要说理由的问题。下面固定 5 个问题由模板生成：👍 最喜欢哪一页、👎 哪一页不太喜欢、今天难不难、💡 今天想到了什么有趣的问题、👀 今天看到了什么有意思的事。`send_note` 是页脚的"说给谁听" |

**可选栏目**：单词屋（words 这一步）和英文三关（english 这一步）目前暂停，默认不排。家长要哪一栏，就把 `words` 或 `english` 写进 `data/magazine.yaml` 的 `sections`；做了，模板会自动把单词屋排在今日一问后面、英文三关放回挑战页。

## 图片与新闻

见 [`core/rules/images.md`](core/rules/images.md)：封面照片怎么找、新闻来源和配图、照片裁切。

## 读者反馈与策展（让编辑部越来越懂孩子）

原则：**家长掌握对孩子的了解，agent 负责干活。** 孩子的兴趣、价值观、方向以 `MY_CHILD.md` 为准；agent 只把观察到的事实整理进 `profile.md`，并给出建议，改不改由家长决定。

### 收反馈（每期之后）

信箱页的 5 个问题（最喜欢、不喜欢、难不难、想到的问题、看到的事）由孩子说给家长或拍照发回来。家长转述后：
1. 原话追加到 `letters.md`
2. 结构化记录追加到 `data/feedback.jsonl`，一期一行：`{"issue":3,"date":"2026-10-14","favorite":"环球小报","dislike":"挑战","difficulty":"刚刚好","answers":{"cover":"猜对了","puzzle":"对"},"her_question":"……","saw":"……","quote":"……"}`
3. 孩子提的问题进 `data/child-questions.md`，优先拿来当封面题，并在 `cover.asked_by` 写孩子的称呼（封面显示"本期问题由 XX 提出"）

### "记一笔：……"

家长随口说的观察（孩子看了多久、跳过什么、最近在问什么、状态如何），加日期追加到 `curation-log.md` 的"随手记"。只记原话，不改写、不解读。

### "做本周策展"（每周日，或家长要求时）

1. 读 `MY_CHILD.md`、`profile.md`、`curation-log.md`、本周的 `feedback.jsonl` 和 `letters.md`、本周各期 JSON
2. 出一份策展报告，发给家长确认：
   - **起作用的**：哪些栏目、题型、主题孩子反应好（带依据）
   - **没起作用的**：跳过的、卡住的、说无聊的（带依据）
   - **兴趣变化**：新冒出来的兴趣、该加权或降权的主题
   - **难度调整**：各栏目偏难还是偏易，英文档位要不要动（按"英文档位"的升降规则）
   - **下周计划**：每天的封面题方向、要用上的孩子提过的问题、要避开的内容
   - **想问家长的**：证据不够、需要家长补充的地方
3. **家长确认后**才动手：更新 `profile.md` 的兴趣权重、正在起作用的、没起作用的、难度观察；在 `curation-log.md` 的"策展历史"追加一段（日期、依据、调整了什么）
4. 如果发现和 `MY_CHILD.md` 冲突的观察（比如问卷说喜欢 A，孩子连续三期跳过 A），写进报告请家长决定，问卷本身保持原样

### 规矩

- 不编造孩子说过的话、做过的事；原话就写原话
- 观察和推测分开写：推测用"推测："开头，放进 `profile.md` 的"待验证的推测"，下次策展时检查
- `profile.md` 里每条判断都注明依据（期号或日期）
- 一次反馈只算一个数据点；连续 3 期一致再改权重或档位
- `MY_CHILD.md` 是家长的，agent 只读
- 孩子的名字、照片、来信、反馈只写进数据目录

## 讲读版（有声视频）

见 [`core/rules/narration.md`](core/rules/narration.md)：讲读稿 `narration` 字段、各角色声音、怎么写、语音和视频怎么出。

## 周节奏

周一自然科学（加一张传说怪物档案）· 周二历史人物 · 周三世界各地 · 周四数学趣题 · 周五艺术手工（经典连载停一天，换成音乐盒 / 放映室 / 动手做；加一页周末思辨）· 周六亲子小实验（信箱接住昨天的思辨话题） · 周日周刊回顾

封面照片按主题找：科学、世界各地用现场实拍；数学、艺术用实物特写（蜂巢的六边形、向日葵的螺旋、名画局部）

## 英文档位

见 [`core/rules/english-level.md`](core/rules/english-level.md)：L1–L3 各档写什么、什么时候升降档。

## 内容红线

见 [`core/rules/red-lines.md`](core/rules/red-lines.md)：选题、角色、版权的底线；每张任务单都带着。
