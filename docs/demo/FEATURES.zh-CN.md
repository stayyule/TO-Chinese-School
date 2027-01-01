# TOCS 新系统已实现特性清单(分支 `feat/remaining-features`)

整理依据:前端路由 `frontend/src/routes/index.tsx`、菜单 `frontend/src/layout/menu.ts`、权限 `backend/src/access/permission-codes.ts`、角色 `backend/prisma/seed.ts`、各 `*.controller.ts`,以及阶段 2 设计/决定文档。

- 测试站:前端 http://localhost:5173(必须用 `localhost`,cookie 带 Secure 标记),邮件 Mailpit http://localhost:8025。
- 所有演示账号密码:`Demo-Passw0rd-2026`(仅限本地)。
- 账号:`demo-admin`(Super User)、`registrar`(Registration Officer)、`principal`(Principal)、`accountant`(Accounting Officer)、`parent-chen`(Student Parent)。
- 界面语言为英文。
- 后台任务每 30 秒跑一次:发邮件(发件箱)、网关对账、分班重试。所以**邮件最多延迟约 30 秒**才出现在 Mailpit。

---

## 一、所有人 / 未登录(阶段 1)

| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 登录 / 退出 | `/signin`、右上角 Sign out | 输入演示账号登录 | 登录失败有限流与锁定;旧系统密码(SHA256+salt)可登录并自动升级为 argon2id |
| 新用户自助注册 | `/register` | 填写信息提交,邮件在 Mailpit | 未在浏览器里实际走过 |
| 邀请注册 | 邮件里的 `/register-with-invitation/:token` | 管理员先发邀请(见管理员部分),点邮件链接 | 同上 |
| 找回用户名 / 密码 | `/forgot-username`、`/forgot-password`、`/reset-password/:token` | 输入邮箱,到 Mailpit 点链接 | 同上 |
| 修改密码 | `/account/password`(首页链接 Change password) | 登录后输入旧密码和新密码 | 新密码至少 10 位 |
| 权限驱动的菜单与首页面板 | 首页 `/` | 换不同账号登录看菜单和面板 | 菜单只是界面提示,真正拦截在后端 |

## 二、家长(账号 `parent-chen`,角色 Student Parent)

### 阶段 1:家庭资料
| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 我的家庭 | 菜单 Parent → My family(`/parent/family`) | 看到自己家庭的家长、孩子、地址 | 只能看自己家庭(后端按登录人过滤) |
| 改地址 / 加家长 / 加孩子 / 改个人资料 | My family 页内按钮 | 点 Edit address、Add child 等,保存 | 孩子必填性别、出生年月 |
| 越权访问 | 手动打开 `/registration/people` | 应看到 Forbidden | — |

### 阶段 2:注册与付款
| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 选孩子、选班型和选修班 | Parent → Register(`/parent/registration`) | 勾选孩子 → 选班型(M/S/T/EC)和选修 → Continue to fees | 年级由服务器按年龄/上学年推算;班型显示的是代码(M、S、T、EC),不是全称;已满的年级/班型会被拦截 |
| 费用明细 | `/parent/registration/review/:id` | 看注册费、学费、教材费、选修费、PVA/CCCA 会费、应付总额 | 金额全部由服务器计算;费用黄金用例是手算的,未和旧系统逐条对照 |
| 在线付款(假网关) | 费用页 Pay online → `/parent/registration/pay/:id` | 选一张测试卡,点 Pay | 用假网关;真实卡号从不经过页面。见下方测试卡表 |
| 防重复扣款 | 付款页 | 连点 Pay 或断网重试 | 每次付款带幂等键;同一笔付款在对账前拒绝再扣(409);金额变化时要求用新键确认 |
| 确认页 | `/parent/registration/confirmation/:id` | 付款成功后自动跳转 | — |
| 付款记录 | Parent → Payment history(`/parent/payments`) | 看到金额、参考号,点 View 回到确认页 | — |
| 首页班级安排 | 首页 `/` 的 Class assignments 卡片 | 付款成功后,孩子自动进班 | 满班时付款照常、孩子进未分班队列(此时卡片里没有该孩子) |
| 申请现场缴费 | 费用页 I will pay in person | 点击后等会计官录入(见会计官) | 申请后该家庭仍算"待付" |
| 删除未付款的注册 | 费用页 Remove this registration | 点击删除 | 只能删未付的 |
| 付款后邮件 | Mailpit | 付款成功后等 ≤30 秒:收据(Payment Confirmation) | 教材通知、注册员通知邮件按开学日期决定是否发送;付款出错会给运维发告警邮件(`ops_alert` 等) |

### 假网关测试卡
| 页面显示 | 令牌 | 结果 |
|---|---|---|
| Visa ending 4242 (approved) | `tok_approve` | 付款成功 |
| Visa ending 0002 (declined) | `tok_decline` | 被银行拒绝,可换卡重试 |
| Visa ending 0119 (gateway error) | `tok_error` | 处理出错(会发运维告警),可稍后重试 |
| Visa ending 0200 (held for review) | `tok_held` | 待审核:按出错处理并告警 |
| Visa ending 0500 (gateway unreachable) | `tok_throw` | 网关不可达,付款状态为 PENDING,由对账任务补正;在此之前同一笔付款不能再扣 |

## 三、会计官(账号 `accountant`,角色 Accounting Officer)

| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 现场缴费待办列表 | Accounting → In-person payments(`/accounting/in-person`) | 家长先点 I will pay in person;这里应出现该家庭 | 覆盖当前和所有未来学年 |
| 录入现场缴费 | 同页 Record payment | 选 Cash/Check 保存,该家庭孩子随即进班 | 录入后不可修改或撤销(更正用新的手工交易);可 Remove 未录入的申请 |
| 手工交易列表 / 详情 / 新建 | Accounting → Manual transactions(`/accounting/manual-transactions`,`/new`,`/:id`) | New transaction:填学生 ID、付款人 ID、类型(如 Textbook Purchase)、日期、方式、金额 | 表单直接填学生 ID 和付款人 ID(人员 ID 可在注册官的人员页 URL 里看);不提供"注册""退学"类型;手工交易不计入已收费用报表 |
| 按日期付款报表 | Accounting → Payments by date | 选日期(今天)点 Show | 按付款成功时间归日期 |
| 已收费用报表 | Accounting → Charges collected | 选学年看六项合计(注册费、学费、选修费、教材费、PVA、CCCA) | **默认选中的是 2026-2027**,测试注册发生在 2027-2028,需切换学年下拉 |
| 学年只读 | Administration → School years | 会计官只读学年(为了报表选学年) | 会计官能看到学年的费用和日期设置 |

## 四、注册官(账号 `registrar`,角色 Registration Officer)

### 阶段 1
| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 人员列表 / 搜索 / 详情 | Registration → People(`/registration/people`) | 搜 "Chen" 点进去 | 分页显示 |
| 家庭详情 / 加孩子 / 家长 / 改地址 | `/registration/families/:id` | 点 Add child 等 | 电话只存数字;出生年份须 >1900 且早于当年 |
| 新建家庭 | 首页 Register a new family(`/registration/families/new`) | 先填地址,再填第一位家长 | 未在浏览器里实际走过 |
| 学年管理 | Administration → School years | 列表、New、Edit、Book charges | 已过去的日期被冻结不能再改;当前学年按太平洋时区 |
| 班级管理 | Administration → School classes | 列表、New、Edit、"今年/明年启用"开关 | 每个班级按学年独立启用;演示数据里珠算今年关闭 |
| 学年的自动分班开关 | School years 列表里的开关 | 切换 auto class assignment | — |

### 阶段 2
| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 班级人数 | Registration → Class counts(`/registration/class-counts`) | 看各年级、各班人数与"未分班"人数 | **学年下拉默认 2026-2027**,要看测试注册需切到 2027-2028;EC 班可在调班页手工分配 |
| 自动分班 | Class counts 页 Assign automatically | 点击后显示分了几个、还剩几个 | 学年没开自动分班时会提示;同胞同班、人数最少优先;EC 与无匹配班级的学生不自动分 |
| 未分班队列 | Registration → Unassigned students(`/registration/unassigned`) | 每人带原因(要人工选/班已满/没有匹配班) | 需要先有满班等情形才有数据 |
| 手工调班 | 队列里点 Assign(`/registration/students/:id/assignment`) | 选年级、班级、选修班保存 | 满员时仍可保存,只给超员警告;直接打开地址时学生名显示 "Student {id}";不传选修表示保持原样 |

## 五、管理员(账号 `demo-admin`,Super User,拥有全部权限)

| 功能 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|
| 以上注册官、会计官的全部功能 | 见上 | — | — |
| 角色与成员 | Administration → Roles(`/admin/roles`、`/:id`) | 看 13 个角色,给用户加入/移出角色 | 不能移除最后一个 Super User;只有 Super User 能改 Super User 成员 |
| 发邀请 | Administration → Invitations(`/admin/invitations`) | 输入邮箱发送,到 Mailpit 点链接 | — |
| 教材费 | School years → Book charges | 按年级设置 | — |

> `principal` 账号只有校长面板一项权限,用于展示"默认拒绝"。

---

## 六、退课退费、教学、报表与下载(本次新增)

演示账号不含教师和各职能办公室角色;需要时在 Administration → Roles 给用户加角色。任课分配在人员详情页的卡片里录入,系统会据此自动授予/撤销教师角色。

| 功能 | 角色 | 入口 | 怎么试 | 已知限制 |
|---|---|---|---|---|
| 退课申请 / 取消 | 家长 | Parent → Withdraw(`/parent/withdraw`) | 选学生(整班或仅选修)→ Calculate refund → 填支票收件人 → Submit | 只在学年的退费截止日前可用;整班退课被拒绝后不能再次申请;配偶看不到对方提交的申请 |
| 退课审批 | 注册官批准/拒绝;会计官、PVA 只读 | Withdrawals(`/withdrawals`) | 打开申请点 Approve / Decline | 带会费退款的申请须在同一家庭其它待批申请处理完后才能批准;提示记录已变化时应让家长取消后重交,不要拒绝 |
| 补报选修班 | 家长 | 注册页 | 已注册且无选修的孩子单独付选修费 | 学年结束后不可用 |
| 任课分配 | 注册官 / 管理员 | 人员详情页 | 选学年、班级、角色、起止日期 | 同一(学年、班、角色)日期不能重叠 |
| 办公报表与名单 | 按权限 | Reports 菜单(`/office/...`) | 在读班级、在读学生、注册数据核对、兄弟姐妹、每日汇总、教师折扣、员工分配、年级管理 | — |
| 缴费记录查看 | 家长、会计官等 | Payment history;人员详情页的交易卡片 | 点 View | — |
| 公共页面 | 未登录 | `/contact`、`/privacy`、`/consent-sample` | 登录页底部链接 | — |
| 我的班级 / 班级家长 / 期末成绩 | 教师、教务、班级家长 | Instruction(`/instruction`) | 打开班级看名单、换班级家长、录成绩;教务可查往年成绩 | 班级家长看得到名单、看不到成绩 |
| PDF 表格 | 按权限 | Downloads(`/downloads`) | 班级名单、选修名单、按姓名名单、拍照表、消防演习表 | 字体为随镜像打包的 ArialUnicode |
| CSV 导出 | 按办公室权限 | Downloads | 活动、通讯、教学、CCCA、注册五组共 18 个报表 | 尚未和旧系统输出逐行对照 |

## 七、未实现 / 已知缺口

- **真实 Authorize.net 适配器和沙箱冒烟测试**(没有账号);生产环境默认拒绝启动假网关(`ALLOW_FAKE_GATEWAY=demo` 才允许)。
- 服务器部署、与旧系统逐条对账(费用金额、CSV 输出)、150 人压测。
- "待审核"扣款的专用处理(M2),等接真实网关时做。
- Accounting 总览页(`/accounting`)只是占位。
- 已批准的"仅退选修"申请,在之后整班退课后会显示后一次的班级。
- 下载链接在无权限或学年不存在时会把错误内容存成文件。
- 往年成绩页遇到没有学生的成绩记录会报错(旧数据迁移时需检查)。
- 详见 `docs/superpowers/specs/2026-12-31-remaining-features-design.md`。
