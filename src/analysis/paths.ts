const scriptExtension = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/;
const declarations = /\.d\.(?:ts|mts|cts)$/;

function stem(path: string) {
  return path.replace(/^(?:\.\/|\/)+/, '').replace(scriptExtension, '');
}

export function pathMatches(framePath: string, repoPath: string): boolean {
  if (declarations.test(framePath) || declarations.test(repoPath)) return false;
  const frame = stem(framePath);
  const repo = stem(repoPath);
  const candidates = [frame];
  const outputDirectory = /^(dist|build|out)\//;
  if (outputDirectory.test(frame)) {
    candidates.push(frame.replace(outputDirectory, 'src/'), frame.replace(outputDirectory, ''));
  }
  return candidates.some((candidate) => candidate !== '' &&
    (repo === candidate || repo.endsWith('/' + candidate)));
}
