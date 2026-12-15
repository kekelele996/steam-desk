# Steam 游戏采购台

在 Mac 上按浏览器核对采购账号、选择游戏、核对结算金额并向原采购平台登记。购买和付款由用户在 Steam 完成。

同一笔多款订单可以连续粘贴两张图。第一张用于匹配游戏和核价，第二张作为购买凭证。总价一致时保留页面原标价，有差额时提示核对。已付款订单逐款核对回执，其他游戏排队或下载不影响登记。详见 [使用说明](使用说明.md#双图登记)。

## 首次运行

需要 Node.js 22.16 或更高版本，推荐 Node.js 24。没有第三方 npm 依赖。macOS 的本地截图识别和菜单栏应用构建需要 Xcode 命令行工具。

1. 在项目根目录运行 `npm test`。测试使用模拟平台，无需真实账号。
2. 新电脑上运行以下命令创建本机配置。已有配置会保留。

   ```sh
   mkdir -p -m 700 .local
   cp -n accounts.example.json .local/accounts.json
   chmod 600 .local/accounts.json
   ```

3. 编辑 `.local/accounts.json`，将 `owner` 改为平台上的采购人姓名。为 `safari`、`chrome` 和 `ego` 分别填写对应的 `id`（带 `Account_` 前缀）和 `username`（Steam 登录名）。三个账号须互不重复。不要填写密码、令牌或验证码。
4. 执行 `npm start`，打开 [本机工作台](http://127.0.0.1:17658/)，核对页面上的采购人、三个账号和浏览器。已有的浏览器绑定以页面设置为准。

## 可选的菜单栏应用

在 macOS 14 或更新版本运行 `./launcher/build.sh`，双击生成的「游戏采购台.app」。应用和「备用启动.command」使用 `/opt/homebrew/bin/node`，需要保留项目目录。其他 Node.js 安装路径可用 `npm start` 启动。

## 本机数据

`.local/accounts.json` 保存采购账号配置，`.local/desk.json` 保存绑定、提醒、登记记录及截图查重摘要。Git 忽略整个 `.local/` 目录，换电脑时需自行安全迁移。不要把截图、支付凭证或运行记录提交到仓库。
