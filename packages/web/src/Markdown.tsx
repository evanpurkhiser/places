import ReactMarkdown, {type Options} from 'react-markdown';

import remarkGfm from 'remark-gfm';

export default function Markdown(props: Options) {
  return <ReactMarkdown {...props} remarkPlugins={[remarkGfm]} />;
}
