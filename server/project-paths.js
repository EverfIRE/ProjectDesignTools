import path from 'node:path';

export const isDemoProject = id => /^demo_[a-f0-9]{32}$/.test(id);
export const projectContainer = (directory, id) => path.join(directory,isDemoProject(id) ? 'examples' : 'projects');
export const projectDirectory = (directory,id) => path.join(projectContainer(directory,id),id);
export const projectRecordPath = (directory,id,legacy = false) =>
  legacy ? path.join(directory,id+'.json') : path.join(projectDirectory(directory,id),'project.json');
export const projectMediaPath = (directory,id,legacy = false) =>
  legacy ? path.join(directory,'assets',id) : path.join(projectDirectory(directory,id),'assets');
