# dsh-peak-companion · 峰谷助手

DeepSeek Harness（dsh）插件：**峰谷时段提醒 + DeepSeek API 余额卡片**，合并自
`dsh-peak-reminder` 与 `dsh-peak-valley` 两个社区插件的个性化版本，一个插件搞定。

> 设计原则：**只提醒，绝不强制**。

## 功能

1. **峰谷胶囊**：常驻小胶囊显示当前时段与转换倒计时，例如 `峰时 · 52m后转空闲`。
   - 峰时深红底、空闲深绿底；
   - 点击展开详情面板：当前状态、峰时区间、时区、节假日说明；
   - 面板内「设置」可修改峰时区间（每行一个 `HH:MM-HH:MM`，支持跨午夜），保存到 profile 目录；
   - 面板标题栏可拖动。
2. **余额卡片**：显示 DeepSeek API 余额（如 `余额 ¥5.33`），每 5 分钟刷新；
   低于阈值（默认 2 元）整卡变红提醒充值；查询失败显示 `余额 --`。
3. **高峰前提醒**：工作日高峰开始前 10 分钟（可改），右下角通知条 + 系统通知，文案可改。
4. **峰时 DeepSeek 官方模型发送警告**：峰时期间若当前模型为 DeepSeek 官方提供商（API Key 或账号登录）的模型，点击发送或按 Enter 会先弹出确认对话框（显示距转谷时间），点「确定」才放行；非峰时或非官方模型不拦截。
4. **自适应摆放**：
   - 桌面端：两张卡片并排放在会话头部右上角两个图标（「…」菜单、侧栏按钮）的左侧，垂直居中；
   - 移动端竖屏（≤767px）：两张卡片在输入框下方**整组居中并排**，输入区自动加高避让，适配刘海安全区；
   - 空白首页（无会话头部图标）时回退到左下角常驻位置。

### 时段规则（北京时间）

- 高峰：周一至周五（法定节假日除外）`09:00–12:00`、`14:00–18:00`（胶囊里可改区间）；
- 空闲：工作日其余时间、周六周日全天、法定节假日全天；
- 节假日表内置国务院办公厅 2026 / 2027 年安排（只列工作日；调休上班的周末仍按空闲）。

## 安装

### 方式一：本地目录（开发/自用）

在 dsh 的 **Plugins → Add plugin** 里选择本目录，或命令行：

```bash
dsh plugin --profile web add /绝对路径/dsh-peak-companion
```

### 方式二：GitHub 安装（推荐给别人用）

本项目仓库：<https://github.com/HurricaneDD/dsh-peak-and-money-companion>

```bash
dsh plugin --profile web add github:HurricaneDD/dsh-peak-and-money-companion
```

> 说明：仓库名为 `dsh-peak-and-money-companion`，包名（插件运行标识）仍为
> `dsh-peak-companion`，两者无需一致；安装按仓库地址解析。

安装后刷新浏览器页面即可生效。

### 与旧插件的关系

如果装过 `@local/dsh-peak-reminder` / `dsh-peak-valley`，请**停用或卸载它们**，否则界面会重复。
本插件首次读取配置时会自动迁移旧 `dsh-peak-valley.json` 里的峰时区间（写入新文件
`dsh-peak-companion.json`，旧文件保留不动）。

### API Key 配置（余额功能需要）

在 `$DSH_HOME/.credentials.yaml` 中配置：

```yaml
DEEPSEEK_API_KEY: your-key
```

密钥只在服务端读取，不会出现在浏览器端或本插件代码中。未配置时余额卡显示 `--`，其余功能不受影响。

## 自定义

- **峰时区间**：点胶囊 → 设置 → 修改 → 保存（持久化，无需改代码）。
- **提醒与余额阈值**：编辑 `lib/client.js` 顶部 A 段的「⚙️ 用户设置区」：

  | 设置 | 默认值 | 说明 |
  |---|---|---|
  | `ADVANCE_MIN` | `10` | 高峰前几分钟提醒 |
  | `REMIND_TITLE` | `梁文峰要来了` | 提醒标题 |
  | `REMIND_TEXT` | `建议停下手头上的工作，等待梁文谷回归。` | 提醒内容 |
  | `BALANCE_RED_BELOW` | `2` | 余额低于多少元变红 |

  高峰窗口 `WINDOWS`、检查间隔 `CHECK_MS` 也在同一段。改完刷新页面（客户端）或重启 dsh（服务端）生效。

## HTTP 接口（Host 半端提供）

| 路由 | 方法 | 说明 |
  |---|---|---|
| `/dsh-peak-companion/balance` | GET | 返回 `{ok, available, balance, currency}`；密钥服务端持有 |
| `/dsh-peak-companion/api/getConfig` | POST | 读取峰时配置 |
| `/dsh-peak-companion/api/setConfig` | POST | 保存峰时配置（`{peakRanges: [...]}`） |

路由均挂 `ctx.effect` 清理：停用插件即注销，不会残留。

## 目录结构

```
package.json        # dsh.bundle.patch → cordis.patch.yml；dsh.client → client 半端
cordis.patch.yml    # 插入插件行的 bundle patch
lib/index.js        # Host 半端（余额路由 + 配置读写/迁移）
lib/client.js       # Client 半端（余额卡 + 提醒 + 峰谷胶囊，手写 ModuleLoader bundle，无构建）
locale/zh.json      # 插件市场中文标题/描述/详情
locale/en.json      # 英文标题/描述/详情
docs/DETAIL*.md     # 详情页（单图）
docs/preview.svg    # 详情配图（无文字，明暗主题通用）
icon.svg            # 插件图标（红绿双色胶囊）
```

## 仓库与版本

本项目已发布：<https://github.com/HurricaneDD/dsh-peak-and-money-companion>（main 分支）。

发新版本：更新 `package.json` 的 `version`，提交并打 tag（如 `v1.0.1`），然后 `git push && git push --tags`。
若你 fork 本项目自行发布，把安装命令中的仓库地址换成你自己的即可。

## 免责声明

社区插件，与 DeepSeek 官方无关；余额数据不保证实时准确；节假日表需按年份自行更新。使用风险自负。

## 协议

[MIT](LICENSE)