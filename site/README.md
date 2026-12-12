# 财神爷AI炒股系统 · 投资者网站（site/）

本目录保存多市场静态导出及历史快照。公开官网 [Tiger PnL](https://tigerpnl.com/#whitepaper) 由 [pnl/](../pnl/README.md#public-trading-whitepaper) 独立发布。静态快照按原报告保留历史附件链接。

## 构成总览

| 层 | 位置 | 说明 |
|---|---|---|
| 网站前端 | `site/index.html` | 自包含单文件 HTML：全部样式、脚本、SVG 图表、AI 生成配图（base64 内嵌）都在一个文件里，零外部依赖，双击即开、可直接托管到任意静态托管。内含「📊 策略验证中心」页签：策略成绩单（净值 vs QQQ/SPY、R 分布、月度热力）、信号全生命周期档案卡、盈亏归因实验室（六维切片 + 失败模式红牌）、全量台账——回溯系统的证明/诊断/进化三层全部公开 |
| 前端生成器 | `trading_system/report_html.py` | 网站的"模板引擎"：把一轮全链路结果渲染成上面的单文件网站（双页签：决策日报 / 小G模拟盘，含历史回溯与交易理念页） |
| 网站配图资产 | `trading_system/hero_art.py` | 黑金财神头图与产业链主题插图的 base64 资产，前端构建期内嵌 |
| 后端链路 | `main.py` + `trading_system/` | 网站数据的"后端接口"：情报采集（6 源搜索）→ AI 语义清洗 → 科技股产业链子集群 → 市场环境 × 板块 × 产业链 × 个股四层共振 → 风控闸门 → 信号落账结算，产出的 `PipelineResult` 即网站的全部数据源 |
| 静态导出 | `scripts/build_site.py` | 将各市场日报按原字节分发到对应页面，连同页面声明的本地 PDF 一起校验和复制 |
| 美股短线交易白皮书 | [2026.12.12 版](AI短线美股交易白皮书_20261212.pdf) | 与报告附件、官网 PDF 字节一致。[7 月原版](AI短线美股交易白皮书_20260730.pdf) 供旧报告查阅 |

## 数据流（后端 → 前端）

```
trading_system/ 全链路（21 个注册环节，口径见 trading_system/redline.STEP_REGISTRY）
      │  PipelineResult（市场环境/板块/产业链/观察名单/决策/动作）
      ▼
report_html.render_html()  ── 生成 ──▶  reports/日报_YYYYMMDD.html
      │                                       │ 同步
      ▼                                       ▼
  scripts/build_site.py             site/us.html、cn.html、hk.html（首页为组合总览）
```

## 本地重新生成静态网站

```bash
python3 scripts/build_site.py --out /tmp/tiger-site-preview
```

普通日报仅在 HTML 输出目录内有通过检查的同名白皮书时生成下载。严格报告不自动附 PDF。导出器保留历史链接，缺失已声明附件会中止导出。

## 纪律

- **自包含**：`index.html` 不允许引用任何外部脚本/样式/图片（测试套件有断言守护）。
- **数据诚实**：演示数据必须在数据源栏明确标注"离线合成演示数据"；真实运行如实披露行情血缘与降级轨迹。
- **投资者脱敏**：网站只呈现业务语言结论，不暴露内部公式、权重与阈值。
