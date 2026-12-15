# 理线示例：流程与时序

此文件中的两个 Mermaid 文本块会作为两张独立图表导入。正文保留在原文件中。

## 可拖拽的依赖关系

```mermaid
flowchart LR
  A["整理需求"] --> B("设计方案")
  B --> C{"评审通过？"}
  C -->|"是"| D["开始实现"]
  C -.->|"继续完善"| B
```

## 以源码编辑的时序图

```mermaid
sequenceDiagram
  participant A as 成员甲
  participant S as 协作服务
  participant B as 成员乙
  A->>S: 修改节点
  S-->>A: 保存确认
  S-->>B: 同步修改
```
