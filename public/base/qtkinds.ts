export interface QtKind {
  title: string;
  page: string;
  shell?: boolean;
}

export const QT_KINDS: Record<string, QtKind> = {
  term: { title: 'terminal', page: '/qterm.html?kind=term', shell: true },
  pwsh: { title: 'PowerShell', page: '/qterm.html?kind=pwsh', shell: true },
  ue: { title: 'build', page: '/ue.html' },
  debug: { title: 'debugger', page: '/debug.html' },
};
