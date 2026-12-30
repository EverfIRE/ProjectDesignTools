import {refineInk} from './board-ink.js';

self.onmessage = ({data}) => self.postMessage(refineInk(data.samples,data.options));
