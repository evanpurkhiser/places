import Markdown from 'react-markdown';

export function Note({children}: {children: string}) {
  return (
    <div className="place-note">
      <Markdown skipHtml disallowedElements={['img']}>
        {children}
      </Markdown>
    </div>
  );
}
