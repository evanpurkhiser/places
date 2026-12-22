import {lazy, Suspense} from 'react';
import type {Options} from 'react-markdown';

const Markdown = lazy(() =>
  import('react-markdown').catch(() => ({
    default: ({children}: Options) => <>{children}</>,
  })),
);

export function Note({children}: {children: string}) {
  return (
    <div className="place-note">
      <Suspense fallback={children}>
        <Markdown skipHtml>{children}</Markdown>
      </Suspense>
    </div>
  );
}
