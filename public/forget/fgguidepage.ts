import { parts } from '../base/parts.ts';
import { popLayer } from '../base/layer.ts';

await parts('#tip', '#modal', '#colormenu');
if (window.amethyst?.popLayer) popLayer();
await import('./fgguide.ts');
