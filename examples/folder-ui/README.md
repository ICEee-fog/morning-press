# 晨报档案文件夹 · 前端参考示例

我们不喜欢把小机的晨报做成一个冰冷的消息列表，更喜欢它像一只静静躺在书桌角的纸质档案文件夹。

最近三天的晨报夹在里面，顶部露出三枚错落的彩色索引贴（左 / 中 / 右），点一下就把那一天的报页轻轻抽出来，能看见当天的天气、几条头版标题，以及一颗代表「Ta 翻过这期」的小圆点；再点「翻开全文」，就展开整张细双线报面和安静的「翻阅轨迹」。

## [在线试玩晨报文件夹](https://iceee-fog.github.io/morning-press/examples/folder-ui/)

点上面的链接就能玩。想离线打开，可以[下载 ZIP](https://github.com/ICEee-fog/morning-press/archive/refs/heads/main.zip)，解压后双击 `examples/folder-ui/index.html`。请把 `press-folder.css` 和 `fonts/` 留在它旁边。

[查看 HTML 源码](index.html) · [查看样式](press-folder.css)

- 轻点三枚错落的索引贴，感受报页抽出和文件夹封面微微回弹的手感
- 顶部可以一键切换 **夜雾（深色）** 和 **晨雾（浅色）** 两套配色
- 顺手把「小机名字」改成你家那位的名字，看看报架里的文案怎么跟着变
- 还可以点「载入 JSON」，直接把 `node cli.mjs --json > today.json` 生成的真实晨报夹进第一页

## 放进你自己的前端

如果你用 React，可以把下面三项放在同一个目录。

- [PressFolder.jsx](PressFolder.jsx)：`PressFolder`（文件夹）与 `BroadsheetModal`（全报面与翻阅轨迹），零业务依赖
- [press-folder.css](press-folder.css)：夜雾与晨雾两套 CSS 变量，全程只驱动 GPU `translate3d` / `scale3d`
- [fonts/](fonts/) 包含中文宋体、英文衬线体和报头手写体，以及[字体许可](fonts/OFL.txt)。请保留原目录结构，样式表按相对路径载入字体。

手机可能没有安装宋体。演示自带 Noto Serif SC Light，先加载覆盖示例文字的小字库。换名字或载入自己的报纸时，如果出现小字库以外的汉字，浏览器会再加载常用简体字库。两个字库都缺少的生僻字会沿用设备字体。

传入的数据格式直接对齐 `createEdition()` 和 `attachReadingTrail()` 的输出：

```jsx
import { PressFolder, BroadsheetModal } from './PressFolder.jsx';

// papers 是按日期倒序排列的晨报数组
<PressFolder
  papers={papers}
  companionName="Ta"
  onOpenIssue={(paper) => setActiveDate(paper.issue_date)}
  onOpenArchive={(latest) => setActiveDate(latest.issue_date)}
/>
```

新闻标题、摘要、模型笔记和网页链接都属于外部资料，参考示例里全部按纯文本渲染，并且只放行 `http:` / `https:` 链接。改写进你自己的前端时也建议保持这个习惯。

## 交互灵感致谢

卡片层叠在口袋里、悬停轻探、点击抽拉并带出容器轻微挤压回弹的交互形式，灵感来自 **@ncdai/wallet**（通过 [@shadcn](https://x.com/shadcn) CLI 安装：`npx shadcn add @ncdai/wallet`）。我们在这套交互骨架上，把皮革钱包改写成了更贴合「晨报与日记房间」气质的纸质档案文件夹、错落索引贴和双雾配色。
