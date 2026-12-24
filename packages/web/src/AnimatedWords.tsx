import {Fragment, useState} from 'react';

import {diffArrays} from 'diff';
import {motion, useReducedMotion} from 'motion/react';

const segmenter = new Intl.Segmenter(undefined, {granularity: 'word'});

interface Revision {
  text: string;
  words: Intl.SegmentData[];
  keys: number[];
  nextKey: number;
}

const empty: Revision = {text: '', words: [], keys: [], nextKey: 0};

/**
 * Preserve the keys of matching words across edits. Compare only words so
 * a punctuation change leaves the surrounding text in place.
 */
function revise(previous: Revision, text: string): Revision {
  const words = Array.from(segmenter.segment(text)).filter(part => part.isWordLike);
  const changes = diffArrays(previous.words, words, {
    comparator: (a, b) => a.segment === b.segment,
  });

  let offset = 0;
  let nextKey = previous.nextKey;
  const keys = changes.flatMap(change => {
    if (change.added) {
      return change.value.map(() => nextKey++);
    }

    const start = offset;
    offset += change.count;
    return change.removed ? [] : previous.keys.slice(start, offset);
  });

  return {text, words, keys, nextKey};
}

/**
 * Animate words as they enter a changing string, preserving its exact spacing.
 */
export function AnimatedWords({children}: {children: string}) {
  const reducedMotion = useReducedMotion();
  const [revision, setRevision] = useState(() => revise(empty, children));

  if (children !== revision.text) {
    setRevision(revise(revision, children));
    return null;
  }

  const {words, keys} = revision;

  if (reducedMotion || !words.length) {
    return children;
  }

  return (
    <>
      {children.slice(0, words[0].index)}
      {words.map((word, index) => (
        <Fragment key={keys[index]}>
          <motion.span
            style={{display: 'inline-block', maxWidth: '100%'}}
            initial={{opacity: 0, y: -2, color: '#60a5fa'}}
            animate={{opacity: 1, y: 0, color: 'var(--text)'}}
            transition={{duration: 0.18, ease: 'easeOut', color: {duration: 0.32}}}
          >
            {word.segment}
          </motion.span>
          {children.slice(word.index + word.segment.length, words[index + 1]?.index)}
        </Fragment>
      ))}
    </>
  );
}
