import Markdown from 'react-markdown';

export function Note({children}: {children: string}) {
  return (
    <div className="place-note">
      <Markdown skipHtml>{children}</Markdown>
    </div>
  );
}
