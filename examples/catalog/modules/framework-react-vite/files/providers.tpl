import type { ComponentType, ReactNode } from 'react';
// canon:slot imports

type Provider = ComponentType<{ children: ReactNode }>;

// The first one is the outermost. Each library adds its own component to this list.
const providers: Provider[] = [
  // canon:slot providers
];

export function Providers({ children }: { children: ReactNode }) {
  let tree = children;
  for (const Provider of providers.toReversed()) tree = <Provider>{tree}</Provider>;
  return tree;
}
