import path from 'node:path';

export const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon' };

export const CHAT_IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
export const PICTURES = new Set([...CHAT_IMAGES, '.bmp', '.ico']);
export const VIEW_IMAGES = new Set([...PICTURES, '.svg']);

const extOf = (file: string) => path.extname(file).toLowerCase();
export const mimeOf = (file: string): string | undefined => MIME[extOf(file)];
export const isImage = (file: string, set: Set<string>): boolean => set.has(extOf(file));
export const extOfMime = (mime: unknown): string | undefined => [...CHAT_IMAGES].find((e) => MIME[e] === mime);
