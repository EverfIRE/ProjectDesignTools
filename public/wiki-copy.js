const legacyGuideSummary='从一个清晰的入口开始，让每个人都能找到需要的资料。';

// Keep saved data intact; only the known, unchanged demo copy is hidden when reading.
export function displayPageSummary(page){
 const summary=typeof page?.summary==='string'?page.summary:'';
 return page?.id==='guide'&&summary===legacyGuideSummary?'':summary;
}

// Only the exact name shipped with the old local sample is a product default.
// Shared project names and user-edited variants remain user data.
export function migrateLocalProjectName(project) {
 if(project?.id!=='local'||!['理线 · 项目知识库','理线·项目知识库'].includes(project.name))return project;
 return {...project,name:'我的工作空间'};
}
