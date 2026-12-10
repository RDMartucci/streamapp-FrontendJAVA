const ROOT_COLORS = ['#55c2ff', '#ff8a65', '#a78bfa', '#65d69a', '#f4c95d'] as const

export function getRootColor(index: number): string | undefined {
  return ROOT_COLORS[index]
}

export function getRootColorForPath(path: string, roots: string[]): string | undefined {
  const matchingRoot = findRootForPath(path, roots)
  return matchingRoot ? getRootColor(matchingRoot.index) : undefined
}

export function getRootNameForPath(path: string, roots: string[]): string | undefined {
  const matchingRoot = findRootForPath(path, roots)
  return matchingRoot?.root.split('\\').filter(Boolean).at(-1)
}

function findRootForPath(path: string, roots: string[]): { root: string; index: number } | undefined {
  const normalizedPath = normalizePath(path)
  return roots
    .map((root, index) => ({ root, normalizedRoot: normalizePath(root), index }))
    .filter(({ normalizedRoot }) => normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}\\`))
    .sort((left, right) => right.normalizedRoot.length - left.normalizedRoot.length)[0]
}

function normalizePath(path: string): string {
  return path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLocaleLowerCase()
}
