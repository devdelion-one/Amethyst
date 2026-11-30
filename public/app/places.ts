const list: (() => void)[] = [];
export const onPlace = (fn: () => void) => void list.push(fn);
export const placeAll = () => list.forEach((fn) => fn());
const done: (() => void)[] = [];
export const onSwitched = (fn: () => void) => void done.push(fn);
export const switched = () => done.forEach((fn) => fn());
