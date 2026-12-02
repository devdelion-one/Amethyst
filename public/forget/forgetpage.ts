import { parts } from '../base/parts.ts';
import { popLayer } from '../base/layer.ts';

await parts('#forget', '#modal', '#tip', '#colormenu');
if (window.amethyst?.popLayer) popLayer();
await import('./forget.ts');
