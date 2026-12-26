import ReactMarkdown, {type Options} from 'react-markdown';

import remarkGfm from 'remark-gfm';
import {remarkAlert} from 'remark-github-blockquote-alert';

export default function Markdown(props: Options) {
  return (
    <ReactMarkdown
      {...props}
      remarkPlugins={[remarkGfm, [remarkAlert, {tagName: 'blockquote'}]]}
    />
  );
}
