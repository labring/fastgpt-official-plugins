# 知识库检索测试

用于测试插件通过 `Datasets` 选择器绑定知识库，并通过 `ctx.invoke.dataset.search` 反向调用 FastGPT 知识库检索能力。

## 权限

- `dataset:read`

## 输入

- `datasets`（必填，`Datasets`）：选择要检索的知识库列表，运行时收到纯 `string[]`
- `query`（必填，`string`）：检索文本，支持 Agent/工作流填充
- `topk`（可选，`number`，1–100）：返回条数
- `similarity`（可选，`number`，0–1）：最低相关度阈值
- `usingReRank`（可选，`boolean`）：是否开启重排
- `usingQueryExtension`（可选，`boolean`）：是否开启问题优化
- `queryExtensionModel`（可选，`Model`）：指定问题优化使用的模型

## 输出

- `receivedDatasetIds`：插件实际收到的知识库 ID 列表（用于核对入参归一化）
- `total`：命中条数
- `list`：检索命中分块列表
- `meta`：检索元信息（`durationMs`、`searchMode`、`maxTokens`、`similarity`、`usingSimilarityFilter`、`usingReRank`、`queryExtensionModelId`）
