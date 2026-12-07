# 第三方前端组件（vendor）

这里的文件都是上游构建产物原样落库，**不要在项目里手改**；升级时按下面的说明整体替换。

## Tom Select

| 项 | 值 |
|----|----|
| 版本 | v2.7.0 |
| 许可 | Apache-2.0（见 `LICENSE`） |
| 上游 | https://github.com/orchidjs/tom-select （npm 包 `tom-select`） |
| 取用文件 | `dist/js/tom-select.complete.min.js`、`dist/css/tom-select.default.min.css` |
| 用途 | 岗位搜索的城市 / 区商圈 / 公司规模下拉框，见 `static/js/selects.js` |

保留 `tom-select.complete.min.js` 里的 `sourceMappingURL` 注释已删除（未随包引入 `.map`，
留着只会在控制台报 404）。

升级步骤：

```bash
npm pack tom-select@<版本>
tar -xzf tom-select-<版本>.tgz
cp package/dist/js/tom-select.complete.min.js   boss/static/vendor/tom-select/
cp package/dist/css/tom-select.default.min.css  boss/static/vendor/tom-select/
cp package/LICENSE                              boss/static/vendor/tom-select/
```

主题（浅色、圆角、标签样式）在 `static/css/style.css` 末尾的「下拉框组件」一节覆盖，
升级后需要复查那里的选择器是否仍然命中。
