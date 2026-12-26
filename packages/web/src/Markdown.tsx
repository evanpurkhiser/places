import ReactMarkdown, {type Components, type Options} from 'react-markdown';

import {
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
} from 'lucide-react';
import type {Root} from 'mdast';
import remarkGfm from 'remark-gfm';
import {visit} from 'unist-util-visit';

import styles from './Note.module.css';

const alerts = [
  {name: 'NOTE', Icon: Info},
  {name: 'TIP', Icon: Lightbulb},
  {name: 'IMPORTANT', Icon: MessageSquareWarning},
  {name: 'WARNING', Icon: TriangleAlert},
  {name: 'CAUTION', Icon: OctagonAlert},
];

function remarkAlerts() {
  return (tree: Root) => {
    visit(tree, 'blockquote', quote => {
      const paragraph = quote.children[0];

      if (paragraph?.type !== 'paragraph') {
        return;
      }

      const marker = paragraph.children[0];

      if (marker?.type !== 'text') {
        return;
      }

      const match = /^\[!(\w+)\][ \t]*(?:\r?\n|$)/.exec(marker.value);
      const alert = alerts.find(({name}) => name === match?.[1]);

      if (!match || !alert) {
        return;
      }

      quote.data = {...quote.data, hProperties: {'data-alert': alert.name}};
      marker.value = marker.value.slice(match[0].length);

      if (!marker.value && paragraph.children.length === 1) {
        quote.children.shift();
      }
    });
  };
}

const components: Components = {
  blockquote({node, children}) {
    const alert = alerts.find(({name}) => name === node?.properties['data-alert']);

    if (!alert) {
      return <blockquote>{children}</blockquote>;
    }

    const {name, Icon} = alert;

    return (
      <blockquote className={styles.alert} data-alert={name}>
        <strong className={styles.label}>
          <Icon size={14} aria-hidden="true" />
          {name}
        </strong>
        {children}
      </blockquote>
    );
  },
};

export default function Markdown(props: Options) {
  return (
    <ReactMarkdown
      {...props}
      components={components}
      remarkPlugins={[remarkGfm, remarkAlerts]}
    />
  );
}
