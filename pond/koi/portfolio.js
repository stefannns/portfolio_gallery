import {sections,additionalProjects} from './work.mjs?v=birdwatcher-play-1';
import {attachWaterline} from './waterline.js?v=tide-1';
import {renderProjects,setupArchive} from './project-list.js';

renderProjects(document.querySelector('#work-list'),sections.recent,attachWaterline);
renderProjects(document.querySelector('#ai-list'),sections.ai,attachWaterline);
attachWaterline(document.querySelector('#resume'),-2);
setupArchive(additionalProjects);
