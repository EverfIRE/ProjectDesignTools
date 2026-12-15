export function renderFixture() {
  return {
    id: 'render_fixture', name: '文枢渲染测试', revision: 7,
    createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
    documents: [{ id: 'flow', name: '工作流程', mode: 'text', source: 'flowchart LR\n A[开始] --> B[完成]',
      graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }],
    pages: [{ id: 'notes', title: '项目资料布局', summary: '几何与像素来自同一份项目快照', icon: '📄', tags: ['测试'],
      parentId: null, order: 0, archived: false, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
      blocks: [
        { id: 'body', type: 'markdown', span: 6, content: '## 项目说明\n\n真实页面正文。**两栏排版**与图表共用阅读组件。' },
        { id: 'diagram', type: 'diagram', span: 6, docId: 'flow', content: '' },
      ],
    }],
  };
}
