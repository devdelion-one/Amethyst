import { miRow } from '../base/controls.ts';

export const mrow = (attrs: string, ic: string, label: string, o: { tip?: string; key?: string; off?: boolean; cls?: string } = {}) => miRow(o.off ? attrs + ' disabled' : attrs, ic, label, o.key, o.tip, o.cls);
export const ARROW = 'M2 5.5h7V2l7 6-7 6v-3.5H2z';
