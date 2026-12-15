import test from 'node:test';
import assert from 'node:assert/strict';

test('rule settings show toggles for available and previously enabled rules and label actual execution outcomes', async () => {
  const {renderProjectPluginRules} = await import('../public/project-plugin-rules-ui.js');
  const html = renderProjectPluginRules({plugins:[{id:'pack',name:'<Pack>',version:'2.0.0',rules:[
    {id:'update',trigger:{kind:'project.changed'}}, {id:'repeat',trigger:{kind:'interval',minutes:25}},
  ]}]}, {
    rules:[{pluginId:'pack',ruleId:'update',version:'1.0.0',enabled:true},{pluginId:'missing',ruleId:'job',version:'1.0.0',enabled:true}],
    jobs:[{pluginId:'pack',ruleId:'update',phase:'unknown',createdAt:0,error:'<service error>'}],
  });
  assert.match(html,/&lt;Pack&gt;/);
  assert.match(html,/每 25 分钟/);
  assert.match(html,/插件已更新/);
  assert.match(html,/插件不可用/);
  assert.match(html,/结果待确认/);
  assert.match(html,/&lt;service error&gt;/);
  assert.match(html,/data-plugin-rule-toggle="missing:job"[^>]*>停用/);
});
